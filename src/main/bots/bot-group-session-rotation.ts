import { randomUUID } from 'node:crypto'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import {
  botGroupRoom,
  resolveBotGroupCurrentPhase,
  type BotGroup,
  type BotGroupHandoffCard,
  type BotGroupListHandoffCardsInput,
  type BotGroupListHandoffCardsResult,
  type BotGroupMember,
  type BotGroupRotatedMemberSummary,
  type BotGroupRotateSessionInput,
  type BotGroupRotateSessionResult
} from '../../shared/bots/bot-group'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { completedGroupReplies } from './bot-group-completed-replies'
import { buildBotGroupHandoffMarkdown } from './bot-group-handoff-card-builder'
import {
  closeBotGroupSessions,
  retireBotGroupMembers,
  snapshotFrozenGroupJournals
} from './bot-group-member-retirement'
import { recoverClosedSyncCoders, spawnRotatedMemberSlot } from './bot-group-member-start'
import { requireGroupBots } from './bot-group-membership'
import { resolveBotGroupProjectTarget } from './bot-group-project-target'
import {
  inspectBotGroupRotationTargets,
  prepareBotGroupRotation,
  queryBotGroupCapacity
} from './bot-group-rotation-prepare'
import {
  appendBotGroupRotationDivider,
  findPhaseSyncEligibleCoders,
  syncRotatedCoderWorktreesAfterClose
} from './bot-group-rotation-worktree-sync'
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
    const mainSessionTarget = activeGroup.projectConfig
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

    // Only phase rotation syncs clean behind coder worktrees; single_member never touches worktrees or closes sessions early.
    const codersToSync =
      input.mode === 'phase'
        ? await findPhaseSyncEligibleCoders(groups, activeGroup, activeRoom.members)
        : []
    const syncCoderIds = new Set(codersToSync.map((m) => m.botId))

    const latestSequence = roomMessages.at(-1)?.sequence ?? 0
    const spawnedByBotId = new Map<
      string,
      { updatedMember: BotGroupMember; summary: BotGroupRotatedMemberSummary }
    >()
    const spawnedFresh: BotGroupMember[] = []
    let closedSyncCoders = false
    let preCapturedFrozen: Awaited<ReturnType<typeof snapshotFrozenGroupJournals>> | undefined

    try {
      for (const member of activeRoom.members) {
        const shouldRotate = input.mode === 'phase' || member.botId === input.botId
        if (!shouldRotate || syncCoderIds.has(member.botId)) {
          continue
        }
        const bot = bots.find((entry) => entry.id === member.botId)
        if (!bot) {
          throw new BotFailureError('groupBotGone')
        }
        const built = await spawnRotatedMemberSlot(groups, {
          group: activeGroup,
          threadId: input.threadId,
          member,
          bot,
          bots,
          mode: input.mode,
          runtimeOverride: input.runtimeOverride,
          mainSessionTarget,
          roomMessages,
          currentPhase,
          handoffCardId: handoffCard.id,
          latestSequence,
          now
        })
        spawnedByBotId.set(member.botId, built)
        spawnedFresh.push(built.updatedMember)
      }

      if (codersToSync.length > 0) {
        preCapturedFrozen = await snapshotFrozenGroupJournals(
          groups,
          activeGroup.id,
          activeRoom.members
        )
        closedSyncCoders = true
        await closeBotGroupSessions(groups, codersToSync)
        await syncRotatedCoderWorktreesAfterClose(
          groups,
          activeGroup,
          input.threadId,
          codersToSync,
          bots
        )
        for (const member of codersToSync) {
          const bot = bots.find((entry) => entry.id === member.botId)
          if (!bot) {
            throw new BotFailureError('groupBotGone')
          }
          const built = await spawnRotatedMemberSlot(groups, {
            group: activeGroup,
            threadId: input.threadId,
            member,
            bot,
            bots,
            mode: input.mode,
            runtimeOverride: input.runtimeOverride,
            mainSessionTarget,
            roomMessages,
            currentPhase,
            handoffCardId: handoffCard.id,
            latestSequence,
            now
          })
          spawnedByBotId.set(member.botId, built)
          spawnedFresh.push(built.updatedMember)
        }
      }

      const nextRoomMembers: BotGroupMember[] = []
      const rotatedSummaries: BotGroupRotatedMemberSummary[] = []
      for (const member of activeRoom.members) {
        const built = spawnedByBotId.get(member.botId)
        if (built) {
          nextRoomMembers.push(built.updatedMember)
          rotatedSummaries.push(built.summary)
        } else {
          nextRoomMembers.push(member)
        }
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
      const committedGroup = await retireBotGroupMembers(groups, nextGroupDraft, preCapturedFrozen)
      const dividerMessage = appendBotGroupRotationDivider(groups, {
        committedGroup,
        threadId: input.threadId,
        mode: input.mode,
        nextPhase,
        handoffCard,
        rotatedSummaries,
        now
      })
      return { group: committedGroup, message: dividerMessage, handoffCard }
    } catch (error) {
      await closeBotGroupSessions(
        groups,
        spawnedFresh.filter((m) => !syncCoderIds.has(m.botId))
      )
      if (closedSyncCoders) {
        await recoverClosedSyncCoders(groups, {
          activeGroup,
          activeRoomMembers: activeRoom.members,
          threadId: input.threadId,
          bots,
          syncCoderIds,
          spawnedByBotId,
          spawnedFresh,
          mainSessionTarget,
          preCapturedFrozen
        })
      }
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
