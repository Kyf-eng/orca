import type { ExecutionHostId } from '../../shared/execution-host/execution-host'
import type { Bot } from '../../shared/bot-types'
import {
  normalizeBotGroupProjectWorkspaceKey,
  type BotGroup,
  type BotGroupMember,
  type BotGroupProjectBindingInput,
  type BotGroupProjectConfig,
  type BotGroupRoleKind
} from '../../shared/bots/bot-group'
import { isFolderRepo } from '../../shared/repository/repo-kind'
import type { Repo } from '../../shared/repository/repo-types'
import {
  folderWorkspaceKey,
  parseWorkspaceKey,
  worktreeWorkspaceKey
} from '../../shared/workspace/identity/workspace-scope'
import { getRepoIdFromWorktreeId, getRepoMainWorktreeId } from '../../shared/worktree/id'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { normalizeBotWorkingDirectory, type BotSessionTarget } from './bot-chat-session'
import {
  assertLocalProjectFolderWorkspace,
  assertLocalProjectRepoAndWorktree,
  assertNotManagedBotHomeTarget
} from './bot-group-project-guards'

export { assertLocalProjectFolderWorkspace, assertNotManagedBotHomeTarget }

export type ResolvedBotGroupProjectTarget = {
  projectConfig: BotGroupProjectConfig
  sessionTarget: BotSessionTarget
}

async function resolveWorktreeTarget(
  runtime: OrcaRuntimeService,
  worktreeId: string,
  repoIdHint: string | undefined
): Promise<{
  worktreeId: string
  rootPath: string
  repo: Repo | undefined
  branch: string | undefined
  executionHostId?: ExecutionHostId
  worktreeHostId?: ExecutionHostId
}> {
  const store = runtime.requireStore()
  const repos = store.getRepos()
  const findRepo = (id: string | undefined): Repo | undefined =>
    id ? (store.getRepo?.(id) ?? repos.find((entry) => entry.id === id)) : undefined

  try {
    const resolved = await runtime.resolveRuntimeFileTarget(`id:worktree:${worktreeId}`)
    const repo = findRepo(resolved.worktree.repoId) ?? findRepo(repoIdHint)
    return {
      worktreeId: resolved.worktree.id,
      rootPath: resolved.worktree.path,
      repo,
      branch: resolved.worktree.branch || undefined,
      executionHostId: resolved.executionHostId,
      worktreeHostId: resolved.worktree.hostId
    }
  } catch {
    const fallbackRepo = findRepo(repoIdHint) ?? findRepo(getRepoIdFromWorktreeId(worktreeId))
    if (!fallbackRepo) {
      throw new Error(`Project workspace not found: ${worktreeId}`)
    }
    return {
      worktreeId: getRepoMainWorktreeId(fallbackRepo),
      rootPath: fallbackRepo.path,
      repo: fallbackRepo,
      branch: undefined
    }
  }
}

export async function resolveBotGroupProjectTarget(
  runtime: OrcaRuntimeService,
  input: BotGroupProjectBindingInput | BotGroupProjectConfig,
  previous?: BotGroupProjectConfig
): Promise<ResolvedBotGroupProjectTarget> {
  const store = runtime.requireStore()
  const key = normalizeBotGroupProjectWorkspaceKey(input.targetWorkspaceId)
  const scope = parseWorkspaceKey(key)
  if (!scope) {
    throw new Error(`Invalid project workspace key: ${input.targetWorkspaceId}`)
  }

  const mergePolicy = 'mergePolicy' in input ? input.mergePolicy : previous?.mergePolicy
  const currentPhase = 'currentPhase' in input ? input.currentPhase : previous?.currentPhase

  if (scope.type === 'folder') {
    const folder = (store.getFolderWorkspaces?.() ?? []).find(
      (entry) => entry.id === scope.folderWorkspaceId
    )
    if (!folder) {
      throw new Error(`Project folder workspace not found: ${scope.folderWorkspaceId}`)
    }
    assertLocalProjectFolderWorkspace(folder)
    const rootPath = normalizeBotWorkingDirectory(folder.folderPath)
    assertNotManagedBotHomeTarget(runtime, {
      folderWorkspaceId: folder.id,
      projectGroupId: folder.projectGroupId,
      rootPath
    })
    const targetWorkspaceId = folderWorkspaceKey(folder.id)
    return {
      projectConfig: {
        targetWorkspaceId,
        isolationMode: 'shared-serialized',
        ...(mergePolicy ? { mergePolicy } : {}),
        ...(currentPhase ? { currentPhase } : {})
      },
      sessionTarget: { worktree: `id:${targetWorkspaceId}`, workingDirectory: rootPath }
    }
  }

  const resolved = await resolveWorktreeTarget(runtime, scope.worktreeId, input.repoId)
  assertLocalProjectRepoAndWorktree(runtime, resolved)
  const rootPath = normalizeBotWorkingDirectory(resolved.rootPath)
  assertNotManagedBotHomeTarget(runtime, { rootPath })

  const plainFolderRepo = resolved.repo ? isFolderRepo(resolved.repo) : false
  const isolationMode = plainFolderRepo
    ? 'shared-serialized'
    : (input.isolationMode ?? 'role-worktree')
  const repoId = input.repoId ?? resolved.repo?.id
  const rawBaseBranch =
    input.baseBranch ??
    resolved.repo?.worktreeBaseRef?.replace(/^refs\/heads\//, '') ??
    resolved.branch?.replace(/^refs\/heads\//, '')
  const baseBranch = rawBaseBranch?.trim() ? rawBaseBranch.trim() : undefined
  const targetWorkspaceId = worktreeWorkspaceKey(resolved.worktreeId)

  return {
    projectConfig: {
      targetWorkspaceId,
      ...(repoId ? { repoId } : {}),
      ...(baseBranch ? { baseBranch } : {}),
      isolationMode,
      ...(mergePolicy ? { mergePolicy } : {}),
      ...(currentPhase ? { currentPhase } : {})
    },
    sessionTarget: { worktree: `id:${targetWorkspaceId}`, workingDirectory: rootPath }
  }
}

export async function planBotGroupProjectUpdate(
  runtime: OrcaRuntimeService,
  previous: BotGroup,
  bots: readonly Bot[],
  projectInput: BotGroupProjectBindingInput | null | undefined,
  hasExplicitSessionTarget: boolean
): Promise<{
  nextProjectConfig: BotGroupProjectConfig | undefined
  resolvedSessionTarget: BotSessionTarget | undefined
  targetChanged: boolean
  botsToStart: Bot[]
}> {
  let nextProjectConfig: BotGroupProjectConfig | undefined
  let resolvedSessionTarget: BotSessionTarget | undefined
  if (projectInput === null) {
    nextProjectConfig = undefined
  } else if (projectInput !== undefined) {
    const resolved = await resolveBotGroupProjectTarget(
      runtime,
      projectInput,
      previous.projectConfig
    )
    nextProjectConfig = resolved.projectConfig
    resolvedSessionTarget = resolved.sessionTarget
  } else {
    nextProjectConfig = previous.projectConfig
  }

  const targetChanged =
    (previous.projectConfig?.targetWorkspaceId ?? null) !==
    (nextProjectConfig?.targetWorkspaceId ?? null)
  const botsToStart = targetChanged
    ? [...bots]
    : bots.filter((bot) => !previous.members.some((member) => member.botId === bot.id))

  if (
    botsToStart.length > 0 &&
    !hasExplicitSessionTarget &&
    !resolvedSessionTarget &&
    nextProjectConfig
  ) {
    resolvedSessionTarget = (await resolveBotGroupProjectTarget(runtime, nextProjectConfig))
      .sessionTarget
  }
  return { nextProjectConfig, resolvedSessionTarget, targetChanged, botsToStart }
}

export function mergeBotGroupRoster(
  bots: readonly Bot[],
  room: readonly BotGroupMember[],
  fresh: readonly BotGroupMember[],
  memberRoles: Record<string, BotGroupRoleKind> | undefined,
  targetChanged: boolean
): BotGroupMember[] {
  return bots.flatMap((bot) => {
    const existing = room.find((member) => member.botId === bot.id)
    const started = fresh.find((member) => member.botId === bot.id)
    const chosen = targetChanged ? started : (existing ?? started)
    if (!chosen) {
      return []
    }
    const roleKind = memberRoles ? memberRoles[chosen.botId] : existing?.roleKind
    const runtimeOverride = chosen.runtimeOverride ?? existing?.runtimeOverride
    const currentHandoffCardId = chosen.currentHandoffCardId ?? existing?.currentHandoffCardId
    const archivedSessions = chosen.archivedSessions ?? existing?.archivedSessions
    const keepStop = targetChanged || existing !== undefined
    const stoppedThroughSequence = keepStop
      ? (chosen.stoppedThroughSequence ?? existing?.stoppedThroughSequence)
      : undefined
    return [
      {
        botId: chosen.botId,
        sessionId: chosen.sessionId,
        ...(roleKind ? { roleKind } : {}),
        ...(runtimeOverride ? { runtimeOverride } : {}),
        ...(currentHandoffCardId ? { currentHandoffCardId } : {}),
        ...(archivedSessions?.length ? { archivedSessions } : {}),
        ...(stoppedThroughSequence !== undefined ? { stoppedThroughSequence } : {})
      }
    ]
  })
}
