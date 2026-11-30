import {
  contextTokensFromUsage,
  type AgentSessionContextReport,
  type AgentSessionContextUsage
} from '../agent-session/conversation-context/agent-session-context-usage'
import { latestAgentSessionContextClearSequence } from '../agent-session/conversation-context/agent-session-context-clear'
import {
  selectStructuredAgentContextUsage,
  type StructuredAgentContextUsage
} from '../agent-session/conversation-context/structured-agent-session-context-usage'
import { readAgentSessionFailureFact } from '../agent-session/failures/agent-session-failure'
import { providerContextFullFailure } from '../agent-session/failures/provider-context-full'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../agent-session/lifecycle/records/agent-session-turn-record'
import type { Bot, BotAgent } from '../bot-types'
import type { BotGroupMember } from './bot-group-record-schema'
import type { BotGroupMessage } from './bot-group-schema'

export const BOT_GROUP_CAPACITY_YELLOW_PERCENT = 60
export const BOT_GROUP_CAPACITY_RED_PERCENT = 80

const FALLBACK_YELLOW_TURNS = 12
const FALLBACK_RED_TURNS = 20
const FALLBACK_YELLOW_CHARS = 120_000
const FALLBACK_RED_CHARS = 180_000

export type BotGroupCapacityLevel = 'green' | 'yellow' | 'red'
export type BotGroupCapacitySource = 'report' | 'usage' | 'fallback' | 'context_full'

export type BotGroupMemberCapacityStatus = {
  botId: string
  sessionId: string
  level: BotGroupCapacityLevel
  percentage: number
  source: BotGroupCapacitySource
  usedTokens?: number
  windowTokens?: number
  turnCount: number
  charCount: number
  isRunning: boolean
  activeAgent: BotAgent
  activeModel?: string
  hasRuntimeOverride: boolean
}

export type BotGroupMemberCapacityInput = {
  member: Pick<BotGroupMember, 'botId' | 'sessionId' | 'runtimeOverride'>
  bot?: Pick<Bot, 'agent' | 'launch'> | null
  contextUsage?: StructuredAgentContextUsage | null
  rawContextUsage?: AgentSessionContextUsage | null
  contextReport?: AgentSessionContextReport | null
  journalItems?: readonly AgentJournalRenderItem[]
  submissions?: readonly Pick<AgentJournalSubmission, 'dispatchState' | 'rejection'>[]
  providerErrors?: readonly { code?: unknown; message?: unknown; status?: unknown }[]
  contextFull?: boolean
  roomMessages?: readonly Pick<BotGroupMessage, 'text' | 'turns'>[]
  isRunning?: boolean
  sessionModel?: string | null
}

export function botGroupCapacityLevel(
  percentage: number,
  contextFull = false
): BotGroupCapacityLevel {
  if (contextFull || percentage > BOT_GROUP_CAPACITY_RED_PERCENT) {
    return 'red'
  }
  if (percentage >= BOT_GROUP_CAPACITY_YELLOW_PERCENT) {
    return 'yellow'
  }
  return 'green'
}

function piecewiseRamp(value: number, yellowAt: number, redAt: number): number {
  if (value <= 0) {
    return 0
  }
  if (value <= yellowAt) {
    return (value / yellowAt) * BOT_GROUP_CAPACITY_YELLOW_PERCENT
  }
  return (
    BOT_GROUP_CAPACITY_YELLOW_PERCENT +
    ((value - yellowAt) / (redAt - yellowAt)) *
      (BOT_GROUP_CAPACITY_RED_PERCENT + 1 - BOT_GROUP_CAPACITY_YELLOW_PERCENT)
  )
}

export function estimateBotGroupFallbackCapacityPercentage(
  turnCount: number,
  charCount: number
): number {
  const turnScore = piecewiseRamp(turnCount, FALLBACK_YELLOW_TURNS, FALLBACK_RED_TURNS)
  const charScore = piecewiseRamp(charCount, FALLBACK_YELLOW_CHARS, FALLBACK_RED_CHARS)
  return Math.min(100, Math.round(Math.max(turnScore, charScore)))
}

export function hasAgentSessionContextFullFailure(input: {
  journalItems?: readonly AgentJournalRenderItem[]
  submissions?: readonly Pick<AgentJournalSubmission, 'dispatchState' | 'rejection'>[]
  providerErrors?: readonly { code?: unknown; message?: unknown; status?: unknown }[]
}): boolean {
  const clearedSequence = input.journalItems
    ? latestAgentSessionContextClearSequence(input.journalItems)
    : 0
  if (
    input.journalItems?.some(
      (item) =>
        item.sequence > clearedSequence &&
        item.body.kind === 'status' &&
        item.body.failure !== undefined &&
        readAgentSessionFailureFact(item.body.failure)?.kind === 'contextFull'
    )
  ) {
    return true
  }
  if (
    input.submissions?.some(
      (submission) =>
        submission.dispatchState === 'rejected' &&
        submission.rejection !== undefined &&
        readAgentSessionFailureFact(submission.rejection)?.kind === 'contextFull'
    )
  ) {
    return true
  }
  return (
    input.providerErrors?.some(
      (error) => providerContextFullFailure(error)?.kind === 'contextFull'
    ) ?? false
  )
}

export function measureBotGroupSessionActivity(input: {
  sessionId: string
  journalItems?: readonly AgentJournalRenderItem[]
  roomMessages?: readonly Pick<BotGroupMessage, 'text' | 'turns'>[]
}): { turnCount: number; charCount: number; hasRunningTurn: boolean } {
  if (input.journalItems && input.journalItems.length > 0) {
    const clearedSequence = latestAgentSessionContextClearSequence(input.journalItems)
    let turnCount = 0
    let charCount = 0
    let hasRunningTurn = false
    for (const item of input.journalItems) {
      if (item.sequence <= clearedSequence) {
        continue
      }
      const turn = readAgentJournalTurn(item.body)
      if (turn) {
        turnCount += 1
        if (turn.state === 'running') {
          hasRunningTurn = true
        }
      }
      if (item.body.kind === 'message') {
        for (const block of item.body.blocks) {
          if (block.type === 'text') {
            charCount += block.text.length
          }
        }
      }
    }
    return { turnCount, charCount, hasRunningTurn }
  }

  let turnCount = 0
  let charCount = 0
  let hasRunningTurn = false
  for (const message of input.roomMessages ?? []) {
    for (const turn of message.turns) {
      if (turn.sessionId !== input.sessionId) {
        continue
      }
      turnCount += 1
      charCount += message.text.length + (turn.reply?.length ?? 0) + (turn.answer?.length ?? 0)
      if (turn.reply === undefined && !turn.error && !turn.revoked) {
        hasRunningTurn = true
      }
    }
  }
  return { turnCount, charCount, hasRunningTurn }
}

function resolveUsageFromInput(input: BotGroupMemberCapacityInput): {
  percentage: number
  source: 'report' | 'usage'
  usedTokens: number
  windowTokens: number
} | null {
  if (input.contextReport && input.contextReport.windowTokens > 0) {
    return {
      percentage: input.contextReport.percentage,
      source: 'report',
      usedTokens: input.contextReport.usedTokens,
      windowTokens: input.contextReport.windowTokens
    }
  }
  const structured =
    input.contextUsage ??
    (input.journalItems || input.rawContextUsage
      ? selectStructuredAgentContextUsage(
          input.journalItems ?? [],
          input.rawContextUsage ?? undefined
        )
      : null)
  if (structured && structured.windowTokens > 0) {
    return {
      percentage: structured.percentage,
      source: structured.estimated ? 'usage' : 'report',
      usedTokens: structured.usedTokens,
      windowTokens: structured.windowTokens
    }
  }
  if (
    input.rawContextUsage?.used?.kind === 'estimate' &&
    input.rawContextUsage.window &&
    input.rawContextUsage.window.tokens > 0
  ) {
    const usedTokens = contextTokensFromUsage(input.rawContextUsage.used.usage)
    const windowTokens = input.rawContextUsage.window.tokens
    return {
      percentage: Math.round((usedTokens / windowTokens) * 100),
      source: 'usage',
      usedTokens,
      windowTokens
    }
  }
  return null
}

export function resolveBotGroupMemberEffectiveRuntime(
  member: Pick<BotGroupMember, 'runtimeOverride'>,
  bot?: Pick<Bot, 'agent' | 'launch'> | null,
  sessionModel?: string | null
): { activeAgent: BotAgent; activeModel?: string; hasRuntimeOverride: boolean } {
  const override = member.runtimeOverride
  const activeAgent: BotAgent = override?.agent ?? bot?.agent ?? 'claude'
  const configuredModel = override
    ? (override.model ?? (override.agent === bot?.agent ? bot?.launch?.model : undefined))
    : bot?.launch?.model
  const activeModel = (sessionModel && sessionModel.trim()) || configuredModel
  return {
    activeAgent,
    ...(activeModel ? { activeModel } : {}),
    hasRuntimeOverride: Boolean(override)
  }
}

export function computeBotGroupMemberCapacity(
  input: BotGroupMemberCapacityInput
): BotGroupMemberCapacityStatus {
  const activity = measureBotGroupSessionActivity({
    sessionId: input.member.sessionId,
    journalItems: input.journalItems,
    roomMessages: input.roomMessages
  })
  const contextFull =
    input.contextFull === true ||
    hasAgentSessionContextFullFailure({
      journalItems: input.journalItems,
      submissions: input.submissions,
      providerErrors: input.providerErrors
    })
  const resolvedUsage = resolveUsageFromInput(input)
  const fallbackPercentage = estimateBotGroupFallbackCapacityPercentage(
    activity.turnCount,
    activity.charCount
  )
  const rawPercentage = resolvedUsage ? resolvedUsage.percentage : fallbackPercentage
  const percentage = contextFull ? Math.max(100, rawPercentage) : rawPercentage
  const source: BotGroupCapacitySource = contextFull
    ? 'context_full'
    : resolvedUsage
      ? resolvedUsage.source
      : 'fallback'
  const runtime = resolveBotGroupMemberEffectiveRuntime(input.member, input.bot, input.sessionModel)
  return {
    botId: input.member.botId,
    sessionId: input.member.sessionId,
    level: botGroupCapacityLevel(percentage, contextFull),
    percentage,
    source,
    ...(resolvedUsage
      ? { usedTokens: resolvedUsage.usedTokens, windowTokens: resolvedUsage.windowTokens }
      : {}),
    turnCount: activity.turnCount,
    charCount: activity.charCount,
    isRunning: input.isRunning ?? activity.hasRunningTurn,
    activeAgent: runtime.activeAgent,
    ...(runtime.activeModel ? { activeModel: runtime.activeModel } : {}),
    hasRuntimeOverride: runtime.hasRuntimeOverride
  }
}
