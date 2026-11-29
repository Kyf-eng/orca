import { describe, expect, it, vi } from 'vitest'

import { removeSshHostAndWorkspaces, type SshHostRemovalApi } from './ssh-host-removal'

const MANAGED_HOST_REFUSAL = new Error('Orca runs on this host.')
const never = (): boolean => false

function fakeApi(overrides: Partial<SshHostRemovalApi> = {}): SshHostRemovalApi {
  return {
    acquireRemoveTargetLease: vi.fn(async () => ({ leaseId: 'lease-1' })),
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
      removeSshHostAndWorkspaces({
        targetId: 'ssh-1',
        clearWorkspaces,
        isCancelled: never,
        onCleanupStart: vi.fn(),
        api
      })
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
      removeSshHostAndWorkspaces({
        targetId: 'ssh-1',
        clearWorkspaces,
        isCancelled: never,
        onCleanupStart: vi.fn(),
        api
      })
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
        isCancelled: never,
        onCleanupStart: vi.fn(),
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
        isCancelled: never,
        onCleanupStart: vi.fn(),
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

    await removeSshHostAndWorkspaces({
      targetId: 'ssh-1',
      clearWorkspaces: null,
      isCancelled: never,
      onCleanupStart: vi.fn(),
      api
    })
    expect(api.acquireRemoveTargetLease).not.toHaveBeenCalled()
    expect(api.removeTarget).toHaveBeenCalledWith({ id: 'ssh-1' })
  })

  it('drops a lease granted after the dialog went away, touching no workspace', async () => {
    const api = fakeApi()
    const onCleanupStart = vi.fn()
    const clearWorkspaces = vi.fn(async () => ({ failedIds: [] }))

    await expect(
      removeSshHostAndWorkspaces({
        targetId: 'ssh-1',
        clearWorkspaces,
        isCancelled: () => true,
        onCleanupStart,
        api
      })
    ).resolves.toEqual({ removed: false, cancelled: true })
    expect(clearWorkspaces).not.toHaveBeenCalled()
    expect(onCleanupStart).not.toHaveBeenCalled()
    expect(api.removeTarget).not.toHaveBeenCalled()
    expect(api.releaseRemoveTargetLease).toHaveBeenCalledWith({ leaseId: 'lease-1' })
  })

  it('releases the lease when the commit fails before main decides', async () => {
    const dropped = new Error('IPC channel closed')
    const api = fakeApi({
      removeTarget: vi.fn(async () => {
        throw dropped
      })
    })

    await expect(
      removeSshHostAndWorkspaces({
        targetId: 'ssh-1',
        isCancelled: never,
        onCleanupStart: vi.fn(),
        clearWorkspaces: async () => ({ failedIds: [] }),
        api
      })
    ).rejects.toBe(dropped)
    expect(api.releaseRemoveTargetLease).toHaveBeenCalledWith({ leaseId: 'lease-1' })
  })

  it('waits for main to acknowledge the release, retrying one rejected call', async () => {
    const releaseRemoveTargetLease = vi
      .fn<SshHostRemovalApi['releaseRemoveTargetLease']>()
      .mockRejectedValueOnce(new Error('IPC dropped'))
      .mockResolvedValueOnce(undefined)
    const api = fakeApi({ releaseRemoveTargetLease })

    await expect(
      removeSshHostAndWorkspaces({
        targetId: 'ssh-1',
        isCancelled: never,
        onCleanupStart: vi.fn(),
        clearWorkspaces: async () => ({ failedIds: ['wt-1'] }),
        api
      })
    ).resolves.toEqual({ removed: false, failedIds: ['wt-1'] })
    // Both calls settled before the result, so a retry right after is admitted.
    expect(releaseRemoveTargetLease).toHaveBeenCalledTimes(2)
  })
})
