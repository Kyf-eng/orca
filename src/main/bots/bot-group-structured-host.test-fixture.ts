import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionConversationView } from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { structuredAgentRuntimeMetadata } from '../runtime/agent-session/installation/structured-agent-runtime-metadata'
import { foundAgentSessionRecord } from '../runtime/agent-session/records/agent-session-record-founding'
import { journalSubmission } from './bot-journal-submission.test-fixture'

const emptyPage = (sessionId: string) => ({
  sessionId,
  epoch: 'e0',
  direction: 'tail' as const,
  items: [],
  removedItemIds: [],
  submissions: [],
  window: { oldest: null, newest: null, nextCursor: { epoch: 'e0', sequence: 0 } },
  liveCursor: { epoch: 'e0', sequence: 0 },
  hasOlder: false,
  hasNewer: false
})

export const testAccountHomeFor = (agent: 'codex' | 'claude') => ({
  variable: agent === 'claude' ? ('CLAUDE_CONFIG_DIR' as const) : ('CODEX_HOME' as const),
  path: '/tmp/orca-test-account-home'
})

export function installTestGroupStructuredSessionHost(options?: {
  onSessionClose?: (sessionId: string) => void
}) {
  const createdRecords = new Map<string, AgentSessionRecord>()
  const createdOptions = new Map<string, Readonly<Record<string, string>> | undefined>()
  const closedSessionIds: string[] = []
  const cancelledSessionIds: string[] = []
  const sessionItems = new Map<string, AgentJournalRenderItem[]>()
  const sessionSubmissions = new Map<string, AgentJournalSubmission[]>()
  const sentOperations = new Set<string>()
  const sentBodies = new Map<string, unknown>()
  let sendBehavior: (
    sessionId: string,
    operationId: string
  ) => Promise<'accept' | 'refuse'> = async () => 'accept'

  const noop = () => {}
  const host = {
    setSessionTabVisibility: async () => undefined,
    isSessionTabVisible: () => false,
    getSessionTabId: () => null,
    setUserConversationName: async () => ({ name: null, applied: true }),
    observeConversationPublications: () => noop,
    publishBackgroundTasks: noop,
    currentWorkAtRest: async () => null,
    agentRunning: () => false,
    reads: {
      agentStarting: () => false,
      startWindingDown: () => false,
      startAttemptsEnded: async () => undefined
    },
    close: async (id: string) => {
      options?.onSessionClose?.(id)
      closedSessionIds.push(id)
      return { ok: true as const }
    },
    cancel: async (_c: unknown, p: { envelope: { sessionId: string } }) => (
      cancelledSessionIds.push(p.envelope.sessionId),
      { ok: true as const }
    ),
    create: async (
      _c: unknown,
      p: {
        envelope: { sessionId: string }
        botId?: string
        location: AgentSessionRecord['location']
        provider: 'codex' | 'claude'
        options?: Readonly<Record<string, string>>
      },
      opts?: { hostLaunchDirectory?: string; publishTab?: () => Promise<void> }
    ) => {
      const sessionId = p.envelope.sessionId
      createdOptions.set(sessionId, p.options)
      const record = foundAgentSessionRecord(
        {
          sessionId,
          ...(p.botId ? { botId: p.botId } : {}),
          location: p.location,
          provider: p.provider,
          accountHome: testAccountHomeFor(p.provider),
          ...(opts?.hostLaunchDirectory ? { launchDirectory: opts.hostLaunchDirectory } : {})
        },
        { claimKeyId: 'claim-1', now: 1 }
      )
      createdRecords.set(sessionId, record)
      await opts?.publishTab?.()
      return {
        ok: true as const,
        replayed: false,
        fence: 1,
        cursor: { epoch: 'e0', sequence: 0 },
        value: { sessionId, fence: 1, page: emptyPage(sessionId), unconfirmedClientMessageIds: [] }
      }
    },
    send: async (
      _c: unknown,
      p: {
        envelope: { sessionId: string; clientOperationId: string }
        body?: unknown
        beforeRun?: () => void
      }
    ) => {
      p.beforeRun?.()
      const { sessionId, clientOperationId } = p.envelope
      if ((await sendBehavior(sessionId, clientOperationId)) === 'refuse') {
        return {
          ok: false as const,
          fence: 1,
          refusal: { code: 'provider_unavailable' as const, message: 'Refused' }
        }
      }
      sentOperations.add(`${sessionId}:${clientOperationId}`)
      sentBodies.set(`${sessionId}:${clientOperationId}`, p.body)
      const submission = journalSubmission({ clientMessageId: clientOperationId })
      sessionSubmissions.set(sessionId, [...(sessionSubmissions.get(sessionId) ?? []), submission])
      return {
        ok: true as const,
        replayed: false,
        fence: 1,
        cursor: { epoch: 'e0', sequence: 1 },
        value: { sessionId, clientMessageId: clientOperationId, submission }
      }
    },
    waitForSendSettlement: async () => undefined,
    journalReads: async (id: string) => ({
      operationSent: async (op: string) => sentOperations.has(`${id}:${op}`),
      operationWindow: async () => ({
        snapshot: {
          items: sessionItems.get(id) ?? [],
          submissions: sessionSubmissions.get(id) ?? []
        }
      }),
      turnAttribution: async () => ({ clientMessageId: null, queuedMessageId: null, texts: [] }),
      endedTurnCount: async () => 0
    }),
    deps: {
      logger: { warn: noop, info: noop, error: noop, debug: noop },
      store: {
        listConversations: () => [...createdRecords.values()].map(agentSessionConversationView),
        lineageRevision: () => ({}),
        getRecord: (id: string) => createdRecords.get(id) ?? null,
        requireWritableRecord: (id: string) => {
          const rec = createdRecords.get(id)
          if (!rec) {
            throw new Error(`Missing record: ${id}`)
          }
          return rec
        },
        getConversation: (id: string) =>
          createdRecords.has(id) ? agentSessionConversationView(createdRecords.get(id)!) : null,
        getOperationRow: () => null
      },
      agents: {
        definition: (agent: string) => structuredAgentRuntimeMetadata(agent)?.definition ?? {}
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test host implements the structured session surface exercised by group creation, rebinding, retirement, and turn delivery.
  setStructuredAgentSessionHost(host as never)

  return {
    createdRecords,
    createdOptions,
    closedSessionIds,
    cancelledSessionIds,
    sessionItems,
    sessionSubmissions,
    sentBodies,
    setSendBehavior: (fn: typeof sendBehavior) => {
      sendBehavior = fn
    }
  }
}
