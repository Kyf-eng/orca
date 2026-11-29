import { realpath, stat } from 'node:fs/promises'
import { runProcess } from '@orca/process-host'
import type { BotGroupInitProjectGitResult } from '../../shared/bots/bot-group'
import {
  folderIdOfSelector,
  worktreeWorkspaceKey
} from '../../shared/workspace/identity/workspace-scope'
import { getRepoMainWorktreeId } from '../../shared/worktree/id'
import { nonInteractiveGitEnv } from '../git/command-runner/git-environment/git-process-env'
import { resolveSelectedLocalCommand } from '../ipc/command-path/command-path-resolver'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runtimePathsEqual } from '../runtime/workspaces/catalog/runtime-worktree-path-identity'
import { normalizeBotWorkingDirectory } from './bot-chat-session'
import {
  assertLocalProjectFolderWorkspace,
  assertNotManagedBotHomeTarget
} from './bot-group-project-target'

const GIT_INIT_TIMEOUT_MS = 30_000
const GIT_INIT_MAX_OUTPUT_BYTES = 256 * 1024

async function runProjectGit(cwd: string, args: string[]) {
  const env: NodeJS.ProcessEnv = {
    ...nonInteractiveGitEnv(process.env),
    GIT_TERMINAL_PROMPT: '0'
  }
  try {
    const result = await runProcess({
      program: resolveSelectedLocalCommand('git', { env, cwd }),
      args,
      cwd,
      env,
      timeoutMs: GIT_INIT_TIMEOUT_MS,
      maxOutputBytes: GIT_INIT_MAX_OUTPUT_BYTES
    })
    if (result.code === 127 && /not found|not recognized/i.test(result.stderr)) {
      throw new Error(
        'Git is not installed or could not be found in PATH. Install Git or continue without Git.'
      )
    }
    return result
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
    const message = error instanceof Error ? error.message : String(error)
    if (code === 'ENOENT' || /\bENOENT\b/i.test(message)) {
      throw new Error(
        'Git is not installed or could not be found in PATH. Install Git or continue without Git.'
      )
    }
    throw error
  }
}

export async function initBotGroupProjectGit(
  runtime: OrcaRuntimeService,
  folderWorkspaceIdInput: string
): Promise<BotGroupInitProjectGitResult> {
  const raw = folderWorkspaceIdInput.trim()
  const folderId = folderIdOfSelector(raw) ?? raw
  if (!folderId) {
    throw new Error('Folder workspace id is required.')
  }

  const store = runtime.requireStore()
  const folder = (store.getFolderWorkspaces?.() ?? []).find((entry) => entry.id === folderId)
  if (!folder) {
    throw new Error(`Folder workspace not found: ${folderId}`)
  }

  assertLocalProjectFolderWorkspace(folder)
  const cwd = normalizeBotWorkingDirectory(folder.folderPath)
  assertNotManagedBotHomeTarget(runtime, {
    folderWorkspaceId: folder.id,
    projectGroupId: folder.projectGroupId,
    rootPath: cwd
  })

  const directoryStat = await stat(cwd).catch(() => null)
  if (!directoryStat?.isDirectory()) {
    throw new Error(`Project folder does not exist: ${cwd}`)
  }

  const topLevel = await runProjectGit(cwd, ['rev-parse', '--show-toplevel'])
  let isOwnRepoRoot = false
  if (topLevel.code === 0 && topLevel.stdout.trim()) {
    const [resolvedTop, resolvedCwd] = await Promise.all([
      realpath(topLevel.stdout.trim()).catch(() => topLevel.stdout.trim()),
      realpath(cwd).catch(() => cwd)
    ])
    isOwnRepoRoot = runtimePathsEqual(resolvedTop, resolvedCwd)
  }

  if (!isOwnRepoRoot) {
    const initResult = await runProjectGit(cwd, ['init'])
    if (initResult.code !== 0) {
      const detail = (initResult.stderr || initResult.stdout).trim()
      throw new Error(`Failed to initialize Git repository${detail ? `: ${detail}` : '.'}`)
    }
  }

  const headResult = await runProjectGit(cwd, ['rev-parse', '--verify', 'HEAD'])
  if (headResult.code !== 0) {
    const commitResult = await runProjectGit(cwd, [
      'commit',
      '--allow-empty',
      '-m',
      'Initial commit'
    ])
    if (commitResult.code !== 0) {
      const detail = `${commitResult.stderr}\n${commitResult.stdout}`.trim()
      if (
        /Author identity unknown|Please tell me who you are|user\.name|user\.email|unable to auto-detect email/i.test(
          detail
        )
      ) {
        throw new Error(
          'Git user.name and user.email are not configured. Set `git config --global user.name` and `git config --global user.email`, or continue without Git.'
        )
      }
      throw new Error(`Failed to create initial Git commit${detail ? `: ${detail}` : '.'}`)
    }
  }

  const branchResult = await runProjectGit(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  const detectedBranch = branchResult.code === 0 ? branchResult.stdout.trim() : ''

  const repo = await runtime.addRepo(cwd, 'git', undefined, folder.name)
  let mainWorktreeId = getRepoMainWorktreeId(repo)
  try {
    const resolved = await runtime.resolveRuntimeFileTarget(`id:worktree:${mainWorktreeId}`)
    mainWorktreeId = resolved.worktree.id
  } catch {
    // Keep canonical repoId::path worktree id when full worktree scan is unavailable.
  }

  const baseBranch =
    detectedBranch ||
    repo.worktreeBaseRef
      ?.replace(/^refs\/heads\//, '')
      .replace(/^origin\//, '')
      .trim() ||
    'main'

  return {
    targetWorkspaceId: worktreeWorkspaceKey(mainWorktreeId),
    repoId: repo.id,
    baseBranch,
    isolationMode: 'role-worktree'
  }
}
