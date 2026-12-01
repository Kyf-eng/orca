import { randomUUID } from 'node:crypto'
import type { BotGroupMessage, BotGroupRoleBranchRecord } from '../../shared/bots/bot-group'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { deliverTurn } from './bot-group-delivery'
import type { BotGroupRuntime } from './bot-group-runtime'
import { reserveGroupTurns } from './bot-group-turn-reservation'

export async function recordMergeConflictAndBounceBack(
  groups: BotGroupRuntime,
  args: {
    groupId: string
    threadId?: string
    coderBotId: string
    coderBotName: string
    roleBranch: string
    baseBranch: string
    conflictFiles: string[]
    mainCheckoutClean: boolean
  }
): Promise<BotGroupMessage> {
  const bouncePrompt = [
    `@${args.coderBotName} Merging \`${args.roleBranch}\` into \`${args.baseBranch}\` hit a merge conflict and was aborted${args.mainCheckoutClean ? ` cleanly so \`${args.baseBranch}\` stays untouched` : ''}.`,
    `Conflicting files:\n${args.conflictFiles.map((f) => `- \`${f}\``).join('\n')}`,
    `In your isolated worktree on \`${args.roleBranch}\`, run \`git rebase ${args.baseBranch}\` (or \`git merge ${args.baseBranch}\`), resolve every conflict cleanly, run checks, and commit the resolved branch so it can be reviewed and merged.`
  ].join('\n\n')

  const { dividerMessage, bounceMessage } = await runKeyedSerializedOperation(
    groups.queues,
    args.groupId,
    async () => {
      const now = Date.now()
      const room = groups.store.room(args.groupId, args.threadId)
      const bots = groups.runtime.bots.list()
      const targetMember = room.members.find((m) => m.botId === args.coderBotId)
      const targetBot = bots.find((b) => b.id === args.coderBotId)
      const reserved =
        targetMember && targetBot && !targetBot.paused
          ? await reserveGroupTurns(groups, room, args.threadId, bots, [args.coderBotId])
          : { turns: [], contexts: new Map<string, string>() }
      const didBounce = reserved.turns.length > 0

      const summaryParts = [
        `Merge conflict on ${args.roleBranch} (${args.conflictFiles.length} file${args.conflictFiles.length === 1 ? '' : 's'})`,
        ...(args.mainCheckoutClean ? ['Main checkout kept clean'] : []),
        ...(didBounce ? [`Bounced to @${args.coderBotName}`] : [])
      ]
      const dividerText = summaryParts.join(' · ')

      const divider = groups.store.append({
        id: randomUUID(),
        groupId: args.groupId,
        ...(args.threadId ? { threadId: args.threadId } : {}),
        author: { kind: 'bot', id: args.coderBotId, name: args.coderBotName },
        text: dividerText,
        createdAt: now,
        turns: [],
        mergeEvent: {
          kind: 'merge_conflict',
          coderBotId: args.coderBotId,
          coderBotName: args.coderBotName,
          roleBranch: args.roleBranch,
          baseBranch: args.baseBranch,
          conflictFiles: args.conflictFiles,
          ...(didBounce
            ? { bouncedToBotId: args.coderBotId, bouncedToBotName: args.coderBotName }
            : {}),
          mainCheckoutClean: args.mainCheckoutClean
        }
      })

      let bounce: BotGroupMessage | undefined
      if (didBounce) {
        bounce = groups.store.append(
          {
            id: randomUUID(),
            groupId: args.groupId,
            ...(args.threadId ? { threadId: args.threadId } : {}),
            fromReports: true,
            author: { kind: 'bot', id: args.coderBotId, name: 'Merge Gate' },
            requester: { id: args.coderBotId, name: args.coderBotName },
            text: bouncePrompt,
            createdAt: now,
            turns: reserved.turns
          },
          reserved.contexts
        )
      }

      if (!args.threadId) {
        groups.store.setLatest(
          args.groupId,
          { authorName: args.coderBotName, text: dividerText, at: now },
          { post: (bounce ?? divider).sequence }
        )
      }
      groups.changed(args.groupId)
      return { dividerMessage: divider, bounceMessage: bounce }
    }
  )

  if (bounceMessage) {
    for (const turn of bounceMessage.turns) {
      void deliverTurn(groups, bounceMessage, turn)
    }
  }
  return dividerMessage
}

export async function recordBranchMergedTimelineEvent(
  groups: BotGroupRuntime,
  args: {
    groupId: string
    threadId?: string
    coderBotId: string
    coderBotName: string
    roleBranch: string
    baseBranch: string
    mergedCommitSha: string
    aheadCount: number
    syncedBotIds: string[]
    autoMerged?: boolean
    verifyCommand?: string
    record: BotGroupRoleBranchRecord
  }
): Promise<BotGroupMessage> {
  const now = Date.now()
  const shortSha = args.mergedCommitSha.slice(0, 7)
  const dividerText = `Merged @${args.coderBotName} (${args.roleBranch}) into ${args.baseBranch}@${shortSha}`
  return runKeyedSerializedOperation(groups.queues, args.groupId, async () => {
    const msg = groups.store.append({
      id: randomUUID(),
      groupId: args.groupId,
      ...(args.threadId ? { threadId: args.threadId } : {}),
      author: { kind: 'bot', id: args.coderBotId, name: args.coderBotName },
      text: dividerText,
      createdAt: now,
      turns: [],
      mergeEvent: {
        kind: 'branch_merged',
        coderBotId: args.coderBotId,
        coderBotName: args.coderBotName,
        roleBranch: args.roleBranch,
        baseBranch: args.baseBranch,
        mergedCommitSha: args.mergedCommitSha,
        aheadCount: args.aheadCount,
        syncedBotIds: args.syncedBotIds,
        ...(args.autoMerged ? { autoMerged: true } : {}),
        ...(args.record.reviewerBotId ? { reviewerBotId: args.record.reviewerBotId } : {}),
        ...(args.record.reviewerBotName ? { reviewerBotName: args.record.reviewerBotName } : {}),
        ...(args.verifyCommand ? { verifyCommand: args.verifyCommand } : {}),
        ...(args.record.verifyExitCode !== undefined
          ? { verifyExitCode: args.record.verifyExitCode }
          : {})
      }
    })
    if (!args.threadId) {
      groups.store.setLatest(
        args.groupId,
        { authorName: args.coderBotName, text: dividerText, at: now },
        { post: msg.sequence }
      )
    }
    groups.changed(args.groupId)
    return msg
  })
}
