import { stat } from 'node:fs/promises'
import type { Bot } from '../../shared/bot-types'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../shared/execution-host/execution-host'
import {
  isPathInsideOrEqual,
  normalizeRuntimePathForComparison
} from '../../shared/file-access/cross-platform-path'
import { isWslUncPath } from '../../shared/file-access/wsl-paths'
import { getRepoMainWorktreeId } from '../../shared/worktree/id'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { InvalidArgumentError } from '../runtime/rpc/core'
import { botHomeFolder, botsRootFolder, sameBotHostPath } from './bot-home'
import {
  botWorkspaceSelector,
  normalizeBotWorkingDirectory,
  type BotSessionTarget
} from './bot-session-target'

function pathDepthKey(targetPath: string): number {
  return normalizeRuntimePathForComparison(targetPath).length
}

export function findWorkspaceSelectorForWorkingDirectory(
  runtime: Pick<OrcaRuntimeService, 'listRepos' | 'requireStore'>,
  cwd: string,
  botsRoot: string = botsRootFolder()
): string | null {
  const repos = (runtime.listRepos?.() ?? [])
    .filter(
      (repo) =>
        !repo.orcadRetained &&
        repo.projectGroupId !== 'bots' &&
        getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID &&
        !isWslUncPath(repo.path) &&
        !isPathInsideOrEqual(botsRoot, repo.path) &&
        isPathInsideOrEqual(repo.path, cwd)
    )
    .sort((a, b) => pathDepthKey(b.path) - pathDepthKey(a.path))

  const store = runtime.requireStore?.()
  const bestRepo = repos[0]
  if (bestRepo) {
    return `id:worktree:${getRepoMainWorktreeId(bestRepo)}`
  }

  const folders = (store?.getFolderWorkspaces?.() ?? [])
    .filter(
      (folder) =>
        !folder.isArchived &&
        !folder.connectionId &&
        folder.projectGroupId !== 'bots' &&
        getRepoExecutionHostId(folder) === LOCAL_EXECUTION_HOST_ID &&
        !isWslUncPath(folder.folderPath) &&
        !isPathInsideOrEqual(botsRoot, folder.folderPath) &&
        isPathInsideOrEqual(folder.folderPath, cwd)
    )
    .sort((a, b) => pathDepthKey(b.folderPath) - pathDepthKey(a.folderPath))

  const bestFolder = folders[0]
  return bestFolder ? `id:folder:${bestFolder.id}` : null
}

async function ensureWorkspaceSelectorForDirectory(
  runtime: OrcaRuntimeService,
  cwd: string,
  botsRoot: string = botsRootFolder()
): Promise<string | null> {
  const existing = findWorkspaceSelectorForWorkingDirectory(runtime, cwd, botsRoot)
  if (existing) {
    return existing
  }
  if (typeof runtime.addRepo !== 'function') {
    return null
  }
  try {
    const added = await runtime.addRepo(cwd, 'git')
    return (
      findWorkspaceSelectorForWorkingDirectory(runtime, cwd, botsRoot) ??
      `id:worktree:${getRepoMainWorktreeId(added)}`
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!message.includes('Not a valid git repository')) {
      throw error
    }
    const addedFolder = await runtime.addRepo(cwd, 'folder')
    return (
      findWorkspaceSelectorForWorkingDirectory(runtime, cwd, botsRoot) ??
      `id:worktree:${getRepoMainWorktreeId(addedFolder)}`
    )
  }
}

/** Validates a user-picked working folder for a single bot and registers its workspace if needed.
 *  Returns `null` when the user picked the bot's own Bot Home root (equivalent to default). */
export async function prepareBotWorkingDirectory(
  runtime: OrcaRuntimeService,
  rawWorkingDirectory: string,
  existingBot?: Pick<Bot, 'id' | 'folder' | 'folderWorkspaceId'>
): Promise<string | null> {
  let cwd: string
  try {
    cwd = normalizeBotWorkingDirectory(rawWorkingDirectory)
  } catch {
    throw new InvalidArgumentError('Choose a valid local folder path.')
  }
  if (isWslUncPath(cwd)) {
    throw new InvalidArgumentError(
      'WSL network paths cannot be used as a local bot working folder.'
    )
  }
  const info = await stat(cwd).catch(() => null)
  if (!info?.isDirectory()) {
    throw new InvalidArgumentError('That folder does not exist on this computer.')
  }
  const botsRoot = botsRootFolder()
  if (existingBot) {
    const ownHome = botHomeFolder(existingBot, botsRoot)
    if (sameBotHostPath(cwd, ownHome, cwd)) {
      return null
    }
    if (isPathInsideOrEqual(botsRoot, cwd) && !isPathInsideOrEqual(ownHome, cwd)) {
      throw new InvalidArgumentError('Choose a working folder outside managed Bot Homes.')
    }
    if (isPathInsideOrEqual(ownHome, cwd)) {
      return cwd
    }
  } else if (isPathInsideOrEqual(botsRoot, cwd)) {
    throw new InvalidArgumentError('Choose a working folder outside managed Bot Homes.')
  }
  await ensureWorkspaceSelectorForDirectory(runtime, cwd, botsRoot)
  return cwd
}

/** Resolves a bot's saved `workingDirectory` into a `BotSessionTarget`, or `undefined` when unset. */
export async function resolveConfiguredBotSessionTarget(
  runtime: OrcaRuntimeService,
  bot: Pick<Bot, 'id' | 'folder' | 'folderWorkspaceId' | 'workingDirectory'>
): Promise<BotSessionTarget | undefined> {
  if (!bot.workingDirectory) {
    return undefined
  }
  const cwd = normalizeBotWorkingDirectory(bot.workingDirectory)
  const botsRoot = botsRootFolder()
  const ownHome = botHomeFolder(bot, botsRoot)
  if (sameBotHostPath(cwd, ownHome, cwd)) {
    return undefined
  }
  if (isPathInsideOrEqual(ownHome, cwd)) {
    return { worktree: botWorkspaceSelector(bot), workingDirectory: cwd }
  }
  const selector = await ensureWorkspaceSelectorForDirectory(runtime, cwd, botsRoot)
  if (!selector) {
    return undefined
  }
  return { worktree: selector, workingDirectory: cwd }
}
