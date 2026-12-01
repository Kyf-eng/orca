import { randomUUID } from 'node:crypto'
import {
  BOT_GROUP_REVIEW_APPROVED_TAG,
  BOT_GROUP_REVIEW_CHANGES_REQUESTED_TAG,
  botGroupRoom,
  type BotGroup,
  type BotGroupMember,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../shared/bots/bot-group'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { deliverTurn } from './bot-group-delivery'
import { withRepoGitLock } from './bot-group-git-exec'
import {
  inspectCoderRoleBranchStatus,
  refreshCoderRoleBranchStatus
} from './bot-group-role-branch-status'
import {
  findLocalGitRepoForProjectConfig,
  resolveEffectiveRepoBaseBranch
} from './bot-group-role-worktrees'
import type { BotGroupRuntime } from './bot-group-runtime'
import { reserveGroupTurns } from './bot-group-turn-reservation'

export async function dispatchGroupPipelineTurn(
  groups: BotGroupRuntime,
  args: {
    groupId: string
    threadId?: string
    targetBotId: string
    speaker: { id: string; name: string }
    requester: { id: string; name: string }
    text: string
    rootRequestId?: string
    rootSequence?: number
  }
): Promise<BotGroupMessage | undefined> {
  const stored = await runKeyedSerializedOperation(groups.queues, args.groupId, async () => {
    const room = groups.store.room(args.groupId, args.threadId)
    const targetMember = room.members.find((m) => m.botId === args.targetBotId)
    if (!targetMember) {
      return undefined
    }
    if (
      args.rootSequence !== undefined &&
      (targetMember.stoppedThroughSequence ?? 0) >= args.rootSequence
    ) {
      return undefined
    }
    const bots = groups.runtime.bots.list()
    const targetBot = bots.find((b) => b.id === args.targetBotId)
    if (!targetBot || targetBot.paused) {
      return undefined
    }
    const { turns, contexts } = await reserveGroupTurns(groups, room, args.threadId, bots, [
      args.targetBotId
    ])
    if (turns.length === 0) {
      return undefined
    }
    const message = groups.store.append(
      {
        id: randomUUID(),
        groupId: args.groupId,
        ...(args.threadId ? { threadId: args.threadId } : {}),
        ...(args.rootRequestId && args.rootSequence !== undefined
          ? { rootRequestId: args.rootRequestId, rootSequence: args.rootSequence }
          : { fromReports: true }),
        author: { kind: 'bot', id: args.speaker.id, name: args.speaker.name },
        requester: args.requester,
        text: args.text,
        createdAt: Date.now(),
        turns
      },
      contexts
    )
    groups.changed(args.groupId)
    return message
  })
  if (stored) {
    for (const turn of stored.turns) {
      void deliverTurn(groups, stored, turn)
    }
  }
  return stored
}

export function buildReviewRequestPrompt(args: {
  reviewerBotName: string
  coderBotName: string
  roleBranch: string
  baseBranch: string
  aheadCount: number
  commitSummaries: readonly string[]
  diffStat?: string
  note?: string
}): string {
  const commits =
    args.commitSummaries.length > 0
      ? args.commitSummaries.map((line) => `  ${line}`).join('\n')
      : '  (inspect via git log)'
  return [
    `@${args.reviewerBotName} Please review @${args.coderBotName}'s role branch \`${args.roleBranch}\` (${args.aheadCount} commit${args.aheadCount === 1 ? '' : 's'} ahead of \`${args.baseBranch}\`).`,
    ...(args.note?.trim() ? [`Owner note: ${args.note.trim()}`] : []),
    `Commits (\`git log ${args.baseBranch}..${args.roleBranch} --oneline\`):\n${commits}`,
    ...(args.diffStat
      ? [
          `Diff summary (\`git diff --stat ${args.baseBranch}...${args.roleBranch}\`):\n${args.diffStat}`
        ]
      : []),
    `Inspect full changes with \`git diff ${args.baseBranch}...${args.roleBranch}\` and end your review with \`[ORCA_REVIEW_VERDICT: APPROVED ${args.roleBranch}]\` (or \`${BOT_GROUP_REVIEW_APPROVED_TAG}\`) or \`[ORCA_REVIEW_VERDICT: CHANGES_REQUESTED ${args.roleBranch}]\` (or \`${BOT_GROUP_REVIEW_CHANGES_REQUESTED_TAG}\`).`
  ].join('\n\n')
}

export function extractReviewSummary(replyText: string): string | undefined {
  const cleaned = replyText.replace(/\[\s*ORCA_REVIEW_VERDICT\s*:[^\]]*\]/gi, '').trim()
  if (!cleaned) {
    return undefined
  }
  return cleaned.length <= 400 ? cleaned : `${cleaned.slice(0, 399).trimEnd()}…`
}

export async function resolveReviewedCoderMember(
  groups: BotGroupRuntime,
  group: BotGroup,
  room: BotGroup,
  threadId: string | undefined,
  message: BotGroupMessage,
  verdictBranch: string | undefined,
  baseBranch: string
): Promise<BotGroupMember | undefined> {
  const coders = room.members.filter(
    (m) => m.roleKind === 'coder' && Boolean(m.roleWorktreeWorkspaceId)
  )
  if (coders.length === 0) {
    return undefined
  }
  if (verdictBranch) {
    const byBranch = coders.find((m) => m.roleBranch === verdictBranch)
    if (byBranch) {
      return byBranch
    }
  }
  if (message.requester?.id) {
    const byRequester = coders.find((m) => m.botId === message.requester?.id)
    if (byRequester) {
      return byRequester
    }
  }
  const bots = groups.runtime.bots.list()
  const statuses = await Promise.all(
    coders.map(async (member) => ({
      member,
      inspected: await inspectCoderRoleBranchStatus(groups, {
        group,
        threadId,
        member,
        botName: bots.find((b) => b.id === member.botId)?.name ?? member.botId,
        baseBranch
      })
    }))
  )
  const pending = statuses.filter((entry) => entry.inspected?.record.state === 'review_pending')
  if (pending.length === 1) {
    return pending[0]?.member
  }
  const ahead = statuses.filter((entry) => (entry.inspected?.status.aheadCount ?? 0) > 0)
  return ahead.length === 1 ? ahead[0]?.member : pending[0]?.member
}

export async function resolveReviewerTurnDiffBrief(
  groups: BotGroupRuntime,
  message: Pick<BotGroupMessage, 'groupId' | 'threadId' | 'text' | 'requester'>,
  turn: Pick<BotGroupTurn, 'botId' | 'botName' | 'sessionId'>
): Promise<string | null> {
  if (message.text.includes('[ORCA_REVIEW_VERDICT:')) {
    return null
  }
  const group = groups.store.get(message.groupId)
  if (group.projectConfig?.isolationMode !== 'role-worktree') {
    return null
  }
  const room = botGroupRoom(group, message.threadId)
  if (room.members.find((m) => m.sessionId === turn.sessionId)?.roleKind !== 'reviewer') {
    return null
  }
  const repo = findLocalGitRepoForProjectConfig(groups.runtime, group.projectConfig)
  if (!repo) {
    return null
  }
  const bots = groups.runtime.bots.list()

  return withRepoGitLock(repo.id, async () => {
    const latestGroup = groups.store.get(message.groupId)
    const latestRoom = botGroupRoom(latestGroup, message.threadId)
    const coders = latestRoom.members.filter(
      (m) => m.roleKind === 'coder' && Boolean(m.roleWorktreeWorkspaceId)
    )
    if (coders.length === 0) {
      return null
    }
    const baseBranch = await resolveEffectiveRepoBaseBranch(
      repo.path,
      repo,
      latestGroup.projectConfig
    )
    const refreshedEntries = (
      await Promise.all(
        coders.map(async (member) => {
          const botName = bots.find((b) => b.id === member.botId)?.name ?? member.botId
          const refreshed = await refreshCoderRoleBranchStatus(groups, {
            group: latestGroup,
            threadId: message.threadId,
            member,
            botName,
            baseBranch
          })
          return refreshed ? { member, botName, refreshed } : null
        })
      )
    ).filter((entry): entry is NonNullable<typeof entry> => entry !== null)

    const aheadEntries = refreshedEntries.filter((entry) => entry.refreshed.status.aheadCount > 0)
    if (aheadEntries.length === 0) {
      return null
    }
    const byRequester = message.requester?.id
      ? aheadEntries.filter((entry) => entry.member.botId === message.requester?.id)
      : []
    const lowerText = message.text.toLowerCase()
    const byNamed = aheadEntries.filter(
      (entry) =>
        lowerText.includes(`@${entry.botName.toLowerCase()}`) ||
        (entry.member.roleBranch && lowerText.includes(entry.member.roleBranch.toLowerCase()))
    )
    const selected =
      byRequester.length > 0 ? byRequester : byNamed.length > 0 ? byNamed : aheadEntries

    let updatedAny = false
    const sections: string[] = []
    for (const entry of selected) {
      const { record, status, diffStatFull } = entry.refreshed
      if (record.state !== 'approved') {
        await groups.metaStore().saveRoleBranchRecord({
          ...record,
          state: 'review_pending',
          reviewerBotId: turn.botId,
          reviewerBotName: turn.botName,
          ...(record.headSha ? { reviewDispatchedHeadSha: record.headSha } : {}),
          updatedAt: Date.now()
        })
        updatedAny = true
      }
      const commits =
        (record.commitSummaries ?? []).length > 0
          ? record.commitSummaries!.map((line) => `  ${line}`).join('\n')
          : '  (inspect via git log)'
      const diffBlock = diffStatFull ?? record.diffStatSummary
      sections.push(
        [
          `Coder @${entry.botName} · role branch \`${record.roleBranch}\` (${status.aheadCount} commit${status.aheadCount === 1 ? '' : 's'} ahead of \`${baseBranch}\`):`,
          `Commits (\`git log ${baseBranch}..${record.roleBranch} --oneline\`):\n${commits}`,
          ...(diffBlock
            ? [
                `Diff summary (\`git diff --stat ${baseBranch}...${record.roleBranch}\`):\n${diffBlock}`
              ]
            : []),
          `Inspect full diff with \`git diff ${baseBranch}...${record.roleBranch}\` and conclude with \`[ORCA_REVIEW_VERDICT: APPROVED ${record.roleBranch}]\` (or \`${BOT_GROUP_REVIEW_APPROVED_TAG}\`) or \`[ORCA_REVIEW_VERDICT: CHANGES_REQUESTED ${record.roleBranch}]\` (or \`${BOT_GROUP_REVIEW_CHANGES_REQUESTED_TAG}\`).`
        ].join('\n')
      )
    }
    if (updatedAny) {
      groups.changed(latestGroup.id)
    }
    return sections.join('\n\n')
  })
}
