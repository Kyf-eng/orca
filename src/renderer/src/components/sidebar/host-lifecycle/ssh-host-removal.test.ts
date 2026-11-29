import { describe, expect, it, vi } from 'vitest'
import {
  removeSshHostAndWorkspaces,
  SSH_HOST_REMOVAL_LEASE_RENEW_MS,
  type SshHostRemovalApi
} from './ssh-host-removal'

const MANAGED_HOST_REFUSAL = new Error('Orca runs on this host.')

function fakeApi(overrides: Partial<SshHostRemovalApi> = {}): SshHostRemovalApi {
  return {
    acquireRemoveTargetLease: vi.fn(async () => ({ leaseId: 'lease-1' })),
    renewRemoveTargetLease: vi.fn(async () => true),
    releaseRemoveTargetLease: vi.fn(async () => undefined),
    removeTarget: vi.fn(async () => undefined),
    ...overrides
  }
}

describe('removeSshHostAndWorkspaces', () => {
  it('forgets no workspace when main refuses a managed server host', async () => {
    const api = fakeApi({
      acquireRemoveTargetLease: vi.fn(async () => {
        throw MANAGED_HOST_REFUSAL
      })
    })
    const clearWorkspaces = vi.fn(async () => ({ failedIds: [] }))

    await expect(
      removeSshHostAndWorkspaces({ targetId: 'ssh-1', clearWorkspaces, api })
    ).rejects.toBe(MANAGED_HOST_REFUSAL)
    expect(clearWorkspaces).not.toHaveBeenCalled()
    expect(api.removeTarget).not.toHaveBeenCalled()
  })

  it('forgets workspaces under the lease, then deletes the host with it', async () => {
    const order: string[] = []
    const api = fakeApi({
      acquireRemoveTargetLease: vi.fn(async () => {
        order.push('lease')
        return { leaseId: 'lease-1' }
      }),
      removeTarget: vi.fn(async () => {
        order.push('remove')
      })
    })
    const clearWorkspaces = vi.fn(async () => {
      order.push('clear')
      return { failedIds: [] }
    })

    await expect(
      removeSshHostAndWorkspaces({ targetId: 'ssh-1', clearWorkspaces, api })
    ).resolves.toEqual({ removed: true })
    expect(order).toEqual(['lease', 'clear', 'remove'])
    expect(api.removeTarget).toHaveBeenCalledWith({ id: 'ssh-1', leaseId: 'lease-1' })
    expect(api.releaseRemoveTargetLease).not.toHaveBeenCalled()
  })

  it('keeps the host and releases the lease when a workspace cannot be forgotten', async () => {
    const api = fakeApi()

    await expect(
      removeSshHostAndWorkspaces({
        targetId: 'ssh-1',
        clearWorkspaces: async () => ({ failedIds: ['wt-1'] }),
        api
      })
    ).resolves.toEqual({ removed: false, failedIds: ['wt-1'] })
    expect(api.removeTarget).not.toHaveBeenCalled()
    expect(api.releaseRemoveTargetLease).toHaveBeenCalledWith({ leaseId: 'lease-1' })
  })

  it('releases the lease when workspace cleanup throws', async () => {
    const api = fakeApi()
    const failure = new Error('cleanup crashed')

    await expect(
      removeSshHostAndWorkspaces({
        targetId: 'ssh-1',
        clearWorkspaces: async () => {
          throw failure
        },
        api
      })
    ).rejects.toBe(failure)
    expect(api.releaseRemoveTargetLease).toHaveBeenCalledWith({ leaseId: 'lease-1' })
  })

  it('removes a host without a lease when its workspaces stay', async () => {
    const api = fakeApi()

    await removeSshHostAndWorkspaces({ targetId: 'ssh-1', clearWorkspaces: null, api })
    expect(api.acquireRemoveTargetLease).not.toHaveBeenCalled()
    expect(api.removeTarget).toHaveBeenCalledWith({ id: 'ssh-1' })
  })

  it('renews the lease while cleanup outlasts main expiry', async () => {
    vi.useFakeTimers()
    try {
      const api = fakeApi()
      let finishCleanup!: () => void
      const removal = removeSshHostAndWorkspaces({
        targetId: 'ssh-1',
        clearWorkspaces: () =>
          new Promise((resolve) => (finishCleanup = () => resolve({ failedIds: [] }))),
        api
      })
      await vi.advanceTimersByTimeAsync(SSH_HOST_REMOVAL_LEASE_RENEW_MS * 6)
      expect(api.renewRemoveTargetLease).toHaveBeenCalledTimes(6)
      expect(api.renewRemoveTargetLease).toHaveBeenCalledWith({ leaseId: 'lease-1' })

      finishCleanup()
      await expect(removal).resolves.toEqual({ removed: true })
      await vi.advanceTimersByTimeAsync(SSH_HOST_REMOVAL_LEASE_RENEW_MS * 3)
      expect(api.renewRemoveTargetLease).toHaveBeenCalledTimes(6)
    } finally {
      vi.useRealTimers()
    }
  })

  it('tells cleanup to stop once main reports the lease lost', async () => {
    vi.useFakeTimers()
    try {
      const api = fakeApi({ renewRemoveTargetLease: vi.fn(async () => false) })
      const heldSamples: boolean[] = []
      const removal = removeSshHostAndWorkspaces({
        targetId: 'ssh-1',
        clearWorkspaces: async (isLeaseHeld) => {
          heldSamples.push(isLeaseHeld())
          await vi.advanceTimersByTimeAsync(SSH_HOST_REMOVAL_LEASE_RENEW_MS)
          heldSamples.push(isLeaseHeld())
          return { failedIds: isLeaseHeld() ? [] : ['wt-2'] }
        },
        api
      })

      await expect(removal).resolves.toEqual({ removed: false, failedIds: ['wt-2'] })
      expect(heldSamples).toEqual([true, false])
      expect(api.removeTarget).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
