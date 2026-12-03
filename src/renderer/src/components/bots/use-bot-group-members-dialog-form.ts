import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { botRefKey } from '@/lib/bot-hosts'
import {
  normalizeBotGroupProjectWorkspaceKey,
  resolveBotGroupMergePolicy,
  type BotGroup,
  type BotGroupMergePolicy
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
  openCreatedBotGroup,
  persistDefaultSquadTemplate,
  submitBotGroupMembersDialog,
  suggestGroupName
} from './bot-group-members-dialog-save'
import { deriveBotGroupProjectFormFlags } from './bot-group-project-binding-submit'
import {
  useBotGroupLocalFolderBrowse,
  useBotGroupMemberSelectionState
} from './bot-group-local-folder-pick'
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
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const purposes = useBotPurposes()

  const squadTemplates = useBotGroupSquadTemplates(group?.hostId ?? LOCAL_EXECUTION_HOST_ID)
  const selection = useBotGroupMemberSelectionState({
    group,
    savedKeys,
    allBots,
    defaultTemplate: squadTemplates.defaultTemplate,
    noMatchingBotsText: t(
      'bots.groups.templates.noMatchingBots',
      'None of this template’s bots exist here.'
    ),
    resolveHostId: (selectedKeys): ExecutionHostId =>
      group?.hostId ??
      allBots.find((b) => selectedKeys.includes(botRefKey(b)))?.hostId ??
      LOCAL_EXECUTION_HOST_ID
  })
  const {
    activeHostId,
    effectiveSelected,
    effectiveRoles,
    effectiveReplyMode,
    effectiveTemplateId
  } = selection

  const projectCandidates = useBotGroupProjectCandidates(
    activeHostId,
    listedBots,
    listedGroups,
    group?.projectConfig
  )
  const selectedProject =
    projectCandidates.find((entry) => entry.workspaceKey === selectedProjectKey) ?? null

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

  const selectProjectKey = (next: WorkspaceKey | null, fallbackName?: string) => {
    setSelectedProjectKey(next)
    setGitInitError(null)
    if (!group && !userEditedName) {
      const proj = next ? projectCandidates.find((entry) => entry.workspaceKey === next) : null
      const candidateName = proj?.name ?? fallbackName ?? ''
      setName(candidateName ? candidateName.slice(0, BOT_GROUP_NAME_MAX_LENGTH) : '')
    }
  }

  const { browsingFolder, browseLocalFolder } = useBotGroupLocalFolderBrowse({
    candidates: projectCandidates,
    saving,
    onPicked: selectProjectKey
  })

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
      selection.setAppliedTemplateId(id)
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
    canBrowseLocalFolder:
      activeHostId === LOCAL_EXECUTION_HOST_ID && Boolean(window.api?.repos?.pickFolder),
    browsingFolder,
    ...roster,
    effectiveSelected,
    effectiveRoles,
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
    popped: selection.popped,
    purposes,
    saving,
    error,
    suggestion,
    unchanged,
    setName: (next: string) => (setUserEditedName(true), setName(next)),
    selectProjectKey: (next: WorkspaceKey | null) => selectProjectKey(next),
    browseLocalFolder,
    setMemberRole: selection.setMemberRole,
    setMergePolicy,
    setVerifyCommand,
    setNonGitChoice: (next: NonGitPlainFolderChoice) => (
      setNonGitChoice(next),
      setGitInitError(null)
    ),
    setQuery,
    markFilterUsed: () => setFilterUsed(true),
    toggle: selection.toggle,
    applyTemplate: selection.applyTemplate,
    handleSaveDefaultTemplate,
    handleDeleteTemplate: (id: string) =>
      void squadTemplates
        .removeTemplate(id)
        .then(() => selection.appliedTemplateId === id && selection.setAppliedTemplateId(null))
        .catch((err: unknown) => toast.error(botErrorText(err))),
    save
  }
}
