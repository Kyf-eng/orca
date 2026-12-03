import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import {
  resolveBotGroupMemberEffectiveRuntime,
  type BotGroup,
  type BotGroupArchivedSession,
  type BotGroupMember,
  type BotGroupMessage,
  type BotGroupProjectConfig,
  type BotGroupRoleKind,
  type BotGroupRotatedMemberSummary,
  type BotGroupRotateSessionInput,
  type indexBotGroupJournal
} from '../../shared/bots/bot-group'
import { startBotSession, type BotSessionTarget } from './bot-chat-session'
import { closeBotGroupSessions, retireBotGroupMembers } from './bot-group-member-retirement'
import { botForGroupMember } from './bot-group-member-runtime'
import { ensureCoderRoleWorktree } from './bot-group-role-worktrees'
import { resolveNextMemberRuntimeOverride } from './bot-group-rotation-prepare'
import { resolveRotatedMemberTarget } from './bot-group-rotation-worktree-sync'
import type { BotGroupRuntime } from './bot-group-runtime'

/** Static or per-member execution target for a group room's member sessions. */
export type BotGroupSessionTarget =
  | BotSessionTarget
  | ((bot: Bot, room: { groupId: string; threadId?: string }) => BotSessionTarget | undefined)

function resolveMemberSessionTarget(
  target: BotGroupSessionTarget | undefined,
  bot: Bot,
  room: { groupId: string; threadId?: string }
): BotSessionTarget | undefined {
  return typeof target === 'function' ? target(bot, room) : target
}

/** One background native session per bot; if any fails to start, the others close. */
export async function startBotGroupRoomMembers(
  groups: BotGroupRuntime,
  bots: readonly Bot[],
  input: {
    sessionTarget?: BotGroupSessionTarget
    hasExplicitSessionTarget: boolean
    projectConfig?: BotGroupProjectConfig
    siblingBots: readonly Bot[]
    roleOf?: (botId: string) => BotGroupRoleKind | undefined
    runtimeOverrideOf?: (botId: string) => BotGroupMember['runtimeOverride']
    room: { groupId: string; threadId?: string }
  }
): Promise<BotGroupMember[]> {
  const started = await Promise.allSettled(
    bots.map(async (bot) => {
      const roleKind = input.roleOf?.(bot.id)
      const runtimeOverride = input.runtimeOverrideOf?.(bot.id)
      const provisioned =
        !input.hasExplicitSessionTarget &&
        roleKind === 'coder' &&
        input.projectConfig?.isolationMode === 'role-worktree'
          ? await ensureCoderRoleWorktree(groups, {
              groupId: input.room.groupId,
              threadId: input.room.threadId,
              bot,
              siblingBots: input.siblingBots,
              projectConfig: input.projectConfig
            })
          : null
      const effectiveTarget =
        provisioned?.sessionTarget ??
        resolveMemberSessionTarget(input.sessionTarget, bot, input.room)
      return {
        botId: bot.id,
        sessionId: await startBotSession(groups.runtime, botForGroupMember(bot, runtimeOverride), {
          ...effectiveTarget,
          ...(effectiveTarget === undefined ? { useBotHome: true } : {}),
          sessionId: `bot-group-member-${randomUUID()}`,
          background: true
        }),
        ...(roleKind ? { roleKind } : {}),
        ...(provisioned
          ? {
              roleWorktreeWorkspaceId: provisioned.roleWorktreeWorkspaceId,
              roleBranch: provisioned.roleBranch
            }
          : {}),
        ...(runtimeOverride ? { runtimeOverride } : {})
      }
    })
  )
  const members = started.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  const failed = started.find((result) => result.status === 'rejected')
  if (failed) {
    await closeBotGroupSessions(groups, members)
    throw failed.reason
  }
  return members
}

export async function spawnRotatedMemberSlot(
  groups: BotGroupRuntime,
  args: {
    group: BotGroup
    threadId?: string
    member: BotGroupMember
    bot: Bot
    bots: readonly Bot[]
    mode: 'single_member' | 'phase'
    runtimeOverride: BotGroupRotateSessionInput['runtimeOverride']
    mainSessionTarget: BotSessionTarget | undefined
    roomMessages: readonly BotGroupMessage[]
    currentPhase: number
    handoffCardId: string
    latestSequence: number
    now: number
  }
): Promise<{ updatedMember: BotGroupMember; summary: BotGroupRotatedMemberSummary }> {
  const { member, bot } = args
  const previousRuntime = resolveBotGroupMemberEffectiveRuntime(member, bot)
  const nextOverride = resolveNextMemberRuntimeOverride(member, args.mode, args.runtimeOverride)
  const nextRuntime = resolveBotGroupMemberEffectiveRuntime({ runtimeOverride: nextOverride }, bot)
  const { memberTarget, roleWorktreeWorkspaceId, roleBranch } = await resolveRotatedMemberTarget(
    groups,
    {
      group: args.group,
      threadId: args.threadId,
      member,
      bot,
      bots: args.bots,
      mainSessionTarget: args.mainSessionTarget
    }
  )
  const nextSessionId = await startBotSession(
    groups.runtime,
    botForGroupMember(bot, nextOverride),
    {
      ...memberTarget,
      ...(memberTarget === undefined ? { useBotHome: true } : {}),
      sessionId: `bot-group-member-${randomUUID()}`,
      background: true
    }
  )
  const firstMemberSeq = args.roomMessages.find((msg) =>
    msg.turns.some((turn) => turn.sessionId === member.sessionId)
  )?.sequence
  const prevEndSeq = member.archivedSessions?.at(-1)?.toSequence
  const fromSequence =
    firstMemberSeq ??
    (prevEndSeq !== undefined ? prevEndSeq + 1 : (args.roomMessages[0]?.sequence ?? 0))
  const archivedEntry: BotGroupArchivedSession = {
    sessionId: member.sessionId,
    phase: args.currentPhase,
    agent: previousRuntime.activeAgent,
    ...(previousRuntime.activeModel ? { model: previousRuntime.activeModel } : {}),
    ...(member.roleWorktreeWorkspaceId
      ? { roleWorktreeWorkspaceId: member.roleWorktreeWorkspaceId }
      : {}),
    ...(member.roleBranch ? { roleBranch: member.roleBranch } : {}),
    archivedAt: args.now,
    handoffCardId: args.handoffCardId,
    fromSequence,
    toSequence: args.latestSequence
  }
  const updatedMember: BotGroupMember = {
    botId: member.botId,
    sessionId: nextSessionId,
    ...(member.roleKind ? { roleKind: member.roleKind } : {}),
    ...(roleWorktreeWorkspaceId ? { roleWorktreeWorkspaceId } : {}),
    ...(roleBranch ? { roleBranch } : {}),
    ...(nextOverride ? { runtimeOverride: nextOverride } : {}),
    currentHandoffCardId: args.handoffCardId,
    archivedSessions: [...(member.archivedSessions ?? []), archivedEntry]
  }
  return {
    updatedMember,
    summary: {
      botId: member.botId,
      botName: bot.name,
      previousSessionId: member.sessionId,
      nextSessionId,
      previousAgent: previousRuntime.activeAgent,
      nextAgent: nextRuntime.activeAgent,
      ...(previousRuntime.activeModel ? { previousModel: previousRuntime.activeModel } : {}),
      ...(nextRuntime.activeModel ? { nextModel: nextRuntime.activeModel } : {}),
      ...(roleWorktreeWorkspaceId ? { roleWorktreeWorkspaceId } : {}),
      ...(roleBranch ? { roleBranch } : {})
    }
  }
}

export async function recoverClosedSyncCoders(
  groups: BotGroupRuntime,
  args: {
    activeGroup: BotGroup
    activeRoomMembers: readonly BotGroupMember[]
    threadId?: string
    bots: readonly Bot[]
    syncCoderIds: ReadonlySet<string>
    spawnedByBotId: ReadonlyMap<string, { updatedMember: BotGroupMember }>
    spawnedFresh: readonly BotGroupMember[]
    mainSessionTarget: BotSessionTarget | undefined
    preCapturedFrozen?: ReadonlyMap<string, ReturnType<typeof indexBotGroupJournal>>
  }
): Promise<void> {
  const recoveredMembers: BotGroupMember[] = []
  let allRecovered = true
  for (const member of args.activeRoomMembers) {
    if (!args.syncCoderIds.has(member.botId)) {
      recoveredMembers.push(member)
      continue
    }
    const alreadySpawned = args.spawnedByBotId.get(member.botId)?.updatedMember
    if (alreadySpawned) {
      recoveredMembers.push({ ...member, sessionId: alreadySpawned.sessionId })
      continue
    }
    const bot = args.bots.find((entry) => entry.id === member.botId)
    if (!bot) {
      allRecovered = false
      break
    }
    const fallbackTarget = await resolveRotatedMemberTarget(groups, {
      group: args.activeGroup,
      threadId: args.threadId,
      member,
      bot,
      bots: args.bots,
      mainSessionTarget: args.mainSessionTarget
    }).catch(() => ({ memberTarget: args.mainSessionTarget }))
    const replacementId = await startBotSession(
      groups.runtime,
      botForGroupMember(bot, member.runtimeOverride),
      {
        ...fallbackTarget.memberTarget,
        ...(fallbackTarget.memberTarget === undefined ? { useBotHome: true } : {}),
        sessionId: `bot-group-member-${randomUUID()}`,
        background: true
      }
    ).catch(() => null)
    if (!replacementId) {
      allRecovered = false
      break
    }
    recoveredMembers.push({ ...member, sessionId: replacementId })
  }
  await (allRecovered
    ? retireBotGroupMembers(
        groups,
        {
          ...args.activeGroup,
          ...(args.threadId
            ? {
                threads: args.activeGroup.threads?.map((thread) =>
                  thread.id === args.threadId ? { ...thread, members: recoveredMembers } : thread
                )
              }
            : { members: recoveredMembers })
        },
        args.preCapturedFrozen
      ).catch(() => undefined)
    : closeBotGroupSessions(
        groups,
        args.spawnedFresh.filter((m) => args.syncCoderIds.has(m.botId))
      ))
}
