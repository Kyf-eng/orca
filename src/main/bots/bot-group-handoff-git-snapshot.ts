import { readdir, realpath, stat } from 'node:fs/promises'
import { runProcess } from '@orca/process-host'
import type { BotGroup } from '../../shared/bots/bot-group'
import { nonInteractiveGitEnv } from '../git/command-runner/git-environment/git-process-env'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runtimePathsEqual } from '../runtime/workspaces/catalog/runtime-worktree-path-identity'
import { inspectWorktreeDivergence } from './bot-group-git-exec'
import { resolveBotGroupProjectTarget } from './bot-group-project-target'
import { resolveRoleWorktreeInfo } from './bot-group-role-worktrees'

const GIT_SNAPSHOT_TIMEOUT_MS = 10_000
const GIT_SNAPSHOT_MAX_BYTES = 128 * 1024

export function cleanHandoffBulletLine(text: string, maxChars = 140): string {
  const normalized = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^(?:[-*•]\s+|\d+[.)]\s+|#+\s+)+/, '')
    .trim()
  if (normalized.length <= maxChars) {
    return normalized
  }
  return `${normalized.slice(0, maxChars - 1).trimEnd()}…`
}

async function runReadOnlyGit(
  cwd: string,
  args: string[]
): Promise<{ ok: boolean; stdout: string; stderr: string; missingGit?: boolean }> {
  const env: NodeJS.ProcessEnv = {
    ...nonInteractiveGitEnv(process.env),
    GIT_TERMINAL_PROMPT: '0'
  }
  try {
    const result = await runProcess({
      program: 'git',
      args: ['-c', 'core.quotepath=false', ...args],
      cwd,
      env,
      timeoutMs: GIT_SNAPSHOT_TIMEOUT_MS,
      maxOutputBytes: GIT_SNAPSHOT_MAX_BYTES
    })
    if (result.code === 127 && /not found|not recognized/i.test(result.stderr)) {
      return { ok: false, stdout: '', stderr: result.stderr, missingGit: true }
    }
    return { ok: result.code === 0, stdout: result.stdout, stderr: result.stderr }
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
    const message = error instanceof Error ? error.message : String(error)
    if (code === 'ENOENT' || /\bENOENT\b/i.test(message)) {
      return { ok: false, stdout: '', stderr: message, missingGit: true }
    }
    return { ok: false, stdout: '', stderr: message }
  }
}

export async function collectBotGroupProjectCodeBullets(
  runtime: OrcaRuntimeService,
  group: BotGroup
): Promise<string[]> {
  if (!group.projectConfig) {
    return [
      '当前群聊未绑定外部项目目录，成员会话运行在各自独立的托管 Bot Home 目录（零外部文件污染）。',
      '代码改动遵循按需派发独立工作区或绑定目标项目后再进入工程读写。'
    ]
  }
  let cwd: string | undefined
  try {
    cwd = (await resolveBotGroupProjectTarget(runtime, group.projectConfig)).sessionTarget
      .workingDirectory
  } catch {
    return [
      `项目工作区（${group.projectConfig.targetWorkspaceId}）暂不可访问，请在群顶部确认绑定状态。`
    ]
  }
  if (!cwd || !(await stat(cwd).catch(() => null))?.isDirectory()) {
    return [`绑定目录不存在或不可读：\`${cwd ?? group.projectConfig.targetWorkspaceId}\``]
  }

  const isPlainFolderTarget = group.projectConfig.targetWorkspaceId.startsWith('folder:')
  const topLevel = await runReadOnlyGit(cwd, ['rev-parse', '--show-toplevel'])
  if (topLevel.missingGit || !topLevel.ok || !topLevel.stdout.trim()) {
    const entries = await readdir(cwd).catch(() => [])
    const visible = entries.filter((name) => !name.startsWith('.')).slice(0, 6)
    return [
      `普通文件夹工作区（未启用 Git，隔离策略：\`${group.projectConfig.isolationMode}\` 串行队列保护）。`,
      visible.length > 0
        ? `目录顶层文件概览（共 ${entries.length} 项）：${visible.map((n) => `\`${n}\``).join('、')}`
        : '目录当前为空，尚未写入业务文件。'
    ]
  }

  if (isPlainFolderTarget) {
    const [resolvedTop, resolvedCwd] = await Promise.all([
      realpath(topLevel.stdout.trim()).catch(() => topLevel.stdout.trim()),
      realpath(cwd).catch(() => cwd)
    ])
    if (!runtimePathsEqual(resolvedTop, resolvedCwd)) {
      const entries = await readdir(cwd).catch(() => [])
      return [
        `普通文件夹工作区（未独立初始化 Git，隔离策略：\`${group.projectConfig.isolationMode}\`）。`,
        `目录当前包含 ${entries.length} 个顶层条目，写入受群级单回合排队锁保护。`
      ]
    }
  }

  const branchRes = await runReadOnlyGit(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  const headVerify = await runReadOnlyGit(cwd, ['rev-parse', '--verify', '--short', 'HEAD'])
  const statusRes = await runReadOnlyGit(cwd, ['status', '--short'])
  const statusLines = statusRes.ok
    ? statusRes.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : []

  if (!headVerify.ok) {
    const unbornBranch = branchRes.ok && branchRes.stdout.trim() ? branchRes.stdout.trim() : 'main'
    return [
      `Git 仓库已初始化，当前分支 \`${unbornBranch}\`（尚无提交 / unborn HEAD，隔离模式：\`${group.projectConfig.isolationMode}\`）。`,
      statusLines.length > 0
        ? `未提交变更（${statusLines.length} 项）：${statusLines
            .slice(0, 5)
            .map((l) => `\`${cleanHandoffBulletLine(l, 60)}\``)
            .join('；')}`
        : '工作区干净（无未跟踪或暂存文件）。'
    ]
  }

  const branchName =
    (branchRes.ok && branchRes.stdout.trim()) || `detached@${headVerify.stdout.trim()}`
  const baseNote = group.projectConfig.baseBranch
    ? `，集成分支 \`${group.projectConfig.baseBranch}\``
    : ''
  const logRes = await runReadOnlyGit(cwd, ['log', '-n', '5', '--oneline'])
  const commits = logRes.ok
    ? logRes.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 4)
    : []
  const diffStatRes = await runReadOnlyGit(cwd, ['diff', '--stat', 'HEAD'])
  const diffSummary = diffStatRes.ok
    ? diffStatRes.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .findLast((line) => line.length > 0)
    : undefined

  const bullets = [
    `当前分支：\`${branchName}\`（HEAD \`${headVerify.stdout.trim()}\`${baseNote}，模式 \`${group.projectConfig.isolationMode}\`）。`
  ]
  if (commits.length > 0) {
    bullets.push(
      `最近提交：${commits.map((c) => `\`${cleanHandoffBulletLine(c, 64)}\``).join('；')}`
    )
  }
  bullets.push(
    statusLines.length > 0
      ? `工作区变更（${statusLines.length} 项）：${statusLines
          .slice(0, 5)
          .map((l) => `\`${cleanHandoffBulletLine(l, 56)}\``)
          .join('；')}`
      : '工作区状态干净（`git status --short` 无未提交改动）。'
  )
  if (diffSummary) {
    bullets.push(`Diff 统计：${cleanHandoffBulletLine(diffSummary, 110)}`)
  }
  if (group.projectConfig.isolationMode === 'role-worktree') {
    const baseBranch = group.projectConfig.baseBranch?.trim() || branchName
    const bots = runtime.bots.list()
    const coderSummaries: string[] = []
    for (const member of group.members) {
      if (member.roleKind !== 'coder') {
        continue
      }
      const info = resolveRoleWorktreeInfo(member)
      if (!info) {
        continue
      }
      const div = await inspectWorktreeDivergence({ worktreePath: info.worktreePath, baseBranch })
      if (!div.exists) {
        continue
      }
      const botName = bots.find((b) => b.id === member.botId)?.name ?? member.botId
      const parts = [
        div.aheadCount > 0 ? `+${div.aheadCount} 待合入` : '已同步',
        ...(div.dirtyFileCount > 0 ? [`${div.dirtyFileCount} 未提交`] : [])
      ]
      coderSummaries.push(`@${botName}(\`${member.roleBranch ?? 'coder'}\`: ${parts.join(' / ')})`)
    }
    if (coderSummaries.length > 0) {
      bullets.push(`角色分支：${coderSummaries.slice(0, 4).join('；')}`)
    }
  }
  return bullets
}
