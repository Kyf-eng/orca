import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import {
  computeBotGroupMemberCapacity,
  resolveBotGroupCurrentPhase,
  resolveBotGroupMemberEffectiveRuntime,
  type BotGroup,
  type BotGroupCapacityQueryInput,
  type BotGroupCapacityQueryResult,
  type BotGroupMember,
  type BotGroupMemberRuntimeOverride,
  type BotGroupMessage,
  type BotGroupPrepareRotationInput,
  type BotGroupPrepareRotationResult,
  type BotGroupRotationTargetMember
} from '../../shared/bots/bot-group'
import { completedGroupReplies } from './bot-group-completed-replies'
import { inspectWorktreeDivergence } from './bot-group-git-exec'
import { buildBotGroupHandoffMarkdown } from './bot-group-handoff-card-builder'
import { requireGroupBots } from './bot-group-membership'
import {
  findLocalGitRepoForProjectConfig,
  resolveConfiguredBaseBranch,
  resolveEffectiveRepoBaseBranch,
  resolveRoleWorktreeInfo
} from './bot-group-role-worktrees'
import type { BotGroupRuntime } from './bot-group-runtime'
import { readBotGroupMemberSessionDiagnostics } from './bot-group-session-diagnostics'

export function resolveNextMemberRuntimeOverride(
  member: BotGroupMember,
  mode: 'single_member' | 'phase',
  overrideInput: BotGroupMemberRuntimeOverride | null | undefined
): BotGroupMemberRuntimeOverride | undefined {
  if (mode !== 'single_member' || overrideInput === undefined) {
    return member.runtimeOverride
  }
  if (overrideInput === null) {
    return undefined
  }
  return {
    agent: overrideInput.agent,
    ...(overrideInput.model ? { model: overrideInput.model } : {})
  }
}

export async function inspectBotGroupRotationTargets(
  groups: BotGroupRuntime,
  room: BotGroup,
  mode: 'single_member' | 'phase',
  botId: string | undefined,
  overrideInput: BotGroupMemberRuntimeOverride | null | undefined,
  roomMessages: readonly BotGroupMessage[]
): Promise<BotGroupRotationTargetMember[]> {
  if (room.members.length === 0) {
    throw new BotFailureError('groupEmptyBeforeSend')
  }
  const bots = requireGroupBots(
    groups,
    room.members.map((member) => member.botId)
  )
  const selected =
    mode === 'phase' ? room.members : room.members.filter((member) => member.botId === botId)
  if (selected.length === 0) {
    throw new BotFailureError('groupBotGone')
  }
  const roleWorktreeRepo = findLocalGitRepoForProjectConfig(groups.runtime, room.projectConfig)
  const effectiveBaseBranch = roleWorktreeRepo
    ? await resolveEffectiveRepoBaseBranch(
        roleWorktreeRepo.path,
        roleWorktreeRepo,
        room.projectConfig
      )
    : resolveConfiguredBaseBranch(room.projectConfig)
  return Promise.all(
    selected.map(async (member) => {
      const bot = bots.find((entry) => entry.id === member.botId)
      if (!bot) {
        throw new BotFailureError('groupBotGone')
      }
      const diagnostics = await readBotGroupMemberSessionDiagnostics(
        groups,
        room,
        member,
        roomMessages
      )
      const capacity = computeBotGroupMemberCapacity({
        member,
        bot,
        journalItems: diagnostics.journalItems,
        submissions: diagnostics.submissions,
        roomMessages,
        isRunning: diagnostics.isRunning
      })
      const previousRuntime = resolveBotGroupMemberEffectiveRuntime(member, bot)
      const nextOverride = resolveNextMemberRuntimeOverride(member, mode, overrideInput)
      const nextRuntime = resolveBotGroupMemberEffectiveRuntime(
        { runtimeOverride: nextOverride },
        bot
      )
      const roleInfo =
        room.projectConfig?.isolationMode === 'role-worktree' && member.roleKind === 'coder'
          ? resolveRoleWorktreeInfo(member)
          : null
      const divergence = roleInfo
        ? await inspectWorktreeDivergence({
            worktreePath: roleInfo.worktreePath,
            baseBranch: effectiveBaseBranch
          })
        : null
      return {
        botId: member.botId,
        botName: bot.name,
        sessionId: member.sessionId,
        ...(member.roleKind ? { roleKind: member.roleKind } : {}),
        ...(member.roleBranch ? { roleBranch: member.roleBranch } : {}),
        ...(member.roleWorktreeWorkspaceId
          ? { roleWorktreeWorkspaceId: member.roleWorktreeWorkspaceId }
          : {}),
        ...(divergence?.exists
          ? {
              unmergedCommitCount: divergence.aheadCount,
              dirtyFileCount: divergence.dirtyFileCount
            }
          : {}),
        previousAgent: previousRuntime.activeAgent,
        nextAgent: nextRuntime.activeAgent,
        ...(previousRuntime.activeModel ? { previousModel: previousRuntime.activeModel } : {}),
        ...(nextRuntime.activeModel ? { nextModel: nextRuntime.activeModel } : {}),
        inFlight: diagnostics.isRunning,
        capacity
      }
    })
  )
}

export async function queryBotGroupCapacity(
  groups: BotGroupRuntime,
  input: BotGroupCapacityQueryInput
): Promise<BotGroupCapacityQueryResult> {
  const room = groups.store.room(input.groupId, input.threadId)
  const bots = requireGroupBots(
    groups,
    room.members.map((member) => member.botId)
  )
  const roomMessages = groups.store.roomMessages(
    input.groupId,
    input.threadId,
    Number.MAX_SAFE_INTEGER
  )
  const members = await Promise.all(
    room.members.map(async (member) => {
      const bot = bots.find((entry) => entry.id === member.botId) ?? null
      const diagnostics = await readBotGroupMemberSessionDiagnostics(
        groups,
        room,
        member,
        roomMessages
      )
      return computeBotGroupMemberCapacity({
        member,
        bot,
        journalItems: diagnostics.journalItems,
        submissions: diagnostics.submissions,
        roomMessages,
        isRunning: diagnostics.isRunning
      })
    })
  )
  return {
    groupId: input.groupId,
    ...(input.threadId ? { threadId: input.threadId } : {}),
    currentPhase: resolveBotGroupCurrentPhase(room),
    members
  }
}

export async function prepareBotGroupRotation(
  groups: BotGroupRuntime,
  input: BotGroupPrepareRotationInput
): Promise<BotGroupPrepareRotationResult> {
  const room = groups.store.room(input.groupId, input.threadId)
  const bots = requireGroupBots(
    groups,
    room.members.map((member) => member.botId)
  )
  const roomMessages = groups.store.roomMessages(
    input.groupId,
    input.threadId,
    Number.MAX_SAFE_INTEGER
  )
  const targetMembers = await inspectBotGroupRotationTargets(
    groups,
    room,
    input.mode,
    input.botId,
    input.runtimeOverride,
    roomMessages
  )
  const currentPhase = resolveBotGroupCurrentPhase(room)
  const nextPhase = input.mode === 'phase' ? currentPhase + 1 : currentPhase
  const completedReplies = await completedGroupReplies(groups, roomMessages.slice(-40))
  const previousCard = await groups
    .metaStore()
    .latestHandoffCard(
      input.groupId,
      input.threadId,
      input.mode === 'single_member' ? input.botId : undefined
    )
  const targetMember =
    input.mode === 'single_member'
      ? room.members.find((member) => member.botId === input.botId)
      : undefined
  const handoffMarkdown = await buildBotGroupHandoffMarkdown({
    runtime: groups.runtime,
    group: room,
    mode: input.mode,
    targetMember,
    bots,
    messages: roomMessages,
    completedReplies,
    previousCard,
    nextAgent: targetMembers[0]?.nextAgent,
    nextModel: targetMembers[0]?.nextModel
  })
  return {
    currentPhase,
    nextPhase,
    handoffMarkdown,
    inFlightBotIds: targetMembers.filter((entry) => entry.inFlight).map((entry) => entry.botId),
    targetMembers
  }
}
