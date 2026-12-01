import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import type {
  BotGroup,
  BotGroupHandoffCard,
  BotGroupMember,
  BotGroupMessage,
  BotGroupRotatedMemberSummary,
  BotGroupRotationMode
} from '../../shared/bots/bot-group'
import { normalizeBotWorkingDirectory, type BotSessionTarget } from './bot-chat-session'
import { inspectWorktreeDivergence, runBotGroupGit, withRepoGitLock } from './bot-group-git-exec'
import { refreshCoderRoleBranchStatus } from './bot-group-role-branch-status'
import {
  ensureCoderRoleWorktree,
  findLocalGitRepoForProjectConfig,
  resolveEffectiveRepoBaseBranch,
  resolveRoleWorktreeInfo
} from './bot-group-role-worktrees'
import type { BotGroupRuntime } from './bot-group-runtime'

export async function resolveRotatedMemberTarget(
  groups: BotGroupRuntime,
  args: {
    group: BotGroup
    threadId?: string
    member: BotGroupMember
    bot: Bot
    bots: readonly Bot[]
    mainSessionTarget: BotSessionTarget | undefined
  }
): Promise<{
  memberTarget: BotSessionTarget | undefined
  roleWorktreeWorkspaceId?: string
  roleBranch?: string
}> {
  const { group, member, bot, bots, mainSessionTarget } = args
  if (member.roleKind !== 'coder' || group.projectConfig?.isolationMode !== 'role-worktree') {
    return { memberTarget: mainSessionTarget }
  }
  const existingRole = resolveRoleWorktreeInfo(member)
  if (existingRole && member.roleWorktreeWorkspaceId) {
    return {
      memberTarget: {
        worktree: `id:${member.roleWorktreeWorkspaceId}`,
        workingDirectory: normalizeBotWorkingDirectory(existingRole.worktreePath)
      },
      roleWorktreeWorkspaceId: member.roleWorktreeWorkspaceId,
      ...(member.roleBranch ? { roleBranch: member.roleBranch } : {})
    }
  }
  const ensured = await ensureCoderRoleWorktree(groups, {
    groupId: group.id,
    threadId: args.threadId,
    bot,
    siblingBots: bots,
    projectConfig: group.projectConfig
  })
  if (!ensured) {
    return { memberTarget: mainSessionTarget }
  }
  return {
    memberTarget: ensured.sessionTarget,
    roleWorktreeWorkspaceId: ensured.roleWorktreeWorkspaceId,
    roleBranch: ensured.roleBranch
  }
}

export async function findPhaseSyncEligibleCoders(
  groups: BotGroupRuntime,
  group: BotGroup,
  members: readonly BotGroupMember[]
): Promise<BotGroupMember[]> {
  const repo = findLocalGitRepoForProjectConfig(groups.runtime, group.projectConfig)
  if (!repo) {
    return []
  }
  const baseBranch = await resolveEffectiveRepoBaseBranch(repo.path, repo, group.projectConfig)
  const eligible: BotGroupMember[] = []
  for (const member of members) {
    if (member.roleKind !== 'coder') {
      continue
    }
    const info = resolveRoleWorktreeInfo(member)
    if (!info) {
      continue
    }
    const div = await inspectWorktreeDivergence({ worktreePath: info.worktreePath, baseBranch })
    if (div.exists && div.dirtyFileCount === 0 && div.aheadCount === 0 && div.behindCount > 0) {
      eligible.push(member)
    }
  }
  return eligible
}

export async function syncRotatedCoderWorktreesAfterClose(
  groups: BotGroupRuntime,
  group: BotGroup,
  threadId: string | undefined,
  codersToSync: readonly BotGroupMember[],
  bots: readonly { id: string; name: string }[]
): Promise<void> {
  if (codersToSync.length === 0) {
    return
  }
  const repo = findLocalGitRepoForProjectConfig(groups.runtime, group.projectConfig)
  if (!repo) {
    return
  }
  await withRepoGitLock(repo.id, async () => {
    const baseBranch = await resolveEffectiveRepoBaseBranch(repo.path, repo, group.projectConfig)
    for (const member of codersToSync) {
      if (member.roleKind !== 'coder') {
        continue
      }
      const info = resolveRoleWorktreeInfo(member)
      if (!info) {
        continue
      }
      const div = await inspectWorktreeDivergence({ worktreePath: info.worktreePath, baseBranch })
      if (!div.exists) {
        continue
      }
      if (div.dirtyFileCount === 0 && div.aheadCount === 0 && div.behindCount > 0) {
        await runBotGroupGit(info.worktreePath, ['merge', '--ff-only', baseBranch], 15_000)
      }
      const botName = bots.find((b) => b.id === member.botId)?.name ?? member.botId
      await refreshCoderRoleBranchStatus(groups, { group, threadId, member, botName, baseBranch })
    }
  })
}

export function appendBotGroupRotationDivider(
  groups: BotGroupRuntime,
  args: {
    committedGroup: BotGroup
    threadId?: string
    mode: BotGroupRotationMode
    nextPhase: number
    handoffCard: BotGroupHandoffCard
    rotatedSummaries: BotGroupRotatedMemberSummary[]
    now: number
  }
): BotGroupMessage {
  const single = args.rotatedSummaries[0]!
  const dividerText =
    args.mode === 'phase'
      ? `Phase #${args.nextPhase} started · All members moved to fresh sessions`
      : single.previousAgent !== single.nextAgent
        ? `@${single.botName} moved to a fresh session (${single.previousAgent} → ${single.nextAgent})`
        : `@${single.botName} moved to a fresh session (${single.nextAgent})`
  const dividerAuthor =
    args.mode === 'phase'
      ? {
          kind: 'bot' as const,
          id: single?.botId ?? args.committedGroup.id,
          name: `Phase #${args.nextPhase}`
        }
      : { kind: 'bot' as const, id: single.botId, name: single.botName }
  const dividerMessage = groups.store.append({
    id: randomUUID(),
    groupId: args.committedGroup.id,
    ...(args.threadId ? { threadId: args.threadId } : {}),
    author: dividerAuthor,
    text: dividerText,
    createdAt: args.now,
    turns: [],
    rotation:
      args.mode === 'phase'
        ? {
            kind: 'phase_started',
            phase: args.nextPhase,
            handoffCardId: args.handoffCard.id,
            handoffMarkdown: args.handoffCard.markdown,
            rotatedMembers: args.rotatedSummaries
          }
        : {
            kind: 'session_rotated',
            botId: single.botId,
            botName: single.botName,
            phase: args.nextPhase,
            handoffCardId: args.handoffCard.id,
            handoffMarkdown: args.handoffCard.markdown,
            previousSessionId: single.previousSessionId,
            nextSessionId: single.nextSessionId,
            previousAgent: single.previousAgent,
            nextAgent: single.nextAgent,
            ...(single.previousModel ? { previousModel: single.previousModel } : {}),
            ...(single.nextModel ? { nextModel: single.nextModel } : {}),
            ...(single.roleWorktreeWorkspaceId
              ? { roleWorktreeWorkspaceId: single.roleWorktreeWorkspaceId }
              : {}),
            ...(single.roleBranch ? { roleBranch: single.roleBranch } : {})
          }
  })
  if (!args.threadId) {
    groups.store.setLatest(
      args.committedGroup.id,
      { authorName: dividerAuthor.name, text: dividerText, at: args.now },
      { post: dividerMessage.sequence }
    )
  }
  groups.changed(args.committedGroup.id)
  return dividerMessage
}
