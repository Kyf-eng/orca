import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import type { BotGroupMember, BotGroupProjectConfig } from '../../shared/bots/bot-group'
import {
  getRepoExecutionHostId,
  getRepoRoutingConnectionId,
  LOCAL_EXECUTION_HOST_ID
} from '../../shared/execution-host/execution-host'
import { relativePathInsideRoot } from '../../shared/file-access/cross-platform-path'
import { isFolderRepo } from '../../shared/repository/repo-kind'
import type { Repo } from '../../shared/repository/repo-types'
import { parseWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { getRepoIdFromWorktreeId, splitWorktreeIdForFilesystem } from '../../shared/worktree/id'
import {
  computeWorktreePathAsync,
  getWorktreePathSettings,
  sanitizeWorktreeBranchName,
  sanitizeWorktreeName
} from '../ipc/worktrees/paths/worktree-logic'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { prepareLocalWorktreeRootForRepo } from '../workspaces/creation/worktree-root-preparation'
import { normalizeBotWorkingDirectory } from './bot-chat-session'
import { runBotGroupGit } from './bot-group-git-exec'

export function resolveConfiguredBaseBranch(
  projectConfig: Pick<BotGroupProjectConfig, 'baseBranch'> | null | undefined,
  repo?: Pick<Repo, 'worktreeBaseRef'> | null
): string {
  return (
    projectConfig?.baseBranch?.trim() ||
    repo?.worktreeBaseRef?.replace(/^refs\/heads\//, '').trim() ||
    'main'
  )
}

export async function resolveEffectiveRepoBaseBranch(
  repoPath: string,
  repo: Pick<Repo, 'worktreeBaseRef'> | null | undefined,
  projectConfig: Pick<BotGroupProjectConfig, 'baseBranch'> | null | undefined
): Promise<string> {
  const normalizedPath = normalizeBotWorkingDirectory(repoPath)
  const candidates = [
    projectConfig?.baseBranch?.trim(),
    repo?.worktreeBaseRef?.replace(/^refs\/heads\//, '').trim()
  ].filter((entry): entry is string => Boolean(entry))
  for (const candidate of candidates) {
    const verified = await runBotGroupGit(
      normalizedPath,
      ['rev-parse', '--verify', candidate],
      10_000
    )
    if (verified.ok) {
      return candidate
    }
  }
  const branchRes = await runBotGroupGit(
    normalizedPath,
    ['symbolic-ref', '--quiet', '--short', 'HEAD'],
    10_000
  )
  const currentBranch = branchRes.ok ? branchRes.stdout.trim() : ''
  return currentBranch || candidates[0] || 'main'
}

export function findLocalGitRepoForProjectConfig(
  runtime: OrcaRuntimeService,
  projectConfig: BotGroupProjectConfig | undefined
): Repo | null {
  if (!projectConfig || projectConfig.isolationMode !== 'role-worktree') {
    return null
  }
  const scope = parseWorkspaceKey(projectConfig.targetWorkspaceId)
  if (!scope || scope.type !== 'worktree') {
    return null
  }
  const store = runtime.requireStore()
  const repos = store.getRepos()
  const repoId = projectConfig.repoId ?? getRepoIdFromWorktreeId(scope.worktreeId)
  const repo = store.getRepo?.(repoId) ?? repos.find((entry) => entry.id === repoId)
  if (
    !repo ||
    isFolderRepo(repo) ||
    Boolean(getRepoRoutingConnectionId(repo)) ||
    getRepoExecutionHostId(repo) !== LOCAL_EXECUTION_HOST_ID
  ) {
    return null
  }
  return repo
}

export function resolveRoleWorktreeInfo(
  member: Pick<BotGroupMember, 'roleWorktreeWorkspaceId' | 'roleBranch'>
): { worktreeId: string; worktreePath: string; roleBranch?: string } | null {
  if (!member.roleWorktreeWorkspaceId) {
    return null
  }
  const scope = parseWorkspaceKey(member.roleWorktreeWorkspaceId)
  if (!scope || scope.type !== 'worktree') {
    return null
  }
  const parsed = splitWorktreeIdForFilesystem(scope.worktreeId)
  if (!parsed?.worktreePath) {
    return null
  }
  return {
    worktreeId: scope.worktreeId,
    worktreePath: parsed.worktreePath,
    ...(member.roleBranch ? { roleBranch: member.roleBranch } : {})
  }
}

export function buildCoderRoleNames(
  groupId: string,
  threadId: string | undefined,
  bot: Bot,
  siblingBots: readonly Bot[]
): { roleBranch: string; dirName: string } {
  const slugOf = (entry: Bot) =>
    sanitizeWorktreeBranchName(entry.folder || entry.name || entry.id).replace(/\//g, '-') ||
    sanitizeWorktreeName(entry.id)
  const rawSlug = slugOf(bot)
  const collides = siblingBots.some((other) => other.id !== bot.id && slugOf(other) === rawSlug)
  const botShort =
    bot.id
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 6)
      .toLowerCase() || 'bot'
  const botSlug = collides ? `${rawSlug}-${botShort}` : rawSlug
  const groupShort =
    groupId
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 8)
      .toLowerCase() || 'group'
  const threadSuffix = threadId
    ? `-${threadId
        .replace(/^bot-group-thread-/, '')
        .replace(/[^a-zA-Z0-9]/g, '')
        .slice(0, 6)
        .toLowerCase()}`
    : ''
  const roleBranch = sanitizeWorktreeBranchName(
    `orca/group-${groupShort}${threadSuffix}/${botSlug}`
  )
  const dirName = sanitizeWorktreeName(`orca-group-${groupShort}${threadSuffix}-${botSlug}`)
  return { roleBranch, dirName }
}

export async function resolveManagedRoleWorktreePath(
  runtime: OrcaRuntimeService,
  repo: Repo,
  dirName: string
): Promise<{
  worktreePath: string
  pathSettings: { workspaceDir: string; nestWorkspaces: boolean }
}> {
  const store = runtime.requireStore()
  const rawSettings: Partial<{ workspaceDir: string; nestWorkspaces: boolean }> | undefined =
    typeof store.getSettings === 'function' ? store.getSettings() : undefined
  const fallbackSettings = {
    workspaceDir: join(getProfileUserDataPath(), 'workspaces'),
    nestWorkspaces: true
  }
  if (rawSettings?.workspaceDir?.trim()) {
    const configured = getWorktreePathSettings(repo, {
      workspaceDir: rawSettings.workspaceDir,
      nestWorkspaces: rawSettings.nestWorkspaces ?? true
    })
    await prepareLocalWorktreeRootForRepo(
      { getSettings: () => configured, getProjects: store.getProjects?.bind(store) },
      repo
    )
    const candidate = await computeWorktreePathAsync(dirName, repo.path, configured)
    if (relativePathInsideRoot(repo.path, candidate) === null) {
      return { worktreePath: candidate, pathSettings: configured }
    }
  }
  const fallbackPath = await computeWorktreePathAsync(dirName, repo.path, fallbackSettings)
  await mkdir(dirname(fallbackPath), { recursive: true })
  return { worktreePath: fallbackPath, pathSettings: fallbackSettings }
}
