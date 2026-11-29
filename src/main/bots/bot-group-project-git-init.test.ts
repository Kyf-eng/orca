import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { normalizeBotWorkingDirectory } from './bot-chat-session'
import { makeTestFolderWorkspace, setupTestGroupHarness } from './bot-group-projects.test-fixture'

describe('initBotGroupProjectGit cross-platform safety', () => {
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
    root = await mkdtemp(join(tmpdir(), 'orca-m2-git-init-'))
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

  it('initializes Git safely in folders with spaces + Chinese characters, handles unborn HEAD & core.autocrlf, and surfaces clear missing git/identity errors', async () => {
    const botsRoot = join(root, 'bots')
    const chineseSpaceDir = join(root, '新项目 文件夹', '相侵相碍 2.0')
    const preInitUnbornDir = join(root, '空提交 测试目录')
    await mkdir(chineseSpaceDir, { recursive: true })
    await mkdir(preInitUnbornDir, { recursive: true })
    await writeFile(join(chineseSpaceDir, 'notes.txt'), 'line1\nline2\n')

    const isolatedGitConfig = join(root, 'test.gitconfig')
    await writeFile(
      isolatedGitConfig,
      '[user]\n\tname = 测试开发者\n\temail = dev@example.com\n[core]\n\tautocrlf = true\n[init]\n\tdefaultBranch = main\n'
    )
    overrideEnv('GIT_CONFIG_NOSYSTEM', '1')
    overrideEnv('GIT_CONFIG_GLOBAL', isolatedGitConfig)
    overrideEnv('GIT_AUTHOR_NAME', undefined)
    overrideEnv('GIT_AUTHOR_EMAIL', undefined)
    overrideEnv('GIT_COMMITTER_NAME', undefined)
    overrideEnv('GIT_COMMITTER_EMAIL', undefined)

    const harness = setupTestGroupHarness({
      botsRoot,
      folderWorkspaces: [
        makeTestFolderWorkspace({
          id: 'fw-cn-space',
          projectGroupId: 'pg-user',
          name: '相侵相碍 2.0',
          folderPath: chineseSpaceDir
        }),
        makeTestFolderWorkspace({
          id: 'fw-unborn',
          projectGroupId: 'pg-user',
          name: 'Unborn Repo',
          folderPath: preInitUnbornDir
        })
      ]
    })
    databases.push(harness.db)

    const initialized = await harness.groups.initProjectGit('folder:fw-cn-space')
    expect(initialized).toEqual({
      targetWorkspaceId: `worktree:repo-1::${chineseSpaceDir}`,
      repoId: 'repo-1',
      baseBranch: 'main',
      isolationMode: 'role-worktree'
    })
    const headVerify = await runProcess({
      program: 'git',
      args: ['rev-parse', '--verify', 'HEAD'],
      cwd: chineseSpaceDir
    })
    expect(headVerify.code).toBe(0)

    await runProcess({ program: 'git', args: ['init'], cwd: preInitUnbornDir })
    const unbornInit = await harness.groups.initProjectGit('fw-unborn')
    expect(unbornInit.isolationMode).toBe('role-worktree')
    const unbornHead = await runProcess({
      program: 'git',
      args: ['log', '-1', '--pretty=%s'],
      cwd: preInitUnbornDir
    })
    expect(unbornHead.stdout.trim()).toBe('Initial commit')

    await expect(harness.groups.initProjectGit('folder:fw-bot-pm')).rejects.toThrow(/Bot Home/)

    harness.folderWorkspaces.push(
      makeTestFolderWorkspace({
        id: 'fw-ssh-remote',
        projectGroupId: 'pg-user',
        name: 'SSH Remote Folder',
        folderPath: chineseSpaceDir,
        connectionId: 'ssh-prod',
        executionHostId: 'ssh:ssh-prod'
      })
    )
    await expect(harness.groups.initProjectGit('folder:fw-ssh-remote')).rejects.toThrow(
      /local workspaces/
    )

    const missingIdDir = join(root, '无身份 目录')
    await mkdir(missingIdDir, { recursive: true })
    harness.folderWorkspaces.push(
      makeTestFolderWorkspace({
        id: 'fw-no-identity',
        projectGroupId: 'pg-user',
        name: 'No Identity',
        folderPath: missingIdDir
      })
    )
    const emptyGitConfig = join(root, 'empty.gitconfig')
    const emptyHome = join(root, 'empty-home')
    await mkdir(emptyHome, { recursive: true })
    await writeFile(
      emptyGitConfig,
      '[init]\n\tdefaultBranch = main\n[user]\n\tuseConfigOnly = true\n'
    )
    overrideEnv('GIT_CONFIG_GLOBAL', emptyGitConfig)
    overrideEnv('HOME', emptyHome)
    overrideEnv('USERPROFILE', emptyHome)
    overrideEnv('EMAIL', undefined)

    await expect(harness.groups.initProjectGit('folder:fw-no-identity')).rejects.toThrow(
      /user\.name.*user\.email/i
    )

    const emptyBinDir = join(root, 'empty-bin')
    await mkdir(emptyBinDir, { recursive: true })
    overrideEnv('PATH', emptyBinDir)
    await expect(harness.groups.initProjectGit('folder:fw-no-identity')).rejects.toThrow(
      /Git is not installed/
    )

    expect(normalizeBotWorkingDirectory('C:/Users/张三/项目 Workspace/app/')).toBe(
      'C:\\Users\\张三\\项目 Workspace\\app'
    )
    expect(normalizeBotWorkingDirectory('\\\\devbox\\共享项目\\app\\')).toBe(
      '\\\\devbox\\共享项目\\app'
    )
    expect(normalizeBotWorkingDirectory('/Users/张三/项目 Workspace/app///')).toBe(
      '/Users/张三/项目 Workspace/app'
    )
  })
})
