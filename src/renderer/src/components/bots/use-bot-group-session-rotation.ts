import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { refreshBotGroups } from '@/lib/bot-group-list'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { callBotRpc } from '@/lib/bot-hosts'
import { BOT_AGENTS, isBotAgent, type Bot, type BotAgent } from '../../../../shared/bot-types'
import {
  resolveBotGroupCurrentPhase,
  type BotGroup,
  type BotGroupMemberRuntimeOverride,
  type BotGroupPrepareRotationResult,
  type BotGroupRotateSessionResult,
  type BotGroupRotationMode
} from '../../../../shared/bots/bot-group'
import type { BotGroupSession } from './BotGroupSessionReader'
import { botErrorText } from './bot-presentation'
import { useBotAgentChoices } from './use-bot-agent-choices'

export const BOT_DEFAULT_RUNTIME_VALUE = '__bot_default__'

export type BotGroupRotationRequest = { mode: 'single_member'; botId: string } | { mode: 'phase' }

function buildOrderedAgentOptions(
  botAgent: BotAgent | undefined,
  overrideAgent: BotAgent | undefined,
  hostChoices: readonly BotAgent[]
): BotAgent[] {
  return [
    ...new Set(
      [botAgent, overrideAgent, ...hostChoices, ...BOT_AGENTS].filter(
        (agent): agent is BotAgent => agent !== undefined
      )
    )
  ]
}

function resolveRotationRuntimeOverride(
  mode: BotGroupRotationMode,
  overrideChoice: string,
  overrideModel: string,
  targetBot: Bot | null
): BotGroupMemberRuntimeOverride | null {
  if (mode !== 'single_member') {
    return null
  }
  const trimmedModel = overrideModel.trim()
  if (overrideChoice === BOT_DEFAULT_RUNTIME_VALUE) {
    return trimmedModel && targetBot ? { agent: targetBot.agent, model: trimmedModel } : null
  }
  if (!isBotAgent(overrideChoice)) {
    return null
  }
  return { agent: overrideChoice, ...(trimmedModel ? { model: trimmedModel } : {}) }
}

function resolveInFlightBotNames(
  group: BotGroup,
  request: BotGroupRotationRequest,
  targetBotId: string | undefined,
  bots: readonly Bot[],
  prepared: BotGroupPrepareRotationResult | null,
  sessions?: ReadonlyMap<string, BotGroupSession>
): string[] {
  const ids = new Set<string>(prepared?.inFlightBotIds ?? [])
  const scopedMembers =
    request.mode === 'single_member'
      ? group.members.filter((m) => m.botId === targetBotId)
      : group.members
  for (const member of scopedMembers) {
    if (sessions?.get(member.sessionId)?.isWorking) {
      ids.add(member.botId)
    }
  }
  return [...ids].map(
    (botId) =>
      bots.find((b) => b.id === botId && b.hostId === group.hostId)?.name ??
      prepared?.targetMembers.find((m) => m.botId === botId)?.botName ??
      botId
  )
}

async function executeBotGroupRotation(input: {
  group: BotGroup
  threadId?: string
  mode: BotGroupRotationMode
  targetBotId?: string
  effectiveRuntimeOverride: BotGroupMemberRuntimeOverride | null
  handoffMarkdown: string
  abortInFlight: boolean
}): Promise<BotGroupRotateSessionResult> {
  const result = await callBotGroupRpc<BotGroupRotateSessionResult>(
    input.group,
    'bots.groups.rotateSession',
    {
      groupId: input.group.id,
      revision: input.group.revision,
      ...(input.threadId ? { threadId: input.threadId } : {}),
      mode: input.mode,
      ...(input.mode === 'single_member' && input.targetBotId
        ? {
            botId: input.targetBotId,
            runtimeOverride: input.effectiveRuntimeOverride
          }
        : {}),
      handoffMarkdown: input.handoffMarkdown.trim(),
      ...(input.abortInFlight ? { abortInFlight: true } : {})
    }
  )
  await refreshBotGroups()
  return result
}

export function useBotGroupSessionRotation({
  group,
  threadId,
  request,
  bots,
  sessions,
  onRotated,
  onClose
}: {
  group: BotGroup
  threadId?: string
  request: BotGroupRotationRequest
  bots: readonly Bot[]
  sessions?: ReadonlyMap<string, BotGroupSession>
  onRotated?: (result: BotGroupRotateSessionResult) => void
  onClose: () => void
}) {
  const t = useTranslate()
  const targetBotId = request.mode === 'single_member' ? request.botId : undefined
  const targetMember = targetBotId
    ? (group.members.find((member) => member.botId === targetBotId) ?? null)
    : null
  const targetBot = targetBotId
    ? (bots.find((bot) => bot.id === targetBotId && bot.hostId === group.hostId) ?? null)
    : null

  const [overrideChoice, setOverrideChoice] = useState<string>(
    () => targetMember?.runtimeOverride?.agent ?? BOT_DEFAULT_RUNTIME_VALUE
  )
  const [overrideModel, setOverrideModel] = useState<string>(
    () => targetMember?.runtimeOverride?.model ?? ''
  )
  const [handoffMarkdown, setHandoffMarkdown] = useState('')
  const [isDirty, setIsDirty] = useState(false)
  const [prepared, setPrepared] = useState<BotGroupPrepareRotationResult | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [showLoadingSpinner, setShowLoadingSpinner] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [rotating, setRotating] = useState(false)
  const [rotateError, setRotateError] = useState<string | null>(null)
  const isDirtyRef = useRef(false)

  const hostAgentChoices = useBotAgentChoices(
    group.hostId,
    request.mode === 'single_member',
    targetBot?.agent
  )
  const agentOptions = buildOrderedAgentOptions(
    targetBot?.agent,
    targetMember?.runtimeOverride?.agent,
    hostAgentChoices
  )
  const effectiveRuntimeOverride = resolveRotationRuntimeOverride(
    request.mode,
    overrideChoice,
    overrideModel,
    targetBot
  )
  const runtimeOverrideKey = JSON.stringify(effectiveRuntimeOverride)

  useEffect(() => {
    let cancelled = false
    setLoadingPreview(true)
    setPreviewError(null)
    const spinnerTimer = setTimeout(() => {
      if (!cancelled) {
        setShowLoadingSpinner(true)
      }
    }, 180)
    const parsedOverride: BotGroupMemberRuntimeOverride | null = JSON.parse(runtimeOverrideKey)
    void callBotRpc<BotGroupPrepareRotationResult>(group, 'bots.groups.prepareRotation', {
      groupId: group.id,
      ...(threadId ? { threadId } : {}),
      mode: request.mode satisfies BotGroupRotationMode,
      ...(targetBotId ? { botId: targetBotId } : {}),
      ...(request.mode === 'single_member' ? { runtimeOverride: parsedOverride } : {})
    })
      .then((result) => {
        if (cancelled) {
          return
        }
        setPrepared(result)
        if (!isDirtyRef.current) {
          setHandoffMarkdown(result.handoffMarkdown)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setPreviewError(botErrorText(err))
        }
      })
      .finally(() => {
        clearTimeout(spinnerTimer)
        if (!cancelled) {
          setLoadingPreview(false)
          setShowLoadingSpinner(false)
        }
      })
    return () => {
      cancelled = true
      clearTimeout(spinnerTimer)
    }
  }, [group, request.mode, runtimeOverrideKey, targetBotId, threadId])

  const inFlightBotNames = resolveInFlightBotNames(
    group,
    request,
    targetBotId,
    bots,
    prepared,
    sessions
  )

  const currentPhase = prepared?.currentPhase ?? resolveBotGroupCurrentPhase(group)
  const nextPhase =
    prepared?.nextPhase ?? (request.mode === 'phase' ? currentPhase + 1 : currentPhase)

  const updateMarkdown = (value: string): void => {
    isDirtyRef.current = true
    setHandoffMarkdown(value)
    setIsDirty(true)
  }

  const resetMarkdown = (): void => {
    if (prepared) {
      isDirtyRef.current = false
      setHandoffMarkdown(prepared.handoffMarkdown)
      setIsDirty(false)
    }
  }

  const submit = async (abortInFlight: boolean): Promise<void> => {
    if (rotating) {
      return
    }
    setRotating(true)
    setRotateError(null)
    await executeBotGroupRotation({
      group,
      threadId,
      mode: request.mode,
      targetBotId,
      effectiveRuntimeOverride,
      handoffMarkdown,
      abortInFlight
    })
      .then((result) => {
        onRotated?.(result)
        toast.success(
          request.mode === 'phase'
            ? t('bots.groups.rotation.phaseStartedToast', 'Started Phase #{{phase}}', {
                phase: String(nextPhase)
              })
            : t('bots.groups.rotation.memberRotatedToast', 'Moved @{{name}} to a fresh session', {
                name: targetBot?.name ?? targetBotId ?? ''
              })
        )
        onClose()
      })
      .catch((err: unknown) => {
        setRotateError(botErrorText(err))
      })
      .finally(() => {
        setRotating(false)
      })
  }

  return {
    targetBot,
    targetMember,
    overrideChoice,
    setOverrideChoice,
    overrideModel,
    setOverrideModel,
    agentOptions,
    effectiveRuntimeOverride,
    handoffMarkdown,
    updateMarkdown,
    resetMarkdown,
    isDirty,
    prepared,
    loadingPreview,
    showLoadingSpinner,
    previewError,
    rotating,
    rotateError,
    inFlightBotNames,
    currentPhase,
    nextPhase,
    submit
  }
}
