import type { Translate } from '@/i18n/use-translate'
import type { Bot, BotAgent } from '../../../../shared/bot-types'
import {
  computeBotGroupMemberCapacity,
  type BotGroup,
  type BotGroupMember,
  type BotGroupMemberCapacityStatus,
  type BotGroupMessage
} from '../../../../shared/bots/bot-group'
import { formatContextTokenCount } from '../../../../shared/native-chat/native-chat-context-usage-summary'
import type { BotGroupSession } from './BotGroupSessionReader'
import { botAgentLabel } from './bot-presentation'

export type BotGroupMemberCapacityEntry = {
  member: BotGroupMember
  bot: Bot | null
  displayName: string
  capacity: BotGroupMemberCapacityStatus
}

export function buildBotGroupMemberCapacities(input: {
  group: Pick<BotGroup, 'hostId' | 'members'>
  bots: readonly Bot[]
  sessions?: ReadonlyMap<string, BotGroupSession>
  messages?: readonly BotGroupMessage[]
  queriedBySessionId?: ReadonlyMap<string, BotGroupMemberCapacityStatus>
}): BotGroupMemberCapacityEntry[] {
  return input.group.members.map((member) => {
    const bot =
      input.bots.find(
        (entry) => entry.id === member.botId && entry.hostId === input.group.hostId
      ) ?? null
    const session = input.sessions?.get(member.sessionId)
    const modelDescriptor = session?.optionSnapshot?.find((opt) => opt.id === 'model')
    const sessionModel =
      modelDescriptor?.kind.type === 'select' ? modelDescriptor.kind.currentValue : undefined
    const queried = input.queriedBySessionId?.get(member.sessionId)
    const computed = computeBotGroupMemberCapacity({
      member,
      bot,
      contextUsage: session?.contextUsage,
      journalItems: session?.journalItems,
      submissions: session?.submissions,
      roomMessages: input.messages,
      isRunning: session?.isWorking,
      sessionModel
    })
    const useQueried =
      session === undefined &&
      queried !== undefined &&
      (queried.source !== 'fallback' ||
        queried.turnCount > computed.turnCount ||
        queried.charCount > computed.charCount ||
        queried.percentage > computed.percentage)
    const capacity: BotGroupMemberCapacityStatus = useQueried
      ? {
          ...queried,
          activeAgent: computed.activeAgent,
          activeModel: computed.activeModel ?? queried.activeModel,
          hasRuntimeOverride: computed.hasRuntimeOverride
        }
      : computed
    return {
      member,
      bot,
      displayName: bot?.name ?? member.botId,
      capacity
    }
  })
}

export function formatBotGroupCapacityUsageLine(
  capacity: BotGroupMemberCapacityStatus,
  t: Translate
): string {
  if (capacity.usedTokens !== undefined && capacity.windowTokens !== undefined) {
    const used = formatContextTokenCount(capacity.usedTokens)
    const window = formatContextTokenCount(capacity.windowTokens)
    if (capacity.source === 'context_full') {
      return t(
        'bots.groups.rotation.capacityFullTokens',
        'Context limit reached · {{used}} / {{window}} tokens',
        { used, window }
      )
    }
    return t('bots.groups.rotation.capacityTokens', '{{percent}}% · {{used}} / {{window}} tokens', {
      percent: String(capacity.percentage),
      used,
      window
    })
  }
  if (capacity.source === 'context_full') {
    return t('bots.groups.rotation.capacityFull', 'Context window limit reached')
  }
  if (capacity.turnCount === 0 && capacity.charCount === 0 && capacity.percentage === 0) {
    return t('bots.groups.rotation.capacityFresh', '0% · Fresh session')
  }
  return t(
    'bots.groups.rotation.capacityEstimate',
    '~{{percent}}% · {{turns}} turns · {{chars}} chars (est.)',
    {
      percent: String(capacity.percentage),
      turns: String(capacity.turnCount),
      chars: formatContextTokenCount(capacity.charCount)
    }
  )
}

export function formatBotGroupRuntimeSummary(agent: BotAgent, model?: string): string {
  const label = botAgentLabel(agent)
  return model?.trim() ? `${label} · ${model.trim()}` : label
}

export function formatBotGroupRuntimeTransition(input: {
  previousAgent: BotAgent
  nextAgent: BotAgent
  previousModel?: string
  nextModel?: string
}): string {
  const prevLabel = botAgentLabel(input.previousAgent)
  const nextLabel = botAgentLabel(input.nextAgent)
  const prevModel = input.previousModel?.trim()
  const nextModel = input.nextModel?.trim()
  if (input.previousAgent !== input.nextAgent) {
    const nextPart = nextModel ? `${nextLabel} · ${nextModel}` : nextLabel
    return `${prevLabel} → ${nextPart}`
  }
  if (nextModel && prevModel !== nextModel) {
    return prevModel ? `${nextLabel} (${prevModel} → ${nextModel})` : `${nextLabel} · ${nextModel}`
  }
  return nextModel ? `${nextLabel} · ${nextModel}` : nextLabel
}
