import type { ClearSshHostWorkspacesResult } from './ssh-host-remove-workspaces'

export type SshHostRemovalApi = Pick<
  typeof window.api.ssh,
  'removeTarget' | 'acquireRemoveTargetLease' | 'releaseRemoveTargetLease'
>

export type SshHostRemovalResult = { removed: true } | { removed: false; failedIds: string[] }

/**
 * Removes an SSH host, optionally forgetting its workspaces first. Forgetting is irreversible, so
 * main's refusal (a managed server's host) is taken as a lease before it, and the lease keeps the
 * host unclaimable until the delete. Throws main's refusal with no workspace touched.
 */
export async function removeSshHostAndWorkspaces(args: {
  targetId: string
  clearWorkspaces: (() => Promise<ClearSshHostWorkspacesResult>) | null
  api: SshHostRemovalApi
}): Promise<SshHostRemovalResult> {
  const { targetId, clearWorkspaces, api } = args
  if (!clearWorkspaces) {
    await api.removeTarget({ id: targetId })
    return { removed: true }
  }
  const { leaseId } = await api.acquireRemoveTargetLease({ id: targetId })
  let committed = false
  try {
    const { failedIds } = await clearWorkspaces()
    // Keep the host if workspace cleanup fails so stranded rows remain reachable for retry.
    if (failedIds.length > 0) {
      return { removed: false, failedIds }
    }
    committed = true
    await api.removeTarget({ id: targetId, leaseId })
    return { removed: true }
  } finally {
    if (!committed) {
      // Main also frees the host when this window goes away, so a failed release is not leaked.
      void api.releaseRemoveTargetLease({ leaseId }).catch(() => undefined)
    }
  }
}
