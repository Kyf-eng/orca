import { randomUUID } from 'node:crypto'
import type { SshRequestCaller } from '../../ssh/application/ssh-application-requests'

type RemovalLease = {
  targetId: string
  /** First decision wins; false when the lease was already released or its owner went away. */
  decide: (commit: boolean) => boolean
  removal: Promise<void>
}

const leases = new Map<string, RemovalLease>()

class RemovalLeaseReleased extends Error {}

/**
 * Runs the removal checks inside the target's lifecycle turn and keeps that turn held until the
 * lease is committed or released, so nothing can claim the host between the checks and the delete.
 * Rejects with the refusal when the checks fail; the renderer then skips irreversible cleanup.
 *
 * Nothing expires the lease on a timer: workspace cleanup has no time bound, and a lease that
 * lapsed mid-write would let a claim land before the delete. Only its owner going away ends it.
 */
export async function acquireSshTargetRemovalLease(args: {
  targetId: string
  owner: SshRequestCaller
  /** Runs `prepare` in the same lifecycle turn as the delete; a throwing prepare keeps the host. */
  remove: (prepare: () => Promise<void>) => Promise<void>
  check: () => Promise<void>
}): Promise<string> {
  const leaseId = randomUUID()
  let resolveDecision!: (commit: boolean) => void
  const decision = new Promise<boolean>((resolve) => (resolveDecision = resolve))
  let decided = false
  const decide = (commit: boolean): boolean => {
    if (decided) {
      return false
    }
    decided = true
    resolveDecision(commit)
    return true
  }
  let resolveGranted!: () => void
  const granted = new Promise<void>((resolve) => (resolveGranted = resolve))
  const removal = args.remove(async () => {
    await args.check()
    // A renderer that crashed or reloaded can neither commit nor release.
    const stopWatchingOwner = args.owner.onGone(() => decide(false))
    leases.set(leaseId, { targetId: args.targetId, decide, removal })
    resolveGranted()
    const commit = await decision
    stopWatchingOwner()
    leases.delete(leaseId)
    if (!commit) {
      throw new RemovalLeaseReleased()
    }
  })
  // Released leases end in a rejection nobody else awaits.
  removal.catch(() => undefined)
  await Promise.race([granted, removal])
  return leaseId
}

/** Deletes the host under its lease; throws when the lease is gone, since its checks no longer hold. */
export async function commitSshTargetRemovalLease(
  leaseId: string,
  targetId: string
): Promise<void> {
  const lease = leases.get(leaseId)
  if (!lease || lease.targetId !== targetId || !lease.decide(true)) {
    throw new Error('This host removal was interrupted. Remove the host again.')
  }
  await lease.removal
}

/** Ends the lease and keeps the host; a no-op once committed or released. */
export function releaseSshTargetRemovalLease(leaseId: string): void {
  leases.get(leaseId)?.decide(false)
}
