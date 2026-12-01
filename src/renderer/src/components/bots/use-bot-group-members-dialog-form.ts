import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import {
  normalizeBotGroupProjectWorkspaceKey,
  resolveBotGroupMergePolicy,
  type BotGroup,
  type BotGroupMergePolicy,
  type BotGroupReplyMode,
  type BotGroupRoleKind,
  type BotGroupSquadTemplate
} from '../../../../shared/bots/bot-group'
import { BOT_GROUP_NAME_MAX_LENGTH } from '../../../../shared/bots/bot-group-pick'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { WorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { botErrorText } from './bot-presentation'
import {
  GIT_INIT_ABORTED,
  initialMemberRoles,
  openCreatedBotGroup,
  persistDefaultSquadTemplate,
  resolveSquadTemplateKeysAndRoles,
  submitBotGroupMembersDialog,
  suggestGroupName,
  toggleBotGroupMemberSelection
} from './bot-group-members-dialog-save'
import { deriveBotGroupProjectFormFlags } from './bot-group-project-binding-submit'
import {
  deriveBotGroupDialogRoster,
  groupMemberKeys,
  isBotGroupEditUnchanged,
  withUnlistedMembers
} from './bot-group-members-dialog-roster'
import type { NonGitPlainFolderChoice } from './BotGroupProjectPickerSection'
import { useBotGroupProjectCandidates } from './bot-group-project-targets'
import { useBotPurposes } from './use-bot-purposes'
import { useBotGroupSquadTemplates } from './use-bot-group-squad-templates'

export function useBotGroupMembersDialogForm(props: {
  group?: BotGroup
  initialProjectWorkspaceKey?: WorkspaceKey
  onClose: () => void
}) {
  const { group, initialProjectWorkspaceKey, onClose } = props
  const t = useTranslate()
  const listedBots = useBots()
  const listedGroups = useBotGroups()
  const canMix = !isPairedWebClientWindow() && (!group || group.hostId === LOCAL_EXECUTION_HOST_ID)
  const allBots = useMemo(
    () => (canMix ? withUnlistedMembers(listedBots, group) : listedBots),
    [canMix, listedBots, group]
  )
  const manyHosts = useMemo(
    () => !isPairedWebClientWindow() && new Set(allBots.map((bot) => bot.hostId)).size > 1,
    [allBots]
  )
  const savedKeys = useMemo(() => (group ? groupMemberKeys(group) : []), [group])
  const savedProjectKey = group?.projectConfig
    ? normalizeBotGroupProjectWorkspaceKey(group.projectConfig.targetWorkspaceId)
    : null
  const [selectedProjectKey, setSelectedProjectKey] = useState<WorkspaceKey | null>(
    () => savedProjectKey ?? initialProjectWorkspaceKey ?? null
  )
  const [name, setName] = useState(group?.name ?? '')
  const [userEditedName, setUserEditedName] = useState(group !== undefined)
  const [selected, setSelected] = useState<string[]>(savedKeys)
  const [userTouchedSelection, setUserTouchedSelection] = useState(group !== undefined)
  const [memberRoles, setMemberRoles] = useState<Record<string, BotGroupRoleKind>>(() =>
    initialMemberRoles(group)
  )
  const [replyModeOverride, setReplyModeOverride] = useState<BotGroupReplyMode | null>(null)
  const [appliedTemplateId, setAppliedTemplateId] = useState<string | null>(null)
  const [nonGitChoice, setNonGitChoice] = useState<NonGitPlainFolderChoice>('init-git')
  const [mergePolicy, setMergePolicy] = useState<BotGroupMergePolicy>(() =>
    resolveBotGroupMergePolicy(group?.projectConfig)
  )
  const [verifyCommand, setVerifyCommand] = useState(
    () => group?.projectConfig?.verifyCommand ?? ''
  )
  const [gitInitError, setGitInitError] = useState<string | null>(null)
  const [initializingGit, setInitializingGit] = useState(false)
  const [query, setQuery] = useState('')
  const [filterUsed, setFilterUsed] = useState(false)
  const [popped, setPopped] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const purposes = useBotPurposes()

  const activeHostId: ExecutionHostId =
    group?.hostId ??
    allBots.find((b) => selected.includes(botRefKey(b)))?.hostId ??
    LOCAL_EXECUTION_HOST_ID
  const projectCandidates = useBotGroupProjectCandidates(
    activeHostId,
    listedBots,
    listedGroups,
    group?.projectConfig
  )
  const squadTemplates = useBotGroupSquadTemplates(activeHostId)
  const selectedProject =
    projectCandidates.find((entry) => entry.workspaceKey === selectedProjectKey) ?? null

  const prefilledTemplate = !group && !userTouchedSelection ? squadTemplates.defaultTemplate : null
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
  const effectiveName =
    !group && !userEditedName && !name && initialProjectWorkspaceKey && selectedProject
      ? selectedProject.name.slice(0, BOT_GROUP_NAME_MAX_LENGTH)
      : name

  const roster = deriveBotGroupDialogRoster({
    group,
    canMix,
    allBots,
    savedKeys,
    effectiveSelected,
    effectiveName,
    activeHostId,
    query,
    filterUsed
  })
  const suggestion = effectiveName
    ? null
    : (selectedProject?.name.slice(0, BOT_GROUP_NAME_MAX_LENGTH) ??
      suggestGroupName(roster.picked.map((bot) => bot.name)))

  const projectFlags = deriveBotGroupProjectFormFlags({
    group,
    savedProjectKey,
    selectedProjectKey,
    selectedProject,
    nonGitChoice,
    mergePolicy,
    verifyCommand,
    effectiveRoles
  })
  const { projectChanged, needsNonGitPrompt, mergeSettingsChanged, effectiveMergePolicy } =
    projectFlags
  const unchanged = isBotGroupEditUnchanged({
    group,
    savedKeys,
    effectiveName,
    order: roster.order,
    projectChanged,
    mergeSettingsChanged,
    effectiveReplyMode,
    effectiveRoles
  })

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

  const selectProjectKey = (next: WorkspaceKey | null) => {
    setSelectedProjectKey(next)
    setGitInitError(null)
    if (!group && !userEditedName) {
      const proj = next ? projectCandidates.find((entry) => entry.workspaceKey === next) : null
      setName(proj ? proj.name.slice(0, BOT_GROUP_NAME_MAX_LENGTH) : '')
    }
  }

  const applyTemplate = (template: BotGroupSquadTemplate) => {
    const resolved = resolveSquadTemplateKeysAndRoles(template, allBots, activeHostId)
    if (!resolved) {
      toast.error(
        t('bots.groups.templates.noMatchingBots', 'None of this template’s bots exist here.')
      )
      return
    }
    setUserTouchedSelection(true)
    setSelected(resolved.keys)
    setMemberRoles(resolved.roles)
    setReplyModeOverride(template.replyMode)
    setAppliedTemplateId(template.id)
  }

  const handleSaveDefaultTemplate = async () => {
    const id = await persistDefaultSquadTemplate({
      group,
      localPicked: roster.localPicked,
      effectiveReplyMode,
      effectiveRoles,
      defaultName:
        squadTemplates.defaultTemplate?.name ??
        t('bots.groups.templates.defaultName', 'Default squad'),
      saveDefaultTemplate: squadTemplates.saveDefaultTemplate,
      savedToastText: t('bots.groups.templates.savedToast', 'Saved as default squad template')
    })
    if (id) {
      setAppliedTemplateId(id)
    }
  }

  const save = async (overrideChoice?: NonGitPlainFolderChoice) => {
    if (saving || roster.missing || unchanged) {
      return
    }
    setError(null)
    setGitInitError(null)
    setSaving(true)
    try {
      const saved = await submitBotGroupMembersDialog({
        group,
        canMix,
        allBots,
        order: roster.order,
        picked: roster.picked,
        pickHostsCount: roster.pickHostsCount,
        effectiveName,
        effectiveReplyMode,
        effectiveRoles,
        selectedProject,
        projectChanged,
        mergeSettingsChanged,
        mergePolicy: effectiveMergePolicy,
        verifyCommand,
        needsNonGitPrompt,
        nonGitChoice: overrideChoice ?? nonGitChoice,
        setInitializingGit,
        setGitInitError
      })
      onClose()
      if (!group) {
        openCreatedBotGroup(saved)
      }
    } catch (err) {
      if (err !== GIT_INIT_ABORTED) {
        setError(botErrorText(err))
      }
      setSaving(false)
    }
  }

  return {
    canMix,
    manyHosts,
    ...roster,
    effectiveSelected,
    effectiveName,
    effectiveTemplateId,
    projectCandidates,
    selectedProjectKey,
    selectedProject,
    squadTemplates,
    needsNonGitPrompt,
    usesRoleWorktrees: projectFlags.usesRoleWorktrees,
    hasReviewer: projectFlags.hasReviewer,
    mergePolicy: effectiveMergePolicy,
    verifyCommand,
    nonGitChoice,
    gitInitError,
    initializingGit,
    query,
    popped,
    purposes,
    saving,
    error,
    suggestion,
    unchanged,
    setName: (next: string) => (setUserEditedName(true), setName(next)),
    selectProjectKey,
    setMergePolicy,
    setVerifyCommand,
    setNonGitChoice: (next: NonGitPlainFolderChoice) => (
      setNonGitChoice(next),
      setGitInitError(null)
    ),
    setQuery,
    markFilterUsed: () => setFilterUsed(true),
    toggle,
    applyTemplate,
    handleSaveDefaultTemplate,
    handleDeleteTemplate: (id: string) =>
      void squadTemplates
        .removeTemplate(id)
        .then(() => appliedTemplateId === id && setAppliedTemplateId(null))
        .catch((err: unknown) => toast.error(botErrorText(err))),
    save
  }
}
