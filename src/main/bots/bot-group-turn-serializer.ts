import {
  botGroupTurnOperation,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../shared/bots/bot-group'
import type { StructuredSessionTurnOutcome } from '../runtime/orchestration/turn-delivery/send-agent-turn'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { BotGroupRuntime } from './bot-group-runtime'

export type SerializedTurnRequest = {
  groupId: string
  threadId?: string
  botId: string
  sessionId: string
  operationId: string
}

export type SerializedTurnLease = {
  prepareHost: (host: StructuredAgentSessionHost) => void
  markAdmitted: (host: StructuredAgentSessionHost) => void
  release: () => void
}

type ActiveSlot = SerializedTurnRequest & {
  admitted: boolean
  sawRunning: boolean
  release: () => void
}
type QueuedWaiter = SerializedTurnRequest & {
  grant: (lease: SerializedTurnLease) => void
  cancel: () => void
}
type GroupLockState = { active: ActiveSlot | null; waiters: QueuedWaiter[] }

export class BotGroupTurnSerializer {
  private readonly states = new Map<string, GroupLockState>()
  private readonly watchedHosts = new WeakSet<object>()
  private subscriberSeq = 0

  private ensureState(groupId: string): GroupLockState {
    let state = this.states.get(groupId)
    if (!state) {
      state = { active: null, waiters: [] }
      this.states.set(groupId, state)
    }
    return state
  }

  acquire(
    groups: BotGroupRuntime,
    request: SerializedTurnRequest
  ): Promise<SerializedTurnLease | null> {
    const state = this.ensureState(request.groupId)
    if (!state.active && state.waiters.length === 0) {
      return Promise.resolve(this.activate(groups, state, request, false))
    }
    return new Promise<SerializedTurnLease | null>((resolve) => {
      state.waiters.push({ ...request, grant: resolve, cancel: () => resolve(null) })
    })
  }

  async runSerializedDelivery<T>(
    groups: BotGroupRuntime,
    message: BotGroupMessage,
    turn: BotGroupTurn,
    onInactive: () => void,
    execute: (hooks: {
      prepareHost: (host: StructuredAgentSessionHost) => void
      onOutcome: (host: StructuredAgentSessionHost, outcome: StructuredSessionTurnOutcome) => void
    }) => Promise<T>
  ): Promise<T | undefined> {
    if (groups.store.get(message.groupId).projectConfig?.isolationMode !== 'shared-serialized') {
      return execute({ prepareHost: () => undefined, onOutcome: () => undefined })
    }
    const lease = await this.acquire(groups, {
      groupId: message.groupId,
      ...(message.threadId ? { threadId: message.threadId } : {}),
      botId: turn.botId,
      sessionId: turn.sessionId,
      operationId: turn.operationId
    })
    if (!lease) {
      onInactive()
      return undefined
    }
    let keepUntilSettled = false
    try {
      return await execute({
        prepareHost: lease.prepareHost,
        onOutcome: (host, outcome) => {
          if (!(outcome.kind === 'sent' && outcome.submission?.dispatchState === 'rejected')) {
            keepUntilSettled = true
            lease.markAdmitted(host)
          }
        }
      })
    } finally {
      if (!keepUntilSettled) {
        lease.release()
      }
    }
  }

  hasSessionInFlight(groupId: string, sessionId: string): boolean {
    const state = this.states.get(groupId)
    return Boolean(
      state &&
      (state.active?.sessionId === sessionId ||
        state.waiters.some((waiter) => waiter.sessionId === sessionId))
    )
  }

  holdsSerializedMail(groups: BotGroupRuntime, sessionId: string): boolean {
    const found = groups.store.memberOf(sessionId)
    const state =
      found?.group.projectConfig?.isolationMode === 'shared-serialized'
        ? this.states.get(found.group.id)
        : undefined
    return Boolean(
      state &&
      ((state.active && state.active.sessionId !== sessionId) ||
        (!state.active && state.waiters.length > 0))
    )
  }

  claimMailSlot(groups: BotGroupRuntime, request: SerializedTurnRequest): void {
    const state = this.ensureState(request.groupId)
    if (state.active && state.active.sessionId !== request.sessionId) {
      throw new Error('Shared folder group is running another member turn; mail delivery deferred.')
    }
    if (!state.active) {
      const host = getStructuredAgentSessionHost()
      if (host) {
        this.watchHost(groups, host)
      }
      const lease = this.activate(groups, state, request, true)
      if (host) {
        lease.markAdmitted(host)
      }
    }
  }

  noteSessionSettled(groups: BotGroupRuntime, sessionId: string, operationId?: string): void {
    for (const { active } of this.states.values()) {
      if (
        active?.sessionId === sessionId &&
        (operationId ? active.operationId === operationId : active.admitted)
      ) {
        active.release()
      }
    }
    void groups
  }

  noteStopped(groups: BotGroupRuntime, groupId: string, botId?: string, threadId?: string): void {
    this.dropMatching(
      groups,
      groupId,
      (e) => (!botId || e.botId === botId) && (!threadId || e.threadId === threadId)
    )
  }

  noteSessionsClosed(groups: BotGroupRuntime, sessionIds: readonly string[]): void {
    const closed = new Set(sessionIds)
    for (const groupId of closed.size > 0 ? Array.from(this.states.keys()) : []) {
      this.dropMatching(groups, groupId, (entry) => closed.has(entry.sessionId))
    }
  }

  clearGroup(groupId: string): void {
    const state = this.states.get(groupId)
    if (state) {
      this.states.delete(groupId)
      state.waiters.splice(0).forEach((waiter) => waiter.cancel())
      state.active = null
    }
  }

  private dropMatching(
    groups: BotGroupRuntime,
    groupId: string,
    matches: (entry: SerializedTurnRequest) => boolean
  ): void {
    const state = this.states.get(groupId)
    if (!state) {
      return
    }
    state.waiters = state.waiters.filter((w) => (matches(w) ? (w.cancel(), false) : true))
    if (state.active && matches(state.active)) {
      state.active.release()
    } else if (!state.active && state.waiters.length === 0) {
      this.states.delete(groupId)
      this.redriveGroupMail(groups, groupId)
    }
  }

  private activate(
    groups: BotGroupRuntime,
    state: GroupLockState,
    request: SerializedTurnRequest,
    admitted: boolean
  ): SerializedTurnLease {
    const slot: ActiveSlot = {
      ...request,
      admitted,
      sawRunning: false,
      release: () => {
        if (state.active === slot) {
          state.active = null
          this.advance(groups, request.groupId)
        }
      }
    }
    state.active = slot
    return {
      prepareHost: (host) => this.watchHost(groups, host),
      markAdmitted: (host) => {
        if (state.active === slot) {
          slot.admitted = true
          this.watchHost(groups, host)
          void this.releaseIfAlreadySettled(host, slot)
        }
      },
      release: slot.release
    }
  }

  private advance(groups: BotGroupRuntime, groupId: string): void {
    const state = this.states.get(groupId)
    if (!state || state.active) {
      return
    }
    const next = state.waiters.shift()
    if (next) {
      next.grant(this.activate(groups, state, next, false))
      return
    }
    this.states.delete(groupId)
    this.redriveGroupMail(groups, groupId)
  }

  private watchHost(groups: BotGroupRuntime, host: StructuredAgentSessionHost): void {
    if (this.watchedHosts.has(host) || typeof host.subscribeTurnCompletions !== 'function') {
      return
    }
    this.watchedHosts.add(host)
    host.subscribeTurnCompletions({
      id: `bot-group-serializer-${++this.subscriberSeq}`,
      includePrompts: true,
      emit: (e) =>
        e.type === 'completion' && this.noteSessionSettled(groups, e.completion.sessionId),
      onObserved: (sessionId, running) => {
        for (const { active } of this.states.values()) {
          if (active?.sessionId === sessionId) {
            if (running) {
              active.sawRunning = true
            } else if (active.admitted && active.sawRunning) {
              active.release()
            }
          }
        }
      },
      onClosed: (sessionId) => this.noteSessionSettled(groups, sessionId)
    })
  }

  private async releaseIfAlreadySettled(
    host: StructuredAgentSessionHost,
    slot: ActiveSlot
  ): Promise<void> {
    try {
      if (slot.sawRunning && typeof host.currentWorkAtRest === 'function') {
        if ((await host.currentWorkAtRest(slot.sessionId))?.activeTurnId() === null) {
          slot.release()
          return
        }
      }
      const reads =
        typeof host.journalReads === 'function' ? await host.journalReads(slot.sessionId) : null
      if (!reads || typeof reads.operationWindow !== 'function') {
        return
      }
      const { snapshot } = await reads.operationWindow({ operationIds: [slot.operationId] })
      const rejected = snapshot.submissions.some(
        (sub) =>
          (sub.clientMessageId === slot.operationId || sub.queuedMessageId === slot.operationId) &&
          sub.dispatchState === 'rejected'
      )
      const settled =
        rejected ||
        snapshot.items.some(
          (item) =>
            item.body.kind === 'turn' &&
            item.body.state !== 'running' &&
            botGroupTurnOperation(snapshot, item.itemId) === slot.operationId
        )
      if (settled) {
        slot.release()
      }
    } catch {
      // Minimal or closing session hosts settle through explicit turn-end / close hooks.
    }
  }

  private redriveGroupMail(groups: BotGroupRuntime, groupId: string): void {
    try {
      const group = groups.store.list().find((entry) => entry.id === groupId)
      const host = group ? getStructuredAgentSessionHost() : null
      for (const { sessionId } of [
        ...(group?.members ?? []),
        ...(group?.threads ?? []).flatMap((thread) => thread.members)
      ]) {
        groups.runtime.redriveStructuredSessionMail?.(sessionId)
        host?.wakeQueuedMessages?.(sessionId)
      }
    } catch {
      // Runtime teardown may already have closed orchestration databases.
    }
  }
}
