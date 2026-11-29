import {
  activateAndRevealFolderWorkspace,
  activateAndRevealWorktree
} from '@/lib/workspace/activation/worktree-activation'
import {
  normalizeBotGroupProjectWorkspaceKey,
  type BotGroup
} from '../../../../shared/bots/bot-group'
import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  folderWorkspaceKey,
  parseWorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'
import {
  isBotGroupEligibleExecutionHost,
  isEligibleBotGroupRepo,
  type BotGroupProjectSummary
} from './bot-group-project-targets'

export function openBotGroupBoundProject(
  summary: BotGroupProjectSummary,
  hostId: ExecutionHostId
): void {
  if (summary.folderWorkspaceId) {
    activateAndRevealFolderWorkspace(summary.folderWorkspaceId, {
      executionHostId: hostId,
      showWorkspaceList: true
    })
    return
  }
  if (summary.worktreeId) {
    activateAndRevealWorktree(summary.worktreeId, {
      executionHostId: hostId,
      showWorkspaceList: true
    })
  }
}

export function botGroupMatchesRepo(group: BotGroup, repo: Repo): boolean {
  const repoHostId = getRepoExecutionHostId(repo)
  if (!group.projectConfig || !isEligibleBotGroupRepo(repo) || repoHostId !== group.hostId) {
    return false
  }
  if (group.projectConfig.repoId && group.projectConfig.repoId === repo.id) {
    return true
  }
  const scope = parseWorkspaceKey(
    normalizeBotGroupProjectWorkspaceKey(group.projectConfig.targetWorkspaceId)
  )
  return scope?.type === 'worktree' && getRepoIdFromWorktreeId(scope.worktreeId) === repo.id
}

export function botGroupMatchesFolderWorkspace(group: BotGroup, folder: FolderWorkspace): boolean {
  const folderHostId = getRepoExecutionHostId(folder)
  if (
    !group.projectConfig ||
    folder.connectionId ||
    !isBotGroupEligibleExecutionHost(folderHostId)
  ) {
    return false
  }
  if (folderHostId !== group.hostId) {
    return false
  }
  const key = normalizeBotGroupProjectWorkspaceKey(group.projectConfig.targetWorkspaceId)
  return key === folderWorkspaceKey(folder.id)
}

export function isBotGroupProjectMountedInSidebar(
  repos: readonly Repo[],
  folderWorkspaces: readonly FolderWorkspace[],
  group: BotGroup
): boolean {
  if (!group.projectConfig) {
    return false
  }
  return (
    repos.some((repo) => !repo.hiddenAt && botGroupMatchesRepo(group, repo)) ||
    folderWorkspaces.some(
      (folder) => !folder.isArchived && botGroupMatchesFolderWorkspace(group, folder)
    )
  )
}
