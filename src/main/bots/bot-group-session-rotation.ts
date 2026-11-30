import { randomUUID } from 'node:crypto'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import {
  botGroupRoom,
  resolveBotGroupCurrentPhase,
  resolveBotGroupMemberEffectiveRuntime,
  type BotGroup,
  type BotGroupArchivedSession,
  type BotGroupHandoffCard,
  type BotGroupListHandoffCardsInput,
  type BotGroupListHandoffCardsResult,
  type BotGroupMember,
  type BotGroupRotatedMemberSummary,
  type BotGroupRotateSessionInput,
  type BotGroupRotateSessionResult
} from '../../shared/bots/bot-group'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { startBotSession } from './bot-chat-session'
import { completedGroupReplies } from './bot-group-completed-replies'
import { buildBotGroupHandoffMarkdown } from './bot-group-handoff-card-builder'
import { closeBotGroupSessions, retireBotGroupMembers } from './bot-group-member-retirement'
import { botForGroupMember } from './bot-group-member-runtime'
import { requireGroupBots } from './bot-group-membership'
import { resolveBotGroupProjectTarget } from './bot-group-project-target'
import {
  inspectBotGroupRotationTargets,
  prepareBotGroupRotation,
  queryBotGroupCapacity,
  resolveNextMemberRuntimeOverride
} from './bot-group-rotation-prepare'
import type { BotGroupRuntime } from './bot-group-runtime'
import { stopBotGroupUnlocked } from './bot-group-stop'

export { prepareBotGroupRotation, queryBotGroupCapacity }

export async function rotateBotGroupSession(
  groups: BotGroupRuntime,
  input: BotGroupRotateSessionInput
): Promise<BotGroupRotateSessionResult> {
  return runKeyedSerializedOperation(groups.queues, input.groupId, async () => {
    const initialGroup = groups.store.get(input.groupId)
    if (initialGroup.revision !== input.revision) {
      throw new BotFailureError('groupChanged')
    }
    const initialRoom = botGroupRoom(initialGroup, input.threadId)
    const initialMessages = groups.store.roomMessages(
      input.groupId,
      input.threadId,
      Number.MAX_SAFE_INTEGER
    )
    const initialTargets = await inspectBotGroupRotationTargets(
      groups,
      initialRoom,
      input.mode,
      input.botId,
      input.runtimeOverride,
      initialMessages
    )
    const busyTargets = initialTargets.filter((entry) => entry.inFlight)
    if (busyTargets.length > 0) {
      if (!input.abortInFlight) {
        const names = busyTargets.map((entry) => `@${entry.botName}`).join(', ')
        throw new Error(
          `Cannot rotate session while ${names} is running a turn. Wait for the turn to finish or abort the running turn.`
        )
      }
      await stopBotGroupUnlocked(
        groups,
        input.groupId,
        input.mode === 'single_member' ? input.botId : undefined,
        input.threadId
      )
    }

    const activeGroup = groups.store.get(input.groupId)
    const activeRoom = botGroupRoom(activeGroup, input.threadId)
    const bots = requireGroupBots(
      groups,
      activeRoom.members.map((member) => member.botId)
    )
    const roomMessages = groups.store.roomMessages(
      input.groupId,
      input.threadId,
      Number.MAX_SAFE_INTEGER
    )
    const currentPhase = resolveBotGroupCurrentPhase(activeGroup)
    const nextPhase = input.mode === 'phase' ? currentPhase + 1 : currentPhase
    const sessionTarget = activeGroup.projectConfig
      ? (await resolveBotGroupProjectTarget(groups.runtime, activeGroup.projectConfig))
          .sessionTarget
      : undefined

    let markdown = input.handoffMarkdown.trim()
    if (!markdown) {
      const completedReplies = await completedGroupReplies(groups, roomMessages.slice(-40))
      const previousCard = await groups
        .metaStore()
        .latestHandoffCard(
          input.groupId,
          input.threadId,
          input.mode === 'single_member' ? input.botId : undefined
        )
      markdown = await buildBotGroupHandoffMarkdown({
        runtime: groups.runtime,
        group: activeRoom,
        mode: input.mode,
        targetMember:
          input.mode === 'single_member'
            ? activeRoom.members.find((m) => m.botId === input.botId)
            : undefined,
        bots,
        messages: roomMessages,
        completedReplies,
        previousCard
      })
    }

    const now = Date.now()
    const primaryTarget = initialTargets[0]
    const handoffCard: BotGroupHandoffCard = await groups.metaStore().saveHandoffCard({
      id: `handoff-${randomUUID()}`,
      groupId: activeGroup.id,
      ...(input.threadId ? { threadId: input.threadId } : {}),
      mode: input.mode,
      phase: nextPhase,
      ...(input.mode === 'single_member' && input.botId ? { botId: input.botId } : {}),
      markdown,
      ...(input.mode === 'single_member' && primaryTarget
        ? {
            previousAgent: primaryTarget.previousAgent,
            nextAgent: primaryTarget.nextAgent,
            ...(primaryTarget.previousModel ? { previousModel: primaryTarget.previousModel } : {}),
            ...(primaryTarget.nextModel ? { nextModel: primaryTarget.nextModel } : {})
          }
        : {}),
      createdAt: now
    })

    const latestSequence = roomMessages.at(-1)?.sequence ?? 0
    const spawnedFresh: BotGroupMember[] = []
    const rotatedSummaries: BotGroupRotatedMemberSummary[] = []
    try {
      const nextRoomMembers: BotGroupMember[] = []
      for (const member of activeRoom.members) {
        if (input.mode !== 'phase' && member.botId !== input.botId) {
          nextRoomMembers.push(member)
          continue
        }
        const bot = bots.find((entry) => entry.id === member.botId)
        if (!bot) {
          throw new BotFailureError('groupBotGone')
        }
        const previousRuntime = resolveBotGroupMemberEffectiveRuntime(member, bot)
        const nextOverride = resolveNextMemberRuntimeOverride(
          member,
          input.mode,
          input.runtimeOverride
        )
        const nextRuntime = resolveBotGroupMemberEffectiveRuntime(
          { runtimeOverride: nextOverride },
          bot
        )
        const nextSessionId = await startBotSession(
          groups.runtime,
          botForGroupMember(bot, nextOverride),
          {
            ...sessionTarget,
            sessionId: `bot-group-member-${randomUUID()}`,
            background: true
          }
        )
        const firstMemberSeq = roomMessages.find((msg) =>
          msg.turns.some((turn) => turn.sessionId === member.sessionId)
        )?.sequence
        const prevEndSeq = member.archivedSessions?.at(-1)?.toSequence
        const fromSequence =
          firstMemberSeq ??
          (prevEndSeq !== undefined ? prevEndSeq + 1 : (roomMessages[0]?.sequence ?? 0))
        const archivedEntry: BotGroupArchivedSession = {
          sessionId: member.sessionId,
          phase: currentPhase,
          agent: previousRuntime.activeAgent,
          ...(previousRuntime.activeModel ? { model: previousRuntime.activeModel } : {}),
          archivedAt: now,
          handoffCardId: handoffCard.id,
          fromSequence,
          toSequence: latestSequence
        }
        const updatedMember: BotGroupMember = {
          botId: member.botId,
          sessionId: nextSessionId,
          ...(member.roleKind ? { roleKind: member.roleKind } : {}),
          ...(nextOverride ? { runtimeOverride: nextOverride } : {}),
          currentHandoffCardId: handoffCard.id,
          archivedSessions: [...(member.archivedSessions ?? []), archivedEntry]
        }
        spawnedFresh.push(updatedMember)
        nextRoomMembers.push(updatedMember)
        rotatedSummaries.push({
          botId: member.botId,
          botName: bot.name,
          previousSessionId: member.sessionId,
          nextSessionId,
          previousAgent: previousRuntime.activeAgent,
          nextAgent: nextRuntime.activeAgent,
          ...(previousRuntime.activeModel ? { previousModel: previousRuntime.activeModel } : {}),
          ...(nextRuntime.activeModel ? { nextModel: nextRuntime.activeModel } : {})
        })
      }

      const nextGroupDraft: BotGroup = {
        ...activeGroup,
        currentPhase: nextPhase,
        ...(activeGroup.projectConfig
          ? { projectConfig: { ...activeGroup.projectConfig, currentPhase: nextPhase } }
          : {}),
        ...(input.threadId
          ? {
              threads: activeGroup.threads?.map((thread) =>
                thread.id === input.threadId ? { ...thread, members: nextRoomMembers } : thread
              )
            }
          : { members: nextRoomMembers })
      }
      const committedGroup = await retireBotGroupMembers(groups, nextGroupDraft)
      const single = rotatedSummaries[0]
      const dividerText =
        input.mode === 'phase'
          ? `Phase #${nextPhase} started · All members moved to fresh sessions`
          : single.previousAgent !== single.nextAgent
            ? `@${single.botName} moved to a fresh session (${single.previousAgent} → ${single.nextAgent})`
            : `@${single.botName} moved to a fresh session (${single.nextAgent})`
      const dividerAuthor =
        input.mode === 'phase'
          ? {
              kind: 'bot' as const,
              id: single?.botId ?? committedGroup.id,
              name: `Phase #${nextPhase}`
            }
          : { kind: 'bot' as const, id: single.botId, name: single.botName }
      const dividerMessage = groups.store.append({
        id: randomUUID(),
        groupId: committedGroup.id,
        ...(input.threadId ? { threadId: input.threadId } : {}),
        author: dividerAuthor,
        text: dividerText,
        createdAt: now,
        turns: [],
        rotation:
          input.mode === 'phase'
            ? {
                kind: 'phase_started',
                phase: nextPhase,
                handoffCardId: handoffCard.id,
                handoffMarkdown: handoffCard.markdown,
                rotatedMembers: rotatedSummaries
              }
            : {
                kind: 'session_rotated',
                botId: single.botId,
                botName: single.botName,
                phase: nextPhase,
                handoffCardId: handoffCard.id,
                handoffMarkdown: handoffCard.markdown,
                previousSessionId: single.previousSessionId,
                nextSessionId: single.nextSessionId,
                previousAgent: single.previousAgent,
                nextAgent: single.nextAgent,
                ...(single.previousModel ? { previousModel: single.previousModel } : {}),
                ...(single.nextModel ? { nextModel: single.nextModel } : {})
              }
      })
      if (!input.threadId) {
        groups.store.setLatest(
          committedGroup.id,
          { authorName: dividerAuthor.name, text: dividerText, at: now },
          { post: dividerMessage.sequence }
        )
      }
      groups.changed(committedGroup.id)
      return { group: committedGroup, message: dividerMessage, handoffCard }
    } catch (error) {
      await closeBotGroupSessions(groups, spawnedFresh)
      throw error
    }
  })
}

export async function listBotGroupHandoffCards(
  groups: BotGroupRuntime,
  input: BotGroupListHandoffCardsInput
): Promise<BotGroupListHandoffCardsResult> {
  groups.store.room(input.groupId, input.threadId)
  return {
    handoffCards: await groups.metaStore().listHandoffCards(input.groupId, input.threadId)
  }
}
