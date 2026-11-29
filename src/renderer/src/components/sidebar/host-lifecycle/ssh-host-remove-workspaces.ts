import type { ConfirmedUnsavedDiscards } from '@/store/slices/worktrees/teardown/removed-workspace-unsaved-files'
import {
  getRepoExecutionHostId,
  toSshExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { useAppStore } from '@/store'
import { runEnclosingWorktreeRemoval } from '@/store/workspaces/selection/active-worktree-deselection-intent'
import type { SshHostRemoveResolution } from './ssh-host-remove-resolution'

export type ClearSshHostWorkspacesResult = {
  /** Failed IDs prevent reporting the SSH target as fully removed. */
  failedIds: string[]
}

/** Forget children before root repos, collecting failures for the caller. */
async function clearSshHostWorkspacesImpl(
  resolution: SshHostRemoveResolution,
  confirmedDiscards: ConfirmedUnsavedDiscards | undefined,
  shouldContinue: () => boolean
): Promise<ClearSshHostWorkspacesResult> {
  const store = useAppStore.getState()
  const failedIds: string[] = []
  // Pin removals to this SSH target so a same-path local checkout cannot be deleted.
  const hostId = toSshExecutionHostId(resolution.targetId)
  for (const [index, worktreeId] of resolution.workspaceWorktreeIds.entries()) {
    if (!shouldContinue()) {
      // Leave the rest for a retry, which keeps the host.
      failedIds.push(...resolution.workspaceWorktreeIds.slice(index), ...resolution.hostRepoIds)
      return { failedIds }
    }
    const result = await store.removeWorktree({ id: worktreeId, executionHostId: hostId }, false, {
      mode: 'forget-local',
      confirmedDiscards
    })
    if (!result.ok) {
      failedIds.push(worktreeId)
    }
  }

  // Use the explicit SSH owner so a shared repo ID cannot resolve to a local or focused-host project.
  for (const [index, repoId] of resolution.hostRepoIds.entries()) {
    if (!shouldContinue()) {
      failedIds.push(...resolution.hostRepoIds.slice(index))
      return { failedIds }
    }
    try {
      await store.removeProject(repoId, { hostId, confirmedDiscards })
    } catch {
      failedIds.push(repoId)
    }
    // Project removal may swallow errors; verify that the host-qualified repo row actually disappeared.
    const stillPresent = useAppStore
      .getState()
      .repos.some((repo) => repo.id === repoId && getRepoExecutionHostId(repo) === hostId)
    if (stillPresent && !failedIds.includes(repoId)) {
      failedIds.push(repoId)
    }
  }

  return { failedIds }
}

/** `shouldContinue` is checked before each irreversible step; false stops and reports the rest failed. */
export async function clearSshHostWorkspaces(
  resolution: SshHostRemoveResolution,
  confirmedDiscards: ConfirmedUnsavedDiscards | undefined,
  shouldContinue: () => boolean
): Promise<ClearSshHostWorkspacesResult> {
  return runEnclosingWorktreeRemoval({ hostId: toSshExecutionHostId(resolution.targetId) }, () =>
    clearSshHostWorkspacesImpl(resolution, confirmedDiscards, shouldContinue)
  )
}
