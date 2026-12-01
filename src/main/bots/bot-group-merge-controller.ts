import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import {
  botGroupRoom,
  type BotGroup,
  type BotGroupMember,
  type BotGroupMergeRoleBranchInput,
  type BotGroupMergeRoleBranchResult
} from '../../shared/bots/bot-group'
import { runWorktreeChangeInvalidators } from '../ipc/worktrees/listing/worktree-change-invalidators'
import { normalizeBotWorkingDirectory } from './bot-chat-session'
import {
  assertMainCheckoutCleanOnBaseBranch,
  extractMergeConflictFiles,
  inspectWorktreeDivergence,
  runBotGroupGit,
  withRepoGitLock
} from './bot-group-git-exec'
import { requireGroupBots } from './bot-group-membership'
import {
  recordBranchMergedTimelineEvent,
  recordMergeConflictAndBounceBack
} from './bot-group-merge-timeline'
import {
  queryBotGroupRoleBranches,
  refreshCoderRoleBranchStatus,
  requestBotGroupRoleBranchReview
} from './bot-group-role-branch-status'
import {
  findLocalGitRepoForProjectConfig,
  resolveEffectiveRepoBaseBranch,
  resolveRoleWorktreeInfo
} from './bot-group-role-worktrees'
import type { BotGroupRuntime } from './bot-group-runtime'
import { readBotGroupMemberSessionDiagnostics } from './bot-group-session-diagnostics'

export { queryBotGroupRoleBranches, requestBotGroupRoleBranchReview }

async function syncIdleSiblingCoderWorktrees(
  groups: BotGroupRuntime,
  args: {
    group: BotGroup
    room: BotGroup
    threadId?: string
    mergedCoderBotId: string
    baseBranch: string
    bots: readonly { id: string; name: string }[]
  }
): Promise<string[]> {
  const roomMessages = groups.store.roomMessages(args.group.id, args.threadId, 40)
  const syncedBotIds: string[] = []
  for (const sibling of args.room.members) {
    if (sibling.botId === args.mergedCoderBotId || sibling.roleKind !== 'coder') {
      continue
    }
    const siblingInfo = resolveRoleWorktreeInfo(sibling)
    if (!siblingInfo) {
      continue
    }
    const diag = await readBotGroupMemberSessionDiagnostics(
      groups,
      args.room,
      sibling,
      roomMessages
    )
    if (diag.isRunning) {
      continue
    }
    const sibDiv = await inspectWorktreeDivergence({
      worktreePath: siblingInfo.worktreePath,
      baseBranch: args.baseBranch
    })
    if (
      !sibDiv.exists ||
      sibDiv.dirtyFileCount > 0 ||
      sibDiv.aheadCount > 0 ||
      sibDiv.behindCount === 0
    ) {
      continue
    }
    const ff = await runBotGroupGit(
      siblingInfo.worktreePath,
      ['merge', '--ff-only', args.baseBranch],
      15_000
    )
    if (ff.ok) {
      syncedBotIds.push(sibling.botId)
      const sibBotName = args.bots.find((b) => b.id === sibling.botId)?.name ?? sibling.botId
      await refreshCoderRoleBranchStatus(groups, {
        group: args.group,
        threadId: args.threadId,
        member: sibling,
        botName: sibBotName,
        baseBranch: args.baseBranch
      })
    }
  }
  return syncedBotIds
}

async function fastForwardMergedCoderIfIdle(
  groups: BotGroupRuntime,
  room: BotGroup,
  coder: BotGroupMember,
  worktreePath: string,
  baseBranch: string,
  threadId?: string
): Promise<void> {
  const roomMessages = groups.store.roomMessages(room.id, threadId, 40)
  if ((await readBotGroupMemberSessionDiagnostics(groups, room, coder, roomMessages)).isRunning) {
    return
  }
  const ownDiv = await inspectWorktreeDivergence({ worktreePath, baseBranch })
  if (ownDiv.exists && ownDiv.dirtyFileCount === 0 && ownDiv.aheadCount === 0) {
    await runBotGroupGit(worktreePath, ['merge', '--ff-only', baseBranch], 15_000)
  }
}

export async function mergeBotGroupRoleBranch(
  groups: BotGroupRuntime,
  input: BotGroupMergeRoleBranchInput,
  options: { autoMerged?: boolean } = {}
): Promise<BotGroupMergeRoleBranchResult> {
  const initialGroup = groups.store.get(input.groupId)
  if (input.revision !== undefined && initialGroup.revision !== input.revision) {
    throw new BotFailureError('groupChanged')
  }
  const initialRepo = findLocalGitRepoForProjectConfig(groups.runtime, initialGroup.projectConfig)
  if (!initialRepo) {
    throw new Error('Group is not bound to a local Git repository in role-worktree mode.')
  }

  const execution = await withRepoGitLock(initialRepo.id, async () => {
    const currentGroup = groups.store.get(input.groupId)
    if (input.revision !== undefined && currentGroup.revision !== input.revision) {
      throw new BotFailureError('groupChanged')
    }
    const repo = findLocalGitRepoForProjectConfig(groups.runtime, currentGroup.projectConfig)
    if (!repo || repo.id !== initialRepo.id) {
      throw new Error('Group is not bound to a local Git repository in role-worktree mode.')
    }
    const repoPath = normalizeBotWorkingDirectory(repo.path)
    const room = botGroupRoom(currentGroup, input.threadId)
    const bots = requireGroupBots(
      groups,
      room.members.map((m) => m.botId)
    )
    const coder = room.members.find((m) => m.botId === input.coderBotId && m.roleKind === 'coder')
    const coderInfo = coder ? resolveRoleWorktreeInfo(coder) : null
    if (!coder || !coderInfo) {
      throw new Error(`Coder role worktree for '${input.coderBotId}' was not found.`)
    }
    const coderBot = bots.find((b) => b.id === coder.botId)!
    const baseBranch = await resolveEffectiveRepoBaseBranch(
      repoPath,
      repo,
      currentGroup.projectConfig
    )
    const refreshed = await refreshCoderRoleBranchStatus(groups, {
      group: currentGroup,
      threadId: input.threadId,
      member: coder,
      botName: coderBot.name,
      baseBranch
    })
    if (!refreshed || refreshed.status.aheadCount === 0) {
      throw new Error(
        `Branch '${coder.roleBranch}' has no commits ahead of '${baseBranch}' to merge.`
      )
    }
    const roleBranch = refreshed.record.roleBranch
    const preMergeAhead = refreshed.status.aheadCount
    await assertMainCheckoutCleanOnBaseBranch(repoPath, baseBranch)

    const mergeRes = await runBotGroupGit(repoPath, [
      'merge',
      '--no-ff',
      '-m',
      `Merge ${roleBranch} into ${baseBranch}`,
      roleBranch
    ])

    if (!mergeRes.ok) {
      const conflictFiles = await extractMergeConflictFiles(
        repoPath,
        mergeRes.stdout,
        mergeRes.stderr
      )
      await runBotGroupGit(repoPath, ['merge', '--abort'], 15_000)
      const statusAfterAbort = await runBotGroupGit(repoPath, ['status', '--porcelain'], 10_000)
      const mainCheckoutClean = statusAfterAbort.ok && statusAfterAbort.stdout.trim() === ''
      if (conflictFiles.length === 0) {
        const detail = (mergeRes.stderr || mergeRes.stdout).trim()
        throw new Error(
          `Failed to merge '${roleBranch}' into '${baseBranch}'${detail ? `: ${detail}` : '.'}`
        )
      }
      const conflictRecord = await groups.metaStore().saveRoleBranchRecord({
        ...refreshed.record,
        state: 'conflict',
        conflictFiles,
        updatedAt: Date.now()
      })
      return {
        outcome: 'conflict' as const,
        coderBotId: coder.botId,
        coderBotName: coderBot.name,
        baseBranch,
        verifyCommand: currentGroup.projectConfig?.verifyCommand,
        roleBranch,
        conflictFiles,
        mainCheckoutClean,
        record: conflictRecord,
        worktreePath: coderInfo.worktreePath
      }
    }

    const headRes = await runBotGroupGit(repoPath, ['rev-parse', '--verify', 'HEAD'], 10_000)
    const mergedCommitSha = headRes.stdout.trim()
    await fastForwardMergedCoderIfIdle(
      groups,
      room,
      coder,
      coderInfo.worktreePath,
      baseBranch,
      input.threadId
    )
    const syncedBotIds = await syncIdleSiblingCoderWorktrees(groups, {
      group: currentGroup,
      room,
      threadId: input.threadId,
      mergedCoderBotId: coder.botId,
      baseBranch,
      bots
    })
    runWorktreeChangeInvalidators(repo.id)
    const postDiv = await inspectWorktreeDivergence({
      worktreePath: coderInfo.worktreePath,
      baseBranch
    })
    const mergedRecord = await groups.metaStore().saveRoleBranchRecord({
      ...refreshed.record,
      ...(postDiv.headSha ? { headSha: postDiv.headSha } : {}),
      ...(postDiv.baseSha ? { baseSha: postDiv.baseSha } : {}),
      aheadCount: postDiv.aheadCount,
      behindCount: postDiv.behindCount,
      dirtyFileCount: postDiv.dirtyFileCount,
      conflictFiles: undefined,
      state: 'merged',
      lastMergedCommitSha: mergedCommitSha,
      updatedAt: Date.now()
    })

    return {
      outcome: 'merged' as const,
      coderBotId: coder.botId,
      coderBotName: coderBot.name,
      baseBranch,
      verifyCommand: currentGroup.projectConfig?.verifyCommand,
      roleBranch,
      preMergeAhead,
      mergedCommitSha,
      syncedBotIds,
      record: mergedRecord,
      worktreePath: coderInfo.worktreePath
    }
  })

  const message =
    execution.outcome === 'conflict'
      ? await recordMergeConflictAndBounceBack(groups, {
          groupId: input.groupId,
          threadId: input.threadId,
          coderBotId: execution.coderBotId,
          coderBotName: execution.coderBotName,
          roleBranch: execution.roleBranch,
          baseBranch: execution.baseBranch,
          conflictFiles: execution.conflictFiles,
          mainCheckoutClean: execution.mainCheckoutClean
        })
      : await recordBranchMergedTimelineEvent(groups, {
          groupId: input.groupId,
          threadId: input.threadId,
          coderBotId: execution.coderBotId,
          coderBotName: execution.coderBotName,
          roleBranch: execution.roleBranch,
          baseBranch: execution.baseBranch,
          mergedCommitSha: execution.mergedCommitSha,
          aheadCount: execution.preMergeAhead,
          syncedBotIds: execution.syncedBotIds,
          autoMerged: options.autoMerged,
          verifyCommand: execution.verifyCommand,
          record: execution.record
        })
  return {
    outcome: execution.outcome,
    group: groups.store.get(input.groupId),
    branch: { ...execution.record, worktreePath: execution.worktreePath },
    ...(execution.outcome === 'merged' ? { mergedCommitSha: execution.mergedCommitSha } : {}),
    syncedBotIds: execution.outcome === 'merged' ? execution.syncedBotIds : [],
    conflictFiles: execution.outcome === 'conflict' ? execution.conflictFiles : [],
    message
  }
}
