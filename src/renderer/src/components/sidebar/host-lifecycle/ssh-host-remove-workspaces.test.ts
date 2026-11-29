import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  removeWorktree: vi.fn(async () => ({ ok: true })),
  removeProject: vi.fn(async () => undefined)
}))

vi.mock('@/store', () => ({
  useAppStore: {
    getState: () => ({
      removeWorktree: mocks.removeWorktree,
      removeProject: mocks.removeProject,
      repos: []
    })
  }
}))
vi.mock('@/store/workspaces/selection/active-worktree-deselection-intent', () => ({
  runEnclosingWorktreeRemoval: (_scope: unknown, run: () => Promise<unknown>) => run()
}))

import { clearSshHostWorkspaces } from './ssh-host-remove-workspaces'

const resolution = {
  targetId: 'ssh-1',
  workspaceWorktreeIds: ['wt-1', 'wt-2'],
  hostRepoIds: ['repo-1'],
  workspaceCount: 3
}

describe('clearSshHostWorkspaces', () => {
  it('forgets nothing more once told to stop, reporting the rest as failed', async () => {
    let checks = 0
    const result = await clearSshHostWorkspaces(resolution, undefined, () => ++checks === 1)

    expect(mocks.removeWorktree).toHaveBeenCalledTimes(1)
    expect(mocks.removeProject).not.toHaveBeenCalled()
    expect(result).toEqual({ failedIds: ['wt-2', 'repo-1'] })
  })
})
