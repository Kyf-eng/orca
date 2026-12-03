import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import type { Bot } from '../../../../shared/bot-types'
import type {
  BotGroup,
  BotGroupReplyMode,
  BotGroupRoleKind,
  BotGroupSquadTemplate
} from '../../../../shared/bots/bot-group'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import {
  worktreeWorkspaceKey,
  type WorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import { getRepoMainWorktreeId } from '../../../../shared/worktree/id'
import {
  initialMemberRoles,
  resolveSquadTemplateKeysAndRoles,
  toggleBotGroupMemberSelection
} from './bot-group-members-dialog-save'
import { botErrorText } from './bot-presentation'
import type { BotGroupProjectCandidate } from './bot-group-project-targets'

export function updateMemberRoleMap(
  currentRoles: Readonly<Record<string, BotGroupRoleKind>>,
  botId: string,
  nextRole: BotGroupRoleKind | null
): Record<string, BotGroupRoleKind> {
  const next = { ...currentRoles }
  if (nextRole) {
    next[botId] = nextRole
  } else {
    delete next[botId]
  }
  return next
}

export async function browseAndRegisterBotGroupFolder(
  candidates: readonly BotGroupProjectCandidate[]
): Promise<{ workspaceKey: WorkspaceKey; name: string } | null> {
  const pickedPath = await window.api?.repos?.pickFolder?.()
  if (!pickedPath) {
    return null
  }
  const normalizedPicked = normalizeRuntimePathForComparison(pickedPath)
  const existing = candidates.find(
    (entry) => entry.path && normalizeRuntimePathForComparison(entry.path) === normalizedPicked
  )
  if (existing) {
    return { workspaceKey: existing.workspaceKey, name: existing.name }
  }

  try {
    const gitAdded = await window.api.repos.add({ path: pickedPath, kind: 'git' })
    if (!('error' in gitAdded)) {
      const state = useAppStore.getState()
      await state.fetchRepos?.({ runtimeEnvironmentId: null }).catch(() => {})
      await state
        .fetchWorktrees?.(gitAdded.repo.id, { executionHostId: LOCAL_EXECUTION_HOST_ID })
        .catch(() => {})
      const refreshed = useAppStore.getState()
      const worktrees = selectWorktreesByRepo(refreshed)[gitAdded.repo.id] ?? []
      const main = worktrees.find((wt) => wt.isMainWorktree && !wt.isArchived) ?? worktrees[0]
      const worktreeId = main?.id ?? getRepoMainWorktreeId(gitAdded.repo)
      return {
        workspaceKey: worktreeWorkspaceKey(worktreeId),
        name: gitAdded.repo.displayName
      }
    }
    if (!gitAdded.error.includes('Not a valid git repository')) {
      throw new Error(gitAdded.error)
    }
    const folderAdded = await window.api.repos.add({ path: pickedPath, kind: 'folder' })
    if ('error' in folderAdded) {
      throw new Error(folderAdded.error)
    }
    await useAppStore
      .getState()
      .fetchRepos?.({ runtimeEnvironmentId: null })
      .catch(() => {})
    return {
      workspaceKey: worktreeWorkspaceKey(getRepoMainWorktreeId(folderAdded.repo)),
      name: folderAdded.repo.displayName
    }
  } catch (err) {
    toast.error(botErrorText(err))
    return null
  }
}

export function useBotGroupLocalFolderBrowse(args: {
  candidates: readonly BotGroupProjectCandidate[]
  saving: boolean
  onPicked: (workspaceKey: WorkspaceKey, name: string) => void
}) {
  const [browsingFolder, setBrowsingFolder] = useState(false)
  const browseLocalFolder = async () => {
    if (browsingFolder || args.saving) {
      return
    }
    setBrowsingFolder(true)
    try {
      const picked = await browseAndRegisterBotGroupFolder(args.candidates)
      if (picked) {
        args.onPicked(picked.workspaceKey, picked.name)
      }
    } finally {
      setBrowsingFolder(false)
    }
  }
  return { browsingFolder, browseLocalFolder }
}

export function useBotGroupMemberSelectionState(args: {
  group: BotGroup | undefined
  savedKeys: string[]
  allBots: readonly Bot[]
  defaultTemplate: BotGroupSquadTemplate | null
  noMatchingBotsText: string
  resolveHostId: (selectedKeys: readonly string[]) => ExecutionHostId
}) {
  const { group, savedKeys, allBots, defaultTemplate, noMatchingBotsText, resolveHostId } = args
  const [selected, setSelected] = useState<string[]>(savedKeys)
  const [userTouchedSelection, setUserTouchedSelection] = useState(group !== undefined)
  const [memberRoles, setMemberRoles] = useState<Record<string, BotGroupRoleKind>>(() =>
    initialMemberRoles(group)
  )
  const [replyModeOverride, setReplyModeOverride] = useState<BotGroupReplyMode | null>(null)
  const [appliedTemplateId, setAppliedTemplateId] = useState<string | null>(null)
  const [popped, setPopped] = useState<string | null>(null)

  const activeHostId = resolveHostId(selected)
  const prefilledTemplate = !group && !userTouchedSelection ? defaultTemplate : null
  const prefilled = useMemo(
    () => resolveSquadTemplateKeysAndRoles(prefilledTemplate, allBots, activeHostId),
    [prefilledTemplate, allBots, activeHostId]
  )
  const effectiveSelected = prefilled?.keys ?? selected
  const effectiveRoles = prefilled?.roles ?? memberRoles
  const effectiveReplyMode =
    prefilledTemplate && prefilled ? prefilledTemplate.replyMode : replyModeOverride
  const effectiveTemplateId =
    prefilledTemplate && prefilled ? prefilledTemplate.id : appliedTemplateId

  const toggle = (bot: Bot) => {
    const next = toggleBotGroupMemberSelection({
      bot,
      effectiveSelected,
      effectiveRoles,
      effectiveReplyMode
    })
    setUserTouchedSelection(true)
    setAppliedTemplateId(null)
    setSelected(next.selected)
    setMemberRoles(next.roles)
    setReplyModeOverride(next.replyMode)
    setPopped(next.popped)
  }

  const setMemberRole = (botId: string, role: BotGroupRoleKind | null) => {
    if (!userTouchedSelection && prefilled) {
      setSelected(prefilled.keys)
      setReplyModeOverride(prefilledTemplate?.replyMode ?? null)
    }
    setUserTouchedSelection(true)
    setAppliedTemplateId(null)
    setMemberRoles(updateMemberRoleMap(effectiveRoles, botId, role))
  }

  const applyTemplate = (template: BotGroupSquadTemplate) => {
    const resolved = resolveSquadTemplateKeysAndRoles(template, allBots, activeHostId)
    if (!resolved) {
      toast.error(noMatchingBotsText)
      return
    }
    setUserTouchedSelection(true)
    setSelected(resolved.keys)
    setMemberRoles(resolved.roles)
    setReplyModeOverride(template.replyMode)
    setAppliedTemplateId(template.id)
  }

  return {
    activeHostId,
    effectiveSelected,
    effectiveRoles,
    effectiveReplyMode,
    effectiveTemplateId,
    appliedTemplateId,
    setAppliedTemplateId,
    popped,
    toggle,
    setMemberRole,
    applyTemplate
  }
}
