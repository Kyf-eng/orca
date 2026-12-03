import { botHostTarget, callBotRpc } from '@/lib/bot-hosts'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store'
import {
  resolveBotGroupMergePolicy,
  type BotGroup,
  type BotGroupInitProjectGitResult,
  type BotGroupMergePolicy,
  type BotGroupProjectBindingInput,
  type BotGroupProjectConfig
} from '../../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { botErrorText } from './bot-presentation'
import type { BotGroupProjectCandidate } from './bot-group-project-targets'
import type { NonGitPlainFolderChoice } from './BotGroupProjectPickerSection'

export const GIT_INIT_ABORTED = Symbol('git-init-aborted')

export function usesRoleWorktreesForSelection(args: {
  group: BotGroup | undefined
  selectedProject: BotGroupProjectCandidate | null
  needsNonGitPrompt: boolean
  nonGitChoice: NonGitPlainFolderChoice
}): boolean {
  const { group, selectedProject, needsNonGitPrompt, nonGitChoice } = args
  if (!selectedProject) {
    return false
  }
  return (
    selectedProject.kind === 'git-repo' ||
    (selectedProject.kind === 'unresolved' &&
      group?.projectConfig?.isolationMode === 'role-worktree') ||
    (needsNonGitPrompt && nonGitChoice === 'init-git')
  )
}

function hasMergeSettingsChanged(args: {
  group: BotGroup | undefined
  usesRoleWorktrees: boolean
  projectChanged: boolean
  mergePolicy: BotGroupMergePolicy
  verifyCommand: string
}): boolean {
  const config = args.group?.projectConfig
  if (!config || !args.usesRoleWorktrees || args.projectChanged) {
    return false
  }
  return (
    resolveBotGroupMergePolicy(config) !== args.mergePolicy ||
    (config.verifyCommand ?? '') !== args.verifyCommand.trim()
  )
}

export function deriveBotGroupProjectFormFlags(args: {
  group: BotGroup | undefined
  savedProjectKey: string | null
  selectedProjectKey: string | null
  selectedProject: BotGroupProjectCandidate | null
  nonGitChoice: NonGitPlainFolderChoice
  mergePolicy: BotGroupMergePolicy
  verifyCommand: string
  effectiveRoles: Readonly<Record<string, string>>
}) {
  const projectChanged = args.savedProjectKey !== args.selectedProjectKey
  const canInitNonGit =
    (args.selectedProject?.kind === 'plain-folder' &&
      Boolean(args.selectedProject.folderWorkspaceId)) ||
    (args.selectedProject?.kind === 'folder-repo' && Boolean(args.selectedProject.repoId))
  const needsNonGitPrompt = canInitNonGit && (!args.group || projectChanged)
  const usesRoleWorktrees = usesRoleWorktreesForSelection({
    group: args.group,
    selectedProject: args.selectedProject,
    needsNonGitPrompt,
    nonGitChoice: args.nonGitChoice
  })
  const hasReviewer = Object.values(args.effectiveRoles).includes('reviewer')
  const effectiveMergePolicy: BotGroupMergePolicy = hasReviewer
    ? args.mergePolicy
    : 'manual-confirm'
  const mergeSettingsChanged = hasMergeSettingsChanged({
    group: args.group,
    usesRoleWorktrees,
    projectChanged,
    mergePolicy: effectiveMergePolicy,
    verifyCommand: args.verifyCommand
  })
  return {
    projectChanged,
    needsNonGitPrompt,
    usesRoleWorktrees,
    mergeSettingsChanged,
    hasReviewer,
    effectiveMergePolicy
  }
}

export function buildInPlaceMergeSettingsConfig(
  existing: BotGroupProjectConfig,
  mergePolicy: BotGroupMergePolicy,
  verifyCommand: string
): BotGroupProjectBindingInput {
  const trimmedVerify = verifyCommand.trim()
  return {
    targetWorkspaceId: existing.targetWorkspaceId,
    ...(existing.repoId ? { repoId: existing.repoId } : {}),
    ...(existing.baseBranch ? { baseBranch: existing.baseBranch } : {}),
    isolationMode: existing.isolationMode,
    mergePolicy,
    verifyCommand: trimmedVerify ? trimmedVerify : null
  }
}

export async function resolveBotGroupProjectBindingInput(
  hostId: ExecutionHostId,
  project: BotGroupProjectCandidate,
  nonGitChoice: NonGitPlainFolderChoice | null,
  mergeSettings: { mergePolicy: BotGroupMergePolicy; verifyCommand: string },
  setInitializingGit: (busy: boolean) => void,
  setGitInitError: (err: string | null) => void
): Promise<BotGroupProjectBindingInput> {
  const trimmedVerify = mergeSettings.verifyCommand.trim()
  const roleWorktreeMergeFields = {
    mergePolicy: mergeSettings.mergePolicy,
    verifyCommand: trimmedVerify ? trimmedVerify : null
  }
  const initTargetId =
    project.folderWorkspaceId ?? (project.repoId ? `repo:${project.repoId}` : null)
  if (nonGitChoice === 'init-git' && initTargetId) {
    setInitializingGit(true)
    try {
      const initialized = await callBotRpc<BotGroupInitProjectGitResult>(
        { hostId },
        'bots.groups.initProjectGit',
        { folderWorkspaceId: initTargetId }
      )
      const runtimeEnvironmentId = runtimeTargetEnvironmentId(botHostTarget(hostId))
      const state = useAppStore.getState()
      await state.fetchRepos?.({ runtimeEnvironmentId }).catch(() => {})
      await state.fetchWorktrees?.(initialized.repoId, { executionHostId: hostId }).catch(() => {})
      await state.fetchFolderWorkspaces?.({ runtimeEnvironmentId }).catch(() => {})
      return {
        targetWorkspaceId: initialized.targetWorkspaceId,
        repoId: initialized.repoId,
        baseBranch: initialized.baseBranch,
        isolationMode: initialized.isolationMode,
        ...roleWorktreeMergeFields
      }
    } catch (err) {
      setGitInitError(botErrorText(err))
      throw GIT_INIT_ABORTED
    } finally {
      setInitializingGit(false)
    }
  }
  if (project.kind === 'plain-folder' || project.kind === 'folder-repo') {
    return {
      targetWorkspaceId: project.workspaceKey,
      ...(project.repoId ? { repoId: project.repoId } : {}),
      isolationMode: 'shared-serialized'
    }
  }
  return {
    targetWorkspaceId: project.workspaceKey,
    ...(project.repoId ? { repoId: project.repoId } : {}),
    ...(project.baseBranch ? { baseBranch: project.baseBranch } : {}),
    isolationMode: 'role-worktree',
    ...roleWorktreeMergeFields
  }
}
