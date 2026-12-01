import type { Bot } from '../../../../shared/bot-types'
import {
  botGroupOwnerMessageBlocks,
  resolveBotGroupMemberEffectiveRuntime,
  type BotGroup,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../../../shared/bots/bot-group'
import type { BotGroupSessionLocation } from '../../../../shared/bots/bot-group-transcript'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import type { GroupMemberSessionRef } from './BotGroupTranscriptOwner'

export function buildBotGroupOwnerRows(
  messages: readonly BotGroupMessage[]
): Map<string, NativeChatMessage> {
  return new Map(
    messages.flatMap((message): [string, NativeChatMessage][] =>
      message.author.kind === 'owner'
        ? [
            [
              message.id,
              {
                id: message.id,
                role: 'user',
                blocks: botGroupOwnerMessageBlocks(message),
                timestamp: message.createdAt,
                source: 'transcript',
                ...(message.automationRun ? { automationRun: message.automationRun } : {})
              }
            ]
          ]
        : []
    )
  )
}

export type BotGroupRoomReaderTarget = Pick<BotGroupTurn, 'sessionId' | 'agent'> & {
  operationIds: string[]
}

/** Indexes active, M3-rotated (`archivedSessions`), and pre-migration (`formerSessionIds`) sessions for file-link resolution. */
export function buildBotGroupRoomMemberSessions(
  group: Pick<BotGroup, 'members' | 'formerSessionIds' | 'projectConfig'> | undefined,
  messages: readonly (Pick<BotGroupMessage, 'turns'> &
    Partial<Pick<BotGroupMessage, 'rotation'>>)[],
  sessionLocations?: Readonly<Record<string, BotGroupSessionLocation>>
): GroupMemberSessionRef[] {
  if (!group) {
    return []
  }
  const toRef = (
    botId: string,
    sessionId: string,
    opts?: { retired?: boolean; workspaceId?: string }
  ): GroupMemberSessionRef => {
    const loc = sessionLocations?.[sessionId]
    return {
      botId,
      sessionId,
      ...(opts?.retired ? { retired: true } : {}),
      ...(opts?.workspaceId ? { workspaceId: opts.workspaceId } : {}),
      ...(loc
        ? {
            persistedWorkspaceId: loc.workspaceId,
            ...(loc.launchDirectory ? { persistedLaunchDirectory: loc.launchDirectory } : {})
          }
        : {})
    }
  }
  const isRoleWorktreeMode = group.projectConfig?.isolationMode === 'role-worktree'
  const coderWorkspaceByBotId = new Map<string, string>()
  const bySession = new Map<string, GroupMemberSessionRef>()
  for (const member of group.members) {
    const memberWorkspaceId =
      isRoleWorktreeMode && member.roleKind === 'coder' ? member.roleWorktreeWorkspaceId : undefined
    if (memberWorkspaceId) {
      coderWorkspaceByBotId.set(member.botId, memberWorkspaceId)
    }
    bySession.set(
      member.sessionId,
      toRef(member.botId, member.sessionId, { workspaceId: memberWorkspaceId })
    )
    for (const archived of member.archivedSessions ?? []) {
      const archivedWorkspaceId = isRoleWorktreeMode
        ? (archived.roleWorktreeWorkspaceId ?? memberWorkspaceId)
        : undefined
      bySession.set(
        archived.sessionId,
        toRef(member.botId, archived.sessionId, { workspaceId: archivedWorkspaceId })
      )
    }
  }
  if (isRoleWorktreeMode) {
    for (const message of messages) {
      if (
        message.rotation?.kind === 'session_rotated' &&
        message.rotation.roleWorktreeWorkspaceId
      ) {
        const existing = bySession.get(message.rotation.previousSessionId)
        bySession.set(
          message.rotation.previousSessionId,
          toRef(message.rotation.botId, message.rotation.previousSessionId, {
            retired: existing?.retired,
            workspaceId: existing?.workspaceId ?? message.rotation.roleWorktreeWorkspaceId
          })
        )
      } else if (message.rotation?.kind === 'phase_started') {
        for (const rotated of message.rotation.rotatedMembers) {
          if (rotated.roleWorktreeWorkspaceId) {
            const existing = bySession.get(rotated.previousSessionId)
            bySession.set(
              rotated.previousSessionId,
              toRef(rotated.botId, rotated.previousSessionId, {
                retired: existing?.retired,
                workspaceId: existing?.workspaceId ?? rotated.roleWorktreeWorkspaceId
              })
            )
          }
        }
      }
    }
  }
  for (const sessionId of group.formerSessionIds ?? []) {
    if (!bySession.has(sessionId)) {
      bySession.set(sessionId, toRef('', sessionId, { retired: true }))
    }
  }
  for (const message of messages) {
    for (const turn of message.turns) {
      const current = bySession.get(turn.sessionId)
      const workspaceId =
        current?.workspaceId ??
        (!current?.retired ? coderWorkspaceByBotId.get(turn.botId) : undefined)
      bySession.set(
        turn.sessionId,
        toRef(turn.botId, turn.sessionId, { retired: current?.retired, workspaceId })
      )
    }
  }
  return [...bySession.values()]
}

/** Builds structured-session readers for active members (honoring `runtimeOverride.agent`) and historical non-revoked turns. */
export function buildBotGroupRoomSessionReaders(
  group: Pick<BotGroup, 'hostId' | 'members'> | undefined,
  bots: readonly Bot[],
  messages: readonly Pick<BotGroupMessage, 'turns'>[]
): BotGroupRoomReaderTarget[] {
  if (!group) {
    return []
  }
  const bySession = new Map<string, BotGroupRoomReaderTarget>()
  for (const member of group.members) {
    const bot = bots.find((entry) => entry.id === member.botId && entry.hostId === group.hostId)
    if (bot || member.runtimeOverride) {
      bySession.set(member.sessionId, {
        sessionId: member.sessionId,
        agent: resolveBotGroupMemberEffectiveRuntime(member, bot).activeAgent,
        operationIds: []
      })
    }
  }
  for (const message of messages) {
    for (const turn of message.turns) {
      if (!turn.revoked && !turn.frozenItems && turn.error === undefined) {
        bySession.set(turn.sessionId, {
          sessionId: turn.sessionId,
          agent: turn.agent,
          operationIds: [...(bySession.get(turn.sessionId)?.operationIds ?? []), turn.operationId]
        })
      }
    }
  }
  return [...bySession.values()]
}
