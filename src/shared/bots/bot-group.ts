import { agentJournalSubmissionKey } from '../agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalRenderItem,
  AgentJournalSnapshot
} from '../agent-session/journal/agent-session-journal-types'
import { structuredAgentTurnAnchors } from '../native-chat/transcript/turns/native-chat-turn-membership'
import { remoteMemberKey } from './bot-group-mentions'
import type { BotGroup, BotGroupMember } from './bot-group-schema'

export * from './bot-group-command-schemas'
export * from './bot-group-context-health'
export * from './bot-group-room-context'
export {
  BOT_GROUP_REVIEW_APPROVED_TAG,
  BOT_GROUP_REVIEW_CHANGES_REQUESTED_TAG,
  BotAgentSchema,
  BotGroupArchivedSessionSchema,
  BotGroupBranchMergedEventSchema,
  BotGroupHandoffCardSchema,
  BotGroupIsolationModeSchema,
  BotGroupMemberRuntimeOverrideSchema,
  BotGroupMergeConflictEventSchema,
  BotGroupMergeEventSchema,
  BotGroupMergePolicySchema,
  BotGroupPhaseStartedEventSchema,
  BotGroupProjectBindingInputSchema,
  BotGroupProjectConfigSchema,
  BotGroupReplyMode,
  BotGroupRoleBranchRecordSchema,
  BotGroupRoleBranchStateSchema,
  BotGroupRoleBranchStatusSchema,
  BotGroupRoleKindSchema,
  BotGroupRotatedMemberSummarySchema,
  BotGroupRotationEventSchema,
  BotGroupRotationModeSchema,
  BotGroupRotationTargetMemberSchema,
  BotGroupRuntimeOverrideInputSchema,
  BotGroupSessionRotatedEventSchema,
  BotGroupSquadTemplateMemberSchema,
  BotGroupSquadTemplateSchema,
  botGroupOwnerMessageBlocks,
  botGroupTurnReplyText,
  isBotGroupMergeEventMessage,
  isBotGroupRotationMessage,
  normalizeBotGroupProjectWorkspaceKey,
  parseBotGroupReviewVerdict,
  resolveBotGroupCurrentPhase,
  resolveBotGroupMergePolicy,
  startsBotGroupRequest,
  withBotGroupTurnAnswer
} from './bot-group-schema'
export type {
  BotAgentRead,
  BotGroup,
  BotGroupArchivedSession,
  BotGroupBranchMergedEvent,
  BotGroupCapacityQueryInput,
  BotGroupCapacityQueryResult,
  BotGroupHandoffCard,
  BotGroupInitProjectGitInput,
  BotGroupInitProjectGitResult,
  BotGroupIsolationMode,
  BotGroupLatest,
  BotGroupListHandoffCardsInput,
  BotGroupListHandoffCardsResult,
  BotGroupMember,
  BotGroupMemberRuntimeOverride,
  BotGroupMergeConflictEvent,
  BotGroupMergeEvent,
  BotGroupMergePolicy,
  BotGroupMergeRoleBranchInput,
  BotGroupMergeRoleBranchResult,
  BotGroupMessage,
  BotGroupMessageImage,
  BotGroupPhaseStartedEvent,
  BotGroupPrepareRotationInput,
  BotGroupPrepareRotationResult,
  BotGroupProjectBindingInput,
  BotGroupProjectConfig,
  BotGroupRemoteAsk,
  BotGroupRemoteMember,
  BotGroupRequestReviewInput,
  BotGroupRequestReviewResult,
  BotGroupRoleBranchesQueryInput,
  BotGroupRoleBranchesQueryResult,
  BotGroupRoleBranchRecord,
  BotGroupRoleBranchState,
  BotGroupRoleBranchStatus,
  BotGroupRoleKind,
  BotGroupRotatedMemberSummary,
  BotGroupRotateSessionInput,
  BotGroupRotateSessionResult,
  BotGroupRotationEvent,
  BotGroupRotationMode,
  BotGroupRotationTargetMember,
  BotGroupSessionRotatedEvent,
  BotGroupSquadTemplate,
  BotGroupSquadTemplateDeleteInput,
  BotGroupSquadTemplateMember,
  BotGroupSquadTemplateSaveInput,
  BotGroupThread,
  BotGroupTurn
} from './bot-group-schema'

/** The group and thread behind a room tab, whose entity is the group's id or a thread's. */
export function findBotGroupRoom(
  groups: readonly BotGroup[],
  roomId: string
): { group: BotGroup; threadId: string | undefined } | null {
  for (const group of groups) {
    if (group.id === roomId) {
      return { group, threadId: undefined }
    }
    if (group.threads?.some((thread) => thread.id === roomId)) {
      return { group, threadId: roomId }
    }
  }
  return null
}

/** The group as one room sees it: that room's member sessions in `members`. */
export function botGroupRoom(group: BotGroup, threadId: string | undefined): BotGroup {
  if (!threadId) {
    return group
  }
  const thread = group.threads?.find((entry) => entry.id === threadId)
  if (!thread) {
    throw new Error('This thread is no longer in the group.')
  }
  return { ...group, members: thread.members, formerSessionIds: thread.formerSessionIds }
}

/** The room a current or former member session belongs to: the original room's (no threadId) or
 *  a thread's. For history only; access follows current members. */
export function findBotGroupRoomOfSession(
  groups: readonly BotGroup[],
  sessionId: string
): { group: BotGroup; threadId: string | undefined } | null {
  const holds = (room: Pick<BotGroup, 'members' | 'formerSessionIds'>) =>
    room.members.some((member) => member.sessionId === sessionId) ||
    room.formerSessionIds?.includes(sessionId) === true
  for (const group of groups) {
    if (holds(group)) {
      return { group, threadId: undefined }
    }
    const thread = group.threads?.find(holds)
    if (thread) {
      return { group, threadId: thread.id }
    }
  }
  return null
}

/** Every session that is or was a member of these rooms: the chats a group's items come from. */
export function botGroupSessionIds(
  rooms: readonly Pick<BotGroup, 'members' | 'formerSessionIds'>[]
): string[] {
  return rooms.flatMap((room) => [
    ...room.members.map((member) => member.sessionId),
    ...(room.formerSessionIds ?? [])
  ])
}

/** Every room's members: the original room's, then each thread's. */
export function botGroupRoomMembers(
  group: Pick<BotGroup, 'members' | 'threads'>
): BotGroupMember[][] {
  return [group.members, ...(group.threads ?? []).map((thread) => thread.members)]
}

/** A group member's own native session, as opposed to Home or any other chat. */
export function isBotGroupMemberSession(sessionId: string | null | undefined): sessionId is string {
  return sessionId?.startsWith('bot-group-member-') === true
}

/** A remote member's id in mentions and reply audiences: bot ids are unique only per computer. */
export const botGroupRemoteKey = remoteMemberKey

type GroupJournal = {
  items: readonly AgentJournalRenderItem[]
  submissions: AgentJournalSnapshot['submissions']
}

function submissionOf(snapshot: GroupJournal, operationId: string) {
  return snapshot.submissions.findLast(
    (submission) =>
      submission.clientMessageId === operationId || submission.queuedMessageId === operationId
  )
}

/** Native chat's own turn attribution, read per group operation: the operation's turn rows plus
 *  the workers it started. */
export function indexBotGroupJournal(
  snapshot: GroupJournal,
  turnAnchors: ReadonlyMap<string, string> = structuredAgentTurnAnchors(
    snapshot.items,
    snapshot.submissions
  )
) {
  const openedBy = new Map([...turnAnchors].map(([turn, anchor]) => [anchor, turn]))
  const items = new Map(snapshot.items.map((item) => [item.itemId, item]))
  const byTurn = new Map<string, AgentJournalRenderItem[]>()
  const workers = new Map<string, AgentJournalRenderItem>()
  for (const item of snapshot.items) {
    if (item.body.kind === 'agent-start') {
      workers.set(item.body.dispatchId, item)
    }
    const turnId =
      item.body.kind === 'turn'
        ? item.itemId
        : item.turnScope?.kind === 'turn'
          ? item.turnScope.turnItemId
          : null
    if (turnId) {
      const rows = byTurn.get(turnId) ?? []
      rows.push(item)
      byTurn.set(turnId, rows)
    }
  }
  return (
    operationId: string,
    workerDispatchIds: readonly string[] = []
  ): AgentJournalRenderItem[] => {
    const submission = submissionOf(snapshot, operationId)
    const keys = [
      agentJournalSubmissionKey(submission?.clientMessageId ?? operationId),
      submission?.providerItemId ?? ''
    ]
    const prompt = keys.map((key) => items.get(key)).find((item) => item !== undefined)
    const turnId =
      prompt?.turnScope?.kind === 'turn'
        ? prompt.turnScope.turnItemId
        : (keys.map((key) => openedBy.get(key)).find((turn) => turn !== undefined) ??
          submission?.answeredInTurn?.turnItemId)
    return turnId
      ? [...(byTurn.get(turnId) ?? []), ...workerDispatchIds.flatMap((id) => workers.get(id) ?? [])]
      : []
  }
}

export function botGroupTurnOperation(snapshot: GroupJournal, turnItemId: string): string | null {
  const anchor = structuredAgentTurnAnchors(snapshot.items, snapshot.submissions).get(turnItemId)
  const submission = snapshot.submissions.find(
    (entry) =>
      entry.answeredInTurn?.turnItemId === turnItemId ||
      (anchor !== undefined &&
        (entry.providerItemId === anchor ||
          agentJournalSubmissionKey(entry.clientMessageId) === anchor))
  )
  return submission ? (submission.queuedMessageId ?? submission.clientMessageId) : null
}

export function botGroupOperationAdmitted(snapshot: GroupJournal, operationId: string): boolean {
  return submissionOf(snapshot, operationId)?.dispatchState === 'accepted'
}

export function createBotGroupJournalIndexer() {
  const retained = new Map<string, AgentJournalRenderItem[]>()
  return (
    snapshot: GroupJournal,
    operationIds: readonly string[],
    turnAnchors?: ReadonlyMap<string, string>
  ) => {
    const allowed = new Set(operationIds)
    for (const id of retained.keys()) {
      if (!allowed.has(id)) {
        retained.delete(id)
      }
    }
    const read = indexBotGroupJournal(snapshot, turnAnchors)
    return (operationId: string, workers: readonly string[] = []) => {
      const next = read(operationId, workers)
      const previous = retained.get(operationId)
      if (
        previous?.length === next.length &&
        next.every((item, index) => item === previous[index])
      ) {
        return previous
      }
      retained.set(operationId, next)
      return next
    }
  }
}

export function botGroupTurnItems(
  snapshot: GroupJournal,
  operationId: string,
  workerDispatchIds: readonly string[] = []
): AgentJournalRenderItem[] {
  return indexBotGroupJournal(snapshot)(operationId, workerDispatchIds)
}

export function botGroupCompletedText(items: readonly AgentJournalRenderItem[]): string | null {
  return botGroupCompletedReply(items)?.text ?? null
}

export function botGroupCompletedReply(
  items: readonly AgentJournalRenderItem[]
): { text: string; full: string; completedAt: number | undefined } | null {
  const turn = items.find((item) => item.body.kind === 'turn')
  if (turn?.body.kind !== 'turn' || turn.body.state !== 'completed') {
    return null
  }
  const completedAt = turn.body.completedAt
  const full = items
    .flatMap((item) =>
      item.body.kind === 'message' && item.body.role === 'assistant'
        ? item.body.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : []))
        : []
    )
    .join('\n')
  return full ? { text: full.slice(-16_000), full, completedAt } : null
}
