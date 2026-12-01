import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { randomUUID } from 'node:crypto'
import type { z } from 'zod'
import {
  botGroupRoomMembers,
  type BotGroup,
  type BotGroupCreate,
  type BotGroupMember,
  type BotGroupUpdate
} from '../../shared/bots/bot-group'
import type { Bot } from '../../shared/bot-types'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { closeBotGroupSessions, retireBotGroupMembers } from './bot-group-member-retirement'
import { startBotGroupRoomMembers, type BotGroupSessionTarget } from './bot-group-member-start'
import {
  mergeBotGroupRoster,
  normalizeMergePolicyForRoster,
  planBotGroupProjectUpdate,
  resolveBotGroupProjectTarget,
  withValidGroupMergePolicy
} from './bot-group-project-target'
import { cleanupFailedGroupCreation, cleanupRetiredRoleWorktrees } from './bot-group-role-worktrees'
import type { BotGroupRuntime } from './bot-group-runtime'
import * as remote from './bot-group-remote'
import { publishMembershipRevocation } from './bot-group-membership-revocation'

export type { BotGroupSessionTarget }

export type BotGroupMembershipOptions = {
  sessionTarget?: BotGroupSessionTarget
}

/** The bots behind these ids, refusing duplicates and bots this host cannot run in a room. */
export function requireGroupBots(groups: BotGroupRuntime, ids: readonly string[]): Bot[] {
  groups.runtime.bots.assertEnabled()
  if (new Set(ids).size !== ids.length) {
    throw new BotFailureError('groupBotTwice')
  }
  return ids.map((id) => {
    const bot = groups.runtime.bots.list().find((entry) => entry.id === id)
    if (!bot) {
      throw new BotFailureError('groupBotGone')
    }
    if (bot.hostId !== 'local') {
      throw new BotFailureError('groupLocalOnly')
    }
    return bot
  })
}

export async function createBotGroup(
  groups: BotGroupRuntime,
  input: z.infer<typeof BotGroupCreate>,
  options: BotGroupMembershipOptions = {}
): Promise<BotGroup> {
  const bots = requireGroupBots(groups, input.botIds)
  const replyMode = input.replyMode ?? { kind: 'bot', botId: bots[0].id }
  if (replyMode.kind === 'bot' && !bots.some((bot) => bot.id === replyMode.botId)) {
    throw new BotFailureError('groupReplierGone')
  }
  const resolvedProject = input.projectConfig
    ? await resolveBotGroupProjectTarget(groups.runtime, input.projectConfig)
    : null
  const effectiveProjectConfig = normalizeMergePolicyForRoster(
    resolvedProject?.projectConfig,
    bots.some((bot) => input.memberRoles?.[bot.id] === 'reviewer')
  )
  const remoteMembers = await remote.resolveNewGroupRemoteMembers(groups, bots, input)
  const id = randomUUID()
  const members = await startBotGroupRoomMembers(groups, bots, {
    sessionTarget: options.sessionTarget ?? resolvedProject?.sessionTarget,
    hasExplicitSessionTarget: options.sessionTarget !== undefined,
    projectConfig: effectiveProjectConfig,
    siblingBots: bots,
    roleOf: (botId) => input.memberRoles?.[botId],
    room: { groupId: id }
  })
  let home: Awaited<ReturnType<typeof groups.runtime.bots.createGroupHome>> | null = null
  try {
    home = await groups.runtime.bots.createGroupHome(input.name, bots[0].agent)
    const group: BotGroup = {
      id,
      name: input.name,
      hostId: 'local',
      revision: 1,
      ...home,
      members,
      ...(remoteMembers.length > 0 ? { remoteMembers } : {}),
      replyMode,
      ...(effectiveProjectConfig ? { projectConfig: effectiveProjectConfig } : {}),
      createdAt: Date.now()
    }
    groups.store.put(group)
    groups.trackHomeFolderId?.(group.folderWorkspaceId)
    groups.changed()
    return group
  } catch (error) {
    await closeBotGroupSessions(groups, members)
    if (home) {
      await groups.runtime.deleteFolderWorkspace(home.folderWorkspaceId)
    }
    await cleanupFailedGroupCreation(groups, id, members, effectiveProjectConfig)
    throw error
  }
}

export async function updateBotGroup(
  groups: BotGroupRuntime,
  input: z.infer<typeof BotGroupUpdate>,
  options: BotGroupMembershipOptions = {}
): Promise<BotGroup> {
  const computers = await remote.checkRemoteComputers(groups, input)
  return runKeyedSerializedOperation(groups.queues, input.groupId, async () => {
    const previous = groups.store.get(input.groupId)
    if (previous.revision !== input.revision) {
      throw new BotFailureError('groupChanged')
    }
    const botIds = input.botIds ?? previous.members.map(({ botId }) => botId)
    const bots = requireGroupBots(groups, botIds)
    const replyMode = input.replyMode ?? previous.replyMode
    if (
      replyMode.kind === 'bot' &&
      input.replyMode &&
      !bots.some((bot) => bot.id === replyMode.botId)
    ) {
      throw new BotFailureError('groupReplierGone')
    }
    const remoteMembers = remote.resolveRemoteMembers(groups, bots, input, previous, computers)
    const {
      nextProjectConfig,
      resolvedSessionTarget,
      targetChanged,
      retargetedBotIds,
      botsToStart
    } = await planBotGroupProjectUpdate(
      groups.runtime,
      previous,
      bots,
      input.projectConfig,
      input.memberRoles,
      options.sessionTarget !== undefined
    )
    const sessionTarget = options.sessionTarget ?? resolvedSessionTarget
    const effectiveRoleOf = (botId: string, existingRoom: readonly BotGroupMember[]) =>
      input.memberRoles
        ? input.memberRoles[botId]
        : existingRoom.find((entry) => entry.botId === botId)?.roleKind

    const freshByRoom: BotGroupMember[][] = []
    try {
      if (botsToStart.length > 0) {
        const rooms = botGroupRoomMembers(previous)
        for (let roomIndex = 0; roomIndex < rooms.length; roomIndex++) {
          const threadId = roomIndex === 0 ? undefined : previous.threads?.[roomIndex - 1]?.id
          const existingRoom = rooms[roomIndex] ?? []
          freshByRoom.push(
            await startBotGroupRoomMembers(groups, botsToStart, {
              sessionTarget,
              hasExplicitSessionTarget: options.sessionTarget !== undefined,
              projectConfig: nextProjectConfig,
              siblingBots: bots,
              roleOf: (botId) => effectiveRoleOf(botId, existingRoom),
              runtimeOverrideOf: (botId) =>
                existingRoom.find((entry) => entry.botId === botId)?.runtimeOverride,
              room: {
                groupId: previous.id,
                ...(threadId ? { threadId } : {})
              }
            })
          )
        }
      }
      const { projectConfig: _previousProjectConfig, ...previousBase } = previous
      const saved = await retireBotGroupMembers(
        groups,
        withValidGroupMergePolicy({
          ...previousBase,
          name: input.name ?? previous.name,
          members: mergeBotGroupRoster(
            bots,
            previous.members,
            freshByRoom[0] ?? [],
            input.memberRoles,
            targetChanged,
            retargetedBotIds,
            nextProjectConfig?.isolationMode
          ),
          remoteMembers: remoteMembers.length > 0 ? remoteMembers : undefined,
          ...(previous.threads && {
            threads: previous.threads.map((thread, index) => ({
              ...thread,
              members: mergeBotGroupRoster(
                bots,
                thread.members,
                freshByRoom[index + 1] ?? [],
                input.memberRoles,
                targetChanged,
                retargetedBotIds,
                nextProjectConfig?.isolationMode
              )
            }))
          }),
          ...(nextProjectConfig ? { projectConfig: nextProjectConfig } : {}),
          replyMode
        })
      )
      await cleanupRetiredRoleWorktrees(groups, previous, saved)
      return saved
    } catch (error) {
      await closeBotGroupSessions(groups, freshByRoom.flat())
      throw error
    }
  })
}

/** A deleted bot leaves every room as a membership removal would. */
export async function removeBotFromGroups(groups: BotGroupRuntime, botId: string): Promise<void> {
  const staying = (member: BotGroupMember) => member.botId !== botId
  for (const { id } of groups.store.list()) {
    await runKeyedSerializedOperation(groups.queues, id, async () => {
      const previous = groups.store.get(id)
      if (!previous.members.every(staying)) {
        const saved = await retireBotGroupMembers(
          groups,
          withValidGroupMergePolicy({
            ...previous,
            members: previous.members.filter(staying),
            ...(previous.threads && {
              threads: previous.threads.map((thread) => ({
                ...thread,
                members: thread.members.filter(staying)
              }))
            })
          })
        )
        await cleanupRetiredRoleWorktrees(groups, previous, saved)
      }
    })
  }
}

/** Another room in the group: every current member on a fresh session, as a new chat starts. */
export function createBotGroupThread(
  groups: BotGroupRuntime,
  groupId: string,
  options: BotGroupMembershipOptions = {}
): Promise<{ group: BotGroup; threadId: string }> {
  return runKeyedSerializedOperation(groups.queues, groupId, async () => {
    const previous = groups.store.get(groupId)
    if (previous.members.length === 0) {
      throw new BotFailureError('groupEmptyBeforeThread')
    }
    const sessionTarget =
      options.sessionTarget ??
      (previous.projectConfig
        ? (await resolveBotGroupProjectTarget(groups.runtime, previous.projectConfig)).sessionTarget
        : undefined)
    const threadId = `bot-group-thread-${randomUUID()}`
    const roomBots = requireGroupBots(
      groups,
      previous.members.map((member) => member.botId)
    )
    const members = await startBotGroupRoomMembers(groups, roomBots, {
      sessionTarget,
      hasExplicitSessionTarget: options.sessionTarget !== undefined,
      projectConfig: previous.projectConfig,
      siblingBots: roomBots,
      roleOf: (botId) => previous.members.find((entry) => entry.botId === botId)?.roleKind,
      runtimeOverrideOf: (botId) =>
        previous.members.find((entry) => entry.botId === botId)?.runtimeOverride,
      room: { groupId, threadId }
    })
    const group: BotGroup = {
      ...previous,
      threads: [...(previous.threads ?? []), { id: threadId, createdAt: Date.now(), members }]
    }
    try {
      groups.store.put(group)
    } catch (error) {
      await closeBotGroupSessions(groups, members)
      throw error
    }
    groups.changed()
    return { group, threadId }
  })
}

/** Removes the room's rows first, so no queued turn is admitted while its sessions close. */
export function deleteBotGroup(groups: BotGroupRuntime, groupId: string): Promise<void> {
  return runKeyedSerializedOperation(groups.queues, groupId, async () => {
    const group = groups.store.get(groupId)
    groups.turnSerializer?.clearGroup(groupId)
    groups.store.deleteGroup(groupId)
    groups.untrackHomeFolderId?.(group.folderWorkspaceId)
    publishMembershipRevocation(botGroupRoomMembers(group).flat())
    await groups.metaStore?.().deleteGroupHandoffCards(groupId)
    await groups.metaStore?.().deleteGroupRoleBranchRecords(groupId)
    groups.changed()
    await closeBotGroupSessions(groups, botGroupRoomMembers(group).flat())
    await cleanupRetiredRoleWorktrees(groups, group, null)
    await groups.runtime.deleteFolderWorkspace(group.folderWorkspaceId)
  })
}
