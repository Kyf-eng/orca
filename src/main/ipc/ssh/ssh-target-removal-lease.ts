import { randomUUID } from 'node:crypto'

// Cleanup has no time bound, so the renderer renews well within this; it only expires an abandoned lease.
export const SSH_TARGET_REMOVAL_LEASE_MS = 30_000

type RemovalLease = {
  targetId: string
  /** First decision wins; false when the lease already expired or was released. */
  decide: (commit: boolean) => boolean
  /** Restarts the expiry countdown; false once decided. */
  renew: () => boolean
  removal: Promise<void>
}

const leases = new Map<string, RemovalLease>()

class RemovalLeaseReleased extends Error {}

/**
 * Runs the removal checks inside the target's lifecycle turn and keeps that turn held until the
 * lease is committed or released, so nothing can claim the host between the checks and the delete.
 * Rejects with the refusal when the checks fail; the renderer then skips irreversible cleanup.
 */
export async function acquireSshTargetRemovalLease(args: {
  targetId: string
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
    let timer = setTimeout(() => decide(false), SSH_TARGET_REMOVAL_LEASE_MS)
    const renew = (): boolean => {
      if (decided) {
        return false
      }
      clearTimeout(timer)
      timer = setTimeout(() => decide(false), SSH_TARGET_REMOVAL_LEASE_MS)
      return true
    }
    leases.set(leaseId, { targetId: args.targetId, decide, renew, removal })
    resolveGranted()
    const commit = await decision
    clearTimeout(timer)
    leases.delete(leaseId)
    if (!commit) {
      throw new RemovalLeaseReleased()
    }
  })
  // Released and expired leases end in a rejection nobody else awaits.
  removal.catch(() => undefined)
  await Promise.race([granted, removal])
  return leaseId
}

/** Deletes the host under its lease; false when the lease is gone so the caller re-runs the checks. */
export async function commitSshTargetRemovalLease(
  leaseId: string,
  targetId: string
): Promise<boolean> {
  const lease = leases.get(leaseId)
  if (!lease || lease.targetId !== targetId || !lease.decide(true)) {
    return false
  }
  await lease.removal
  return true
}

/** Extends a live lease; false once it expired, was released, or was committed. */
export function renewSshTargetRemovalLease(leaseId: string): boolean {
  return leases.get(leaseId)?.renew() ?? false
}

/** Ends the lease and keeps the host; a no-op once committed or expired. */
export function releaseSshTargetRemovalLease(leaseId: string): void {
  leases.get(leaseId)?.decide(false)
}
