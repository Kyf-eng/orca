import type { ClearSshHostWorkspacesResult } from './ssh-host-remove-workspaces'

export type SshHostRemovalApi = Pick<typeof window.api.ssh, 'removeTarget' | 'checkRemoveTarget'>

export type SshHostRemovalResult = { removed: true } | { removed: false; failedIds: string[] }

/**
 * Removes an SSH host, optionally forgetting its workspaces first. Forgetting is irreversible, so
 * main's refusal (a managed server's host) is asked for before it, and throws with no workspace
 * touched. removeTarget still rechecks at delete; a host claimed in between is refused there.
 */
export async function removeSshHostAndWorkspaces(args: {
  targetId: string
  clearWorkspaces: (() => Promise<ClearSshHostWorkspacesResult>) | null
  api: SshHostRemovalApi
}): Promise<SshHostRemovalResult> {
  const { targetId, clearWorkspaces, api } = args
  if (clearWorkspaces) {
    await api.checkRemoveTarget({ id: targetId })
    const { failedIds } = await clearWorkspaces()
    // Keep the host if workspace cleanup fails so stranded rows remain reachable for retry.
    if (failedIds.length > 0) {
      return { removed: false, failedIds }
    }
  }
  await api.removeTarget({ id: targetId })
  return { removed: true }
}
