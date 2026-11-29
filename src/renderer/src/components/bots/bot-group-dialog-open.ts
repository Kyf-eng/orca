import { useSyncExternalStore } from 'react'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { WorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

export type BotGroupDialogRequest = {
  key: number
  group?: BotGroup
  initialProjectWorkspaceKey?: WorkspaceKey
  focusProjectPicker?: boolean
}

let currentRequest: BotGroupDialogRequest | null = null
let sequence = 0
const listeners = new Set<() => void>()

function publish(next: BotGroupDialogRequest | null): void {
  currentRequest = next
  for (const listener of listeners) {
    listener()
  }
}

export function openBotGroupDialog(options?: {
  group?: BotGroup
  initialProjectWorkspaceKey?: WorkspaceKey
  focusProjectPicker?: boolean
}): void {
  sequence += 1
  publish({
    key: sequence,
    group: options?.group,
    initialProjectWorkspaceKey: options?.initialProjectWorkspaceKey,
    focusProjectPicker: options?.focusProjectPicker
  })
}

export function closeBotGroupDialog(): void {
  publish(null)
}

export function useBotGroupDialogRequest(): BotGroupDialogRequest | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => currentRequest,
    () => null
  )
}
