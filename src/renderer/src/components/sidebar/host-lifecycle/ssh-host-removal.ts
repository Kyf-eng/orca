import type { ClearSshHostWorkspacesResult } from './ssh-host-remove-workspaces'

// A third of main's 30s lease TTL, so one slow round trip cannot expire a lease mid-cleanup.
export const SSH_HOST_REMOVAL_LEASE_RENEW_MS = 10_000

export type SshHostRemovalApi = Pick<
  typeof window.api.ssh,
  | 'removeTarget'
  | 'acquireRemoveTargetLease'
  | 'renewRemoveTargetLease'
  | 'releaseRemoveTargetLease'
>

export type SshHostRemovalResult = { removed: true } | { removed: false; failedIds: string[] }

/**
 * Removes an SSH host, optionally forgetting its workspaces first. Forgetting is irreversible, so
 * main's refusal (a managed server's host) is taken as a lease before it, and the lease keeps the
 * host unclaimable until the delete. Throws main's refusal with no workspace touched.
 */
export async function removeSshHostAndWorkspaces(args: {
  targetId: string
  /** `isLeaseHeld` turns false once main drops the lease; stop forgetting workspaces then. */
  clearWorkspaces: ((isLeaseHeld: () => boolean) => Promise<ClearSshHostWorkspacesResult>) | null
  api: SshHostRemovalApi
}): Promise<SshHostRemovalResult> {
  const { targetId, clearWorkspaces, api } = args
  if (!clearWorkspaces) {
    await api.removeTarget({ id: targetId })
    return { removed: true }
  }
  const { leaseId } = await api.acquireRemoveTargetLease({ id: targetId })
  let leaseHeld = true
  // Cleanup has no time bound; without renewal main would expire the lease while it still runs.
  // A heartbeat with a stop: it must keep beating while hidden, and `finally` clears it.
  const renewTimer = setInterval(() => {
    api.renewRemoveTargetLease({ leaseId }).then(
      (held) => {
        leaseHeld &&= held
      },
      () => {
        leaseHeld = false
      }
    )
  }, SSH_HOST_REMOVAL_LEASE_RENEW_MS)
  let committed = false
  try {
    const { failedIds } = await clearWorkspaces(() => leaseHeld)
    // Keep the host if workspace cleanup fails so stranded rows remain reachable for retry.
    if (failedIds.length > 0) {
      return { removed: false, failedIds }
    }
    committed = true
    // A lease lost after the last workspace falls back to main's rechecked removal.
    await api.removeTarget({ id: targetId, leaseId })
    return { removed: true }
  } finally {
    clearInterval(renewTimer)
    if (!committed) {
      // Expiry frees the host too; a failed release only delays its other lifecycle work.
      void api.releaseRemoveTargetLease({ leaseId }).catch(() => undefined)
    }
  }
}
