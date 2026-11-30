import {
  getRepoExecutionHostId,
  getRepoRoutingConnectionId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../shared/execution-host/execution-host'
import { relativePathInsideRoot } from '../../shared/file-access/cross-platform-path'
import { parseWslUncPath } from '../../shared/file-access/wsl-paths'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../shared/repository/repo-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolveLocalProjectRuntimeForRepo } from '../workspaces/execution-host/local-project-runtime-resolution'
import { BotGroupStore } from './bot-group-store'
import { botsRootFolder, isBotsProjectGroup } from './bot-home'

export function isBotGroupHomeFolderWorkspace(
  runtime: Partial<Pick<OrcaRuntimeService, 'getExistingOrchestrationDb'>>,
  folderWorkspaceId: string
): boolean {
  const orchestration = runtime.getExistingOrchestrationDb?.()
  if (!orchestration) {
    return false
  }
  return new BotGroupStore(orchestration.db)
    .list()
    .some((group) => group.folderWorkspaceId === folderWorkspaceId)
}

export function assertNotBotGroupHomeFolderWorkspace(
  runtime: Partial<Pick<OrcaRuntimeService, 'getExistingOrchestrationDb'>>,
  folderWorkspaceId: string
): void {
  if (isBotGroupHomeFolderWorkspace(runtime, folderWorkspaceId)) {
    throw new Error(
      'Cannot delete a bot group home folder workspace directly. Delete the bot group instead.'
    )
  }
}

const NON_LOCAL_PROJECT_ERROR =
  'Bot group projects must be local workspaces on this computer (SSH and WSL workspaces are not supported).'

function safeBotsRoot(): string | null {
  try {
    return botsRootFolder()
  } catch {
    return null
  }
}

function isPathInsideManagedHome(rootPath: string, candidateHome: string): boolean {
  try {
    return relativePathInsideRoot(candidateHome, rootPath) !== null
  } catch {
    return false
  }
}

export function assertLocalProjectFolderWorkspace(
  folder: Pick<FolderWorkspace, 'connectionId' | 'executionHostId' | 'folderPath'>
): void {
  if (
    Boolean(getRepoRoutingConnectionId(folder)) ||
    getRepoExecutionHostId(folder) !== LOCAL_EXECUTION_HOST_ID ||
    parseWslUncPath(folder.folderPath) !== null
  ) {
    throw new Error(NON_LOCAL_PROJECT_ERROR)
  }
}

export function assertLocalProjectRepoAndWorktree(
  runtime: OrcaRuntimeService,
  input: {
    rootPath: string
    repo?: Repo
    executionHostId?: ExecutionHostId | null
    worktreeHostId?: ExecutionHostId | null
  }
): void {
  if (
    (input.executionHostId && input.executionHostId !== LOCAL_EXECUTION_HOST_ID) ||
    (input.worktreeHostId && input.worktreeHostId !== LOCAL_EXECUTION_HOST_ID) ||
    parseWslUncPath(input.rootPath) !== null
  ) {
    throw new Error(NON_LOCAL_PROJECT_ERROR)
  }
  const { repo } = input
  if (!repo) {
    return
  }
  if (
    Boolean(getRepoRoutingConnectionId(repo)) ||
    getRepoExecutionHostId(repo) !== LOCAL_EXECUTION_HOST_ID
  ) {
    throw new Error(NON_LOCAL_PROJECT_ERROR)
  }
  const store = runtime.requireStore()
  if (typeof store.getProjects === 'function') {
    const projectRuntime = resolveLocalProjectRuntimeForRepo(store, repo)
    if (
      projectRuntime?.status === 'repair-required' ||
      (projectRuntime?.status === 'resolved' && projectRuntime.runtime.kind === 'wsl')
    ) {
      throw new Error(NON_LOCAL_PROJECT_ERROR)
    }
  }
}

export function assertNotManagedBotHomeTarget(
  runtime: OrcaRuntimeService,
  target: {
    folderWorkspaceId?: string
    projectGroupId?: string
    rootPath: string
  }
): void {
  const store = runtime.requireStore()
  const { folderWorkspaceId, projectGroupId, rootPath } = target
  const bots = runtime.bots.list()

  if (folderWorkspaceId) {
    if (
      bots.some((bot) => bot.folderWorkspaceId === folderWorkspaceId) ||
      isBotGroupHomeFolderWorkspace(runtime, folderWorkspaceId)
    ) {
      throw new Error('Cannot bind a managed Bot Home or Bot Group Home folder as a project.')
    }
  }

  if (projectGroupId) {
    const projectGroup = store.getProjectGroups?.().find((group) => group.id === projectGroupId)
    if (projectGroup && isBotsProjectGroup(projectGroup)) {
      throw new Error('Cannot bind a managed Bot Home or Bot Group Home folder as a project.')
    }
  }

  const botsRoot = safeBotsRoot()
  if (botsRoot && isPathInsideManagedHome(rootPath, botsRoot)) {
    throw new Error('Cannot bind a managed Bot Home or Bot Group Home folder as a project.')
  }

  const managedWorkspaceIds = new Set<string>(bots.map((bot) => bot.folderWorkspaceId))
  const existingDb = runtime.getExistingOrchestrationDb?.()
  if (existingDb) {
    for (const group of new BotGroupStore(existingDb.db).list()) {
      managedWorkspaceIds.add(group.folderWorkspaceId)
    }
  }

  for (const folder of store.getFolderWorkspaces?.() ?? []) {
    if (
      managedWorkspaceIds.has(folder.id) &&
      isPathInsideManagedHome(rootPath, folder.folderPath)
    ) {
      throw new Error('Cannot bind a managed Bot Home or Bot Group Home folder as a project.')
    }
  }
}
