import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { BOT_ITEM_MAIL_SENDER } from '../../shared/bots/bot-item-mail-sender'
import type { Repo } from '../../shared/repository/repo-types'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey
} from '../../shared/workspace/identity/workspace-scope'
import { getRepoMainWorktreeId } from '../../shared/worktree/id'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { createStructuredMailboxPointerHost } from '../runtime/orchestration/mailbox/structured-pointer/structured-mailbox-pointer-host'
import { makeTestFolderWorkspace, setupTestGroupHarness } from './bot-group-projects.test-fixture'
import { botMailOwner } from './bot-group-runtime'
import { botHomeFolder, localBotHomeFilesystem, writeBotHome } from './bot-home'
import { journalSubmission } from './bot-journal-submission.test-fixture'
import { botTurnEnded } from './bot-turn-ended'

describe('M2 project-scoped bot groups, serialized folders, and squad templates', () => {
  let root: string
  const databases: OrchestrationDb[] = []

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-m2-project-groups-'))
  })

  afterEach(async () => {
    setStructuredAgentSessionHost(null)
    vi.restoreAllMocks()
    for (const db of databases.splice(0)) {
      db.close()
    }
    await rm(root, { recursive: true, force: true })
  })

  it('loads legacy BotGroup JSON without migration, enforces 3-state projectConfig updates + revision guard, and blocks Bot/Group Homes', async () => {
    const botsRoot = join(root, 'bots')
    const repoA: Repo = {
      id: 'repo-alpha',
      path: join(root, 'alpha-app'),
      displayName: 'Alpha App',
      badgeColor: '#2563eb',
      worktreeBaseRef: 'refs/heads/main',
      addedAt: 1,
      kind: 'git'
    }
    const repoB: Repo = {
      id: 'repo-beta',
      path: join(root, 'beta-app'),
      displayName: 'Beta App',
      badgeColor: '#16a34a',
      worktreeBaseRef: 'develop',
      addedAt: 2,
      kind: 'git'
    }
    const harness = setupTestGroupHarness({ botsRoot, repos: [repoA, repoB] })
    databases.push(harness.db)

    // 1. Raw pre-M2 SQLite JSON row without `projectConfig` or `roleKind` loads cleanly.
    harness.groups.store.db.prepare('INSERT INTO bot_groups(id, record) VALUES (?, ?)').run(
      'legacy-group-1',
      JSON.stringify({
        id: 'legacy-group-1',
        name: 'Legacy Chat',
        hostId: 'local',
        revision: 3,
        folder: 'legacy-home',
        folderWorkspaceId: 'fw-legacy-home',
        createdAt: 100,
        members: [{ botId: 'bot-pm', sessionId: 'bot-group-member-legacy-pm' }],
        replyMode: { kind: 'bot', botId: 'bot-pm' }
      })
    )
    harness.folderWorkspaces.push(
      makeTestFolderWorkspace({
        id: 'fw-legacy-home',
        projectGroupId: 'pg-bots',
        name: 'Legacy Chat',
        folderPath: join(botsRoot, 'legacy-home')
      })
    )

    const loadedLegacy = harness.groups.store.get('legacy-group-1')
    expect(loadedLegacy.projectConfig).toBeUndefined()
    expect(loadedLegacy.members).toEqual([
      { botId: 'bot-pm', sessionId: 'bot-group-member-legacy-pm' }
    ])

    // 2. Revision guard rejects stale edits before touching sessions.
    await expect(
      harness.groups.update({
        groupId: 'legacy-group-1',
        revision: 2,
        name: 'Stale Edit'
      })
    ).rejects.toThrow()

    // 3. Binding with bare worktree id normalizes to `worktree:<id>` and persists only logical IDs.
    const alphaMainId = getRepoMainWorktreeId(repoA)
    const boundAlpha = await harness.groups.update({
      groupId: 'legacy-group-1',
      revision: 3,
      memberRoles: { 'bot-pm': 'coordinator' },
      projectConfig: { targetWorkspaceId: alphaMainId }
    })
    expect(boundAlpha.revision).toBe(4)
    expect(boundAlpha.projectConfig).toEqual({
      targetWorkspaceId: worktreeWorkspaceKey(alphaMainId),
      repoId: 'repo-alpha',
      baseBranch: 'main',
      isolationMode: 'role-worktree'
    })
    const persistedJson: unknown = JSON.parse(
      String(
        harness.groups.store.db
          .prepare('SELECT record FROM bot_groups WHERE id = ?')
          .get('legacy-group-1')?.record
      )
    )
    expect(JSON.stringify(persistedJson)).not.toContain('workingDirectory')
    if (
      typeof persistedJson === 'object' &&
      persistedJson !== null &&
      'projectConfig' in persistedJson &&
      typeof persistedJson.projectConfig === 'object' &&
      persistedJson.projectConfig !== null
    ) {
      expect(Object.keys(persistedJson.projectConfig).sort()).toEqual([
        'baseBranch',
        'isolationMode',
        'repoId',
        'targetWorkspaceId'
      ])
    }

    // 4. `projectConfig: undefined` keeps current project binding intact.
    const keptBinding = await harness.groups.update({
      groupId: 'legacy-group-1',
      revision: boundAlpha.revision,
      name: 'Alpha Squad'
    })
    expect(keptBinding.name).toBe('Alpha Squad')
    expect(keptBinding.projectConfig).toEqual(boundAlpha.projectConfig)
    expect(keptBinding.members[0].sessionId).toBe(boundAlpha.members[0].sessionId)
    expect(keptBinding.members[0].roleKind).toBe('coordinator')

    // 5. Rebinding to Repo B switches targetWorkspaceId/repoId/baseBranch.
    const betaMainId = getRepoMainWorktreeId(repoB)
    const reboundBeta = await harness.groups.update({
      groupId: 'legacy-group-1',
      revision: keptBinding.revision,
      projectConfig: {
        targetWorkspaceId: worktreeWorkspaceKey(betaMainId),
        isolationMode: 'shared-serialized'
      }
    })
    expect(reboundBeta.projectConfig).toEqual({
      targetWorkspaceId: worktreeWorkspaceKey(betaMainId),
      repoId: 'repo-beta',
      baseBranch: 'develop',
      isolationMode: 'shared-serialized'
    })

    // 6. `projectConfig: null` unbinds and removes `projectConfig` from SQLite JSON.
    const unbound = await harness.groups.update({
      groupId: 'legacy-group-1',
      revision: reboundBeta.revision,
      projectConfig: null
    })
    expect(unbound.projectConfig).toBeUndefined()
    expect(harness.groups.store.get('legacy-group-1').projectConfig).toBeUndefined()

    // 7. Managed Bot Home and Bot Group Home workspaces are rejected as project targets.
    await expect(
      harness.groups.create({
        name: 'Bad Bot Home Target',
        botIds: ['bot-pm'],
        projectConfig: { targetWorkspaceId: folderWorkspaceKey('fw-bot-pm') }
      })
    ).rejects.toThrow(/Bot Home/)

    await expect(
      harness.groups.create({
        name: 'Bad Group Home Target',
        botIds: ['bot-pm'],
        projectConfig: { targetWorkspaceId: folderWorkspaceKey('fw-legacy-home') }
      })
    ).rejects.toThrow(/Bot Group Home/)

    // 8. Non-local SSH and WSL workspaces are rejected as local group project targets.
    const sshRepo: Repo = {
      id: 'repo-ssh',
      path: '/home/ubuntu/remote-app',
      displayName: 'SSH App',
      badgeColor: '#ef4444',
      connectionId: 'ssh-prod',
      executionHostId: 'ssh:ssh-prod',
      addedAt: 3,
      kind: 'git'
    }
    harness.repos.push(sshRepo)
    harness.folderWorkspaces.push(
      makeTestFolderWorkspace({
        id: 'fw-ssh',
        projectGroupId: 'pg-user',
        name: 'SSH Folder',
        folderPath: '/tmp/ssh-shadow',
        connectionId: 'ssh-prod',
        executionHostId: 'ssh:ssh-prod'
      }),
      makeTestFolderWorkspace({
        id: 'fw-wsl',
        projectGroupId: 'pg-user',
        name: 'WSL Folder',
        folderPath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\app'
      })
    )
    await expect(
      harness.groups.create({
        name: 'SSH Repo Group',
        botIds: ['bot-pm'],
        projectConfig: { targetWorkspaceId: worktreeWorkspaceKey(getRepoMainWorktreeId(sshRepo)) }
      })
    ).rejects.toThrow(/local workspaces/)
    await expect(
      harness.groups.create({
        name: 'SSH Folder Group',
        botIds: ['bot-pm'],
        projectConfig: { targetWorkspaceId: folderWorkspaceKey('fw-ssh') }
      })
    ).rejects.toThrow(/local workspaces/)
    await expect(
      harness.groups.create({
        name: 'WSL Folder Group',
        botIds: ['bot-pm'],
        projectConfig: { targetWorkspaceId: folderWorkspaceKey('fw-wsl') }
      })
    ).rejects.toThrow(/local workspaces/)
  })

  it('wires sessionTarget across create, member join, thread creation, and lossless legacy group migration with zero external directory pollution', async () => {
    const botsRoot = join(root, 'bots')
    const projectDir = join(root, '项目 Workspace', 'orca-clean-project')
    await mkdir(projectDir, { recursive: true })
    await writeFile(join(projectDir, 'README.md'), '# Clean Project\n')

    const repo: Repo = {
      id: 'repo-clean',
      path: projectDir,
      displayName: 'Clean Project',
      badgeColor: '#0ea5e9',
      worktreeBaseRef: 'main',
      addedAt: 1,
      kind: 'git'
    }
    const harness = setupTestGroupHarness({ botsRoot, repos: [repo] })
    databases.push(harness.db)

    for (const bot of [harness.bots.botPm, harness.bots.botCoder]) {
      const home = botHomeFolder(bot, botsRoot)
      await writeBotHome(localBotHomeFilesystem, home, bot, undefined, botsRoot)
    }

    const mainWorktreeKey = worktreeWorkspaceKey(getRepoMainWorktreeId(repo))

    const created = await harness.groups.create({
      name: 'Clean Squad',
      botIds: ['bot-pm'],
      replyMode: { kind: 'all' },
      memberRoles: { 'bot-pm': 'coordinator' },
      projectConfig: { targetWorkspaceId: mainWorktreeKey }
    })
    expect(created.replyMode).toEqual({ kind: 'all' })
    expect(created.members[0].roleKind).toBe('coordinator')
    expect(harness.createdRecords.get(created.members[0].sessionId)).toMatchObject({
      botId: 'bot-pm',
      location: { workspaceId: mainWorktreeKey, workspaceKind: 'git-worktree' },
      launchDirectory: projectDir
    })

    const withCoder = await harness.groups.update({
      groupId: created.id,
      revision: created.revision,
      botIds: ['bot-pm', 'bot-coder'],
      memberRoles: { 'bot-pm': 'coordinator', 'bot-coder': 'coder' }
    })
    const coderMember = withCoder.members.find((m) => m.botId === 'bot-coder')!
    expect(coderMember.roleKind).toBe('coder')
    expect(harness.createdRecords.get(coderMember.sessionId)).toMatchObject({
      botId: 'bot-coder',
      location: { workspaceId: mainWorktreeKey, workspaceKind: 'git-worktree' },
      launchDirectory: projectDir
    })

    const { group: withThread } = await harness.groups.newThread(created.id)
    for (const threadMember of withThread.threads![0].members) {
      expect(harness.createdRecords.get(threadMember.sessionId)).toMatchObject({
        botId: threadMember.botId,
        location: { workspaceId: mainWorktreeKey, workspaceKind: 'git-worktree' },
        launchDirectory: projectDir
      })
    }
    expect(withThread.threads![0].members.map((m) => m.roleKind)).toEqual(['coordinator', 'coder'])

    const legacy = await harness.groups.create({
      name: 'Unbound Legacy',
      botIds: ['bot-pm', 'bot-coder'],
      replyMode: { kind: 'mentions' },
      memberRoles: { 'bot-pm': 'coordinator', 'bot-coder': 'coder' }
    })
    const oldMainSessionPm = legacy.members[0].sessionId
    const oldMainSessionCoder = legacy.members[1].sessionId
    expect(harness.createdRecords.get(oldMainSessionPm)?.launchDirectory).toBeUndefined()

    const { threadId: legacyThreadId, group: legacyWithThread } = await harness.groups.newThread(
      legacy.id
    )
    const oldThreadSessionPm = legacyWithThread.threads![0].members[0].sessionId

    const opId = 'op-legacy-turn-1'
    harness.sessionSubmissions.set(oldMainSessionPm, [journalSubmission({ clientMessageId: opId })])
    const assistantRow: AgentJournalRenderItem = {
      itemId: 'msg-item-1',
      revision: 1,
      sequence: 2,
      observedAt: 20,
      turnScope: { kind: 'turn', turnItemId: 'turn-item-1' },
      body: {
        kind: 'message',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'See [README.md](README.md)' }]
      }
    }
    const turnRow: AgentJournalRenderItem = {
      itemId: 'turn-item-1',
      revision: 1,
      sequence: 1,
      observedAt: 15,
      body: {
        kind: 'turn',
        turnId: 'turn-1',
        state: 'completed',
        startedAt: 10,
        completedAt: 20
      }
    }
    const promptRow: AgentJournalRenderItem = {
      itemId: agentJournalSubmissionKey(opId),
      revision: 1,
      sequence: 0,
      observedAt: 10,
      turnScope: { kind: 'turn', turnItemId: 'turn-item-1' },
      body: {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: 'Summarize docs' }]
      }
    }
    harness.sessionItems.set(oldMainSessionPm, [promptRow, turnRow, assistantRow])

    harness.groups.store.append({
      id: 'msg-legacy-1',
      groupId: legacy.id,
      author: { kind: 'owner' },
      text: 'Summarize docs',
      createdAt: 10,
      turns: [
        {
          operationId: opId,
          botId: 'bot-pm',
          botName: 'PM',
          avatar: null,
          agent: 'codex',
          sessionId: oldMainSessionPm
        }
      ]
    })

    const migrated = await harness.groups.update({
      groupId: legacy.id,
      revision: legacyWithThread.revision,
      projectConfig: { targetWorkspaceId: mainWorktreeKey }
    })

    expect(migrated.replyMode).toEqual({ kind: 'mentions' })
    expect(migrated.members.map((m) => ({ botId: m.botId, roleKind: m.roleKind }))).toEqual([
      { botId: 'bot-pm', roleKind: 'coordinator' },
      { botId: 'bot-coder', roleKind: 'coder' }
    ])
    expect(migrated.formerSessionIds).toEqual([oldMainSessionPm, oldMainSessionCoder])
    expect(migrated.threads?.[0]?.id).toBe(legacyThreadId)
    expect(migrated.threads?.[0]?.formerSessionIds).toContain(oldThreadSessionPm)
    expect(harness.closedSessionIds).toEqual(
      expect.arrayContaining([oldMainSessionPm, oldMainSessionCoder, oldThreadSessionPm])
    )

    for (const activeMember of [...migrated.members, ...migrated.threads![0].members]) {
      expect(activeMember.sessionId).not.toBe(oldMainSessionPm)
      expect(harness.createdRecords.get(activeMember.sessionId)).toMatchObject({
        botId: activeMember.botId,
        location: { workspaceId: mainWorktreeKey, workspaceKind: 'git-worktree' },
        launchDirectory: projectDir
      })
    }

    const preservedMessages = harness.groups.store.roomMessages(legacy.id, undefined)
    expect(preservedMessages).toHaveLength(1)
    expect(preservedMessages[0].text).toBe('Summarize docs')
    expect(preservedMessages[0].turns[0].sessionId).toBe(oldMainSessionPm)
    expect(preservedMessages[0].turns[0].frozenItems).toEqual([promptRow, turnRow, assistantRow])
    expect(await readdir(projectDir)).toEqual(['README.md'])
  })

  it('strictly serializes active turn execution in shared-serialized mode and releases cleanly on error or stop', async () => {
    const botsRoot = join(root, 'bots')
    const sharedFolder = join(root, 'shared-docs')
    await mkdir(sharedFolder, { recursive: true })

    const harness = setupTestGroupHarness({
      botsRoot,
      folderWorkspaces: [
        makeTestFolderWorkspace({
          id: 'fw-shared-docs',
          projectGroupId: 'pg-user',
          name: 'Shared Docs',
          folderPath: sharedFolder
        })
      ]
    })
    databases.push(harness.db)

    const admittedOrder: string[] = []
    harness.setSendBehavior(async (sessionId, operationId) => {
      const botId = harness.createdRecords.get(sessionId)?.botId ?? sessionId
      admittedOrder.push(`${botId}:${operationId}`)
      return botId === 'bot-coder' ? 'refuse' : 'accept'
    })

    const group = await harness.groups.create({
      name: 'Docs Squad',
      botIds: ['bot-pm', 'bot-coder', 'bot-rev'],
      replyMode: { kind: 'all' },
      projectConfig: {
        targetWorkspaceId: folderWorkspaceKey('fw-shared-docs'),
        isolationMode: 'role-worktree'
      }
    })
    expect(group.projectConfig).toEqual({
      targetWorkspaceId: 'folder:fw-shared-docs',
      isolationMode: 'shared-serialized'
    })

    const sessionPm = group.members.find((m) => m.botId === 'bot-pm')!.sessionId
    const sessionRev = group.members.find((m) => m.botId === 'bot-rev')!.sessionId

    const msg1 = await harness.groups.send({
      groupId: group.id,
      revision: group.revision,
      messageId: randomUUID(),
      text: 'Draft architecture notes'
    })
    const msg2 = await harness.groups.send({
      groupId: group.id,
      revision: group.revision,
      messageId: randomUUID(),
      text: '@PM follow-up pass'
    })

    await vi.waitFor(() => {
      expect(admittedOrder).toHaveLength(1)
    })
    for (let tick = 0; tick < 12; tick++) {
      await Promise.resolve()
    }
    expect(admittedOrder).toEqual([`bot-pm:${msg1.turns[0].operationId}`])
    expect(harness.groups.holdsSerializedMail(sessionRev)).toBe(true)

    botTurnEnded(harness.runtime, sessionPm, 'turn-pm-1')
    await vi.waitFor(() => {
      expect(admittedOrder).toEqual([
        `bot-pm:${msg1.turns[0].operationId}`,
        `bot-coder:${msg1.turns[1].operationId}`,
        `bot-rev:${msg1.turns[2].operationId}`
      ])
    })

    await harness.groups.stop(group.id)
    expect(harness.cancelledSessionIds).toContain(sessionRev)
    await vi.waitFor(() => {
      const storedMsg2 = harness.groups.store.message(msg2.id)
      expect(storedMsg2?.turns[0].failure?.code).toBe('groupTurnInactive')
    })
    expect(admittedOrder).toHaveLength(3)
    expect(harness.groups.holdsSerializedMail(sessionPm)).toBe(false)

    // Refused peer mail releases `state.active` via `afterSend`, and concurrent mail contention returns `{ kind: 'refused' }` without throwing.
    const sessionCoder = group.members.find((m) => m.botId === 'bot-coder')!.sessionId
    const seedItemMail = (toSession: string, id: string) => {
      harness.db.insertMessage({
        id,
        from: BOT_ITEM_MAIL_SENDER,
        to: `orca_session_id:${toSession}`,
        type: 'status',
        subject: id,
        body: 'Check item',
        orcaAuthored: 'item-mail'
      })
      return id
    }
    const mailCoderId = seedItemMail(sessionCoder, 'item-mail-coder')
    const mailPmId = seedItemMail(sessionPm, 'item-mail-pm')
    const mailRevId = seedItemMail(sessionRev, 'item-mail-rev')

    const pointerHost = createStructuredMailboxPointerHost(botMailOwner(harness.runtime))
    const mailBody = (sessionId: string, messageId: string) => ({
      kind: 'message' as const,
      role: 'user' as const,
      blocks: [{ type: 'text' as const, text: 'Mail notice' }],
      from: {
        kind: 'agent' as const,
        senders: [],
        orchestration: {
          message: 'mail-notice' as const,
          mailbox: `orca_session_id:${sessionId}`,
          dispatchId: null,
          messages: [{ messageId, runId: '', from: BOT_ITEM_MAIL_SENDER }]
        }
      }
    })

    // 1) Refused mail send to `bot-coder` releases the claimed serialized slot instead of deadlocking.
    const refusedMail = await pointerHost.send({
      sessionId: sessionCoder,
      dispatchId: null,
      operationId: 'op-mail-refused',
      expectedRuntimeFence: 1,
      body: mailBody(sessionCoder, mailCoderId),
      stillOwed: () => true
    })
    expect(refusedMail).toEqual({ kind: 'refused' })
    expect(harness.groups.holdsSerializedMail(sessionPm)).toBe(false)

    // 2) Concurrent redrive of 2 members: winner claims slot (`sent`), contender hits `mailHeld` in `beforeRun` and cleanly resolves `{ kind: 'refused' }`.
    const [firstMail, secondMail] = await Promise.all([
      pointerHost.send({
        sessionId: sessionPm,
        dispatchId: null,
        operationId: 'op-mail-pm',
        expectedRuntimeFence: 1,
        body: mailBody(sessionPm, mailPmId),
        stillOwed: () => true
      }),
      pointerHost.send({
        sessionId: sessionRev,
        dispatchId: null,
        operationId: 'op-mail-rev',
        expectedRuntimeFence: 1,
        body: mailBody(sessionRev, mailRevId),
        stillOwed: () => true
      })
    ])
    expect(firstMail).toEqual({ kind: 'sent', state: 'accepted' })
    expect(secondMail).toEqual({ kind: 'refused' })
    botTurnEnded(harness.runtime, sessionPm, 'turn-mail-pm')
    expect(harness.groups.holdsSerializedMail(sessionRev)).toBe(false)
    for (let tick = 0; tick < 8; tick++) {
      await Promise.resolve()
    }
  })

  it('persists Squad Templates in SQLite, enforces single isDefault, and prefills createBotGroup roles & replyMode', async () => {
    const botsRoot = join(root, 'bots')
    const projectDir = join(root, 'template-project')
    await mkdir(projectDir, { recursive: true })
    const repo: Repo = {
      id: 'repo-tpl',
      path: projectDir,
      displayName: 'Template Project',
      badgeColor: '#8b5cf6',
      worktreeBaseRef: 'main',
      addedAt: 1,
      kind: 'git'
    }
    const harness = setupTestGroupHarness({ botsRoot, repos: [repo] })
    databases.push(harness.db)

    expect(await harness.groups.listTemplates()).toEqual([])

    const first = await harness.groups.saveTemplate({
      name: 'Core Trio',
      members: [
        { botId: 'bot-pm', roleKind: 'coordinator' },
        { botId: 'bot-coder', roleKind: 'coder' },
        { botId: 'bot-rev', roleKind: 'reviewer' }
      ],
      replyMode: { kind: 'bot', botId: 'bot-pm' },
      isDefault: true
    })
    expect(first.template.isDefault).toBe(true)

    const second = await harness.groups.saveTemplate({
      name: 'Fast Pair',
      members: [
        { botId: 'bot-pm', roleKind: 'coordinator' },
        { botId: 'bot-coder', roleKind: 'coder' }
      ],
      replyMode: { kind: 'mentions' },
      isDefault: true
    })
    expect(second.templates.map((t) => ({ name: t.name, isDefault: t.isDefault }))).toEqual([
      { name: 'Fast Pair', isDefault: true },
      { name: 'Core Trio', isDefault: false }
    ])

    const updatedSecond = await harness.groups.saveTemplate({
      id: second.template.id,
      name: 'Fast Squad',
      members: [
        { botId: 'bot-pm', roleKind: 'coordinator' },
        { botId: 'bot-coder', roleKind: 'coder' },
        { botId: 'bot-rev', roleKind: 'reviewer' }
      ],
      replyMode: { kind: 'bot', botId: 'bot-pm' }
    })
    expect(updatedSecond.template.isDefault).toBe(true)
    expect(updatedSecond.templates.filter((t) => t.isDefault)).toHaveLength(1)

    const defaultTpl = (await harness.groups.listTemplates()).find((t) => t.isDefault)!
    const memberRoles = Object.fromEntries(
      defaultTpl.members.flatMap((m) => (m.roleKind ? [[m.botId, m.roleKind]] : []))
    )
    const group = await harness.groups.create({
      name: 'Template Launched',
      botIds: defaultTpl.members.map((m) => m.botId),
      replyMode: defaultTpl.replyMode,
      memberRoles,
      projectConfig: { targetWorkspaceId: worktreeWorkspaceKey(getRepoMainWorktreeId(repo)) }
    })
    expect(group.replyMode).toEqual({ kind: 'bot', botId: 'bot-pm' })
    expect(group.members.map((m) => ({ botId: m.botId, roleKind: m.roleKind }))).toEqual([
      { botId: 'bot-pm', roleKind: 'coordinator' },
      { botId: 'bot-coder', roleKind: 'coder' },
      { botId: 'bot-rev', roleKind: 'reviewer' }
    ])

    const afterDelete = await harness.groups.deleteTemplate(second.template.id)
    expect(afterDelete.deleted).toBe(true)
    expect(afterDelete.templates.map((t) => t.name)).toEqual(['Core Trio'])
    expect(await readdir(projectDir)).toEqual([])
  })
})
