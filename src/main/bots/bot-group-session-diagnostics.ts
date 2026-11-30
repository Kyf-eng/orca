import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import {
  botGroupTurnOperation,
  type BotGroup,
  type BotGroupMember,
  type BotGroupMessage
} from '../../shared/bots/bot-group'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { BotGroupRuntime } from './bot-group-runtime'

export type BotGroupMemberSessionDiagnostics = {
  journalItems: readonly AgentJournalRenderItem[]
  submissions: readonly AgentJournalSubmission[]
  isRunning: boolean
}

export async function readBotGroupMemberSessionDiagnostics(
  groups: BotGroupRuntime,
  group: Pick<BotGroup, 'id'>,
  member: Pick<BotGroupMember, 'sessionId' | 'stoppedThroughSequence'>,
  roomMessages: readonly BotGroupMessage[]
): Promise<BotGroupMemberSessionDiagnostics> {
  const { sessionId } = member
  const serializerBusy = groups.turnSerializer.hasSessionInFlight(group.id, sessionId)
  const pendingDelivery = groups.store.pending().some((entry) => entry.turn.sessionId === sessionId)
  const activeDelivery = roomMessages.some((message) =>
    message.turns.some(
      (turn) => turn.sessionId === sessionId && groups.deliveries.has(turn.operationId)
    )
  )

  const host = getStructuredAgentSessionHost()
  if (!host) {
    return {
      journalItems: [],
      submissions: [],
      isRunning: serializerBusy || pendingDelivery || activeDelivery
    }
  }

  const operationIds = roomMessages.flatMap((message) =>
    message.turns.flatMap((turn) => (turn.sessionId === sessionId ? [turn.operationId] : []))
  )
  const [currentWork, atRestWork, windowResult] = await Promise.all([
    typeof host.currentWork === 'function'
      ? host.currentWork(sessionId).catch(() => null)
      : Promise.resolve(null),
    typeof host.currentWorkAtRest === 'function'
      ? host.currentWorkAtRest(sessionId).catch(() => null)
      : Promise.resolve(null),
    typeof host.journalReads === 'function'
      ? host
          .journalReads(sessionId)
          .then((reads) =>
            typeof reads.operationWindow === 'function'
              ? reads.operationWindow({ operationIds })
              : null
          )
          .catch(() => null)
      : Promise.resolve(null)
  ])

  const journalItems = windowResult?.snapshot.items ?? []
  const submissions = windowResult?.snapshot.submissions ?? []
  const snapshot = { items: journalItems, submissions }

  const hasRunningJournalTurn = journalItems.some(
    (item) => readAgentJournalTurn(item.body)?.state === 'running'
  )
  const stoppedFloor = member.stoppedThroughSequence ?? 0
  const hasUnsettledAcceptedRoomTurn = roomMessages.some((message) => {
    if ((message.rootSequence ?? message.sequence) <= stoppedFloor) {
      return false
    }
    return message.turns.some((turn) => {
      if (
        turn.sessionId !== sessionId ||
        turn.reply !== undefined ||
        Boolean(turn.error) ||
        Boolean(turn.revoked)
      ) {
        return false
      }
      const submission = submissions.findLast(
        (sub) =>
          sub.clientMessageId === turn.operationId || sub.queuedMessageId === turn.operationId
      )
      if (
        !submission ||
        submission.dispatchState === 'rejected' ||
        submission.dispatchState === 'unknown'
      ) {
        return false
      }
      const terminalTurn = journalItems.some(
        (item) =>
          readAgentJournalTurn(item.body) !== null &&
          readAgentJournalTurn(item.body)?.state !== 'running' &&
          botGroupTurnOperation(snapshot, item.itemId) === turn.operationId
      )
      return !terminalTurn
    })
  })

  return {
    journalItems,
    submissions,
    isRunning:
      serializerBusy ||
      pendingDelivery ||
      activeDelivery ||
      currentWork?.activeTurn() != null ||
      atRestWork?.activeTurnId() != null ||
      hasRunningJournalTurn ||
      hasUnsettledAcceptedRoomTurn
  }
}
