import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  computeBotGroupMemberCapacity,
  isBotGroupRotationMessage,
  resolveBotGroupCurrentPhase,
  startsBotGroupRequest
} from '../../shared/bots/bot-group'
import type { Repo } from '../../shared/repository/repo-types'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey
} from '../../shared/workspace/identity/workspace-scope'
import { getRepoMainWorktreeId } from '../../shared/worktree/id'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { estimateHandoffTokens, HANDOFF_CARD_MAX_TOKENS } from './bot-group-handoff-card-builder'
import { resolveBotGroupSessionLaunchContext } from './bot-group-member-runtime'
import { makeTestFolderWorkspace, setupTestGroupHarness } from './bot-group-projects.test-fixture'
import { botHomeFolder, localBotHomeFilesystem, writeBotHome } from './bot-home'
import { journalSubmission } from './bot-journal-submission.test-fixture'
import { botStructuredSessionWiring } from './bot-structured-session-wiring'
import { NO_BOT_CHAT_JOURNAL } from './bot-turn-rows'

function extractSentPromptText(body: unknown): string {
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

describe('M3 role-persistent session rotation, handoff cards, and capacity lights', () => {
  let root: string
  const databases: OrchestrationDb[] = []
  const savedEnv = new Map<string, string | undefined>()

  function overrideEnv(key: string, value: string | undefined): void {
    if (!savedEnv.has(key)) {
      savedEnv.set(key, process.env[key])
    }
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-m3-rotation-'))
  })

  afterEach(async () => {
    for (const [key, value] of savedEnv.entries()) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
    savedEnv.clear()
    setStructuredAgentSessionHost(null)
    vi.restoreAllMocks()
    for (const db of databases.splice(0)) {
      db.close()
    }
    await rm(root, { recursive: true, force: true })
  })

  it('rotates a single member session with CLI/model runtimeOverride while preserving Bot Home identity, excluding pre-rotation bloat, and keeping target project clean', async () => {
    const botsRoot = join(root, 'bots')
    const projectDir = join(root, 'clean-repo')
    await mkdir(join(projectDir, 'src'), { recursive: true })
    await writeFile(join(projectDir, 'README.md'), '# Clean App\n')
    await writeFile(join(projectDir, 'src', 'app.ts'), 'export const v = 1\n')

    const repo: Repo = {
      id: 'repo-app',
      path: projectDir,
      displayName: 'Clean App',
      badgeColor: '#2563eb',
      worktreeBaseRef: 'main',
      addedAt: 1,
      kind: 'git'
    }
    const harness = setupTestGroupHarness({ botsRoot, repos: [repo] })
    databases.push(harness.db)

    for (const bot of [harness.bots.botPm, harness.bots.botCoder, harness.bots.botReviewer]) {
      const home = botHomeFolder(bot, botsRoot)
      await writeBotHome(localBotHomeFilesystem, home, bot, undefined, botsRoot)
    }
    const coderHome = botHomeFolder(harness.bots.botCoder, botsRoot)
    await writeFile(join(coderHome, 'SOUL.md'), 'You are Frontend Specialist.\n')
    await writeFile(join(coderHome, 'MEMORY.md'), '- 2026-11-30 Use semantic design tokens.\n')
    const botJsonBefore = await readFile(join(coderHome, 'bot.json'), 'utf8')

    const mainKey = worktreeWorkspaceKey(getRepoMainWorktreeId(repo))
    const group = await harness.groups.create({
      name: 'App Squad',
      botIds: ['bot-pm', 'bot-coder', 'bot-rev'],
      replyMode: { kind: 'mentions' },
      memberRoles: { 'bot-pm': 'coordinator', 'bot-coder': 'coder', 'bot-rev': 'reviewer' },
      projectConfig: { targetWorkspaceId: mainKey }
    })

    const initialPmSession = group.members.find((m) => m.botId === 'bot-pm')!.sessionId
    const initialCoderSession = group.members.find((m) => m.botId === 'bot-coder')!.sessionId
    const initialRevSession = group.members.find((m) => m.botId === 'bot-rev')!.sessionId
    expect(harness.createdRecords.get(initialCoderSession)?.provider).toBe('claude')

    // Pre-rotation message with distinctive bloat marker that must NOT leak into rotated session.
    const msgBefore = await harness.groups.send({
      groupId: group.id,
      revision: group.revision,
      messageId: randomUUID(),
      text: '@Coder OLD_PHASE_BLOAT_TRANSCRIPT_99281 build header skeleton'
    })
    await vi.waitFor(() => {
      expect(
        harness.sentBodies.has(`${initialCoderSession}:${msgBefore.turns[0].operationId}`)
      ).toBe(true)
    })
    // Settle the pre-rotation turn with a saved reply and journal items so frozenItems are snapshotted.
    const opBefore = msgBefore.turns[0].operationId
    const turnItemId = 'turn-coder-pre-1'
    const frozenPrompt: AgentJournalRenderItem = {
      itemId: agentJournalSubmissionKey(opBefore),
      revision: 1,
      sequence: 1,
      observedAt: 10,
      turnScope: { kind: 'turn', turnItemId },
      body: {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: msgBefore.text }]
      }
    }
    const frozenTurn: AgentJournalRenderItem = {
      itemId: turnItemId,
      revision: 1,
      sequence: 2,
      observedAt: 11,
      body: { kind: 'turn', turnId: turnItemId, state: 'completed', completedAt: 12 }
    }
    const frozenReply: AgentJournalRenderItem = {
      itemId: 'msg-coder-pre-1',
      revision: 1,
      sequence: 3,
      observedAt: 12,
      turnScope: { kind: 'turn', turnItemId },
      body: {
        kind: 'message',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'Header skeleton landed in src/app.ts.' }]
      }
    }
    harness.sessionItems.set(initialCoderSession, [frozenPrompt, frozenTurn, frozenReply])
    harness.groups.store.update({
      ...harness.groups.store.message(msgBefore.id)!,
      turns: msgBefore.turns.map((t) => ({
        ...t,
        reply: 'Header skeleton landed in src/app.ts.'
      }))
    })

    const preview = await harness.groups.prepareRotation({
      groupId: group.id,
      mode: 'single_member',
      botId: 'bot-coder',
      runtimeOverride: { agent: 'codex', model: 'gpt-5.3-codex' }
    })
    expect(preview.currentPhase).toBe(1)
    expect(preview.nextPhase).toBe(1)
    expect(preview.inFlightBotIds).toEqual([])
    expect(preview.targetMembers).toHaveLength(1)
    expect(preview.targetMembers[0]).toMatchObject({
      botId: 'bot-coder',
      botName: 'Coder',
      previousAgent: 'claude',
      nextAgent: 'codex',
      nextModel: 'gpt-5.3-codex',
      inFlight: false
    })

    const confirmedMarkdown = [
      '## 已完成',
      '- 完成顶部栏骨架 `src/app.ts`',
      '',
      '## 代码与分支状态',
      '- 分支 `main`，准备切到 Codex 继续实现状态灯',
      '',
      '## 技术约定',
      '- 严格复用语义化 Token，零外部目录污染',
      '',
      '## 下一步待办',
      '- 实现成员容量状态灯与分割卡交互'
    ].join('\n')

    const rotated = await harness.groups.rotateSession({
      groupId: group.id,
      revision: group.revision,
      mode: 'single_member',
      botId: 'bot-coder',
      runtimeOverride: { agent: 'codex', model: 'gpt-5.3-codex' },
      handoffMarkdown: confirmedMarkdown
    })

    const nextCoderMember = rotated.group.members.find((m) => m.botId === 'bot-coder')!
    expect(nextCoderMember.sessionId).not.toBe(initialCoderSession)
    expect(nextCoderMember.runtimeOverride).toEqual({
      agent: 'codex',
      model: 'gpt-5.3-codex'
    })
    expect(nextCoderMember.currentHandoffCardId).toBe(rotated.handoffCard.id)
    expect(nextCoderMember.archivedSessions).toEqual([
      expect.objectContaining({
        sessionId: initialCoderSession,
        phase: 1,
        agent: 'claude',
        handoffCardId: rotated.handoffCard.id,
        fromSequence: msgBefore.sequence,
        toSequence: msgBefore.sequence
      })
    ])
    // Sibling members stay untouched.
    expect(rotated.group.members.find((m) => m.botId === 'bot-pm')!.sessionId).toBe(
      initialPmSession
    )
    expect(rotated.group.members.find((m) => m.botId === 'bot-rev')!.sessionId).toBe(
      initialRevSession
    )

    // Outgoing session closed cleanly (Windows handle safety) and recorded in formerSessionIds + frozenItems.
    expect(harness.closedSessionIds).toContain(initialCoderSession)
    expect(rotated.group.formerSessionIds).toContain(initialCoderSession)
    const archivedMsg = harness.groups.store.message(msgBefore.id)!
    expect(archivedMsg.turns[0].revoked).toBe(true)
    expect(archivedMsg.turns[0].frozenItems).toEqual([frozenPrompt, frozenTurn, frozenReply])

    // New structured session runs on Codex + gpt-5.3-codex in projectDir while Bot Home files stay untouched.
    const nextRecord = harness.createdRecords.get(nextCoderMember.sessionId)!
    expect(nextRecord).toMatchObject({
      botId: 'bot-coder',
      provider: 'codex',
      launchDirectory: projectDir,
      location: { workspaceId: mainKey, workspaceKind: 'git-worktree' }
    })
    expect(harness.createdOptions.get(nextCoderMember.sessionId)).toMatchObject({
      model: 'gpt-5.3-codex'
    })
    expect(await readFile(join(coderHome, 'bot.json'), 'utf8')).toBe(botJsonBefore)
    expect(await readFile(join(coderHome, 'SOUL.md'), 'utf8')).toBe(
      'You are Frontend Specialist.\n'
    )
    expect((await readdir(projectDir)).sort()).toEqual(['README.md', 'src'])

    // Timeline divider message is stored inline and never acts as an owner request.
    expect(isBotGroupRotationMessage(rotated.message)).toBe(true)
    expect(startsBotGroupRequest(rotated.message)).toBe(false)
    expect(rotated.message.turns).toEqual([])
    expect(rotated.message.rotation).toEqual({
      kind: 'session_rotated',
      botId: 'bot-coder',
      botName: 'Coder',
      phase: 1,
      handoffCardId: rotated.handoffCard.id,
      handoffMarkdown: confirmedMarkdown,
      previousSessionId: initialCoderSession,
      nextSessionId: nextCoderMember.sessionId,
      previousAgent: 'claude',
      nextAgent: 'codex',
      nextModel: 'gpt-5.3-codex'
    })
    expect((await harness.groups.listHandoffCards({ groupId: group.id })).handoffCards).toEqual([
      rotated.handoffCard
    ])

    // Session launch instructions combine Bot Home SOUL/MEMORY + Codex rules + Group Role + Handoff Card.
    const wiring = botStructuredSessionWiring({
      store: () => ({
        getBots: () => [harness.bots.botCoder],
        getRepos: () => [repo]
      }),
      bots: harness.runtime.bots,
      chats: NO_BOT_CHAT_JOURNAL,
      work: harness.runtime.botWork,
      lookAround: harness.runtime.lookAround,
      turnReplied: () => {},
      botsRoot: () => botsRoot,
      sessionExtraInstructions: (sid) =>
        resolveBotGroupSessionLaunchContext(
          harness.groups.store.memberOf(sid),
          harness.groups.metaStore
        )
    })
    const instructions = await wiring.resolveSessionInstructions(nextRecord, projectDir, null, true)
    expect(instructions).toContain('You are Frontend Specialist.')
    expect(instructions).toContain('Use semantic design tokens.')
    expect(instructions).toContain('--agent codex')
    expect(instructions).toContain('Group role: coder.')
    expect(instructions).toContain('实现成员容量状态灯与分割卡交互')
    expect(instructions).not.toContain('OLD_PHASE_BLOAT_TRANSCRIPT_99281')

    // First post-rotation turn uses overridden agent `codex`, injects compact handoff card, and quotes `[]` (no pre-rotation bloat!).
    const msgAfter1 = await harness.groups.send({
      groupId: group.id,
      revision: rotated.group.revision,
      messageId: randomUUID(),
      text: '@Coder wire status lights now'
    })
    expect(msgAfter1.turns[0].agent).toBe('codex')
    expect(msgAfter1.turns[0].sessionId).toBe(nextCoderMember.sessionId)
    await vi.waitFor(() => {
      expect(
        harness.sentBodies.has(`${nextCoderMember.sessionId}:${msgAfter1.turns[0].operationId}`)
      ).toBe(true)
    })
    const firstTurnText = extractSentPromptText(
      harness.sentBodies.get(`${nextCoderMember.sessionId}:${msgAfter1.turns[0].operationId}`)
    )
    expect(firstTurnText).toContain('实现成员容量状态灯与分割卡交互')
    expect(firstTurnText).toContain('<quoted_room_history>\n[]\n</quoted_room_history>')
    expect(firstTurnText).not.toContain('OLD_PHASE_BLOAT_TRANSCRIPT_99281')

    // Delete group also cleans up worker SQLite bot_group_handoff_cards rows.
    await harness.groups.delete(group.id)
    expect(await harness.groups.metaStore().listHandoffCards(group.id)).toEqual([])
    expect(await harness.groups.metaStore().getHandoffCard(rotated.handoffCard.id)).toBeNull()
  })

  it('supports whole-group phase rotation incrementing currentPhase for both project-bound and unbound groups', async () => {
    const botsRoot = join(root, 'bots')
    const folderDir = join(root, 'bound-folder')
    await mkdir(folderDir, { recursive: true })

    const harness = setupTestGroupHarness({
      botsRoot,
      folderWorkspaces: [
        makeTestFolderWorkspace({
          id: 'fw-bound',
          projectGroupId: 'pg-user',
          name: 'Bound Folder',
          folderPath: folderDir
        })
      ]
    })
    databases.push(harness.db)

    const boundGroup = await harness.groups.create({
      name: 'Bound Phase Squad',
      botIds: ['bot-pm', 'bot-coder'],
      replyMode: { kind: 'all' },
      projectConfig: { targetWorkspaceId: folderWorkspaceKey('fw-bound') }
    })
    const unboundGroup = await harness.groups.create({
      name: 'Unbound Phase Squad',
      botIds: ['bot-pm', 'bot-rev'],
      replyMode: { kind: 'mentions' }
    })

    const boundPreview = await harness.groups.prepareRotation({
      groupId: boundGroup.id,
      mode: 'phase'
    })
    expect(boundPreview.currentPhase).toBe(1)
    expect(boundPreview.nextPhase).toBe(2)

    const rotatedBound = await harness.groups.rotateSession({
      groupId: boundGroup.id,
      revision: boundGroup.revision,
      mode: 'phase',
      handoffMarkdown: boundPreview.handoffMarkdown
    })
    expect(rotatedBound.group.currentPhase).toBe(2)
    expect(rotatedBound.group.projectConfig?.currentPhase).toBe(2)
    expect(resolveBotGroupCurrentPhase(rotatedBound.group)).toBe(2)
    expect(rotatedBound.message.rotation).toMatchObject({
      kind: 'phase_started',
      phase: 2
    })
    if (rotatedBound.message.rotation?.kind === 'phase_started') {
      expect(rotatedBound.message.rotation.rotatedMembers).toHaveLength(2)
    }
    expect(rotatedBound.group.formerSessionIds).toEqual(boundGroup.members.map((m) => m.sessionId))

    // Unbound group also increments currentPhase cleanly without synthesizing projectConfig.
    const unboundPreview = await harness.groups.prepareRotation({
      groupId: unboundGroup.id,
      mode: 'phase'
    })
    expect(unboundPreview.currentPhase).toBe(1)
    expect(unboundPreview.nextPhase).toBe(2)

    const rotatedUnbound = await harness.groups.rotateSession({
      groupId: unboundGroup.id,
      revision: unboundGroup.revision,
      mode: 'phase',
      handoffMarkdown: unboundPreview.handoffMarkdown
    })
    expect(rotatedUnbound.group.currentPhase).toBe(2)
    expect(rotatedUnbound.group.projectConfig).toBeUndefined()
    expect(resolveBotGroupCurrentPhase(rotatedUnbound.group)).toBe(2)
  })

  it('refuses rotation while a turn is running unless abortInFlight is true, and cleanly releases shared-serialized locks on abort', async () => {
    const botsRoot = join(root, 'bots')
    const sharedDir = join(root, 'serialized-dir')
    await mkdir(sharedDir, { recursive: true })

    const harness = setupTestGroupHarness({
      botsRoot,
      folderWorkspaces: [
        makeTestFolderWorkspace({
          id: 'fw-serial',
          projectGroupId: 'pg-user',
          name: 'Serial Dir',
          folderPath: sharedDir
        })
      ]
    })
    databases.push(harness.db)

    const admitted: string[] = []
    harness.setSendBehavior(async (sessionId, operationId) => {
      const botId = harness.createdRecords.get(sessionId)?.botId ?? sessionId
      admitted.push(`${botId}:${operationId}`)
      return 'accept'
    })

    const group = await harness.groups.create({
      name: 'Serial Rotation Squad',
      botIds: ['bot-pm', 'bot-coder'],
      replyMode: { kind: 'all' },
      projectConfig: { targetWorkspaceId: folderWorkspaceKey('fw-serial') }
    })
    const oldPmSession = group.members.find((m) => m.botId === 'bot-pm')!.sessionId
    const oldCoderSession = group.members.find((m) => m.botId === 'bot-coder')!.sessionId

    const inflightMsg = await harness.groups.send({
      groupId: group.id,
      revision: group.revision,
      messageId: randomUUID(),
      text: 'Write shared spec'
    })
    await vi.waitFor(() => {
      expect(admitted).toEqual([`bot-pm:${inflightMsg.turns[0].operationId}`])
    })

    const prep = await harness.groups.prepareRotation({
      groupId: group.id,
      mode: 'phase'
    })
    expect(prep.inFlightBotIds).toEqual(['bot-pm', 'bot-coder'])

    // Refuses when abortInFlight is omitted/false.
    await expect(
      harness.groups.rotateSession({
        groupId: group.id,
        revision: group.revision,
        mode: 'phase',
        handoffMarkdown: prep.handoffMarkdown
      })
    ).rejects.toThrow(/running a turn/)

    // Succeeds with abortInFlight: true, cancels active session, closes old sessions, and releases serializer lock!
    const abortedRotation = await harness.groups.rotateSession({
      groupId: group.id,
      revision: group.revision,
      mode: 'phase',
      handoffMarkdown: prep.handoffMarkdown,
      abortInFlight: true
    })
    expect(harness.cancelledSessionIds).toContain(oldPmSession)
    expect(harness.closedSessionIds).toEqual(
      expect.arrayContaining([oldPmSession, oldCoderSession])
    )
    const newPmSession = abortedRotation.group.members.find((m) => m.botId === 'bot-pm')!.sessionId
    expect(harness.groups.holdsSerializedMail(newPmSession)).toBe(false)

    // Subsequent send on the new phase immediately acquires the shared-serialized lock without deadlock!
    const postRotateMsg = await harness.groups.send({
      groupId: group.id,
      revision: abortedRotation.group.revision,
      messageId: randomUUID(),
      text: '@PM start phase 2 cleanly'
    })
    await vi.waitFor(() => {
      expect(admitted).toContain(`bot-pm:${postRotateMsg.turns[0].operationId}`)
    })
  })

  it('builds bounded 300-600 token handoff cards for Chinese/space Git repos, unborn HEAD repos, and plain folders without polluting repo status', async () => {
    const botsRoot = join(root, 'bots')
    const cnGitDir = join(root, '中文 工作区', '智能协作 3.0')
    const unbornGitDir = join(root, '未提交 仓库')
    const plainDir = join(root, '纯文档 目录')
    await mkdir(cnGitDir, { recursive: true })
    await mkdir(unbornGitDir, { recursive: true })
    await mkdir(plainDir, { recursive: true })

    const gitConfig = join(root, 'handoff.gitconfig')
    await writeFile(
      gitConfig,
      '[user]\n\tname = 研发测试\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n'
    )
    overrideEnv('GIT_CONFIG_NOSYSTEM', '1')
    overrideEnv('GIT_CONFIG_GLOBAL', gitConfig)

    await runProcess({ program: 'git', args: ['init'], cwd: cnGitDir })
    await writeFile(join(cnGitDir, 'index.ts'), 'export const step = 1\n')
    await runProcess({ program: 'git', args: ['add', 'index.ts'], cwd: cnGitDir })
    await runProcess({
      program: 'git',
      args: ['commit', '-m', 'feat: 初始化核心路由'],
      cwd: cnGitDir
    })
    // Modify tracked file + add untracked Chinese filename to test status & diff --stat.
    await writeFile(
      join(cnGitDir, 'index.ts'),
      'export const step = 2\nexport const ready = true\n'
    )
    await writeFile(join(cnGitDir, '阶段设计说明.md'), '# 阶段设计\n')

    await runProcess({ program: 'git', args: ['init'], cwd: unbornGitDir })
    await writeFile(join(unbornGitDir, '草稿.md'), 'draft\n')
    await writeFile(join(plainDir, '需求文档.txt'), 'plain notes\n')

    const cnRepo: Repo = {
      id: 'repo-cn',
      path: cnGitDir,
      displayName: '智能协作 3.0',
      badgeColor: '#10b981',
      worktreeBaseRef: 'main',
      addedAt: 1,
      kind: 'git'
    }
    const unbornRepo: Repo = {
      id: 'repo-unborn',
      path: unbornGitDir,
      displayName: '未提交仓库',
      badgeColor: '#f59e0b',
      worktreeBaseRef: 'main',
      addedAt: 2,
      kind: 'git'
    }
    const harness = setupTestGroupHarness({
      botsRoot,
      repos: [cnRepo, unbornRepo],
      folderWorkspaces: [
        makeTestFolderWorkspace({
          id: 'fw-plain',
          projectGroupId: 'pg-user',
          name: '纯文档目录',
          folderPath: plainDir
        })
      ]
    })
    databases.push(harness.db)

    const cnGroup = await harness.groups.create({
      name: '智能研发组',
      botIds: ['bot-pm', 'bot-coder', 'bot-rev'],
      replyMode: { kind: 'mentions' },
      memberRoles: { 'bot-pm': 'coordinator', 'bot-coder': 'coder', 'bot-rev': 'reviewer' },
      projectConfig: {
        targetWorkspaceId: worktreeWorkspaceKey(getRepoMainWorktreeId(cnRepo))
      }
    })

    // Append 25 bloated messages (>50,000 chars) to verify strict <= 600 token clamping.
    const coderSession = cnGroup.members.find((m) => m.botId === 'bot-coder')!.sessionId
    for (let i = 0; i < 25; i += 1) {
      harness.groups.store.append({
        id: `bloat-${i}`,
        groupId: cnGroup.id,
        author: { kind: 'owner' },
        text: `第 ${i + 1} 轮需求讨论：${'冗长历史上下文噪音_'.repeat(120)}`,
        createdAt: 100 + i,
        turns: [
          {
            operationId: `op-bloat-${i}`,
            botId: 'bot-coder',
            botName: 'Coder',
            avatar: null,
            agent: 'claude',
            sessionId: coderSession,
            reply: `已完成模块 ${i + 1} 改造：${'详细实现日志与调试输出_'.repeat(120)}`
          }
        ]
      })
    }

    const cnPrep = await harness.groups.prepareRotation({
      groupId: cnGroup.id,
      mode: 'phase'
    })
    expect(cnPrep.handoffMarkdown).toContain('## 已完成')
    expect(cnPrep.handoffMarkdown).toContain('## 代码与分支状态')
    expect(cnPrep.handoffMarkdown).toContain('## 技术约定')
    expect(cnPrep.handoffMarkdown).toContain('## 下一步待办')
    expect(cnPrep.handoffMarkdown).toContain('main')
    expect(cnPrep.handoffMarkdown).toContain('初始化核心路由')
    expect(cnPrep.handoffMarkdown).toContain('阶段设计说明.md')
    expect(cnPrep.handoffMarkdown).toContain('Diff 统计')
    const tokens = estimateHandoffTokens(cnPrep.handoffMarkdown)
    expect(tokens).toBeGreaterThanOrEqual(220)
    expect(tokens).toBeLessThanOrEqual(HANDOFF_CARD_MAX_TOKENS)

    // Verify Git repository status was not polluted by any extra files.
    const statusCheck = await runProcess({
      program: 'git',
      args: ['-c', 'core.quotepath=false', 'status', '--porcelain'],
      cwd: cnGitDir
    })
    expect(
      statusCheck.stdout
        .trim()
        .split('\n')
        .map((s) => s.trim())
    ).toEqual(['M index.ts', '?? 阶段设计说明.md'])

    // Unborn HEAD repository fallback:
    const unbornGroup = await harness.groups.create({
      name: 'Unborn Squad',
      botIds: ['bot-pm'],
      projectConfig: {
        targetWorkspaceId: worktreeWorkspaceKey(getRepoMainWorktreeId(unbornRepo))
      }
    })
    const unbornPrep = await harness.groups.prepareRotation({
      groupId: unbornGroup.id,
      mode: 'phase'
    })
    expect(unbornPrep.handoffMarkdown).toContain('unborn HEAD')
    expect(unbornPrep.handoffMarkdown).toContain('草稿.md')
    expect(estimateHandoffTokens(unbornPrep.handoffMarkdown)).toBeLessThanOrEqual(
      HANDOFF_CARD_MAX_TOKENS
    )

    // Plain non-Git folder fallback:
    const plainGroup = await harness.groups.create({
      name: 'Plain Squad',
      botIds: ['bot-pm'],
      projectConfig: { targetWorkspaceId: folderWorkspaceKey('fw-plain') }
    })
    const plainPrep = await harness.groups.prepareRotation({
      groupId: plainGroup.id,
      mode: 'phase'
    })
    expect(plainPrep.handoffMarkdown).toContain('普通文件夹工作区')
    expect(plainPrep.handoffMarkdown).toContain('需求文档.txt')
  })

  it('loads pre-M3 legacy SQLite group records seamlessly without migration scripts', async () => {
    const botsRoot = join(root, 'bots')
    const harness = setupTestGroupHarness({ botsRoot })
    databases.push(harness.db)

    // Seed pre-M3 session record in host store and raw legacy JSON in SQLite (no currentPhase, archivedSessions, or runtimeOverride).
    await harness.groups.create({
      name: 'Bootstrap',
      botIds: ['bot-pm']
    })
    const seededSessionId = harness.groups.store.list()[0].members[0].sessionId
    harness.db.db.prepare('INSERT INTO bot_groups(id, record) VALUES (?, ?)').run(
      'pre-m3-group',
      JSON.stringify({
        id: 'pre-m3-group',
        name: 'Pre-M3 Group',
        hostId: 'local',
        revision: 3,
        folder: 'group-pre-m3',
        folderWorkspaceId: 'fw-pre-m3',
        createdAt: 1000,
        members: [{ botId: 'bot-pm', sessionId: seededSessionId }],
        replyMode: { kind: 'bot', botId: 'bot-pm' }
      })
    )

    const loaded = harness.groups.store.get('pre-m3-group')
    expect(resolveBotGroupCurrentPhase(loaded)).toBe(1)
    expect(loaded.members[0].archivedSessions).toBeUndefined()
    expect(loaded.members[0].runtimeOverride).toBeUndefined()

    const rotated = await harness.groups.rotateSession({
      groupId: 'pre-m3-group',
      revision: 3,
      mode: 'phase',
      handoffMarkdown:
        '## 已完成\n- 升级至阶段 2\n\n## 代码与分支状态\n- 无\n\n## 技术约定\n- 保持兼容\n\n## 下一步待办\n- 验证历史记录'
    })
    expect(rotated.group.revision).toBe(4)
    expect(rotated.group.currentPhase).toBe(2)
    expect(rotated.group.formerSessionIds).toEqual([seededSessionId])
    expect(rotated.group.members[0].archivedSessions).toHaveLength(1)
    expect(rotated.group.members[0].archivedSessions![0].sessionId).toBe(seededSessionId)
  })

  it('maps context capacity health strictly across provider reports, token usage, contextFull failures, and turn/char fallbacks', () => {
    const member = { botId: 'bot-coder', sessionId: 'bot-group-member-cap' }
    const bot = { agent: 'claude' as const, launch: { model: 'claude-sonnet-4-6' } }

    // 1. Provider /context report: <60% green, 60..80% yellow, >80% red
    expect(
      computeBotGroupMemberCapacity({
        member,
        bot,
        contextReport: {
          model: 'claude-sonnet-4-6',
          usedTokens: 118_000,
          windowTokens: 200_000,
          percentage: 59,
          categories: [],
          capturedAt: 1
        }
      })
    ).toMatchObject({ level: 'green', percentage: 59, source: 'report' })

    expect(
      computeBotGroupMemberCapacity({
        member,
        bot,
        contextReport: {
          model: 'claude-sonnet-4-6',
          usedTokens: 120_000,
          windowTokens: 200_000,
          percentage: 60,
          categories: [],
          capturedAt: 1
        }
      })
    ).toMatchObject({ level: 'yellow', percentage: 60, source: 'report' })

    expect(
      computeBotGroupMemberCapacity({
        member,
        bot,
        contextReport: {
          model: 'claude-sonnet-4-6',
          usedTokens: 160_000,
          windowTokens: 200_000,
          percentage: 80,
          categories: [],
          capturedAt: 1
        }
      })
    ).toMatchObject({ level: 'yellow', percentage: 80, source: 'report' })

    expect(
      computeBotGroupMemberCapacity({
        member,
        bot,
        contextReport: {
          model: 'claude-sonnet-4-6',
          usedTokens: 162_000,
          windowTokens: 200_000,
          percentage: 81,
          categories: [],
          capturedAt: 1
        }
      })
    ).toMatchObject({ level: 'red', percentage: 81, source: 'report' })

    // 2. Token usage estimate via contextTokensFromUsage (input + cacheCreation + cacheRead = 140k / 200k = 70% yellow)
    expect(
      computeBotGroupMemberCapacity({
        member,
        bot,
        rawContextUsage: {
          window: { tokens: 200_000, capturedAt: 1 },
          used: {
            kind: 'estimate',
            capturedAt: 2,
            usage: {
              inputTokens: 40_000,
              cacheCreationInputTokens: 30_000,
              cacheReadInputTokens: 70_000,
              outputTokens: 4_000
            }
          }
        }
      })
    ).toMatchObject({
      level: 'yellow',
      percentage: 70,
      source: 'usage',
      usedTokens: 140_000,
      windowTokens: 200_000
    })

    // 3. Provider contextFull failure overrides even low token count to immediate red
    expect(
      computeBotGroupMemberCapacity({
        member,
        bot,
        submissions: [
          journalSubmission({
            clientMessageId: 'op-full',
            dispatchState: 'rejected',
            rejection: { kind: 'contextFull' }
          })
        ]
      })
    ).toMatchObject({ level: 'red', percentage: 100, source: 'context_full' })

    expect(
      computeBotGroupMemberCapacity({
        member,
        bot,
        providerErrors: [{ status: 400, code: 'context_length_exceeded' }]
      })
    ).toMatchObject({ level: 'red', percentage: 100, source: 'context_full' })

    // 4. Deterministic turn/char fallback when CLI reports no exact context window tokens
    const makeRoomTurns = (count: number, charsPerReply: number) =>
      Array.from({ length: count }, (_, idx) => ({
        text: 'prompt',
        turns: [
          {
            operationId: `op-${idx}`,
            botId: 'bot-coder',
            botName: 'Coder',
            avatar: null,
            agent: 'claude' as const,
            sessionId: member.sessionId,
            reply: 'x'.repeat(charsPerReply)
          }
        ]
      }))

    expect(
      computeBotGroupMemberCapacity({
        member,
        bot,
        roomMessages: makeRoomTurns(5, 1_000)
      })
    ).toMatchObject({ level: 'green', source: 'fallback', turnCount: 5 })

    expect(
      computeBotGroupMemberCapacity({
        member,
        bot,
        roomMessages: makeRoomTurns(12, 500)
      })
    ).toMatchObject({ level: 'yellow', percentage: 60, source: 'fallback', turnCount: 12 })

    expect(
      computeBotGroupMemberCapacity({
        member,
        bot,
        roomMessages: makeRoomTurns(2, 60_000)
      })
    ).toMatchObject({ level: 'yellow', source: 'fallback', turnCount: 2 })

    expect(
      computeBotGroupMemberCapacity({
        member,
        bot,
        roomMessages: makeRoomTurns(20, 500)
      })
    ).toMatchObject({ level: 'red', percentage: 81, source: 'fallback', turnCount: 20 })

    expect(
      computeBotGroupMemberCapacity({
        member,
        bot,
        roomMessages: makeRoomTurns(2, 90_000)
      })
    ).toMatchObject({ level: 'red', source: 'fallback', turnCount: 2 })
  })
})
