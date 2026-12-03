import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../shared/repository/repo-types'
import { getRepoMainWorktreeId } from '../../shared/worktree/id'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import * as botHome from './bot-home'
import {
  prepareBotWorkingDirectory,
  resolveConfiguredBotSessionTarget
} from './bot-configured-working-directory'
import { makeTestBot } from './bot.test-fixture'

const tempDirs: string[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function stubRuntime(repos: Repo[]): OrcaRuntimeService {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub exercises real workspace registration and path containment against real directories.
  return {
    listRepos: () => repos,
    requireStore: () => ({ getFolderWorkspaces: () => [] }),
    addRepo: async (path: string, kind: 'git' | 'folder' = 'git') => {
      if (kind === 'git') {
        throw new Error(`Not a valid git repository: ${path}`)
      }
      const repo: Repo = {
        id: `repo-${repos.length + 1}`,
        path,
        displayName: 'custom-folder',
        badgeColor: '#3b82f6',
        addedAt: 1,
        kind: 'folder'
      }
      repos.push(repo)
      return repo
    }
  } as unknown as OrcaRuntimeService
}

describe('bot-configured-working-directory security and workspace invariants', () => {
  it('rejects another bot home, normalizes own bot home to null, and registers external folders', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-bot-cfg-cwd-'))
    tempDirs.push(root)
    const botsRoot = join(root, '.orca', 'bots')
    const ownBot = makeTestBot({ id: 'bot-a', folder: 'alpha', folderWorkspaceId: 'fw-alpha' })
    const otherHome = join(botsRoot, 'beta')
    const ownHome = join(botsRoot, 'alpha')
    const externalDir = join(root, 'workspace-project')
    await mkdir(otherHome, { recursive: true })
    await mkdir(ownHome, { recursive: true })
    await mkdir(externalDir, { recursive: true })
    vi.spyOn(botHome, 'botsRootFolder').mockReturnValue(botsRoot)

    const repos: Repo[] = []
    const runtime = stubRuntime(repos)

    await expect(prepareBotWorkingDirectory(runtime, otherHome, ownBot)).rejects.toThrow(
      /outside managed Bot Homes/
    )
    await expect(prepareBotWorkingDirectory(runtime, ownHome, ownBot)).resolves.toBeNull()

    const prepared = await prepareBotWorkingDirectory(runtime, externalDir, ownBot)
    expect(prepared).toBe(externalDir)
    expect(repos).toHaveLength(1)

    const target = await resolveConfiguredBotSessionTarget(runtime, {
      ...ownBot,
      workingDirectory: externalDir
    })
    expect(target).toEqual({
      worktree: `id:worktree:${getRepoMainWorktreeId(repos[0]!)}`,
      workingDirectory: externalDir
    })
  })
})
