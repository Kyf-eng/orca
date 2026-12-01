import { stat } from 'node:fs/promises'
import { runProcess } from '@orca/process-host'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { windowsLongPathGitArgs } from '../../shared/git/compatibility/windows-long-path-git-args'
import { nonInteractiveGitEnv } from '../git/command-runner/git-environment/git-process-env'

const DEFAULT_GIT_TIMEOUT_MS = 30_000
const DEFAULT_GIT_MAX_OUTPUT_BYTES = 256 * 1024

const repoGitLocks = new Map<string, Promise<void>>()

export type BotGroupGitResult = {
  ok: boolean
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  missingGit?: boolean
}

export async function withRepoGitLock<T>(repoKey: string, work: () => Promise<T>): Promise<T> {
  return runKeyedSerializedOperation(repoGitLocks, repoKey, work)
}

export async function runBotGroupGit(
  cwd: string,
  args: readonly string[],
  timeoutMs = DEFAULT_GIT_TIMEOUT_MS
): Promise<BotGroupGitResult> {
  const env: NodeJS.ProcessEnv = {
    ...nonInteractiveGitEnv(process.env),
    GIT_TERMINAL_PROMPT: '0'
  }
  try {
    const result = await runProcess({
      program: 'git',
      args: ['-c', 'core.quotepath=false', ...windowsLongPathGitArgs(cwd), ...args],
      cwd,
      env,
      timeoutMs,
      maxOutputBytes: DEFAULT_GIT_MAX_OUTPUT_BYTES
    })
    if (result.code === 127 && /not found|not recognized/i.test(result.stderr)) {
      return {
        ok: false,
        code: result.code,
        stdout: '',
        stderr: result.stderr,
        timedOut: result.timedOut,
        missingGit: true
      }
    }
    return {
      ok: result.code === 0 && !result.timedOut,
      code: result.code,
      stdout: result.stdout,
      stderr: result.stderr,
      timedOut: result.timedOut
    }
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      code: null,
      stdout: '',
      stderr: message,
      timedOut: false,
      ...(code === 'ENOENT' || /\bENOENT\b/i.test(message) ? { missingGit: true } : {})
    }
  }
}

export async function hasValidGitHead(cwd: string): Promise<boolean> {
  const dir = await stat(cwd).catch(() => null)
  if (!dir?.isDirectory()) {
    return false
  }
  const head = await runBotGroupGit(cwd, ['rev-parse', '--verify', 'HEAD'], 10_000)
  return head.ok && head.stdout.trim().length > 0
}

export async function listGitWorktreePaths(repoPath: string): Promise<string[]> {
  const res = await runBotGroupGit(repoPath, ['worktree', 'list', '--porcelain'], 15_000)
  if (!res.ok) {
    return []
  }
  return res.stdout
    .split(/\r?\n/)
    .flatMap((line) =>
      line.startsWith('worktree ') ? [line.slice('worktree '.length).trim()] : []
    )
    .filter(Boolean)
}

export type WorktreeDivergenceSnapshot = {
  exists: boolean
  headSha?: string
  baseSha?: string
  aheadCount: number
  behindCount: number
  dirtyFileCount: number
  changedFilesCount?: number
  diffStatSummary?: string
  diffStatFull?: string
  commitSummaries: string[]
}

export async function inspectWorktreeDivergence(args: {
  worktreePath: string
  baseBranch: string
}): Promise<WorktreeDivergenceSnapshot> {
  const dir = await stat(args.worktreePath).catch(() => null)
  if (!dir?.isDirectory()) {
    return { exists: false, aheadCount: 0, behindCount: 0, dirtyFileCount: 0, commitSummaries: [] }
  }
  const [headRes, baseRes, statusRes] = await Promise.all([
    runBotGroupGit(args.worktreePath, ['rev-parse', '--verify', 'HEAD'], 10_000),
    runBotGroupGit(args.worktreePath, ['rev-parse', '--verify', args.baseBranch], 10_000),
    runBotGroupGit(args.worktreePath, ['status', '--porcelain'], 10_000)
  ])
  if (!headRes.ok) {
    return { exists: false, aheadCount: 0, behindCount: 0, dirtyFileCount: 0, commitSummaries: [] }
  }
  const headSha = headRes.stdout.trim()
  const baseSha = baseRes.ok ? baseRes.stdout.trim() : undefined
  const dirtyFileCount = statusRes.ok
    ? statusRes.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean).length
    : 0

  let aheadCount = 0
  let behindCount = 0
  if (baseSha) {
    const countsRes = await runBotGroupGit(
      args.worktreePath,
      ['rev-list', '--left-right', '--count', `${args.baseBranch}...HEAD`],
      10_000
    )
    if (countsRes.ok) {
      const parts = countsRes.stdout.trim().split(/\s+/)
      behindCount = Number.parseInt(parts[0] ?? '0', 10) || 0
      aheadCount = Number.parseInt(parts[1] ?? '0', 10) || 0
    }
  }

  if (aheadCount === 0 || !baseSha) {
    return {
      exists: true,
      headSha,
      ...(baseSha ? { baseSha } : {}),
      aheadCount,
      behindCount,
      dirtyFileCount,
      commitSummaries: []
    }
  }

  const [logRes, diffStatRes, changedNamesRes] = await Promise.all([
    runBotGroupGit(
      args.worktreePath,
      ['log', `${args.baseBranch}..HEAD`, '--oneline', '-n', '8'],
      10_000
    ),
    runBotGroupGit(args.worktreePath, ['diff', '--stat', `${args.baseBranch}...HEAD`], 10_000),
    runBotGroupGit(args.worktreePath, ['diff', '--name-only', `${args.baseBranch}...HEAD`], 10_000)
  ])
  const commitSummaries = logRes.ok
    ? logRes.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : []
  const diffStatLines = diffStatRes.ok
    ? diffStatRes.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : []
  const diffStatSummary = diffStatLines.at(-1)
  const diffStatFull = diffStatRes.ok ? diffStatRes.stdout.trim() : undefined
  const changedFilesCount = changedNamesRes.ok
    ? changedNamesRes.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean).length
    : undefined

  return {
    exists: true,
    headSha,
    baseSha,
    aheadCount,
    behindCount,
    dirtyFileCount,
    ...(changedFilesCount !== undefined ? { changedFilesCount } : {}),
    ...(diffStatSummary ? { diffStatSummary } : {}),
    ...(diffStatFull ? { diffStatFull } : {}),
    commitSummaries
  }
}

export async function assertMainCheckoutCleanOnBaseBranch(
  repoPath: string,
  baseBranch: string
): Promise<void> {
  const [statusRes, branchRes] = await Promise.all([
    runBotGroupGit(repoPath, ['status', '--porcelain'], 10_000),
    runBotGroupGit(repoPath, ['symbolic-ref', '--quiet', '--short', 'HEAD'], 10_000)
  ])
  if (!statusRes.ok) {
    throw new Error(
      `Could not inspect main project checkout at ${repoPath}: ${statusRes.stderr.trim()}`
    )
  }
  const dirtyLines = statusRes.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (dirtyLines.length > 0) {
    throw new Error(
      `Main project checkout has uncommitted local modifications (${dirtyLines.length} file${dirtyLines.length === 1 ? '' : 's'}). Commit or stash changes in the main checkout before merging into ${baseBranch}.`
    )
  }
  const currentBranch = branchRes.ok ? branchRes.stdout.trim() : ''
  if (currentBranch !== baseBranch) {
    throw new Error(
      `Main project checkout is on '${currentBranch || 'detached HEAD'}', expected '${baseBranch}'. Switch the main checkout to '${baseBranch}' before merging.`
    )
  }
}

export async function extractMergeConflictFiles(
  repoPath: string,
  mergeStdout: string,
  mergeStderr: string
): Promise<string[]> {
  const unmerged = await runBotGroupGit(
    repoPath,
    ['diff', '--name-only', '--diff-filter=U'],
    10_000
  )
  const files = new Set<string>(
    unmerged.ok
      ? unmerged.stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
      : []
  )
  const combined = `${mergeStdout}\n${mergeStderr}`
  for (const match of combined.matchAll(/CONFLICT \([^)]+\): Merge conflict in (.+)/g)) {
    const candidate = match[1]?.trim()
    if (candidate) {
      files.add(candidate)
    }
  }
  return [...files]
}
