import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, readdir, realpath, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BOT_GROUP_REVIEW_APPROVED_TAG,
  isBotGroupMergeEventMessage,
  startsBotGroupRequest
} from '../../shared/bots/bot-group'
import type { Repo } from '../../shared/repository/repo-types'
import { worktreeWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { getRepoMainWorktreeId } from '../../shared/worktree/id'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { noteBotGroupMemberReply } from './bot-group-latest'
import { resolveBotGroupSessionLaunchContext } from './bot-group-member-runtime'
import {
  extractTestSentPromptText as extractSentPromptText,
  gitTestExec as gitExec,
  initTestGitRepo as initRealGitRepo,
  recordCompletedTestSessionTurn as recordCompletedSessionTurn,
  setupTestGroupHarness
} from './bot-group-projects.test-fixture'
import { botHomeFolder, localBotHomeFilesystem, writeBotHome } from './bot-home'
import { botStructuredSessionWiring } from './bot-structured-session-wiring'
import { NO_BOT_CHAT_JOURNAL } from './bot-turn-rows'
import { makeTestBot } from './bot.test-fixture'

const makeBackendBot = () =>
  makeTestBot({
    id: 'bot-be',
    name: 'Backend',
    folder: 'backend',
    folderWorkspaceId: 'fw-bot-be',
    agent: 'codex'
  })

describe('M4 per-role isolated Git worktrees, auto-review pipeline, dual-mode merge gate, and conflict bounce-back', () => {
  let root: string
  const databases: OrchestrationDb[] = []

  beforeEach(async () => {
    const rawRoot = await mkdtemp(join(tmpdir(), 'orca-m4-role-worktrees-'))
    root = await realpath(rawRoot)
  })

  afterEach(async () => {
    setStructuredAgentSessionHost(null)
    vi.restoreAllMocks()
    for (const db of databases.splice(0)) {
      db.close()
    }
    await rm(root, { recursive: true, force: true })
  })

  it('provisions isolated managed Git worktrees per coder (Chinese/space paths), runs dual coders concurrently with zero repo pollution, and updates mergePolicy/verifyCommand in-place without restarting sessions', async () => {
    const botsRoot = join(root, 'bots')
    const managedWorkspacesDir = join(root, 'managed-workspaces')
    const { canonicalRepoDir } = await initRealGitRepo(join(root, '支付 平台 Web'), {
      'README.md': '# Payment App\n',
      'src/ui.ts': 'export const header = "v1"\n',
      'src/api.ts': 'export const endpoint = "/v1"\n'
    })
    const repo: Repo = {
      id: 'repo-pay',
      path: canonicalRepoDir,
      displayName: '支付 平台 Web',
      badgeColor: '#2563eb',
      worktreeBaseRef: 'main',
      addedAt: 1,
      kind: 'git'
    }
    const botBackend = makeBackendBot()
    const harness = setupTestGroupHarness({
      botsRoot,
      repos: [repo],
      extraBots: [botBackend],
      workspaceDir: managedWorkspacesDir
    })
    databases.push(harness.db)

    for (const bot of [
      harness.bots.botPm,
      harness.bots.botCoder,
      botBackend,
      harness.bots.botReviewer
    ]) {
      const home = botHomeFolder(bot, botsRoot)
      await writeBotHome(localBotHomeFilesystem, home, bot, undefined, botsRoot)
      await writeFile(join(home, 'SOUL.md'), `Role soul for ${bot.name}\n`, 'utf8')
      await writeFile(join(home, 'MEMORY.md'), `- Memory for ${bot.name}\n`, 'utf8')
    }

    const mainKey = worktreeWorkspaceKey(getRepoMainWorktreeId(repo))
    const group = await harness.groups.create({
      name: 'Payment Squad',
      botIds: ['bot-pm', 'bot-coder', 'bot-be', 'bot-rev'],
      replyMode: { kind: 'mentions' },
      memberRoles: {
        'bot-pm': 'coordinator',
        'bot-coder': 'coder',
        'bot-be': 'coder',
        'bot-rev': 'reviewer'
      },
      projectConfig: { targetWorkspaceId: mainKey }
    })

    const pmMember = group.members.find((m) => m.botId === 'bot-pm')!
    const feMember = group.members.find((m) => m.botId === 'bot-coder')!
    const beMember = group.members.find((m) => m.botId === 'bot-be')!
    const revMember = group.members.find((m) => m.botId === 'bot-rev')!

    // Coordinator and reviewer stay on main checkout; coders get isolated managed worktrees.
    expect(pmMember.roleWorktreeWorkspaceId).toBeUndefined()
    expect(revMember.roleWorktreeWorkspaceId).toBeUndefined()
    expect(feMember.roleWorktreeWorkspaceId?.startsWith('worktree:repo-pay::')).toBe(true)
    expect(beMember.roleWorktreeWorkspaceId?.startsWith('worktree:repo-pay::')).toBe(true)
    expect(feMember.roleWorktreeWorkspaceId).not.toBe(beMember.roleWorktreeWorkspaceId)
    expect(feMember.roleBranch).toMatch(/^orca\/group-/)
    expect(beMember.roleBranch).toMatch(/^orca\/group-/)
    expect(feMember.roleBranch).not.toBe(beMember.roleBranch)

    const pmRec = harness.createdRecords.get(pmMember.sessionId)!
    const revRec = harness.createdRecords.get(revMember.sessionId)!
    const feRec = harness.createdRecords.get(feMember.sessionId)!
    const beRec = harness.createdRecords.get(beMember.sessionId)!
    expect(pmRec.launchDirectory).toBe(canonicalRepoDir)
    expect(revRec.launchDirectory).toBe(canonicalRepoDir)
    expect(feRec.launchDirectory?.startsWith(managedWorkspacesDir)).toBe(true)
    expect(beRec.launchDirectory?.startsWith(managedWorkspacesDir)).toBe(true)
    expect(feRec.launchDirectory?.startsWith(canonicalRepoDir)).toBe(false)
    expect(beRec.launchDirectory?.startsWith(canonicalRepoDir)).toBe(false)

    // Registered in Orca worktree metadata store and SQLite record contains zero raw paths.
    const feWorktreeId = feMember.roleWorktreeWorkspaceId!.replace(/^worktree:/, '')
    const beWorktreeId = beMember.roleWorktreeWorkspaceId!.replace(/^worktree:/, '')
    expect(harness.runtime.requireStore().getWorktreeMeta(feWorktreeId)).toMatchObject({
      baseRef: 'main',
      preserveBranchOnDelete: true
    })
    expect(harness.runtime.requireStore().getWorktreeMeta(beWorktreeId)).toMatchObject({
      baseRef: 'main',
      preserveBranchOnDelete: true
    })
    const rawGroupJson = String(
      harness.groups.store.db.prepare('SELECT record FROM bot_groups WHERE id = ?').get(group.id)
        ?.record
    )
    expect(rawGroupJson).not.toContain('"workingDirectory"')

    // Role launch instructions explain coder isolated branch workflow and reviewer verdict tags.
    const wiring = botStructuredSessionWiring({
      store: () => ({
        getBots: () => [harness.bots.botCoder, harness.bots.botReviewer],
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
    const coderInstructions = await wiring.resolveSessionInstructions(
      feRec,
      feRec.launchDirectory!,
      null,
      true
    )
    const reviewerInstructions = await wiring.resolveSessionInstructions(
      revRec,
      canonicalRepoDir,
      null,
      true
    )
    expect(coderInstructions).toContain(feMember.roleBranch!)
    expect(reviewerInstructions).toContain(BOT_GROUP_REVIEW_APPROVED_TAG)

    // Dual coders execute turns concurrently (not blocked by shared-serialized lock).
    const dualMsg = await harness.groups.send({
      groupId: group.id,
      revision: group.revision,
      messageId: randomUUID(),
      text: '@Coder @Backend implement UI and API in parallel'
    })
    expect(dualMsg.turns).toHaveLength(2)
    await vi.waitFor(() => {
      expect(harness.sentBodies.has(`${feMember.sessionId}:${dualMsg.turns[0]!.operationId}`)).toBe(
        true
      )
      expect(harness.sentBodies.has(`${beMember.sessionId}:${dualMsg.turns[1]!.operationId}`)).toBe(
        true
      )
    })

    // Zero repo pollution in main checkout and both coder worktrees (V1).
    expect(await gitExec(canonicalRepoDir, ['status', '--porcelain'])).toBe('')
    expect(await gitExec(feRec.launchDirectory!, ['status', '--porcelain'])).toBe('')
    expect(await gitExec(beRec.launchDirectory!, ['status', '--porcelain'])).toBe('')
    expect((await readdir(canonicalRepoDir)).filter((n) => !n.startsWith('.')).sort()).toEqual([
      'README.md',
      'src'
    ])

    // Updating ONLY mergePolicy / verifyCommand updates projectConfig in-place with ZERO session restarts.
    const updatedPolicy = await harness.groups.update({
      groupId: group.id,
      revision: group.revision,
      projectConfig: {
        targetWorkspaceId: mainKey,
        mergePolicy: 'auto-after-review',
        verifyCommand: 'node -e "process.exit(0)"'
      }
    })
    expect(updatedPolicy.projectConfig?.mergePolicy).toBe('auto-after-review')
    expect(updatedPolicy.projectConfig?.verifyCommand).toBe('node -e "process.exit(0)"')
    expect(harness.closedSessionIds).toEqual([])
    expect(updatedPolicy.members.map((m) => m.sessionId)).toEqual(
      group.members.map((m) => m.sessionId)
    )

    // Removing the reviewer and clean Backend coder normalizes mergePolicy to manual-confirm and purges retired worktree + metadata.
    const trimmed = await harness.groups.update({
      groupId: group.id,
      revision: updatedPolicy.revision,
      botIds: ['bot-pm', 'bot-coder'],
      memberRoles: { 'bot-pm': 'coordinator', 'bot-coder': 'coder' }
    })
    expect(trimmed.projectConfig?.mergePolicy).toBe('manual-confirm')
    expect(await stat(beRec.launchDirectory!).catch(() => null)).toBeNull()
    expect(harness.runtime.requireStore().getWorktreeMeta(beWorktreeId)).toBeUndefined()
    expect(
      await harness.groups.metaStore().getRoleBranchRecord(group.id, undefined, 'bot-be')
    ).toBeNull()
  })

  it('auto-triggers @reviewer when coder commits, guards dirty main checkout, merges on manual-confirm, and syncs clean sibling coder worktree', async () => {
    const botsRoot = join(root, 'bots')
    const managedWorkspacesDir = join(root, 'managed-workspaces')
    const { canonicalRepoDir } = await initRealGitRepo(join(root, 'review-app'), {
      'src/ui.ts': 'export const badge = "draft"\n',
      'src/api.ts': 'export const version = 1\n'
    })
    const repo: Repo = {
      id: 'repo-rev',
      path: canonicalRepoDir,
      displayName: 'Review App',
      badgeColor: '#16a34a',
      worktreeBaseRef: 'main',
      addedAt: 1,
      kind: 'git'
    }
    const botBackend = makeBackendBot()
    const harness = setupTestGroupHarness({
      botsRoot,
      repos: [repo],
      extraBots: [botBackend],
      workspaceDir: managedWorkspacesDir
    })
    databases.push(harness.db)

    const mainKey = worktreeWorkspaceKey(getRepoMainWorktreeId(repo))
    const group = await harness.groups.create({
      name: 'Review Squad',
      botIds: ['bot-pm', 'bot-coder', 'bot-be', 'bot-rev'],
      replyMode: { kind: 'mentions' },
      memberRoles: {
        'bot-pm': 'coordinator',
        'bot-coder': 'coder',
        'bot-be': 'coder',
        'bot-rev': 'reviewer'
      },
      projectConfig: { targetWorkspaceId: mainKey }
    })

    const feMember = group.members.find((m) => m.botId === 'bot-coder')!
    const beMember = group.members.find((m) => m.botId === 'bot-be')!
    const revMember = group.members.find((m) => m.botId === 'bot-rev')!
    const feWorktree = harness.createdRecords.get(feMember.sessionId)!.launchDirectory!
    const beWorktree = harness.createdRecords.get(beMember.sessionId)!.launchDirectory!

    const askCoder = await harness.groups.send({
      groupId: group.id,
      revision: group.revision,
      messageId: randomUUID(),
      text: '@Coder ship live badge'
    })
    const coderOp = askCoder.turns[0]!.operationId
    await vi.waitFor(() => {
      expect(harness.sentBodies.has(`${feMember.sessionId}:${coderOp}`)).toBe(true)
    })

    // Coder commits on its isolated role branch and settles its turn.
    await writeFile(join(feWorktree, 'src/ui.ts'), 'export const badge = "live"\n', 'utf8')
    await gitExec(feWorktree, ['add', 'src/ui.ts'])
    await gitExec(feWorktree, ['commit', '-m', 'feat(ui): ship live badge'])

    recordCompletedSessionTurn(
      harness.sessionItems,
      feMember.sessionId,
      coderOp,
      'turn-fe-1',
      askCoder.text,
      'Committed live badge on role branch.'
    )
    await noteBotGroupMemberReply(harness.runtime, feMember.sessionId, 'turn-fe-1')

    // Auto-review pipeline sets `review_pending` and dispatches objective diff to `@Reviewer`.
    const pendingQuery = await harness.groups.roleBranches({ groupId: group.id })
    const fePending = pendingQuery.branches.find((b) => b.botId === 'bot-coder')!
    expect(fePending.state).toBe('review_pending')
    expect(fePending.aheadCount).toBe(1)
    expect(fePending.reviewerBotId).toBe('bot-rev')

    const allMsgsAfterCoder = harness.groups.store.roomMessages(group.id, undefined, 20)
    const reviewReqMsg = allMsgsAfterCoder.find((m) => m.turns.some((t) => t.botId === 'bot-rev'))!
    expect(reviewReqMsg).toBeDefined()
    const revOp = reviewReqMsg.turns[0]!.operationId
    await vi.waitFor(() => {
      expect(harness.sentBodies.has(`${revMember.sessionId}:${revOp}`)).toBe(true)
    })
    const sentReviewPrompt = extractSentPromptText(
      harness.sentBodies.get(`${revMember.sessionId}:${revOp}`)
    )
    expect(sentReviewPrompt).toContain('feat(ui): ship live badge')
    expect(sentReviewPrompt).toContain('src/ui.ts')

    // Reviewer approves; manual-confirm keeps main untouched until explicit mergeRoleBranch.
    recordCompletedSessionTurn(
      harness.sessionItems,
      revMember.sessionId,
      revOp,
      'turn-rev-1',
      reviewReqMsg.text,
      `Diff looks clean and minimal.\n\n${BOT_GROUP_REVIEW_APPROVED_TAG}`
    )
    await noteBotGroupMemberReply(harness.runtime, revMember.sessionId, 'turn-rev-1')

    const approvedQuery = await harness.groups.roleBranches({ groupId: group.id })
    const feApproved = approvedQuery.branches.find((b) => b.botId === 'bot-coder')!
    expect(feApproved.state).toBe('approved')
    expect(await readFile(join(canonicalRepoDir, 'src/ui.ts'), 'utf8')).toBe(
      'export const badge = "draft"\n'
    )

    // Guard: dirty main checkout refuses merge safely without clobbering local work.
    const dirtyScratch = join(canonicalRepoDir, 'UNCOMMITTED.txt')
    await writeFile(dirtyScratch, 'do not lose me\n', 'utf8')
    await expect(
      harness.groups.mergeRoleBranch({ groupId: group.id, coderBotId: 'bot-coder' })
    ).rejects.toThrow(/uncommitted local modifications/)
    expect(await readFile(dirtyScratch, 'utf8')).toBe('do not lose me\n')
    await unlink(dirtyScratch)

    // 1-click manual merge lands `--no-ff` commit on main, syncs clean sibling coder worktree, and posts divider.
    const merged = await harness.groups.mergeRoleBranch({
      groupId: group.id,
      coderBotId: 'bot-coder'
    })
    expect(merged.outcome).toBe('merged')
    expect(merged.branch.state).toBe('merged')
    expect(merged.syncedBotIds).toEqual(['bot-be'])
    expect(await readFile(join(canonicalRepoDir, 'src/ui.ts'), 'utf8')).toBe(
      'export const badge = "live"\n'
    )
    expect(await readFile(join(beWorktree, 'src/ui.ts'), 'utf8')).toBe(
      'export const badge = "live"\n'
    )
    expect(isBotGroupMergeEventMessage(merged.message)).toBe(true)
    expect(startsBotGroupRequest(merged.message)).toBe(false)
    expect(merged.message.mergeEvent).toMatchObject({
      kind: 'branch_merged',
      coderBotId: 'bot-coder',
      baseBranch: 'main',
      syncedBotIds: ['bot-be']
    })
  })

  it('enforces verifyCommand exit code gate in auto-after-review mode (blocks on non-zero, auto-merges on exit 0)', async () => {
    const botsRoot = join(root, 'bots')
    const managedWorkspacesDir = join(root, 'managed-workspaces')
    const { canonicalRepoDir } = await initRealGitRepo(join(root, 'auto-merge-app'), {
      'src/math.ts': 'export const sum = (a: number, b: number) => a + b\n'
    })
    const repo: Repo = {
      id: 'repo-auto',
      path: canonicalRepoDir,
      displayName: 'Auto Merge App',
      badgeColor: '#9333ea',
      worktreeBaseRef: 'main',
      addedAt: 1,
      kind: 'git'
    }
    const harness = setupTestGroupHarness({
      botsRoot,
      repos: [repo],
      workspaceDir: managedWorkspacesDir
    })
    databases.push(harness.db)

    const mainKey = worktreeWorkspaceKey(getRepoMainWorktreeId(repo))
    const group = await harness.groups.create({
      name: 'Auto Gate Squad',
      botIds: ['bot-pm', 'bot-coder', 'bot-rev'],
      replyMode: { kind: 'mentions' },
      memberRoles: { 'bot-pm': 'coordinator', 'bot-coder': 'coder', 'bot-rev': 'reviewer' },
      projectConfig: {
        targetWorkspaceId: mainKey,
        mergePolicy: 'auto-after-review',
        verifyCommand: `${process.execPath} -e "console.error('check_failed_gate'); process.exit(3)"`
      }
    })

    const feMember = group.members.find((m) => m.botId === 'bot-coder')!
    const revMember = group.members.find((m) => m.botId === 'bot-rev')!
    const feWorktree = harness.createdRecords.get(feMember.sessionId)!.launchDirectory!

    await writeFile(
      join(feWorktree, 'src/math.ts'),
      'export const sum = (a: number, b: number) => a + b\nexport const mul = (a: number, b: number) => a * b\n',
      'utf8'
    )
    await gitExec(feWorktree, ['add', 'src/math.ts'])
    await gitExec(feWorktree, ['commit', '-m', 'feat(math): add mul'])

    // Request review explicitly and complete reviewer turn with APPROVED; failing verifyCommand blocks merge.
    const req1 = await harness.groups.requestReview({
      groupId: group.id,
      coderBotId: 'bot-coder'
    })
    const revOp1 = req1.message!.turns[0]!.operationId
    await vi.waitFor(() => {
      expect(harness.sentBodies.has(`${revMember.sessionId}:${revOp1}`)).toBe(true)
    })
    recordCompletedSessionTurn(
      harness.sessionItems,
      revMember.sessionId,
      revOp1,
      'turn-rev-fail-gate',
      req1.message!.text,
      `Approved implementation.\n${BOT_GROUP_REVIEW_APPROVED_TAG}`
    )
    await noteBotGroupMemberReply(harness.runtime, revMember.sessionId, 'turn-rev-fail-gate')

    const afterBlocked = await harness.groups.roleBranches({ groupId: group.id })
    const blockedBranch = afterBlocked.branches[0]!
    expect(blockedBranch.state).toBe('approved')
    expect(blockedBranch.verifyExitCode).toBe(3)
    expect(blockedBranch.verifyOutputSummary).toContain('check_failed_gate')
    expect(await readFile(join(canonicalRepoDir, 'src/math.ts'), 'utf8')).not.toContain('mul')

    // Update verifyCommand in-place to exit 0, re-run review -> automatically merges into main!
    await harness.groups.update({
      groupId: group.id,
      revision: group.revision,
      projectConfig: {
        targetWorkspaceId: mainKey,
        mergePolicy: 'auto-after-review',
        verifyCommand: `${process.execPath} -e "process.exit(0)"`
      }
    })
    const req2 = await harness.groups.requestReview({
      groupId: group.id,
      coderBotId: 'bot-coder'
    })
    const revOp2 = req2.message!.turns[0]!.operationId
    await vi.waitFor(() => {
      expect(harness.sentBodies.has(`${revMember.sessionId}:${revOp2}`)).toBe(true)
    })
    recordCompletedSessionTurn(
      harness.sessionItems,
      revMember.sessionId,
      revOp2,
      'turn-rev-pass-gate',
      req2.message!.text,
      `Checks green, ship it.\n${BOT_GROUP_REVIEW_APPROVED_TAG}`
    )
    await noteBotGroupMemberReply(harness.runtime, revMember.sessionId, 'turn-rev-pass-gate')

    expect(await readFile(join(canonicalRepoDir, 'src/math.ts'), 'utf8')).toContain(
      'export const mul'
    )
    const afterMerged = await harness.groups.roleBranches({ groupId: group.id })
    expect(afterMerged.branches[0]!.state).toBe('merged')
    const mergedDivider = harness.groups.store
      .roomMessages(group.id, undefined, 20)
      .find((m) => m.mergeEvent?.kind === 'branch_merged')!
    expect(mergedDivider.mergeEvent).toMatchObject({
      kind: 'branch_merged',
      autoMerged: true,
      verifyExitCode: 0
    })
  })

  it('aborts conflicting merges cleanly leaving main checkout 100% clean, bounces conflict files back to owning coder, and merges cleanly once resolved', async () => {
    const botsRoot = join(root, 'bots')
    const managedWorkspacesDir = join(root, 'managed-workspaces')
    const { canonicalRepoDir } = await initRealGitRepo(join(root, 'conflict-app'), {
      'src/shared.ts': 'export const title = "Original"\n'
    })
    const repo: Repo = {
      id: 'repo-conflict',
      path: canonicalRepoDir,
      displayName: 'Conflict App',
      badgeColor: '#dc2626',
      worktreeBaseRef: 'main',
      addedAt: 1,
      kind: 'git'
    }
    const botBackend = makeBackendBot()
    const harness = setupTestGroupHarness({
      botsRoot,
      repos: [repo],
      extraBots: [botBackend],
      workspaceDir: managedWorkspacesDir
    })
    databases.push(harness.db)

    const mainKey = worktreeWorkspaceKey(getRepoMainWorktreeId(repo))
    const group = await harness.groups.create({
      name: 'Conflict Squad',
      botIds: ['bot-pm', 'bot-coder', 'bot-be'],
      replyMode: { kind: 'mentions' },
      memberRoles: { 'bot-pm': 'coordinator', 'bot-coder': 'coder', 'bot-be': 'coder' },
      projectConfig: { targetWorkspaceId: mainKey }
    })

    const feMember = group.members.find((m) => m.botId === 'bot-coder')!
    const beMember = group.members.find((m) => m.botId === 'bot-be')!
    const feWorktree = harness.createdRecords.get(feMember.sessionId)!.launchDirectory!
    const beWorktree = harness.createdRecords.get(beMember.sessionId)!.launchDirectory!

    // Both coders edit the exact same line in their separate worktrees.
    await writeFile(join(feWorktree, 'src/shared.ts'), 'export const title = "Frontend V2"\n')
    await gitExec(feWorktree, ['add', 'src/shared.ts'])
    await gitExec(feWorktree, ['commit', '-m', 'feat(fe): frontend title'])

    await writeFile(join(beWorktree, 'src/shared.ts'), 'export const title = "Backend V2"\n')
    await gitExec(beWorktree, ['add', 'src/shared.ts'])
    await gitExec(beWorktree, ['commit', '-m', 'feat(be): backend title'])
    const beOriginalSha = await gitExec(beWorktree, ['rev-parse', 'HEAD'])
    await harness.groups.metaStore().saveRoleBranchRecord({
      groupId: group.id,
      botId: 'bot-be',
      botName: 'Backend',
      roleBranch: beMember.roleBranch!,
      roleWorktreeWorkspaceId: beMember.roleWorktreeWorkspaceId!,
      worktreeId: beMember.roleWorktreeWorkspaceId!.replace(/^worktree:/, ''),
      baseBranch: 'main',
      headSha: beOriginalSha,
      aheadCount: 1,
      behindCount: 0,
      dirtyFileCount: 0,
      state: 'approved',
      reviewerBotId: 'bot-rev',
      reviewerBotName: 'Reviewer',
      reviewedHeadSha: beOriginalSha,
      updatedAt: 1_700_000_000_000
    })

    // First coder merges cleanly; Backend's ahead approved branch is NOT background-rebased so its SHA and approval stay intact.
    const firstMerge = await harness.groups.mergeRoleBranch({
      groupId: group.id,
      coderBotId: 'bot-coder'
    })
    expect(firstMerge.outcome).toBe('merged')
    expect(await gitExec(beWorktree, ['rev-parse', 'HEAD'])).toBe(beOriginalSha)
    expect(
      (await harness.groups.roleBranches({ groupId: group.id })).branches.find(
        (b) => b.botId === 'bot-be'
      )?.state
    ).toBe('approved')

    // Second coder hits conflict -> `git merge --abort` leaves main checkout 100% clean and bounces to Backend!
    const secondMerge = await harness.groups.mergeRoleBranch({
      groupId: group.id,
      coderBotId: 'bot-be'
    })
    expect(secondMerge.outcome).toBe('conflict')
    expect(secondMerge.conflictFiles).toEqual(['src/shared.ts'])
    expect(secondMerge.branch.state).toBe('conflict')
    expect(await gitExec(canonicalRepoDir, ['status', '--porcelain'])).toBe('')
    expect(await readFile(join(canonicalRepoDir, 'src/shared.ts'), 'utf8')).toBe(
      'export const title = "Frontend V2"\n'
    )
    expect(secondMerge.message.mergeEvent).toEqual({
      kind: 'merge_conflict',
      coderBotId: 'bot-be',
      coderBotName: 'Backend',
      roleBranch: beMember.roleBranch!,
      baseBranch: 'main',
      conflictFiles: ['src/shared.ts'],
      bouncedToBotId: 'bot-be',
      bouncedToBotName: 'Backend',
      mainCheckoutClean: true
    })

    // Verify bounce-back turn was dispatched to @Backend with conflicting file and baseBranch.
    const bounceMsg = harness.groups.store
      .roomMessages(group.id, undefined, 20)
      .find((m) => m.turns.some((t) => t.botId === 'bot-be'))!
    expect(bounceMsg).toBeDefined()
    const bounceOp = bounceMsg.turns[0]!.operationId
    await vi.waitFor(() => {
      expect(harness.sentBodies.has(`${beMember.sessionId}:${bounceOp}`)).toBe(true)
    })
    const bounceText = extractSentPromptText(
      harness.sentBodies.get(`${beMember.sessionId}:${bounceOp}`)
    )
    expect(bounceText).toContain('src/shared.ts')
    expect(bounceText).toContain('git rebase main')

    // Backend resolves conflict against main in its own worktree and commits; re-merge succeeds cleanly.
    await runProcess({
      program: 'git',
      args: ['merge', 'main'],
      cwd: beWorktree,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      timeoutMs: 10_000
    })
    await writeFile(
      join(beWorktree, 'src/shared.ts'),
      'export const title = "Frontend V2 + Backend V2"\n'
    )
    await gitExec(beWorktree, ['add', 'src/shared.ts'])
    await gitExec(beWorktree, ['commit', '-m', 'fix(be): resolve shared.ts conflict with main'])

    const resolvedMerge = await harness.groups.mergeRoleBranch({
      groupId: group.id,
      coderBotId: 'bot-be'
    })
    expect(resolvedMerge.outcome).toBe('merged')
    expect(await gitExec(canonicalRepoDir, ['status', '--porcelain'])).toBe('')
    expect(await readFile(join(canonicalRepoDir, 'src/shared.ts'), 'utf8')).toBe(
      'export const title = "Frontend V2 + Backend V2"\n'
    )
  })

  it('surfaces unmerged/dirty coder warnings in prepareRotation and closes outgoing session handles BEFORE syncing clean coder worktrees on phase rotation', async () => {
    const botsRoot = join(root, 'bots')
    const managedWorkspacesDir = join(root, 'managed-workspaces')
    const { canonicalRepoDir } = await initRealGitRepo(join(root, 'phase-sync-app'), {
      'src/core.ts': 'export const phase = 1\n'
    })
    const repo: Repo = {
      id: 'repo-phase',
      path: canonicalRepoDir,
      displayName: 'Phase Sync App',
      badgeColor: '#0284c7',
      worktreeBaseRef: 'main',
      addedAt: 1,
      kind: 'git'
    }
    const botBackend = makeBackendBot()

    let beWorktreePath = ''
    let beCoreFileAtCloseTime = ''
    const harness = setupTestGroupHarness({
      botsRoot,
      repos: [repo],
      extraBots: [botBackend],
      workspaceDir: managedWorkspacesDir,
      onSessionClose: (sessionId) => {
        const groupRow = harness.groups.store.list()[0]
        const beSession = groupRow?.members.find((m) => m.botId === 'bot-be')?.sessionId
        if (sessionId === beSession && beWorktreePath) {
          beCoreFileAtCloseTime = readFileSync(join(beWorktreePath, 'src/core.ts'), 'utf8')
        }
      }
    })
    databases.push(harness.db)

    const mainKey = worktreeWorkspaceKey(getRepoMainWorktreeId(repo))
    const group = await harness.groups.create({
      name: 'Phase Squad',
      botIds: ['bot-pm', 'bot-coder', 'bot-be'],
      replyMode: { kind: 'mentions' },
      memberRoles: { 'bot-pm': 'coordinator', 'bot-coder': 'coder', 'bot-be': 'coder' },
      projectConfig: { targetWorkspaceId: mainKey }
    })

    const feMember = group.members.find((m) => m.botId === 'bot-coder')!
    const beMember = group.members.find((m) => m.botId === 'bot-be')!
    const feWorktree = harness.createdRecords.get(feMember.sessionId)!.launchDirectory!
    beWorktreePath = harness.createdRecords.get(beMember.sessionId)!.launchDirectory!
    const initialBeHead = await gitExec(beWorktreePath, ['rev-parse', 'HEAD'])

    // Advance main checkout with a Phase 1 release commit so clean Backend worktree is behind main by 1.
    await writeFile(join(canonicalRepoDir, 'src/core.ts'), 'export const phase = 2\n', 'utf8')
    await gitExec(canonicalRepoDir, ['add', 'src/core.ts'])
    await gitExec(canonicalRepoDir, ['commit', '-m', 'chore: release phase 1'])
    const latestMainSha = await gitExec(canonicalRepoDir, ['rev-parse', 'HEAD'])
    expect(latestMainSha).not.toBe(initialBeHead)

    // Give Frontend 1 unmerged commit + 1 dirty uncommitted file to test warning & preservation.
    await writeFile(join(feWorktree, 'src/wip.ts'), 'export const wip = true\n', 'utf8')
    await gitExec(feWorktree, ['add', 'src/wip.ts'])
    await gitExec(feWorktree, ['commit', '-m', 'wip(fe): draft feature'])
    await writeFile(join(feWorktree, 'src/dirty.ts'), 'export const dirty = 1\n', 'utf8')

    const preview = await harness.groups.prepareRotation({
      groupId: group.id,
      mode: 'phase'
    })
    const feTarget = preview.targetMembers.find((m) => m.botId === 'bot-coder')!
    const beTarget = preview.targetMembers.find((m) => m.botId === 'bot-be')!
    expect(feTarget).toMatchObject({
      botId: 'bot-coder',
      roleBranch: feMember.roleBranch,
      roleWorktreeWorkspaceId: feMember.roleWorktreeWorkspaceId,
      unmergedCommitCount: 1,
      dirtyFileCount: 1
    })
    expect(beTarget).toMatchObject({
      botId: 'bot-be',
      unmergedCommitCount: 0,
      dirtyFileCount: 0
    })
    expect(preview.handoffMarkdown).toContain(feMember.roleBranch!)

    // Execute Phase #2 rotation: closes outgoing handles FIRST, syncs clean Backend worktree to latest main, preserves dirty Frontend work!
    const rotated = await harness.groups.rotateSession({
      groupId: group.id,
      revision: group.revision,
      mode: 'phase',
      handoffMarkdown: preview.handoffMarkdown
    })
    expect(beCoreFileAtCloseTime).toBe('export const phase = 1\n')
    expect(await readFile(join(beWorktreePath, 'src/core.ts'), 'utf8')).toBe(
      'export const phase = 2\n'
    )
    expect(harness.closedSessionIds).toContain(feMember.sessionId)
    expect(harness.closedSessionIds).toContain(beMember.sessionId)
    expect(await gitExec(beWorktreePath, ['rev-parse', 'HEAD'])).toBe(latestMainSha)
    expect(await readFile(join(feWorktree, 'src/dirty.ts'), 'utf8')).toBe(
      'export const dirty = 1\n'
    )
    expect(await readFile(join(feWorktree, 'src/wip.ts'), 'utf8')).toBe('export const wip = true\n')

    const nextFe = rotated.group.members.find((m) => m.botId === 'bot-coder')!
    expect(nextFe.roleWorktreeWorkspaceId).toBe(feMember.roleWorktreeWorkspaceId)
    expect(nextFe.archivedSessions?.[0]).toMatchObject({
      sessionId: feMember.sessionId,
      roleWorktreeWorkspaceId: feMember.roleWorktreeWorkspaceId,
      roleBranch: feMember.roleBranch
    })
  })

  it('supports non-main default branches, injects diff when owner mentions @Reviewer, preserves SHA/approval on single_member rotation, and keeps old sessions alive if rotation spawn fails', async () => {
    const botsRoot = join(root, 'bots')
    const managedWorkspacesDir = join(root, 'managed-workspaces')
    const { canonicalRepoDir } = await initRealGitRepo(
      join(root, 'develop-branch-app'),
      { 'src/service.ts': 'export const mode = "alpha"\n' },
      'develop'
    )
    const repo: Repo = {
      id: 'repo-dev',
      path: canonicalRepoDir,
      displayName: 'Develop Branch App',
      badgeColor: '#0f766e',
      addedAt: 1,
      kind: 'git'
    }
    const harness = setupTestGroupHarness({
      botsRoot,
      repos: [repo],
      workspaceDir: managedWorkspacesDir
    })
    databases.push(harness.db)

    const mainKey = worktreeWorkspaceKey(getRepoMainWorktreeId(repo))
    const group = await harness.groups.create({
      name: 'Develop Squad',
      botIds: ['bot-pm', 'bot-coder', 'bot-rev'],
      replyMode: { kind: 'mentions' },
      memberRoles: { 'bot-pm': 'coordinator', 'bot-coder': 'coder', 'bot-rev': 'reviewer' },
      projectConfig: { targetWorkspaceId: mainKey }
    })
    expect(group.projectConfig?.baseBranch).toBe('develop')

    const feMember = group.members.find((m) => m.botId === 'bot-coder')!
    const revMember = group.members.find((m) => m.botId === 'bot-rev')!
    const feWorktree = harness.createdRecords.get(feMember.sessionId)!.launchDirectory!

    await writeFile(join(feWorktree, 'src/service.ts'), 'export const mode = "beta"\n', 'utf8')
    await gitExec(feWorktree, ['add', 'src/service.ts'])
    await gitExec(feWorktree, ['commit', '-m', 'feat(service): promote to beta'])
    const committedSha = await gitExec(feWorktree, ['rev-parse', 'HEAD'])

    // Owner mentions @Reviewer directly in chat -> Reviewer turn receives objective git log & diff against develop.
    const ownerMention = await harness.groups.send({
      groupId: group.id,
      revision: group.revision,
      messageId: randomUUID(),
      text: '@Reviewer please review the latest branch changes'
    })
    const revOp = ownerMention.turns[0]!.operationId
    await vi.waitFor(() => {
      expect(harness.sentBodies.has(`${revMember.sessionId}:${revOp}`)).toBe(true)
    })
    const deliveredToReviewer = extractSentPromptText(
      harness.sentBodies.get(`${revMember.sessionId}:${revOp}`)
    )
    expect(deliveredToReviewer).toContain('feat(service): promote to beta')
    expect(deliveredToReviewer).toContain(`git diff --stat develop...${feMember.roleBranch!}`)
    expect((await harness.groups.roleBranches({ groupId: group.id })).branches[0]?.state).toBe(
      'review_pending'
    )

    recordCompletedSessionTurn(
      harness.sessionItems,
      revMember.sessionId,
      revOp,
      'turn-rev-dev',
      ownerMention.text,
      `Ship it.\n${BOT_GROUP_REVIEW_APPROVED_TAG}`
    )
    await noteBotGroupMemberReply(harness.runtime, revMember.sessionId, 'turn-rev-dev')

    // Advance develop on main checkout, then single_member rotate @Coder: SHA and approved state must NOT be rewritten.
    await writeFile(join(canonicalRepoDir, 'NOTES.md'), 'release note\n', 'utf8')
    await gitExec(canonicalRepoDir, ['add', 'NOTES.md'])
    await gitExec(canonicalRepoDir, ['commit', '-m', 'docs: add release note'])

    const singleRotated = await harness.groups.rotateSession({
      groupId: group.id,
      revision: group.revision,
      mode: 'single_member',
      botId: 'bot-coder',
      handoffMarkdown: 'Continue beta work.'
    })
    expect(await gitExec(feWorktree, ['rev-parse', 'HEAD'])).toBe(committedSha)
    expect((await harness.groups.roleBranches({ groupId: group.id })).branches[0]?.state).toBe(
      'approved'
    )
    expect(singleRotated.message.rotation).toMatchObject({
      kind: 'session_rotated',
      roleWorktreeWorkspaceId: feMember.roleWorktreeWorkspaceId,
      roleBranch: feMember.roleBranch
    })

    // If startBotSession fails during rotation, outgoing active sessions are NOT closed early and roster stays live.
    const activeFeSessionAfterRotate = singleRotated.group.members.find(
      (m) => m.botId === 'bot-coder'
    )!.sessionId
    vi.spyOn(harness.runtime, 'resolveStructuredAgentSessionCreateIntent').mockRejectedValueOnce(
      new Error('Simulated session spawn failure')
    )
    await expect(
      harness.groups.rotateSession({
        groupId: group.id,
        revision: singleRotated.group.revision,
        mode: 'single_member',
        botId: 'bot-coder',
        handoffMarkdown: 'Retry'
      })
    ).rejects.toThrow("Claude couldn't start")
    expect(harness.closedSessionIds).not.toContain(activeFeSessionAfterRotate)
    expect(
      harness.groups.store.get(group.id).members.find((m) => m.botId === 'bot-coder')?.sessionId
    ).toBe(activeFeSessionAfterRotate)

    // Merging into non-main baseBranch ('develop') lands cleanly.
    const merged = await harness.groups.mergeRoleBranch({
      groupId: group.id,
      coderBotId: 'bot-coder'
    })
    expect(merged.outcome).toBe('merged')
    expect(merged.branch.baseBranch).toBe('develop')
    expect(await readFile(join(canonicalRepoDir, 'src/service.ts'), 'utf8')).toBe(
      'export const mode = "beta"\n'
    )
  })
})
