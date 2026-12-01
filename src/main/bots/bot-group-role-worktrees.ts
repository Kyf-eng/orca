import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import {
  botGroupRoomMembers,
  type BotGroup,
  type BotGroupMember,
  type BotGroupProjectConfig
} from '../../shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { worktreeWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { composeWorktreeId } from '../../shared/worktree/id'
import { runWorktreeChangeInvalidators } from '../ipc/worktrees/listing/worktree-change-invalidators'
import { getWorktreeCreationLayout } from '../ipc/worktrees/paths/worktree-logic'
import {
  hostWorktreeTargetForRepo,
  removeWorktreeMetaRow
} from '../persistence/host-qualified-worktree-meta'
import { runtimePathsEqual } from '../runtime/workspaces/catalog/runtime-worktree-path-identity'
import { normalizeBotWorkingDirectory, type BotSessionTarget } from './bot-chat-session'
import {
  hasValidGitHead,
  inspectWorktreeDivergence,
  listGitWorktreePaths,
  runBotGroupGit,
  withRepoGitLock
} from './bot-group-git-exec'
import {
  buildCoderRoleNames,
  findLocalGitRepoForProjectConfig,
  resolveConfiguredBaseBranch,
  resolveEffectiveRepoBaseBranch,
  resolveManagedRoleWorktreePath,
  resolveRoleWorktreeInfo
} from './bot-group-role-worktree-paths'
import type { BotGroupRuntime } from './bot-group-runtime'

export {
  findLocalGitRepoForProjectConfig,
  resolveConfiguredBaseBranch,
  resolveEffectiveRepoBaseBranch,
  resolveRoleWorktreeInfo
}

export async function cleanupFailedGroupCreation(
  groups: BotGroupRuntime,
  id: string,
  members: BotGroupMember[],
  projectConfig: BotGroupProjectConfig | undefined
): Promise<void> {
  await cleanupRetiredRoleWorktrees(
    groups,
    {
      id,
      name: id,
      hostId: 'local',
      revision: 1,
      folder: '',
      folderWorkspaceId: '',
      createdAt: 0,
      members,
      replyMode: { kind: 'mentions' },
      ...(projectConfig ? { projectConfig } : {})
    },
    null
  )
  await groups.metaStore().deleteGroupRoleBranchRecords(id)
}

export type ProvisionedCoderRoleWorktree = {
  worktreeId: string
  roleWorktreeWorkspaceId: string
  roleBranch: string
  worktreePath: string
  baseBranch: string
  sessionTarget: BotSessionTarget
}

export async function ensureCoderRoleWorktree(
  groups: BotGroupRuntime,
  args: {
    groupId: string
    threadId?: string
    bot: Bot
    siblingBots: readonly Bot[]
    projectConfig: BotGroupProjectConfig
  }
): Promise<ProvisionedCoderRoleWorktree | null> {
  const repo = findLocalGitRepoForProjectConfig(groups.runtime, args.projectConfig)
  if (!repo) {
    return null
  }
  const repoPath = normalizeBotWorkingDirectory(repo.path)
  if (!(await hasValidGitHead(repoPath))) {
    return null
  }
  const { roleBranch, dirName } = buildCoderRoleNames(
    args.groupId,
    args.threadId,
    args.bot,
    args.siblingBots
  )
  const { worktreePath: plannedPath, pathSettings } = await resolveManagedRoleWorktreePath(
    groups.runtime,
    repo,
    dirName
  )

  return withRepoGitLock(repo.id, async () => {
    const effectiveBaseBranch = await resolveEffectiveRepoBaseBranch(
      repoPath,
      repo,
      args.projectConfig
    )

    await runBotGroupGit(repoPath, ['worktree', 'prune'], 10_000)
    const existingPaths = await listGitWorktreePaths(repoPath)
    let matchedExisting = existingPaths.find((entry) => runtimePathsEqual(entry, plannedPath))

    if (!matchedExisting) {
      await mkdir(dirname(plannedPath), { recursive: true })
      const branchExists = await runBotGroupGit(
        repoPath,
        ['show-ref', '--verify', '--quiet', `refs/heads/${roleBranch}`],
        10_000
      )
      const addRes = branchExists.ok
        ? await runBotGroupGit(repoPath, ['worktree', 'add', plannedPath, roleBranch])
        : await runBotGroupGit(repoPath, [
            'worktree',
            'add',
            '-b',
            roleBranch,
            plannedPath,
            effectiveBaseBranch
          ])
      if (!addRes.ok) {
        const detail = (addRes.stderr || addRes.stdout).trim()
        throw new Error(
          `Failed to create role worktree '${roleBranch}' for @${args.bot.name}${detail ? `: ${detail}` : '.'}`
        )
      }
      const topRes = await runBotGroupGit(plannedPath, ['rev-parse', '--show-toplevel'], 10_000)
      matchedExisting = topRes.ok && topRes.stdout.trim() ? topRes.stdout.trim() : plannedPath
    }

    const canonicalPath = normalizeBotWorkingDirectory(matchedExisting)
    const worktreeId = composeWorktreeId(repo.id, canonicalPath)
    const roleWorktreeWorkspaceId = worktreeWorkspaceKey(worktreeId)
    const store = groups.runtime.requireStore()
    if (typeof store.setWorktreeMeta === 'function') {
      const now = Date.now()
      store.setWorktreeMeta(hostWorktreeTargetForRepo(worktreeId, repo), {
        instanceId: randomUUID(),
        lastActivityAt: now,
        createdAt: now,
        orcaCreatedAt: now,
        orcaCreationSource: 'runtime',
        orcaCreationWorkspaceLayout: getWorktreeCreationLayout(repo, pathSettings),
        displayName: `${args.bot.name} (${roleBranch})`,
        baseRef: effectiveBaseBranch,
        preserveBranchOnDelete: true,
        creatorProvenance: { kind: 'host' }
      })
    }
    runWorktreeChangeInvalidators(repo.id)

    const divergence = await inspectWorktreeDivergence({
      worktreePath: canonicalPath,
      baseBranch: effectiveBaseBranch
    })
    const previousRecord = await groups
      .metaStore()
      .getRoleBranchRecord(args.groupId, args.threadId, args.bot.id)
    const keepState =
      previousRecord &&
      previousRecord.headSha === divergence.headSha &&
      divergence.aheadCount > 0 &&
      previousRecord.state !== 'clean' &&
      previousRecord.state !== 'merged'
    await groups.metaStore().saveRoleBranchRecord({
      groupId: args.groupId,
      ...(args.threadId ? { threadId: args.threadId } : {}),
      botId: args.bot.id,
      botName: args.bot.name,
      roleBranch,
      roleWorktreeWorkspaceId,
      worktreeId,
      baseBranch: effectiveBaseBranch,
      ...(divergence.headSha ? { headSha: divergence.headSha } : {}),
      ...(divergence.baseSha ? { baseSha: divergence.baseSha } : {}),
      aheadCount: divergence.aheadCount,
      behindCount: divergence.behindCount,
      dirtyFileCount: divergence.dirtyFileCount,
      ...(divergence.changedFilesCount !== undefined
        ? { changedFilesCount: divergence.changedFilesCount }
        : {}),
      ...(divergence.diffStatSummary ? { diffStatSummary: divergence.diffStatSummary } : {}),
      ...(divergence.commitSummaries.length > 0
        ? { commitSummaries: divergence.commitSummaries }
        : {}),
      state: keepState ? previousRecord.state : divergence.aheadCount > 0 ? 'ahead' : 'clean',
      updatedAt: Date.now()
    })

    return {
      worktreeId,
      roleWorktreeWorkspaceId,
      roleBranch,
      worktreePath: canonicalPath,
      baseBranch: effectiveBaseBranch,
      sessionTarget: {
        worktree: `id:${roleWorktreeWorkspaceId}`,
        workingDirectory: canonicalPath
      }
    }
  })
}

export async function cleanupRetiredRoleWorktrees(
  groups: BotGroupRuntime,
  previousGroup: BotGroup,
  nextGroup: BotGroup | null
): Promise<void> {
  const repo = findLocalGitRepoForProjectConfig(groups.runtime, previousGroup.projectConfig)
  if (!repo) {
    return
  }
  const repoPath = normalizeBotWorkingDirectory(repo.path)
  if (!(await hasValidGitHead(repoPath))) {
    return
  }
  const stillReferenced = new Set(
    nextGroup
      ? botGroupRoomMembers(nextGroup)
          .flat()
          .flatMap((m) => (m.roleWorktreeWorkspaceId ? [m.roleWorktreeWorkspaceId] : []))
      : []
  )
  const previousRooms = botGroupRoomMembers(previousGroup)
  const retired = previousRooms.flatMap((roomMembers, index) => {
    const threadId = index === 0 ? undefined : previousGroup.threads?.[index - 1]?.id
    return roomMembers.flatMap((member) =>
      member.roleWorktreeWorkspaceId && !stillReferenced.has(member.roleWorktreeWorkspaceId)
        ? [{ member, threadId }]
        : []
    )
  })
  if (retired.length === 0) {
    return
  }
  await withRepoGitLock(repo.id, async () => {
    const baseBranch = await resolveEffectiveRepoBaseBranch(
      repoPath,
      repo,
      previousGroup.projectConfig
    )
    const store = groups.runtime.requireStore()
    for (const { member, threadId } of retired) {
      if (nextGroup) {
        await groups.metaStore().deleteRoleBranchRecord(previousGroup.id, threadId, member.botId)
      }
      const info = resolveRoleWorktreeInfo(member)
      if (!info) {
        continue
      }
      const div = await inspectWorktreeDivergence({
        worktreePath: info.worktreePath,
        baseBranch
      })
      if (div.dirtyFileCount > 0 || div.aheadCount > 0) {
        continue
      }
      if (div.exists) {
        const rmRes = await runBotGroupGit(
          repoPath,
          ['worktree', 'remove', info.worktreePath],
          20_000
        )
        if (!rmRes.ok) {
          continue
        }
      }
      if (typeof groups.runtime.removeWorktreeMetadataAndHistory === 'function') {
        await groups.runtime.removeWorktreeMetadataAndHistory(
          store,
          info.worktreeId,
          LOCAL_EXECUTION_HOST_ID,
          { dropAgentTrust: true }
        )
      }
      removeWorktreeMetaRow(store, info.worktreeId, LOCAL_EXECUTION_HOST_ID)
      runWorktreeChangeInvalidators(repo.id)
    }
  })
}
