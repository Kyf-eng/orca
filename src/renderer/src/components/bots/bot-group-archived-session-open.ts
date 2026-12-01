import { openDesktopStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { botTarget } from '@/lib/bot-hosts'
import { resolveWorkspaceDirectory } from '@/lib/workspace/paths/workspace-directory'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { useAppStore } from '@/store'
import type { Bot, BotAgent } from '../../../../shared/bot-types'
import {
  normalizeBotGroupProjectWorkspaceKey,
  type BotGroup,
  type BotGroupMember
} from '../../../../shared/bots/bot-group'
import {
  folderWorkspaceKey,
  parseWorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'

function findArchivedRoleWorktreeWorkspaceId(
  members: readonly BotGroupMember[] | undefined,
  sessionId: string,
  botId?: string
): string | undefined {
  if (!members) {
    return undefined
  }
  for (const memberItem of members) {
    const matchedArchived = memberItem.archivedSessions?.find((a) => a.sessionId === sessionId)
    if (matchedArchived) {
      return matchedArchived.roleWorktreeWorkspaceId ?? memberItem.roleWorktreeWorkspaceId
    }
  }
  if (botId) {
    const matchedMember = members.find((m) => m.botId === botId && m.roleKind === 'coder')
    return matchedMember?.roleWorktreeWorkspaceId
  }
  return undefined
}

export function resolveBotGroupArchivedSessionWorkspaceId(
  group: Pick<BotGroup, 'hostId' | 'folderWorkspaceId' | 'projectConfig'> &
    Partial<Pick<BotGroup, 'members'>>,
  sessionId: string,
  bot?: Pick<Bot, 'folderWorkspaceId'> | null,
  explicitRoleWorktreeWorkspaceId?: string,
  botId?: string
): string {
  const liveWorkspaceId = getStructuredAgentSessionStatusFeed(botTarget(group))
    .getSnapshot()
    .get(sessionId)?.workspaceId
  if (liveWorkspaceId) {
    return liveWorkspaceId
  }
  if (group.projectConfig?.isolationMode === 'role-worktree') {
    const candidateRoleKey =
      explicitRoleWorktreeWorkspaceId ??
      findArchivedRoleWorktreeWorkspaceId(group.members, sessionId, botId)
    if (candidateRoleKey) {
      const normalizedRoleKey = normalizeBotGroupProjectWorkspaceKey(candidateRoleKey)
      const roleScope = parseWorkspaceKey(normalizedRoleKey)
      const lookupId = roleScope?.type === 'worktree' ? roleScope.worktreeId : normalizedRoleKey
      if (resolveWorkspaceDirectory(useAppStore.getState(), lookupId, group.hostId)) {
        return normalizedRoleKey
      }
    }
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
  group: Pick<BotGroup, 'id' | 'hostId' | 'folderWorkspaceId' | 'projectConfig'> &
    Partial<Pick<BotGroup, 'members'>>,
  sessionId: string,
  options: {
    botId?: string
    agent?: BotAgent
    bots?: readonly Bot[]
    roleWorktreeWorkspaceId?: string
  } = {}
): void {
  const bot = options.botId
    ? options.bots?.find((entry) => entry.id === options.botId && entry.hostId === group.hostId)
    : undefined
  const workspaceId = resolveBotGroupArchivedSessionWorkspaceId(
    group,
    sessionId,
    bot,
    options.roleWorktreeWorkspaceId,
    options.botId
  )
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
