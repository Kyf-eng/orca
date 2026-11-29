import { randomUUID } from 'node:crypto'
import type { SshRequestCaller } from '../../ssh/application/ssh-application-requests'

type RemovalLease = {
  targetId: string
  /** First decision wins; false when the lease was already released or its owner went away. */
  decide: (commit: boolean) => boolean
  removal: Promise<void>
}

const leases = new Map<string, RemovalLease>()
/** Targets with a pending or granted lease; one removal attempt per host at a time. */
const leasedTargets = new Set<string>()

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
  if (leasedTargets.has(args.targetId)) {
    throw new Error('This host is already being removed.')
  }
  leasedTargets.add(args.targetId)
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
  // Watched from the start: a renderer that crashed or reloaded can neither commit nor release,
  // and one that went away while queued must not be granted the host.
  const stopWatchingOwner = args.owner.onGone(() => {
    const wasGranted = leases.has(leaseId)
    if (decide(false) && wasGranted) {
      // Known gap: a cleanup write main already accepted can still land after this release.
      // Logged to size that follow-up; nothing here can tell whether one was in flight.
      console.warn(
        `[ssh] Host removal lease for ${args.targetId} released because its window went away mid-cleanup.`
      )
    }
  })
  const removal = args.remove(async () => {
    if (!decided) {
      await args.check()
    }
    if (decided) {
      throw new RemovalLeaseReleased()
    }
    leases.set(leaseId, { targetId: args.targetId, decide, removal })
    resolveGranted()
    const commit = await decision
    leases.delete(leaseId)
    if (!commit) {
      throw new RemovalLeaseReleased()
    }
  })
  const settled = removal.finally(() => {
    stopWatchingOwner()
    leasedTargets.delete(args.targetId)
  })
  // Released leases end in a rejection nobody else awaits.
  settled.catch(() => undefined)
  await Promise.race([granted, removal])
  if (!leases.has(leaseId)) {
    // The removal settled without ever running its checks, so nothing was granted.
    decide(false)
    throw new Error('This host could not be removed. Try again.')
  }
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
