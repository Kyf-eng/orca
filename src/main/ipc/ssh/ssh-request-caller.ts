import type { WebContents } from 'electron'
import type { SshRequestCaller } from '../../ssh/application/ssh-application-requests'

type CallerWebContents = Pick<WebContents, 'isDestroyed' | 'on' | 'removeListener'>

/** A reload starts a fresh renderer that knows nothing of the old one's requests, so it counts as gone. */
export function webContentsSshRequestCaller(sender: CallerWebContents): SshRequestCaller {
  return {
    onGone: (listener) => {
      let watching = true
      const stop = (): void => {
        if (!watching) {
          return
        }
        watching = false
        sender.removeListener('destroyed', gone)
        sender.removeListener('render-process-gone', gone)
        sender.removeListener('did-start-navigation', onNavigation)
      }
      function gone(): void {
        if (watching) {
          stop()
          listener()
        }
      }
      function onNavigation(details: { isMainFrame: boolean; isSameDocument: boolean }): void {
        if (details.isMainFrame && !details.isSameDocument) {
          gone()
        }
      }
      sender.on('destroyed', gone)
      sender.on('render-process-gone', gone)
      sender.on('did-start-navigation', onNavigation)
      if (sender.isDestroyed()) {
        gone()
      }
      return stop
    }
  }
}
