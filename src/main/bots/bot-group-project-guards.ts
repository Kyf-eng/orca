import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../shared/execution-host/execution-host'
import { relativePathInsideRoot } from '../../shared/file-access/cross-platform-path'
import { parseWslUncPath } from '../../shared/file-access/wsl-paths'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../shared/repository/repo-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolveLocalProjectRuntimeForRepo } from '../workspaces/execution-host/local-project-runtime-resolution'
import { isBotGroupHomeFolderWorkspace } from './bot-group-runtime'
import { botsRootFolder, isBotsProjectGroup } from './bot-home'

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
    Boolean(folder.connectionId) ||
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
  if (Boolean(repo.connectionId) || getRepoExecutionHostId(repo) !== LOCAL_EXECUTION_HOST_ID) {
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
    for (const row of existingDb.db.prepare('SELECT record FROM bot_groups').all()) {
      try {
        const parsed: unknown = JSON.parse(String(row.record))
        if (
          typeof parsed === 'object' &&
          parsed !== null &&
          'folderWorkspaceId' in parsed &&
          typeof parsed.folderWorkspaceId === 'string'
        ) {
          managedWorkspaceIds.add(parsed.folderWorkspaceId)
        }
      } catch {
        // Ignore unreadable legacy rows here.
      }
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
