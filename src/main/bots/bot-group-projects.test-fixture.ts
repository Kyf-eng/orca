import { join } from 'node:path'
import { vi } from 'vitest'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionConversationView } from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../shared/repository/repo-types'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { structuredAgentRuntimeMetadata } from '../runtime/agent-session/installation/structured-agent-runtime-metadata'
import { foundAgentSessionRecord } from '../runtime/agent-session/records/agent-session-record-founding'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import '../runtime/orchestration/federation/peer-mail/peer-mail-relay'
import { runtimeBotGroups } from './bot-group-runtime'
import { workerBotGroupMeta } from './bot-group-meta-worker.test-fixture'
import { botHomeFolder } from './bot-home'
import { journalSubmission } from './bot-journal-submission.test-fixture'
import { makeTestBot } from './bot.test-fixture'

export function makeTestFolderWorkspace(
  input: Pick<FolderWorkspace, 'id' | 'projectGroupId' | 'name' | 'folderPath'> &
    Partial<FolderWorkspace>
): FolderWorkspace {
  return {
    linkedTask: null,
    comment: '',
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 1,
    createdAt: 1,
    updatedAt: 1,
    ...input
  }
}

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

const accountHomeFor = (agent: 'codex' | 'claude') => ({
  variable: agent === 'claude' ? ('CLAUDE_CONFIG_DIR' as const) : ('CODEX_HOME' as const),
  path: '/tmp/orca-test-account-home'
})

export function setupTestGroupHarness(input: {
  botsRoot: string
  repos?: Repo[]
  folderWorkspaces?: FolderWorkspace[]
}) {
  const db = new OrchestrationDb(':memory:')
  const runtime = new OrcaRuntimeService()
  runtime.setOrchestrationDb(db)
  const groupMeta = workerBotGroupMeta()
  vi.spyOn(runtime, 'botGroupMeta').mockReturnValue(groupMeta.store)
  const origClose = db.close.bind(db)
  vi.spyOn(db, 'close').mockImplementation(() => {
    groupMeta.dispose()
    origClose()
  })

  const repos = [...(input.repos ?? [])]
  const folderWorkspaces = [...(input.folderWorkspaces ?? [])]
  const mkBot = (id: string, name: string, folder: string, agent: 'codex' | 'claude') =>
    makeTestBot({ id, name, folder, folderWorkspaceId: `fw-${id}`, agent })
  const botPm = mkBot('bot-pm', 'PM', 'pm', 'codex')
  const botCoder = mkBot('bot-coder', 'Coder', 'coder', 'claude')
  const botReviewer = mkBot('bot-rev', 'Reviewer', 'reviewer', 'codex')
  const bots = [botPm, botCoder, botReviewer]

  for (const b of bots) {
    folderWorkspaces.push(
      makeTestFolderWorkspace({
        id: b.folderWorkspaceId,
        projectGroupId: 'pg-bots',
        name: b.name,
        folderPath: botHomeFolder(b, input.botsRoot)
      })
    )
  }

  let groupSeq = 0
  vi.spyOn(runtime.bots, 'enabled').mockReturnValue(true)
  vi.spyOn(runtime.bots, 'assertEnabled').mockImplementation(() => {})
  vi.spyOn(runtime.bots, 'list').mockImplementation(() => bots)
  vi.spyOn(runtime.bots, 'createGroupHome').mockImplementation(async (name) => {
    const folder = `group-${++groupSeq}`
    const id = `fw-${folder}`
    const folderPath = join(input.botsRoot, folder)
    folderWorkspaces.push(
      makeTestFolderWorkspace({ id, projectGroupId: 'pg-bots', name, folderPath })
    )
    return { folder, folderWorkspaceId: id }
  })
  vi.spyOn(runtime, 'deleteFolderWorkspace').mockResolvedValue({ deleted: true })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub satisfies the unread timestamp update invoked by markBotGroupRoomUnread.
  vi.spyOn(runtime, 'updateFolderWorkspace').mockResolvedValue({} as never)
  vi.spyOn(runtime, 'notifyBotGroupsChanged').mockImplementation(() => {})
  vi.spyOn(runtime, 'publishStructuredAgentSessionTab').mockResolvedValue()
  vi.spyOn(runtime, 'ensureStructuredAgentSessionHost').mockResolvedValue()

  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test store supplies repos, folderWorkspaces, projectGroups, and settings read by group membership, project target resolution, and git init.
  vi.spyOn(runtime, 'requireStore').mockReturnValue({
    getSettings: () => ({
      nativeChatPermissionMode: 'ask',
      nativeChatProviders: { codex: true, claude: true }
    }),
    getRepos: () => repos,
    getRepo: (id: string) => repos.find((entry) => entry.id === id),
    addRepo: (repo: Repo) => repos.push(repo),
    getFolderWorkspaces: () => folderWorkspaces,
    getProjectGroups: () => [
      { id: 'pg-bots', name: 'Bots', parentPath: input.botsRoot, addedAt: 1, sortOrder: 0 },
      { id: 'pg-user', name: 'User Folders', addedAt: 1, sortOrder: 1 }
    ]
  } as never)

  vi.spyOn(runtime, 'addRepo').mockImplementation(async (path, kind = 'git', _host, name) => {
    const found = repos.find((entry) => entry.path === path)
    if (found) {
      return found
    }
    const displayName = name ?? 'Initialized Repo'
    const created: Repo = {
      id: `repo-${repos.length + 1}`,
      path,
      displayName,
      badgeColor: '#3b82f6',
      addedAt: 1,
      kind
    }
    repos.push(created)
    return created
  })

  vi.spyOn(runtime, 'resolveStructuredAgentSessionCreateIntent').mockImplementation(
    async (req) => ({
      envelope: { ...req.envelope, expectedRuntimeFence: null, payloadFingerprint: '' },
      ...(req.botId ? { botId: req.botId } : {}),
      ...(req.workingDirectory ? { hostLaunchDirectory: req.workingDirectory } : {}),
      provider: req.agent,
      agent: req.agent,
      runtimeKind: 'native',
      location: {
        executionHostId: 'local',
        wslDistro: null,
        workspaceId: req.worktree.replace(/^id:/, ''),
        workspaceKind: req.worktree.startsWith('id:worktree:') ? 'git-worktree' : 'folder'
      },
      accountHome: accountHomeFor(req.agent === 'claude' ? 'claude' : 'codex')
    })
  )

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
    reads: {
      agentStarting: () => false,
      startWindingDown: () => false,
      startAttemptsEnded: async () => undefined
    },
    close: async (id: string) => (closedSessionIds.push(id), { ok: true as const }),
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
          accountHome: accountHomeFor(p.provider),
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
    db,
    runtime,
    groups: runtimeBotGroups(runtime),
    bots: { botPm, botCoder, botReviewer },
    repos,
    folderWorkspaces,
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
