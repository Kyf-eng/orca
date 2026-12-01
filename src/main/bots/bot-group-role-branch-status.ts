import {
  botGroupRoom,
  resolveBotGroupMergePolicy,
  type BotGroup,
  type BotGroupMember,
  type BotGroupRequestReviewInput,
  type BotGroupRequestReviewResult,
  type BotGroupRoleBranchesQueryInput,
  type BotGroupRoleBranchesQueryResult,
  type BotGroupRoleBranchRecord,
  type BotGroupRoleBranchState,
  type BotGroupRoleBranchStatus
} from '../../shared/bots/bot-group'
import { normalizeBotWorkingDirectory } from './bot-chat-session'
import { inspectWorktreeDivergence, withRepoGitLock } from './bot-group-git-exec'
import { requireGroupBots } from './bot-group-membership'
import { buildReviewRequestPrompt, dispatchGroupPipelineTurn } from './bot-group-pipeline-dispatch'
import {
  findLocalGitRepoForProjectConfig,
  resolveConfiguredBaseBranch,
  resolveEffectiveRepoBaseBranch,
  resolveRoleWorktreeInfo
} from './bot-group-role-worktrees'
import type { BotGroupRuntime } from './bot-group-runtime'

export { buildReviewRequestPrompt, dispatchGroupPipelineTurn }

async function resolveGroupBaseBranch(groups: BotGroupRuntime, group: BotGroup): Promise<string> {
  const repo = findLocalGitRepoForProjectConfig(groups.runtime, group.projectConfig)
  if (!repo) {
    return resolveConfiguredBaseBranch(group.projectConfig)
  }
  return resolveEffectiveRepoBaseBranch(repo.path, repo, group.projectConfig)
}

export async function inspectCoderRoleBranchStatus(
  groups: BotGroupRuntime,
  args: {
    group: BotGroup
    threadId?: string
    member: BotGroupMember
    botName: string
    baseBranch?: string
  }
): Promise<{
  record: BotGroupRoleBranchRecord
  status: BotGroupRoleBranchStatus
  diffStatFull?: string
} | null> {
  const info = resolveRoleWorktreeInfo(args.member)
  if (!info || !args.member.roleWorktreeWorkspaceId) {
    return null
  }
  const baseBranch = args.baseBranch ?? (await resolveGroupBaseBranch(groups, args.group))
  const roleBranch = info.roleBranch ?? `orca/coder/${args.member.botId}`
  const [stored, div] = await Promise.all([
    groups.metaStore().getRoleBranchRecord(args.group.id, args.threadId, args.member.botId),
    inspectWorktreeDivergence({ worktreePath: info.worktreePath, baseBranch })
  ])

  const sameHead = Boolean(stored?.headSha && stored.headSha === div.headSha)
  let state: BotGroupRoleBranchState
  if (div.aheadCount === 0) {
    state =
      stored?.state === 'merged' && stored.lastMergedCommitSha && div.dirtyFileCount === 0
        ? 'merged'
        : 'clean'
  } else if (
    sameHead &&
    stored &&
    (stored.state === 'review_pending' ||
      stored.state === 'approved' ||
      stored.state === 'changes_requested' ||
      stored.state === 'conflict')
  ) {
    state = stored.state
  } else {
    state = 'ahead'
  }

  const record: BotGroupRoleBranchRecord = {
    groupId: args.group.id,
    ...(args.threadId ? { threadId: args.threadId } : {}),
    botId: args.member.botId,
    botName: args.botName,
    roleBranch,
    roleWorktreeWorkspaceId: args.member.roleWorktreeWorkspaceId,
    worktreeId: info.worktreeId,
    baseBranch,
    ...(div.headSha ? { headSha: div.headSha } : {}),
    ...(div.baseSha ? { baseSha: div.baseSha } : {}),
    aheadCount: div.aheadCount,
    behindCount: div.behindCount,
    dirtyFileCount: div.dirtyFileCount,
    ...(div.changedFilesCount !== undefined ? { changedFilesCount: div.changedFilesCount } : {}),
    ...(div.diffStatSummary ? { diffStatSummary: div.diffStatSummary } : {}),
    ...(div.commitSummaries.length > 0 ? { commitSummaries: div.commitSummaries } : {}),
    state,
    ...(sameHead && stored?.reviewerBotId ? { reviewerBotId: stored.reviewerBotId } : {}),
    ...(sameHead && stored?.reviewerBotName ? { reviewerBotName: stored.reviewerBotName } : {}),
    ...(sameHead && stored?.reviewTurnId ? { reviewTurnId: stored.reviewTurnId } : {}),
    ...(sameHead && stored?.reviewSummary ? { reviewSummary: stored.reviewSummary } : {}),
    ...(sameHead && stored?.reviewDispatchedHeadSha
      ? { reviewDispatchedHeadSha: stored.reviewDispatchedHeadSha }
      : {}),
    ...(sameHead && stored?.reviewedHeadSha ? { reviewedHeadSha: stored.reviewedHeadSha } : {}),
    ...(sameHead && state === 'conflict' && stored?.conflictFiles?.length
      ? { conflictFiles: stored.conflictFiles }
      : {}),
    ...(sameHead && stored?.verifyExitCode !== undefined
      ? { verifyExitCode: stored.verifyExitCode }
      : {}),
    ...(sameHead && stored?.verifyOutputSummary
      ? { verifyOutputSummary: stored.verifyOutputSummary }
      : {}),
    ...(stored?.lastMergedCommitSha ? { lastMergedCommitSha: stored.lastMergedCommitSha } : {}),
    updatedAt: stored?.updatedAt ?? Date.now()
  }

  return {
    record,
    status: { ...record, worktreePath: info.worktreePath },
    ...(div.diffStatFull ? { diffStatFull: div.diffStatFull } : {})
  }
}

export async function refreshCoderRoleBranchStatus(
  groups: BotGroupRuntime,
  args: {
    group: BotGroup
    threadId?: string
    member: BotGroupMember
    botName: string
    baseBranch?: string
  }
): Promise<{
  record: BotGroupRoleBranchRecord
  status: BotGroupRoleBranchStatus
  diffStatFull?: string
} | null> {
  const inspected = await inspectCoderRoleBranchStatus(groups, args)
  if (!inspected) {
    return null
  }
  const saved = await groups.metaStore().saveRoleBranchRecord({
    ...inspected.record,
    updatedAt: Date.now()
  })
  return {
    record: saved,
    status: { ...saved, worktreePath: inspected.status.worktreePath },
    ...(inspected.diffStatFull ? { diffStatFull: inspected.diffStatFull } : {})
  }
}

export async function queryBotGroupRoleBranches(
  groups: BotGroupRuntime,
  input: BotGroupRoleBranchesQueryInput
): Promise<BotGroupRoleBranchesQueryResult> {
  const group = groups.store.get(input.groupId)
  const room = botGroupRoom(group, input.threadId)
  const mergePolicy = resolveBotGroupMergePolicy(group.projectConfig)
  const verifyCommand = group.projectConfig?.verifyCommand
  const hasReviewer = room.members.some((member) => member.roleKind === 'reviewer')
  if (group.projectConfig?.isolationMode !== 'role-worktree') {
    return {
      groupId: group.id,
      ...(input.threadId ? { threadId: input.threadId } : {}),
      ...(group.projectConfig?.baseBranch ? { baseBranch: group.projectConfig.baseBranch } : {}),
      mergePolicy,
      ...(verifyCommand ? { verifyCommand } : {}),
      hasReviewer,
      branches: []
    }
  }
  const baseBranch = await resolveGroupBaseBranch(groups, group)
  const bots = groups.runtime.bots.list()
  const coders = room.members.filter(
    (m) => m.roleKind === 'coder' && Boolean(m.roleWorktreeWorkspaceId)
  )
  const inspected = await Promise.all(
    coders.map((member) => {
      const botName = bots.find((b) => b.id === member.botId)?.name ?? member.botId
      return inspectCoderRoleBranchStatus(groups, {
        group,
        threadId: input.threadId,
        member,
        botName,
        baseBranch
      })
    })
  )
  return {
    groupId: group.id,
    ...(input.threadId ? { threadId: input.threadId } : {}),
    baseBranch,
    mergePolicy,
    ...(verifyCommand ? { verifyCommand } : {}),
    hasReviewer,
    branches: inspected.flatMap((entry) => (entry ? [entry.status] : []))
  }
}

export async function requestBotGroupRoleBranchReview(
  groups: BotGroupRuntime,
  input: BotGroupRequestReviewInput
): Promise<BotGroupRequestReviewResult> {
  const initialGroup = groups.store.get(input.groupId)
  const repo = findLocalGitRepoForProjectConfig(groups.runtime, initialGroup.projectConfig)
  if (!repo) {
    throw new Error('Group is not bound to a local Git repository in role-worktree mode.')
  }
  const repoPath = normalizeBotWorkingDirectory(repo.path)
  const prepared = await withRepoGitLock(repo.id, async () => {
    const group = groups.store.get(input.groupId)
    const room = botGroupRoom(group, input.threadId)
    const bots = requireGroupBots(
      groups,
      room.members.map((m) => m.botId)
    )
    const coder = room.members.find((m) => m.botId === input.coderBotId && m.roleKind === 'coder')
    if (!coder) {
      throw new Error(`Coder member '${input.coderBotId}' was not found in this group room.`)
    }
    const reviewer = room.members.find((m) => m.roleKind === 'reviewer')
    if (!reviewer) {
      throw new Error('This group has no reviewer member. Add a reviewer or merge directly.')
    }
    const coderBot = bots.find((b) => b.id === coder.botId)!
    const reviewerBot = bots.find((b) => b.id === reviewer.botId)!
    const baseBranch = await resolveEffectiveRepoBaseBranch(repoPath, repo, group.projectConfig)
    const refreshed = await refreshCoderRoleBranchStatus(groups, {
      group,
      threadId: input.threadId,
      member: coder,
      botName: coderBot.name,
      baseBranch
    })
    if (!refreshed || refreshed.status.aheadCount === 0) {
      throw new Error(
        `Role branch '${coder.roleBranch ?? coder.botId}' has no unmerged commits ahead of '${baseBranch}'.`
      )
    }
    const savedRecord = await groups.metaStore().saveRoleBranchRecord({
      ...refreshed.record,
      state: 'review_pending',
      reviewerBotId: reviewer.botId,
      reviewerBotName: reviewerBot.name,
      ...(refreshed.record.headSha ? { reviewDispatchedHeadSha: refreshed.record.headSha } : {}),
      updatedAt: Date.now()
    })
    return {
      groupId: group.id,
      coder,
      coderBot,
      reviewer,
      reviewerBot,
      savedRecord,
      worktreePath: refreshed.status.worktreePath,
      diffStat: refreshed.diffStatFull ?? savedRecord.diffStatSummary
    }
  })

  const prompt = buildReviewRequestPrompt({
    reviewerBotName: prepared.reviewerBot.name,
    coderBotName: prepared.coderBot.name,
    roleBranch: prepared.savedRecord.roleBranch,
    baseBranch: prepared.savedRecord.baseBranch,
    aheadCount: prepared.savedRecord.aheadCount,
    commitSummaries: prepared.savedRecord.commitSummaries ?? [],
    diffStat: prepared.diffStat,
    note: input.note
  })
  const message = await dispatchGroupPipelineTurn(groups, {
    groupId: prepared.groupId,
    threadId: input.threadId,
    targetBotId: prepared.reviewer.botId,
    speaker: { id: prepared.coder.botId, name: prepared.coderBot.name },
    requester: { id: prepared.coder.botId, name: prepared.coderBot.name },
    text: prompt
  })
  return {
    branch: { ...prepared.savedRecord, worktreePath: prepared.worktreePath },
    ...(message ? { dispatchedToReviewerBotId: prepared.reviewer.botId, message } : {})
  }
}
