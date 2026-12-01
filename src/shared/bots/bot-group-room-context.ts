import { remoteAnswerLines, remoteMemberAsked } from './bot-group-remote-context'
import type { BotGroupMember, BotGroupMessage } from './bot-group-schema'

/** The serialized room history a member turn quotes, at most. */
export const BOT_GROUP_CONTEXT_MAX = 24_000

/** Room history lines serialized under the context budget: the oldest go first, never the last
 *  `kept` (lines a turn must see, such as the reply that handed it the turn). */
export function fitBotGroupContext(lines: readonly unknown[], kept = 0): string {
  let start = 0
  while (
    start < lines.length - kept &&
    JSON.stringify(lines.slice(start)).length > BOT_GROUP_CONTEXT_MAX
  ) {
    start += 1
  }
  return JSON.stringify(lines.slice(start))
}

/** What a member has not seen: posts and replies since its latest rotation or turn, newest kept
 *  under the cap. Pre-rotation messages and rotation divider rows are excluded for rotated sessions. */
export function botGroupContext(
  messages: readonly BotGroupMessage[],
  completed: ReadonlyMap<string, string>,
  member:
    | (Pick<BotGroupMember, 'botId' | 'sessionId'> &
        Partial<Pick<BotGroupMember, 'archivedSessions'>>)
    | { remoteKey: string }
): string {
  const local = 'sessionId' in member ? member : null
  const remoteKey = 'remoteKey' in member ? member.remoteKey : null
  const archivedFloor = local?.archivedSessions?.length
    ? local.archivedSessions.reduce((max, archived) => Math.max(max, archived.toSequence ?? -1), -1)
    : -1
  const rotationFloorIndex = local
    ? messages.findLastIndex(
        (message) =>
          (message.rotation?.kind === 'session_rotated' &&
            (message.rotation.nextSessionId === local.sessionId ||
              message.rotation.botId === local.botId)) ||
          (message.rotation?.kind === 'phase_started' &&
            message.rotation.rotatedMembers.some(
              (entry) => entry.nextSessionId === local.sessionId || entry.botId === local.botId
            ))
      )
    : -1
  const eligibleMessages = local
    ? messages
        .slice(rotationFloorIndex === -1 ? 0 : rotationFloorIndex + 1)
        .filter((message) => message.sequence > archivedFloor)
    : messages
  const seen = eligibleMessages.findLastIndex((message) =>
    local
      ? message.turns.some(
          (turn) => turn.sessionId === local.sessionId && !turn.mailbox && !turn.error
        )
      : remoteMemberAsked(message, remoteKey)
  )
  const lines = eligibleMessages.slice(Math.max(seen, 0)).flatMap((message, index) =>
    message.rotation || message.mergeEvent
      ? []
      : [
          ...(seen !== -1 && index === 0
            ? []
            : [
                {
                  author: message.author,
                  text: message.text,
                  ...(message.images?.length
                    ? { images: message.images.map(({ name, path }) => ({ name, path })) }
                    : {})
                }
              ]),
          ...message.turns.flatMap((turn) => {
            const text = completed.get(turn.operationId)
            return text && turn.botId !== local?.botId
              ? [{ author: { kind: 'bot' as const, id: turn.botId, name: turn.botName }, text }]
              : []
          }),
          ...remoteAnswerLines(message, remoteKey)
        ]
  )
  return fitBotGroupContext(lines)
}
