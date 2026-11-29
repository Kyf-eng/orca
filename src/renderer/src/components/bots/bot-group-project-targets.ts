import { useMemo } from 'react'
import { useAppStore } from '@/store'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { resolveWorkspaceDirectory } from '@/lib/workspace/paths/workspace-directory'
import type { AppState } from '@/store/types'
import type { Bot } from '../../../../shared/bot-types'
import {
  normalizeBotGroupProjectWorkspaceKey,
  type BotGroup,
  type BotGroupIsolationMode,
  type BotGroupProjectConfig
} from '../../../../shared/bots/bot-group'
import { isHome } from '../../../../shared/bots/bot-homes'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import { isWslUncPath } from '../../../../shared/file-access/wsl-paths'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  folderWorkspaceKey,
  parseWorkspaceKey,
  worktreeWorkspaceKey,
  type WorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import {
  getRepoIdFromWorktreeId,
  getRepoMainWorktreeId,
  getWorktreePathBasenameFromId
} from '../../../../shared/worktree/id'
import type { Worktree } from '../../../../shared/worktree/types'

export type BotGroupProjectCandidate = {
  workspaceKey: WorkspaceKey
  name: string
  path: string
  kind: 'git-repo' | 'folder-repo' | 'plain-folder' | 'unresolved'
  hostId: ExecutionHostId
  repoId?: string
  baseBranch?: string
  folderWorkspaceId?: string
}

export type BotGroupProjectSummary = {
  workspaceKey: WorkspaceKey
  name: string
  kind: 'git' | 'folder'
  isolationMode: BotGroupIsolationMode
  baseBranch?: string
  repoId?: string
  worktreeId?: string
  folderWorkspaceId?: string
  directoryPath?: string
}

function isManagedBotsPath(folderPath: string): boolean {
  const normalized = normalizeRuntimePathForComparison(folderPath)
  return normalized.includes('/.orca/bots/') || normalized.endsWith('/.orca/bots')
}

export function isBotGroupEligibleExecutionHost(hostId: ExecutionHostId): boolean {
  return hostId === LOCAL_EXECUTION_HOST_ID
}

export function isEligibleBotGroupRepo(repo: Repo): boolean {
  if (
    repo.connectionId ||
    repo.orcadRetained ||
    repo.projectGroupId === 'bots' ||
    !isBotGroupEligibleExecutionHost(getRepoExecutionHostId(repo)) ||
    isWslUncPath(repo.path) ||
    isManagedBotsPath(repo.path)
  ) {
    return false
  }
  return true
}

export function isEligibleUserFolderWorkspace(
  folder: FolderWorkspace,
  bots: readonly Pick<Bot, 'folderWorkspaceId' | 'hostId'>[],
  groups: readonly Pick<BotGroup, 'folderWorkspaceId' | 'hostId'>[]
): boolean {
  if (
    folder.isArchived ||
    folder.connectionId ||
    !isBotGroupEligibleExecutionHost(getRepoExecutionHostId(folder)) ||
    folder.projectGroupId === 'bots' ||
    isWslUncPath(folder.folderPath) ||
    isManagedBotsPath(folder.folderPath)
  ) {
    return false
  }
  return !isHome(folder, [...bots, ...groups])
}

function primaryWorktreeForRepo(
  repo: Repo,
  worktreesByRepo: Record<string, Worktree[]>
): { worktreeId: string; baseBranch?: string } {
  const worktrees = worktreesByRepo[repo.id] ?? []
  const main = worktrees.find((wt) => wt.isMainWorktree && !wt.isArchived) ?? worktrees[0]
  const rawBranch =
    repo.worktreeBaseRef?.replace(/^refs\/heads\//, '') ||
    main?.branch?.replace(/^refs\/heads\//, '')
  return {
    worktreeId: main?.id ?? getRepoMainWorktreeId(repo),
    ...(rawBranch?.trim() ? { baseBranch: rawBranch.trim() } : {})
  }
}

export function buildBotGroupProjectCandidates(args: {
  repos: readonly Repo[]
  worktreesByRepo: Record<string, Worktree[]>
  folderWorkspaces: readonly FolderWorkspace[]
  hostId: ExecutionHostId
  bots: readonly Pick<Bot, 'folderWorkspaceId' | 'hostId'>[]
  groups: readonly Pick<BotGroup, 'folderWorkspaceId' | 'hostId'>[]
  currentConfig?: BotGroupProjectConfig
}): BotGroupProjectCandidate[] {
  const candidates: BotGroupProjectCandidate[] = []
  const repoPathKeys = new Set<string>()
  const seenKeys = new Set<string>()

  for (const repo of args.repos) {
    const repoHostId = getRepoExecutionHostId(repo)
    if (!isEligibleBotGroupRepo(repo) || repoHostId !== args.hostId) {
      continue
    }
    const { worktreeId, baseBranch } = primaryWorktreeForRepo(repo, args.worktreesByRepo)
    const workspaceKey = worktreeWorkspaceKey(worktreeId)
    if (seenKeys.has(workspaceKey)) {
      continue
    }
    seenKeys.add(workspaceKey)
    repoPathKeys.add(normalizeRuntimePathForComparison(repo.path))
    candidates.push({
      workspaceKey,
      name: repo.displayName,
      path: repo.path,
      kind: isFolderRepo(repo) ? 'folder-repo' : 'git-repo',
      hostId: args.hostId,
      repoId: repo.id,
      ...(baseBranch ? { baseBranch } : {})
    })
  }

  for (const folder of args.folderWorkspaces) {
    if (getRepoExecutionHostId(folder) !== args.hostId) {
      continue
    }
    if (!isEligibleUserFolderWorkspace(folder, args.bots, args.groups)) {
      continue
    }
    if (repoPathKeys.has(normalizeRuntimePathForComparison(folder.folderPath))) {
      continue
    }
    const workspaceKey = folderWorkspaceKey(folder.id)
    if (seenKeys.has(workspaceKey)) {
      continue
    }
    seenKeys.add(workspaceKey)
    candidates.push({
      workspaceKey,
      name: folder.name,
      path: folder.folderPath,
      kind: 'plain-folder',
      hostId: args.hostId,
      folderWorkspaceId: folder.id
    })
  }

  if (args.currentConfig) {
    const currentKey = normalizeBotGroupProjectWorkspaceKey(args.currentConfig.targetWorkspaceId)
    if (!seenKeys.has(currentKey)) {
      const scope = parseWorkspaceKey(currentKey)
      const fallbackName =
        (scope?.type === 'worktree' ? getWorktreePathBasenameFromId(scope.worktreeId) : null) ??
        args.currentConfig.repoId ??
        currentKey
      candidates.push({
        workspaceKey: currentKey,
        name: fallbackName,
        path: '',
        kind: 'unresolved',
        hostId: args.hostId,
        repoId: args.currentConfig.repoId,
        baseBranch: args.currentConfig.baseBranch,
        ...(scope?.type === 'folder' ? { folderWorkspaceId: scope.folderWorkspaceId } : {})
      })
    }
  }

  return candidates
}

export function useBotGroupProjectCandidates(
  hostId: ExecutionHostId,
  bots: readonly Bot[],
  groups: readonly BotGroup[],
  currentConfig?: BotGroupProjectConfig
): BotGroupProjectCandidate[] {
  const repos = useAppStore((s) => s.repos)
  const worktreesByRepo = useAppStore(selectWorktreesByRepo)
  const folderWorkspaces = useAppStore(selectFolderWorkspaces)
  return useMemo(
    () =>
      buildBotGroupProjectCandidates({
        repos,
        worktreesByRepo,
        folderWorkspaces,
        hostId,
        bots,
        groups,
        currentConfig
      }),
    [repos, worktreesByRepo, folderWorkspaces, hostId, bots, groups, currentConfig]
  )
}

export function resolveBotGroupProjectSummary(
  state: AppState,
  group: { hostId?: ExecutionHostId; projectConfig?: BotGroupProjectConfig } | undefined
): BotGroupProjectSummary | null {
  const config = group?.projectConfig
  if (!group || !config) {
    return null
  }
  const hostId = group.hostId ?? LOCAL_EXECUTION_HOST_ID
  const workspaceKey = normalizeBotGroupProjectWorkspaceKey(config.targetWorkspaceId)
  const scope = parseWorkspaceKey(workspaceKey)
  if (!scope) {
    return null
  }
  if (scope.type === 'folder') {
    const folder = (selectFolderWorkspaces(state) ?? []).find(
      (entry) => entry.id === scope.folderWorkspaceId && getRepoExecutionHostId(entry) === hostId
    )
    return {
      workspaceKey,
      name: folder?.name ?? scope.folderWorkspaceId,
      kind: 'folder',
      isolationMode: config.isolationMode,
      folderWorkspaceId: scope.folderWorkspaceId,
      ...(folder?.folderPath ? { directoryPath: folder.folderPath } : {})
    }
  }

  const repoId = config.repoId ?? getRepoIdFromWorktreeId(scope.worktreeId)
  const repo = state.repos.find(
    (entry) => entry.id === repoId && getRepoExecutionHostId(entry) === hostId
  )
  const worktrees = selectWorktreesByRepo(state)[repoId] ?? []
  const worktree =
    worktrees.find((wt) => wt.id === scope.worktreeId) ??
    worktrees.find((wt) => wt.isMainWorktree && !wt.isArchived) ??
    worktrees[0]
  const directoryPath =
    worktree?.path ??
    repo?.path ??
    resolveWorkspaceDirectory(state, workspaceKey, hostId) ??
    undefined
  const name =
    repo?.displayName ??
    worktree?.displayName ??
    getWorktreePathBasenameFromId(scope.worktreeId) ??
    repoId
  return {
    workspaceKey,
    name,
    kind: repo && isFolderRepo(repo) ? 'folder' : 'git',
    isolationMode: config.isolationMode,
    ...(config.baseBranch ? { baseBranch: config.baseBranch } : {}),
    repoId,
    worktreeId: worktree?.id ?? scope.worktreeId,
    ...(directoryPath ? { directoryPath } : {})
  }
}
