import { useCallback, useEffect, useState, type RefObject } from 'react'
import type { LinkActionRequest } from '@/components/link-actions/link-action-request'
import type { CommentMarkdownLinkClickHandler } from '@/components/comment-markdown/comment-markdown-element-renderers'
import { runtimeEnvironmentSupportsCapability } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import { AGENT_SESSION_STATUS_FEED_RUNTIME_CAPABILITY } from '../../../../shared/agent-session/view/agent-session-attention-capabilities'
import { normalizeBotGroupProjectWorkspaceKey } from '../../../../shared/bots/bot-group'
import { routeNativeChatHref } from '../../../../shared/native-chat/file-access/native-chat-href-routing'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { NativeChatLinkContextResolver } from '../native-chat/pane/actions/native-chat-context-menu-target'
import type { NativeChatFileLinkContext } from '../native-chat/links/actions/native-chat-file-link-context'

export function selectBotGroupTurnFileContext<T>(
  fileContexts: ReadonlyMap<string, T | null>,
  sessionId: string | null | undefined,
  botId: string | null | undefined
): T | null {
  if (sessionId && fileContexts.has(sessionId)) {
    return fileContexts.get(sessionId) ?? null
  }
  return (botId ? fileContexts.get(botId) : undefined) ?? null
}

export function collectExternalWorkspaceIds(
  sessionDirectoryKey: string,
  memberSessions: readonly { workspaceId?: string; persistedWorkspaceId?: string }[]
): string[] {
  const workspaceIds = new Set<string>()
  for (const [, workspaceId] of parseSerializedStringRows(sessionDirectoryKey)) {
    if (workspaceId) {
      workspaceIds.add(normalizeBotGroupProjectWorkspaceKey(workspaceId))
      workspaceIds.add(workspaceId)
    }
  }
  for (const { workspaceId, persistedWorkspaceId } of memberSessions) {
    for (const raw of [workspaceId, persistedWorkspaceId]) {
      if (raw) {
        workspaceIds.add(normalizeBotGroupProjectWorkspaceKey(raw))
        workspaceIds.add(raw)
      }
    }
  }
  return [...workspaceIds].sort()
}

export function parseSerializedStringRows(serialized: string): (string | null)[][] {
  if (!serialized) {
    return []
  }
  const parsed: unknown = JSON.parse(serialized)
  if (!Array.isArray(parsed)) {
    return []
  }
  return parsed.flatMap((row) =>
    Array.isArray(row) && row.every((cell) => typeof cell === 'string' || cell === null)
      ? [row]
      : []
  )
}

export function useLegacyRemoteStatusFeedFallback(
  target: RuntimeClientTarget | null,
  hasMembers: boolean
): boolean {
  const [legacyEnvironmentId, setLegacyEnvironmentId] = useState<string | null>(null)
  const remoteEnvironmentId = target?.kind === 'environment' ? target.environmentId : null
  useEffect(() => {
    if (!remoteEnvironmentId || !hasMembers) {
      return
    }
    let cancelled = false
    void runtimeEnvironmentSupportsCapability(
      remoteEnvironmentId,
      AGENT_SESSION_STATUS_FEED_RUNTIME_CAPABILITY
    )
      .then((supported) => {
        if (!cancelled) {
          setLegacyEnvironmentId(supported ? null : remoteEnvironmentId)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [remoteEnvironmentId, hasMembers])
  return remoteEnvironmentId !== null && legacyEnvironmentId === remoteEnvironmentId
}

/** What a member turn needs to send its links through the room's one popover. */
export type BotGroupRoomLinks = {
  /** The room's own handler: web links open from the room's tab, whoever wrote them. */
  onLinkClick: CommentMarkdownLinkClickHandler | undefined
  request: (request: LinkActionRequest) => void
  rootRef: RefObject<HTMLElement | null>
}

export function resolveBotGroupTurnLinkContext(
  fileContexts: ReadonlyMap<string, { fileLinkContext: NativeChatFileLinkContext } | null>,
  sessionId: string | null | undefined,
  botId: string | null | undefined
): NativeChatFileLinkContext | null {
  return selectBotGroupTurnFileContext(fileContexts, sessionId, botId)?.fileLinkContext ?? null
}

/** A member's file paths are relative to that bot's folder; everything else belongs to the room. */
export function useBotGroupLinkContextFor(
  fileContexts: ReadonlyMap<string, { fileLinkContext: NativeChatFileLinkContext } | null>,
  roomContext: NativeChatFileLinkContext | null
): NativeChatLinkContextResolver {
  return useCallback<NativeChatLinkContextResolver>(
    (href, link) => {
      const turnSection =
        routeNativeChatHref(href).kind === 'file' ? link.closest('[data-group-bot]') : null
      if (!turnSection) {
        return roomContext
      }
      const sessionId = turnSection.getAttribute('data-group-session')
      const botId = turnSection.getAttribute('data-group-bot')
      return resolveBotGroupTurnLinkContext(fileContexts, sessionId, botId)
    },
    [fileContexts, roomContext]
  )
}
