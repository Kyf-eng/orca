import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type * as SshTargetRegistry from '../../ssh/targets/ssh-target-registry'

const mocks = vi.hoisted(() => ({
  targets: new Map<string, SshTarget>(),
  savedIds: vi.fn<() => Promise<Set<string> | null>>(),
  pendingMigrations: vi.fn<() => { sshTargetId: string }[]>(() => [])
}))

vi.mock('../../ssh/targets/ssh-target-registry', async (importOriginal) => ({
  ...(await importOriginal<typeof SshTargetRegistry>()),
  getSshTargetRegistryStore: () => ({
    getTarget: (id: string) => mocks.targets.get(id),
    removeTarget: (id: string) => mocks.targets.delete(id)
  })
}))
vi.mock('../../ssh/host-server/ssh-host-server-status', () => ({
  clearSshHostServerStatus: vi.fn()
}))
vi.mock('../../managed-server/lifecycle/orcad-managed-tunnel', () => ({
  closeOrcadManagedTunnel: vi.fn(async () => undefined),
  closeOrcadManagedTunnelsForTarget: vi.fn(async () => undefined)
}))
vi.mock('./ssh-renderer-broadcast', () => ({ broadcastSshTargetRemoved: vi.fn() }))
vi.mock('../../ssh/application/ssh-desktop-host', () => ({
  sshDesktopHost: () => ({ clearTargetBrowserStorage: vi.fn(async () => undefined) })
}))
vi.mock('../browser/desktop-browser-bridge-reconcile', () => ({
  requestDesktopBrowserBridgeReconcile: vi.fn(),
  setDesktopBrowserBridgeHostStopped: vi.fn()
}))
vi.mock('../runtime-environments/catalog/runtime-environment-saved-ids', () => ({
  readSavedRuntimeEnvironmentIds: mocks.savedIds
}))
vi.mock('../../managed-server/lifecycle/orcad-managed-migration-status', () => ({
  listPendingManagedOrcadMigrations: mocks.pendingMigrations
}))
vi.mock('../../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ getPath: () => '/user-data' })
}))

import { getRegisteredSshTargetMutations } from '../../ssh/targets/ssh-target-registry'
import { registerSshTargetCrudHandlers } from './ssh-target-crud-handlers'
import { awaitTargetLifecycle, runTargetLifecycle } from './ssh-target-lifecycle-queue'
import { isManagedOrcadSshTarget } from '../../ssh/targets/ssh-target-runtime-ownership'
import type { SshRequestCaller } from '../../ssh/application/ssh-application-requests'

const MANAGED_HOST_REFUSAL = /Orca runs on this host/

function seedClaimedTarget(environmentId: string): void {
  mocks.targets.set('ssh-1', {
    id: 'ssh-1',
    label: 'box',
    host: 'box',
    port: 22,
    username: '',
    orcadFence: { environmentId },
    orcadProvisioning: { requestId: environmentId, name: 'box' }
  })
}

const remove = (): Promise<void> => getRegisteredSshTargetMutations().remove('ssh-1')

describe('removing an SSH host that a managed server claim names', () => {
  beforeEach(() => {
    mocks.targets.clear()
    mocks.savedIds.mockReset()
    mocks.pendingMigrations.mockReset().mockReturnValue([])
    registerSshTargetCrudHandlers(vi.fn())
  })

  it('removes the host when the claimed server is no longer saved', async () => {
    seedClaimedTarget('gone-env')
    mocks.savedIds.mockResolvedValue(new Set(['other-env']))

    await remove()

    expect(mocks.targets.has('ssh-1')).toBe(false)
  })

  it.each([
    ['the claimed server is saved', new Set(['gone-env'])],
    ['the saved servers cannot be read', null]
  ])('keeps the host when %s', async (_case, saved) => {
    seedClaimedTarget('gone-env')
    mocks.savedIds.mockResolvedValue(saved)

    await expect(remove()).rejects.toThrow(MANAGED_HOST_REFUSAL)
    expect(mocks.targets.has('ssh-1')).toBe(true)
  })

  it.each([
    ['a move to its server is pending', () => [{ sshTargetId: 'ssh-1' }]],
    [
      'the migration journal cannot be read',
      () => {
        throw new Error('unreadable journal')
      }
    ]
  ])('keeps the host while %s', async (_case, pending) => {
    seedClaimedTarget('gone-env')
    mocks.savedIds.mockResolvedValue(new Set())
    mocks.pendingMigrations.mockImplementation(pending)

    await expect(remove()).rejects.toThrow(MANAGED_HOST_REFUSAL)
    expect(mocks.targets.has('ssh-1')).toBe(true)
  })

  it('keeps a direct host that a deploy queued ahead of the removal claims', async () => {
    mocks.targets.set('ssh-1', { id: 'ssh-1', label: 'box', host: 'box', port: 22, username: '' })
    mocks.savedIds.mockResolvedValue(new Set(['new-env']))
    let finishDeploy!: () => void
    const deploy = runTargetLifecycle('ssh-1', async () => {
      await new Promise<void>((resolve) => (finishDeploy = resolve))
      seedClaimedTarget('new-env')
    })

    const removal = remove()
    finishDeploy()
    await deploy
    await expect(removal).rejects.toThrow(MANAGED_HOST_REFUSAL)
    expect(mocks.targets.has('ssh-1')).toBe(true)
  })

  it('refuses at once while a deploy holds the host', async () => {
    seedClaimedTarget('new-env')
    mocks.savedIds.mockResolvedValue(new Set())
    let finishDeploy!: () => void
    const deploy = runTargetLifecycle('ssh-1', async () => {
      await new Promise<void>((resolve) => (finishDeploy = resolve))
    })

    await expect(remove()).rejects.toThrow(MANAGED_HOST_REFUSAL)
    expect(mocks.savedIds).not.toHaveBeenCalled()
    finishDeploy()
    await deploy
    expect(mocks.targets.has('ssh-1')).toBe(true)
  })
})

describe('leasing an SSH host removal before workspace cleanup', () => {
  // oxlint-disable-next-line typescript/no-explicit-any -- SAFETY: SshOperation's untyped renderer boundary.
  const handlers = new Map<string, (args: any, caller: SshRequestCaller) => any>()
  const ownerGoneListeners = new Set<() => void>()
  const owner: SshRequestCaller = {
    onGone: (listener) => {
      ownerGoneListeners.add(listener)
      return () => ownerGoneListeners.delete(listener)
    }
  }
  // oxlint-disable-next-line typescript/no-explicit-any -- SAFETY: SshOperation's untyped renderer boundary.
  const call = (channel: string, args: unknown): any => handlers.get(channel)!(args, owner)
  const acquire = (): Promise<{ leaseId: string }> =>
    call('ssh:acquireRemoveTargetLease', { id: 'ssh-1' })
  const commit = (leaseId: string): Promise<void> =>
    call('ssh:removeTarget', { id: 'ssh-1', leaseId })
  const release = (leaseId: string): unknown => call('ssh:releaseRemoveTargetLease', { leaseId })
  const seedDirectTarget = (): void => {
    mocks.targets.set('ssh-1', { id: 'ssh-1', label: 'box', host: 'box', port: 22, username: '' })
  }
  /** A managed deploy queued on the host's lifecycle, as orcad deployment does. */
  const queueManagedClaim = (): { claimed: Promise<boolean> } => ({
    claimed: runTargetLifecycle('ssh-1', async () => {
      if (!mocks.targets.has('ssh-1')) {
        return false
      }
      seedClaimedTarget('new-env')
      return true
    })
  })

  beforeEach(() => {
    vi.useRealTimers()
    mocks.targets.clear()
    mocks.savedIds.mockReset().mockResolvedValue(new Set(['new-env']))
    mocks.pendingMigrations.mockReset().mockReturnValue([])
    ownerGoneListeners.clear()
    handlers.clear()
    registerSshTargetCrudHandlers((channel, operation) => handlers.set(channel, operation))
  })

  it('refuses a managed server host before any lease is granted', async () => {
    seedClaimedTarget('new-env')

    await expect(acquire()).rejects.toThrow(MANAGED_HOST_REFUSAL)
    expect(mocks.targets.has('ssh-1')).toBe(true)
  })

  it('holds the host through a cleanup of any length so a queued claim cannot refuse the delete', async () => {
    vi.useFakeTimers()
    try {
      seedDirectTarget()
      const { leaseId } = await acquire()
      const deploy = queueManagedClaim()
      // A slow workspace write runs far past any fixed expiry with the claim queued behind it.
      await vi.advanceTimersByTimeAsync(60 * 60_000)
      expect(isManagedOrcadSshTarget(mocks.targets.get('ssh-1')!)).toBe(false)

      await commit(leaseId)
      expect(mocks.targets.has('ssh-1')).toBe(false)
      // The claim ran only after the delete and found no host to claim.
      await expect(deploy.claimed).resolves.toBe(false)
      expect(ownerGoneListeners.size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the host and frees its lifecycle when the lease is released', async () => {
    seedDirectTarget()
    const { leaseId } = await acquire()

    release(leaseId)
    await runTargetLifecycle('ssh-1', async () => undefined)
    expect(mocks.targets.has('ssh-1')).toBe(true)
    expect(ownerGoneListeners.size).toBe(0)
  })

  it('frees the host when the owning window goes away, and refuses its stale lease', async () => {
    seedDirectTarget()
    const { leaseId } = await acquire()
    const deploy = queueManagedClaim()

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const listener of ownerGoneListeners) {
      listener()
    }
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('went away mid-cleanup'))
    warn.mockRestore()
    await expect(deploy.claimed).resolves.toBe(true)
    await expect(commit(leaseId)).rejects.toThrow(/interrupted/)
    expect(mocks.targets.has('ssh-1')).toBe(true)
  })

  it('refuses a released lease instead of falling back to a rechecked delete', async () => {
    seedDirectTarget()
    const { leaseId } = await acquire()
    release(leaseId)

    await expect(commit(leaseId)).rejects.toThrow(/interrupted/)
    expect(mocks.targets.has('ssh-1')).toBe(true)
  })

  it('admits one removal attempt per host at a time', async () => {
    seedDirectTarget()
    const { leaseId } = await acquire()

    await expect(acquire()).rejects.toThrow(/already being removed/)
    await commit(leaseId)
    // The next attempt is admitted, and finds the host gone.
    await expect(acquire()).rejects.toThrow(/already removed/)
  })

  it('grants no lease to a window that went away while its acquire was queued', async () => {
    seedDirectTarget()
    let finishDeploy!: () => void
    const deploy = runTargetLifecycle('ssh-1', async () => {
      await new Promise<void>((resolve) => (finishDeploy = resolve))
    })
    const queued = acquire()
    await Promise.resolve()

    for (const listener of ownerGoneListeners) {
      listener()
    }
    finishDeploy()
    await deploy
    await expect(queued).rejects.toThrow()
    // The host's lifecycle is free again and the next attempt is admitted.
    await runTargetLifecycle('ssh-1', async () => undefined)
    const { leaseId } = await acquire()
    release(leaseId)
    expect(mocks.targets.has('ssh-1')).toBe(true)
  })

  it('lets a connect waiting behind the lease resume once the host is deleted', async () => {
    seedDirectTarget()
    const { leaseId } = await acquire()
    let connectResumed = false
    const connect = awaitTargetLifecycle('ssh-1').then(() => {
      connectResumed = true
    })
    await Promise.resolve()
    expect(connectResumed).toBe(false)

    await commit(leaseId)
    await connect
    expect(connectResumed).toBe(true)
  })

  it('keeps an accepted delete when a release follows a lost commit reply', async () => {
    seedDirectTarget()
    const { leaseId } = await acquire()

    await commit(leaseId)
    release(leaseId)
    expect(mocks.targets.has('ssh-1')).toBe(false)
  })
})
