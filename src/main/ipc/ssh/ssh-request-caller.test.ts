import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { webContentsSshRequestCaller } from './ssh-request-caller'

type CallerSender = Parameters<typeof webContentsSshRequestCaller>[0]

function fakeSender(destroyed = false): EventEmitter & { isDestroyed: () => boolean } {
  return Object.assign(new EventEmitter(), { isDestroyed: () => destroyed })
}

function callerOf(sender: EventEmitter): ReturnType<typeof webContentsSshRequestCaller> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the adapter only uses on/once/isDestroyed, which the fake implements; WebContents overloads cannot be satisfied structurally.
  return webContentsSshRequestCaller(sender as unknown as CallerSender)
}

describe('webContentsSshRequestCaller', () => {
  it.each([
    ['is destroyed', (sender: EventEmitter) => sender.emit('destroyed')],
    ['crashes', (sender: EventEmitter) => sender.emit('render-process-gone')],
    ['commits a reload or navigation', (sender: EventEmitter) => sender.emit('did-navigate')]
  ])('reports the document gone once when the window %s', (_case, end) => {
    const sender = fakeSender()
    const gone = vi.fn()
    callerOf(sender).onGone(gone)

    end(sender)
    sender.emit('render-process-gone')
    expect(gone).toHaveBeenCalledTimes(1)
  })

  it('ignores navigations that have not replaced the document', () => {
    const sender = fakeSender()
    const gone = vi.fn()
    callerOf(sender).onGone(gone)

    // Provisional (may still fail), in-page and subframe navigations keep the document.
    sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    sender.emit('did-navigate-in-page')
    sender.emit('did-frame-navigate')
    expect(gone).not.toHaveBeenCalled()
  })

  it('counts a document replaced between IPC receipt and subscribing as gone', () => {
    const sender = fakeSender()
    const caller = callerOf(sender)
    // Main awaits startup readiness before the lease subscribes.
    sender.emit('did-navigate')

    const gone = vi.fn()
    caller.onGone(gone)
    expect(gone).toHaveBeenCalledTimes(1)
  })

  it('gives a request from the new document a fresh lifetime', () => {
    const sender = fakeSender()
    callerOf(sender)
    sender.emit('did-navigate')

    const gone = vi.fn()
    callerOf(sender).onGone(gone)
    expect(gone).not.toHaveBeenCalled()
  })

  it('reports a window already destroyed at receipt at once', () => {
    const gone = vi.fn()
    callerOf(fakeSender(true)).onGone(gone)
    expect(gone).toHaveBeenCalledTimes(1)
  })

  it('stops watching when told to, sharing one watcher set per window', () => {
    const sender = fakeSender()
    const gone = vi.fn()
    const stop = callerOf(sender).onGone(gone)
    callerOf(sender).onGone(vi.fn())

    stop()
    sender.emit('did-navigate')
    expect(gone).not.toHaveBeenCalled()
    expect(sender.listenerCount('did-navigate')).toBe(1)
  })
})
