import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { webContentsSshRequestCaller } from './ssh-request-caller'

type CallerSender = Parameters<typeof webContentsSshRequestCaller>[0]

function fakeSender(destroyed = false): EventEmitter & { isDestroyed: () => boolean } {
  return Object.assign(new EventEmitter(), { isDestroyed: () => destroyed })
}

function callerOf(sender: EventEmitter): ReturnType<typeof webContentsSshRequestCaller> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the adapter only uses on/removeListener/isDestroyed, which the fake implements; WebContents overloads cannot be satisfied structurally.
  return webContentsSshRequestCaller(sender as unknown as CallerSender)
}

describe('webContentsSshRequestCaller', () => {
  it.each([
    ['is destroyed', (sender: EventEmitter) => sender.emit('destroyed')],
    ['crashes', (sender: EventEmitter) => sender.emit('render-process-gone')],
    [
      'reloads',
      (sender: EventEmitter) =>
        sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    ]
  ])('reports the window gone once when it %s', (_case, end) => {
    const sender = fakeSender()
    const gone = vi.fn()
    callerOf(sender).onGone(gone)

    end(sender)
    sender.emit('destroyed')
    expect(gone).toHaveBeenCalledTimes(1)
    expect(sender.eventNames()).toEqual([])
  })

  it('ignores in-page and subframe navigations', () => {
    const sender = fakeSender()
    const gone = vi.fn()
    callerOf(sender).onGone(gone)

    sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    sender.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
    expect(gone).not.toHaveBeenCalled()
  })

  it('reports a window already destroyed at once', () => {
    const gone = vi.fn()
    callerOf(fakeSender(true)).onGone(gone)
    expect(gone).toHaveBeenCalledTimes(1)
  })

  it('stops watching when told to', () => {
    const sender = fakeSender()
    const gone = vi.fn()
    const stop = callerOf(sender).onGone(gone)

    stop()
    sender.emit('destroyed')
    expect(gone).not.toHaveBeenCalled()
    expect(sender.eventNames()).toEqual([])
  })
})
