import {
  botGroupRoom,
  parseBotGroupReviewVerdict,
  resolveBotGroupMergePolicy,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../shared/bots/bot-group'
import { withRepoGitLock } from './bot-group-git-exec'
import { mergeBotGroupRoleBranch } from './bot-group-merge-controller'
import { extractReviewSummary, resolveReviewedCoderMember } from './bot-group-pipeline-dispatch'
import {
  buildReviewRequestPrompt,
  dispatchGroupPipelineTurn,
  refreshCoderRoleBranchStatus
} from './bot-group-role-branch-status'
import {
  findLocalGitRepoForProjectConfig,
  resolveEffectiveRepoBaseBranch
} from './bot-group-role-worktrees'
import type { BotGroupRuntime } from './bot-group-runtime'
import { runBotGroupVerifyCommand } from './bot-group-verify-runner'

export async function handleRoleWorktreeTurnSettled(
  groups: BotGroupRuntime,
  args: {
    groupId: string
    threadId?: string
    message: BotGroupMessage
    turn: BotGroupTurn
    replyText: string
  }
): Promise<void> {
  const group = groups.store.get(args.groupId)
  const repo = findLocalGitRepoForProjectConfig(groups.runtime, group.projectConfig)
  if (!repo || group.projectConfig?.isolationMode !== 'role-worktree') {
    return
  }
  const room = botGroupRoom(group, args.threadId)
  const member = room.members.find((m) => m.sessionId === args.turn.sessionId)
  if (!member) {
    return
  }
  const bots = groups.runtime.bots.list()
  const latestMsg = groups.store.message(args.message.id) ?? args.message
  const latestTurn =
    latestMsg.turns.find((t) => t.operationId === args.turn.operationId) ?? args.turn
  const rootRequestId = args.message.rootRequestId ?? args.message.id
  const rootSequence = args.message.rootSequence ?? args.message.sequence

  if (member.roleKind === 'coder') {
    const coderOutcome = await withRepoGitLock(repo.id, async () => {
      const currentGroup = groups.store.get(args.groupId)
      const currentRoom = botGroupRoom(currentGroup, args.threadId)
      const baseBranch = await resolveEffectiveRepoBaseBranch(
        repo.path,
        repo,
        currentGroup.projectConfig
      )
      const coderBotName = bots.find((b) => b.id === member.botId)?.name ?? args.turn.botName
      const refreshed = await refreshCoderRoleBranchStatus(groups, {
        group: currentGroup,
        threadId: args.threadId,
        member,
        botName: coderBotName,
        baseBranch
      })
      if (!refreshed || refreshed.status.aheadCount === 0) {
        return null
      }
      const reviewer = currentRoom.members.find((m) => m.roleKind === 'reviewer')
      if (!reviewer) {
        return { kind: 'no-reviewer' as const }
      }
      const headSha = refreshed.record.headSha
      if (
        headSha &&
        (refreshed.record.reviewDispatchedHeadSha === headSha ||
          refreshed.record.reviewedHeadSha === headSha)
      ) {
        return { kind: 'already-reviewed' as const }
      }
      const reviewerBotName = bots.find((b) => b.id === reviewer.botId)?.name ?? reviewer.botId
      const updatedRecord = await groups.metaStore().saveRoleBranchRecord({
        ...refreshed.record,
        state: 'review_pending',
        reviewerBotId: reviewer.botId,
        reviewerBotName,
        ...(headSha ? { reviewDispatchedHeadSha: headSha } : {}),
        updatedAt: Date.now()
      })
      return {
        kind: 'dispatch' as const,
        reviewerBotId: reviewer.botId,
        reviewerBotName,
        coderBotName,
        updatedRecord,
        diffStat: refreshed.diffStatFull ?? updatedRecord.diffStatSummary
      }
    })
    if (!coderOutcome) {
      return
    }
    groups.changed(group.id)
    if (coderOutcome.kind !== 'dispatch') {
      return
    }
    const alreadyWokeReviewer =
      latestTurn.handedOff?.includes(coderOutcome.reviewerBotId) === true ||
      latestTurn.mailed?.includes(coderOutcome.reviewerBotId) === true
    if (!alreadyWokeReviewer) {
      await dispatchGroupPipelineTurn(groups, {
        groupId: group.id,
        threadId: args.threadId,
        targetBotId: coderOutcome.reviewerBotId,
        speaker: { id: member.botId, name: coderOutcome.coderBotName },
        requester: { id: member.botId, name: coderOutcome.coderBotName },
        text: buildReviewRequestPrompt({
          reviewerBotName: coderOutcome.reviewerBotName,
          coderBotName: coderOutcome.coderBotName,
          roleBranch: coderOutcome.updatedRecord.roleBranch,
          baseBranch: coderOutcome.updatedRecord.baseBranch,
          aheadCount: coderOutcome.updatedRecord.aheadCount,
          commitSummaries: coderOutcome.updatedRecord.commitSummaries ?? [],
          diffStat: coderOutcome.diffStat
        }),
        rootRequestId,
        rootSequence
      })
    }
    return
  }

  if (member.roleKind === 'reviewer') {
    const verdict = parseBotGroupReviewVerdict(args.replyText)
    if (!verdict) {
      return
    }
    const reviewerOutcome = await withRepoGitLock(repo.id, async () => {
      const currentGroup = groups.store.get(args.groupId)
      const currentRoom = botGroupRoom(currentGroup, args.threadId)
      const baseBranch = await resolveEffectiveRepoBaseBranch(
        repo.path,
        repo,
        currentGroup.projectConfig
      )
      const coder = await resolveReviewedCoderMember(
        groups,
        currentGroup,
        currentRoom,
        args.threadId,
        args.message,
        verdict.roleBranch,
        baseBranch
      )
      if (!coder) {
        return null
      }
      const coderBotName = bots.find((b) => b.id === coder.botId)?.name ?? coder.botId
      const reviewerBotName = bots.find((b) => b.id === member.botId)?.name ?? args.turn.botName
      const refreshed = await refreshCoderRoleBranchStatus(groups, {
        group: currentGroup,
        threadId: args.threadId,
        member: coder,
        botName: coderBotName,
        baseBranch
      })
      if (!refreshed || refreshed.status.aheadCount === 0) {
        return null
      }
      const summary = extractReviewSummary(args.replyText)
      if (verdict.verdict === 'changes_requested') {
        const updatedRecord = await groups.metaStore().saveRoleBranchRecord({
          ...refreshed.record,
          state: 'changes_requested',
          reviewerBotId: member.botId,
          reviewerBotName,
          reviewTurnId: args.turn.operationId,
          ...(summary ? { reviewSummary: summary } : {}),
          ...(refreshed.record.headSha ? { reviewedHeadSha: refreshed.record.headSha } : {}),
          updatedAt: Date.now()
        })
        return {
          kind: 'changes_requested' as const,
          coder,
          coderBotName,
          reviewerBotName,
          summary,
          updatedRecord
        }
      }

      const approvedRecord = await groups.metaStore().saveRoleBranchRecord({
        ...refreshed.record,
        state: 'approved',
        reviewerBotId: member.botId,
        reviewerBotName,
        reviewTurnId: args.turn.operationId,
        ...(summary ? { reviewSummary: summary } : {}),
        ...(refreshed.record.headSha ? { reviewedHeadSha: refreshed.record.headSha } : {}),
        verifyExitCode: undefined,
        verifyOutputSummary: undefined,
        updatedAt: Date.now()
      })
      return {
        kind: 'approved' as const,
        coder,
        approvedRecord,
        worktreePath: refreshed.status.worktreePath
      }
    })

    if (!reviewerOutcome) {
      return
    }
    groups.changed(group.id)

    if (reviewerOutcome.kind === 'changes_requested') {
      const alreadyWokeCoder =
        latestTurn.handedOff?.includes(reviewerOutcome.coder.botId) === true ||
        latestTurn.mailed?.includes(reviewerOutcome.coder.botId) === true
      if (!alreadyWokeCoder) {
        await dispatchGroupPipelineTurn(groups, {
          groupId: group.id,
          threadId: args.threadId,
          targetBotId: reviewerOutcome.coder.botId,
          speaker: { id: member.botId, name: reviewerOutcome.reviewerBotName },
          requester: { id: member.botId, name: reviewerOutcome.reviewerBotName },
          text: `@${reviewerOutcome.coderBotName} @${reviewerOutcome.reviewerBotName} requested changes on \`${reviewerOutcome.updatedRecord.roleBranch}\`:\n\n${reviewerOutcome.summary ?? args.replyText.trim()}\n\nPlease address the feedback in your role worktree and commit the fix.`,
          rootRequestId,
          rootSequence
        })
      }
      return
    }

    const currentGroup = groups.store.get(group.id)
    if (resolveBotGroupMergePolicy(currentGroup.projectConfig) !== 'auto-after-review') {
      return
    }

    const verifyCmd = currentGroup.projectConfig?.verifyCommand?.trim()
    if (verifyCmd && reviewerOutcome.worktreePath) {
      const verifyRes = await runBotGroupVerifyCommand(reviewerOutcome.worktreePath, verifyCmd)
      await withRepoGitLock(repo.id, async () => {
        const latestRecord = await groups
          .metaStore()
          .getRoleBranchRecord(group.id, args.threadId, reviewerOutcome.coder.botId)
        if (latestRecord && latestRecord.headSha === reviewerOutcome.approvedRecord.headSha) {
          await groups.metaStore().saveRoleBranchRecord({
            ...latestRecord,
            verifyExitCode: verifyRes.exitCode,
            ...(verifyRes.outputSummary ? { verifyOutputSummary: verifyRes.outputSummary } : {}),
            updatedAt: Date.now()
          })
        }
      })
      groups.changed(group.id)
      if (!verifyRes.ok) {
        return
      }
    }

    await mergeBotGroupRoleBranch(
      groups,
      { groupId: group.id, threadId: args.threadId, coderBotId: reviewerOutcome.coder.botId },
      { autoMerged: true }
    )
  }
}
