import type { ClearSshHostWorkspacesResult } from './ssh-host-remove-workspaces'

export type SshHostRemovalApi = Pick<
  typeof window.api.ssh,
  'removeTarget' | 'acquireRemoveTargetLease' | 'releaseRemoveTargetLease'
>

export type SshHostRemovalResult =
  | { removed: true }
  | { removed: false; failedIds: string[] }
  /** The caller went away before cleanup started; nothing was touched. */
  | { removed: false; cancelled: true }

/**
 * Removes an SSH host, optionally forgetting its workspaces first. Forgetting is irreversible, so
 * main's refusal (a managed server's host) is taken as a lease before it, and the lease keeps the
 * host unclaimable until the delete. Throws main's refusal with no workspace touched.
 */
export async function removeSshHostAndWorkspaces(args: {
  targetId: string
  clearWorkspaces: (() => Promise<ClearSshHostWorkspacesResult>) | null
  /** Checked once the lease is granted; true drops the lease before any workspace is touched. */
  isCancelled: () => boolean
  /** The point of no return: workspaces are about to be forgotten. */
  onCleanupStart: () => void
  api: SshHostRemovalApi
}): Promise<SshHostRemovalResult> {
  const { targetId, clearWorkspaces, isCancelled, onCleanupStart, api } = args
  if (!clearWorkspaces) {
    await api.removeTarget({ id: targetId })
    return { removed: true }
  }
  const { leaseId } = await api.acquireRemoveTargetLease({ id: targetId })
  let removed = false
  try {
    if (isCancelled()) {
      return { removed: false, cancelled: true }
    }
    onCleanupStart()
    // Once started, cleanup runs to its end under the lease: stopping midway would strand the host.
    const { failedIds } = await clearWorkspaces()
    // Keep the host if workspace cleanup fails so stranded rows remain reachable for retry.
    if (failedIds.length > 0) {
      return { removed: false, failedIds }
    }
    await api.removeTarget({ id: targetId, leaseId })
    removed = true
    return { removed: true }
  } finally {
    if (!removed) {
      // Also covers a commit that failed before main decided; main ignores a lease already decided.
      await releaseLease(api, leaseId)
    }
  }
}

/** Waits for main to acknowledge, so a retry right after is admitted; retries one dropped call. */
async function releaseLease(api: SshHostRemovalApi, leaseId: string): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await api.releaseRemoveTargetLease({ leaseId })
      return
    } catch {
      // Retried once; past that, main still frees the host when this window goes away.
    }
  }
}
