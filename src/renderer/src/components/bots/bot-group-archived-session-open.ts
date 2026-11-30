import { openDesktopStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { botTarget } from '@/lib/bot-hosts'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import type { Bot, BotAgent } from '../../../../shared/bot-types'
import {
  normalizeBotGroupProjectWorkspaceKey,
  type BotGroup
} from '../../../../shared/bots/bot-group'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

export function resolveBotGroupArchivedSessionWorkspaceId(
  group: Pick<BotGroup, 'hostId' | 'folderWorkspaceId' | 'projectConfig'>,
  sessionId: string,
  bot?: Pick<Bot, 'folderWorkspaceId'> | null
): string {
  const liveWorkspaceId = getStructuredAgentSessionStatusFeed(botTarget(group))
    .getSnapshot()
    .get(sessionId)?.workspaceId
  if (liveWorkspaceId) {
    return liveWorkspaceId
  }
  if (group.projectConfig) {
    return normalizeBotGroupProjectWorkspaceKey(group.projectConfig.targetWorkspaceId)
  }
  if (bot) {
    return folderWorkspaceKey(bot.folderWorkspaceId)
  }
  return folderWorkspaceKey(group.folderWorkspaceId)
}

/** Opens an archived/retired group member session tab directly without redirecting back to the group room. */
export function openBotGroupArchivedSession(
  group: Pick<BotGroup, 'id' | 'hostId' | 'folderWorkspaceId' | 'projectConfig'>,
  sessionId: string,
  options: {
    botId?: string
    agent?: BotAgent
    bots?: readonly Bot[]
  } = {}
): void {
  const bot = options.botId
    ? options.bots?.find((entry) => entry.id === options.botId && entry.hostId === group.hostId)
    : undefined
  const workspaceId = resolveBotGroupArchivedSessionWorkspaceId(group, sessionId, bot)
  void openDesktopStructuredSession(
    {
      kind: 'history',
      structuredSession: { sessionId, workspaceId },
      agent: options.agent ?? bot?.agent
    },
    {
      target: botTarget(group),
      retry: 'open'
    }
  )
}
