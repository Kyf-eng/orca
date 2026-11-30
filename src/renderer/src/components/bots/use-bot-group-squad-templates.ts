import { useCallback, useEffect, useState } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import type {
  BotGroupReplyMode,
  BotGroupRoleKind,
  BotGroupSquadTemplate,
  BotGroupSquadTemplateSaveInput
} from '../../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

type TemplatesState = {
  hostId: ExecutionHostId
  loaded: boolean
  templates: readonly BotGroupSquadTemplate[]
}

const EMPTY_TEMPLATES: readonly BotGroupSquadTemplate[] = []

async function persistDefaultSquadTemplate(
  hostId: ExecutionHostId,
  existingDefaultId: string | undefined,
  input: {
    name: string
    botIds: readonly string[]
    memberRoles: Readonly<Record<string, BotGroupRoleKind>>
    replyMode: BotGroupReplyMode
  }
): Promise<{ template: BotGroupSquadTemplate; templates: BotGroupSquadTemplate[] }> {
  const payload: BotGroupSquadTemplateSaveInput = {
    ...(existingDefaultId ? { id: existingDefaultId } : {}),
    name: input.name,
    members: input.botIds.map((botId) => ({
      botId,
      ...(input.memberRoles[botId] ? { roleKind: input.memberRoles[botId] } : {})
    })),
    replyMode: input.replyMode,
    isDefault: true
  }
  return callBotRpc<{
    template: BotGroupSquadTemplate
    templates: BotGroupSquadTemplate[]
  }>({ hostId }, 'bots.groups.templates.save', payload)
}

export function useBotGroupSquadTemplates(hostId: ExecutionHostId) {
  const [state, setState] = useState<TemplatesState>({
    hostId,
    loaded: false,
    templates: EMPTY_TEMPLATES
  })
  const [savingTemplate, setSavingTemplate] = useState(false)

  useEffect(() => {
    let cancelled = false
    setState((current) =>
      current.hostId === hostId ? current : { hostId, loaded: false, templates: EMPTY_TEMPLATES }
    )
    void callBotRpc<{ templates: BotGroupSquadTemplate[] }>(
      { hostId },
      'bots.groups.templates.list',
      null
    )
      .then((result) => {
        if (!cancelled) {
          setState({ hostId, loaded: true, templates: result.templates })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ hostId, loaded: true, templates: EMPTY_TEMPLATES })
        }
      })
    return () => {
      cancelled = true
    }
  }, [hostId])

  const templates = state.hostId === hostId ? state.templates : EMPTY_TEMPLATES
  const loaded = state.hostId === hostId && state.loaded
  const defaultTemplate = templates.find((template) => template.isDefault) ?? null

  const saveDefaultTemplate = useCallback(
    (input: {
      name: string
      botIds: readonly string[]
      memberRoles: Readonly<Record<string, BotGroupRoleKind>>
      replyMode: BotGroupReplyMode
    }): Promise<BotGroupSquadTemplate> => {
      setSavingTemplate(true)
      const existingDefault = templates.find((template) => template.isDefault)
      return persistDefaultSquadTemplate(hostId, existingDefault?.id, input)
        .then((result) => {
          setState({ hostId, loaded: true, templates: result.templates })
          return result.template
        })
        .finally(() => {
          setSavingTemplate(false)
        })
    },
    [hostId, templates]
  )

  const removeTemplate = useCallback(
    async (templateId: string): Promise<void> => {
      const result = await callBotRpc<{
        deleted: true
        templates: BotGroupSquadTemplate[]
      }>({ hostId }, 'bots.groups.templates.delete', { templateId })
      setState({ hostId, loaded: true, templates: result.templates })
    },
    [hostId]
  )

  return {
    templates,
    loaded,
    defaultTemplate,
    savingTemplate,
    saveDefaultTemplate,
    removeTemplate
  }
}
