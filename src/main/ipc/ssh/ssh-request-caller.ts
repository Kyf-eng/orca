import type { WebContents } from 'electron'
import type { SshRequestCaller } from '../../ssh/application/ssh-application-requests'

type CallerWebContents = Pick<WebContents, 'isDestroyed' | 'on' | 'once'>

type DocumentLifetime = {
  /** Bumped each time the window's document ends. */
  generation: number
  listeners: Set<() => void>
}

const lifetimes = new WeakMap<CallerWebContents, DocumentLifetime>()

function documentLifetime(sender: CallerWebContents): DocumentLifetime {
  let lifetime = lifetimes.get(sender)
  if (!lifetime) {
    const created: DocumentLifetime = { generation: 0, listeners: new Set() }
    const ended = (): void => {
      created.generation += 1
      const listeners = [...created.listeners]
      created.listeners.clear()
      for (const listener of listeners) {
        listener()
      }
    }
    // did-navigate fires only once a main-frame cross-document navigation (a reload included)
    // commits; a provisional navigation that fails leaves the old document running.
    sender.on('did-navigate', ended)
    sender.on('render-process-gone', ended)
    sender.once('destroyed', ended)
    lifetimes.set(sender, created)
    lifetime = created
  }
  return lifetime
}

/**
 * Pins the sending document as of IPC receipt, so a reload during any later wait (such as the SSH
 * startup gate) still counts as gone. One watcher set per window, shared by its requests.
 */
export function webContentsSshRequestCaller(sender: CallerWebContents): SshRequestCaller {
  const destroyedAtReceipt = sender.isDestroyed()
  const lifetime = destroyedAtReceipt ? null : documentLifetime(sender)
  const generation = lifetime?.generation
  return {
    onGone: (listener) => {
      if (!lifetime || sender.isDestroyed() || lifetime.generation !== generation) {
        listener()
        return () => undefined
      }
      lifetime.listeners.add(listener)
      return () => {
        lifetime.listeners.delete(listener)
      }
    }
  }
}
