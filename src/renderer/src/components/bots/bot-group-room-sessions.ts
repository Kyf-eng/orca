import type { Bot } from '../../../../shared/bot-types'
import {
  resolveBotGroupMemberEffectiveRuntime,
  type BotGroup,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../../../shared/bots/bot-group'
import type { BotGroupSessionLocation } from '../../../../shared/bots/bot-group-transcript'
import type { GroupMemberSessionRef } from './BotGroupTranscriptOwner'

export type BotGroupRoomReaderTarget = Pick<BotGroupTurn, 'sessionId' | 'agent'> & {
  operationIds: string[]
}

/** Indexes active, M3-rotated (`archivedSessions`), and pre-migration (`formerSessionIds`) sessions for file-link resolution. */
export function buildBotGroupRoomMemberSessions(
  group: Pick<BotGroup, 'members' | 'formerSessionIds'> | undefined,
  messages: readonly Pick<BotGroupMessage, 'turns'>[],
  sessionLocations?: Readonly<Record<string, BotGroupSessionLocation>>
): GroupMemberSessionRef[] {
  if (!group) {
    return []
  }
  const toRef = (botId: string, sessionId: string, retired?: boolean): GroupMemberSessionRef => {
    const loc = sessionLocations?.[sessionId]
    return {
      botId,
      sessionId,
      ...(retired ? { retired: true } : {}),
      ...(loc
        ? {
            persistedWorkspaceId: loc.workspaceId,
            ...(loc.launchDirectory ? { persistedLaunchDirectory: loc.launchDirectory } : {})
          }
        : {})
    }
  }
  const bySession = new Map<string, GroupMemberSessionRef>()
  for (const member of group.members) {
    bySession.set(member.sessionId, toRef(member.botId, member.sessionId))
    for (const archived of member.archivedSessions ?? []) {
      bySession.set(archived.sessionId, toRef(member.botId, archived.sessionId))
    }
  }
  for (const sessionId of group.formerSessionIds ?? []) {
    if (!bySession.has(sessionId)) {
      bySession.set(sessionId, toRef('', sessionId, true))
    }
  }
  for (const message of messages) {
    for (const turn of message.turns) {
      const current = bySession.get(turn.sessionId)
      bySession.set(turn.sessionId, toRef(turn.botId, turn.sessionId, current?.retired))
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
