import { mkdir, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { vi } from 'vitest'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../shared/bot-types'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../shared/repository/repo-types'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import '../runtime/orchestration/federation/peer-mail/peer-mail-relay'
import { workerBotGroupMeta } from './bot-group-meta-worker.test-fixture'
import { runtimeBotGroups } from './bot-group-runtime'
import {
  installTestGroupStructuredSessionHost,
  testAccountHomeFor
} from './bot-group-structured-host.test-fixture'
import { botHomeFolder } from './bot-home'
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

export function setupTestGroupHarness(input: {
  botsRoot: string
  repos?: Repo[]
  folderWorkspaces?: FolderWorkspace[]
  extraBots?: Bot[]
  workspaceDir?: string
  onSessionClose?: (sessionId: string) => void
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
  const bots = [botPm, botCoder, botReviewer, ...(input.extraBots ?? [])]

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

  const worktreeMetaByTarget = new Map<string, Record<string, unknown>>()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test store supplies repos, folderWorkspaces, projectGroups, worktreeMeta, and settings read by group membership, project target resolution, role worktrees, and git init.
  vi.spyOn(runtime, 'requireStore').mockReturnValue({
    getSettings: () => ({
      ...(input.workspaceDir ? { workspaceDir: input.workspaceDir, nestWorkspaces: true } : {}),
      nativeChatPermissionMode: 'ask',
      nativeChatProviders: { codex: true, claude: true }
    }),
    getRepos: () => repos,
    getRepo: (id: string) => repos.find((entry) => entry.id === id),
    addRepo: (repo: Repo) => repos.push(repo),
    setWorktreeMeta: (target: unknown, updates: Record<string, unknown>) => {
      const key = typeof target === 'string' ? target : JSON.stringify(target)
      const hostId =
        typeof target === 'object' && target !== null && 'hostId' in target
          ? target.hostId
          : 'local'
      const next = { hostId, ...worktreeMetaByTarget.get(key), ...updates }
      worktreeMetaByTarget.set(key, next)
      return next
    },
    getWorktreeMeta: (id: string) =>
      worktreeMetaByTarget.get(id) ??
      worktreeMetaByTarget.get(JSON.stringify({ id, hostId: 'local' })),
    getAllWorktreeMeta: () => Object.fromEntries(worktreeMetaByTarget.entries()),
    removeWorktreeMeta: (target: unknown) => {
      const key = typeof target === 'string' ? target : JSON.stringify(target)
      return worktreeMetaByTarget.delete(key)
    },
    removeUnhostedWorktreeMeta: (id: string) =>
      worktreeMetaByTarget.delete(id) ||
      worktreeMetaByTarget.delete(JSON.stringify({ id, hostId: 'local' })),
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
      accountHome: testAccountHomeFor(req.agent === 'claude' ? 'claude' : 'codex')
    })
  )

  const hostState = installTestGroupStructuredSessionHost({
    onSessionClose: input.onSessionClose
  })

  return {
    db,
    runtime,
    groups: runtimeBotGroups(runtime),
    bots: { botPm, botCoder, botReviewer },
    repos,
    folderWorkspaces,
    worktreeMetaByTarget,
    ...hostState
  }
}

export async function gitTestExec(cwd: string, args: string[]): Promise<string> {
  const res = await runProcess({
    program: 'git',
    args: ['-c', 'core.quotepath=false', ...args],
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    timeoutMs: 15_000,
    maxOutputBytes: 128 * 1024
  })
  if (res.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed (${res.code}): ${res.stderr || res.stdout}`)
  }
  return res.stdout.trim()
}

export async function initTestGitRepo(
  repoDir: string,
  files: Record<string, string>,
  defaultBranch = 'main'
): Promise<{ canonicalRepoDir: string; initialSha: string }> {
  await mkdir(repoDir, { recursive: true })
  const canonicalRepoDir = await realpath(repoDir)
  await gitTestExec(canonicalRepoDir, ['init', '-b', defaultBranch])
  await gitTestExec(canonicalRepoDir, ['config', 'user.name', 'Orca M4 Test'])
  await gitTestExec(canonicalRepoDir, ['config', 'user.email', 'm4@orca.local'])
  for (const [relPath, content] of Object.entries(files)) {
    const fullPath = join(canonicalRepoDir, relPath)
    await mkdir(join(fullPath, '..'), { recursive: true })
    await writeFile(fullPath, content, 'utf8')
  }
  await gitTestExec(canonicalRepoDir, ['add', '.'])
  await gitTestExec(canonicalRepoDir, ['commit', '-m', 'Initial commit'])
  const initialSha = await gitTestExec(canonicalRepoDir, ['rev-parse', 'HEAD'])
  return { canonicalRepoDir, initialSha }
}

export function recordCompletedTestSessionTurn(
  sessionItems: Map<string, AgentJournalRenderItem[]>,
  sessionId: string,
  operationId: string,
  turnId: string,
  promptText: string,
  replyText: string
): void {
  const existing = sessionItems.get(sessionId) ?? []
  const seqBase = existing.length
  sessionItems.set(sessionId, [
    ...existing,
    {
      itemId: agentJournalSubmissionKey(operationId),
      revision: 1,
      sequence: seqBase + 1,
      observedAt: 100 + seqBase,
      turnScope: { kind: 'turn', turnItemId: turnId },
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: promptText }] }
    },
    {
      itemId: turnId,
      revision: 1,
      sequence: seqBase + 2,
      observedAt: 101 + seqBase,
      body: { kind: 'turn', turnId, state: 'completed', completedAt: 102 + seqBase }
    },
    {
      itemId: `reply-${turnId}`,
      revision: 1,
      sequence: seqBase + 3,
      observedAt: 102 + seqBase,
      turnScope: { kind: 'turn', turnItemId: turnId },
      body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: replyText }] }
    }
  ])
}

export function extractTestSentPromptText(body: unknown): string {
  if (typeof body === 'object' && body !== null && 'blocks' in body && Array.isArray(body.blocks)) {
    return body.blocks
      .flatMap((block: unknown) =>
        typeof block === 'object' &&
        block !== null &&
        'type' in block &&
        block.type === 'text' &&
        'text' in block &&
        typeof block.text === 'string'
          ? [block.text]
          : []
      )
      .join('\n')
  }
  return ''
}
