import { toast } from 'sonner'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import type { useTranslate } from '@/i18n/use-translate'
import {
  normalizeBotGroupProjectWorkspaceKey,
  resolveBotGroupMergePolicy,
  type BotGroup,
  type BotGroupMergeRoleBranchResult,
  type BotGroupRoleBranchesQueryResult,
  type BotGroupRoleBranchStatus
} from '../../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

const ACTIONABLE_STATES = new Set<BotGroupRoleBranchStatus['state']>([
  'approved',
  'ahead',
  'review_pending',
  'changes_requested',
  'conflict'
])

export function isBotGroupRoleWorktreeMode(
  group: Pick<BotGroup, 'projectConfig'> | undefined
): boolean {
  return group?.projectConfig?.isolationMode === 'role-worktree'
}

export function getActionableRoleBranches(
  branches: readonly BotGroupRoleBranchStatus[]
): BotGroupRoleBranchStatus[] {
  return branches.filter((branchItem) => ACTIONABLE_STATES.has(branchItem.state))
}

export function openBotGroupRoleWorktree(
  worktreeOrWorkspaceKey: string,
  hostId: ExecutionHostId
): void {
  const normalized = normalizeBotGroupProjectWorkspaceKey(worktreeOrWorkspaceKey)
  const scope = parseWorkspaceKey(normalized)
  const worktreeId = scope?.type === 'worktree' ? scope.worktreeId : worktreeOrWorkspaceKey
  if (!worktreeId) {
    return
  }
  activateAndRevealWorktree(worktreeId, {
    executionHostId: hostId,
    showWorkspaceList: true
  })
}

export function buildFallbackRoleBranches(
  group: BotGroup | undefined,
  threadId: string | undefined
): BotGroupRoleBranchesQueryResult | null {
  if (!group || !isBotGroupRoleWorktreeMode(group) || !group.projectConfig) {
    return null
  }
  const baseBranch = group.projectConfig.baseBranch
  const hasReviewer = group.members.some((memberItem) => memberItem.roleKind === 'reviewer')
  const branches: BotGroupRoleBranchStatus[] = group.members.flatMap((memberItem) => {
    if (
      !baseBranch ||
      memberItem.roleKind !== 'coder' ||
      !memberItem.roleWorktreeWorkspaceId ||
      !memberItem.roleBranch
    ) {
      return []
    }
    const scope = parseWorkspaceKey(
      normalizeBotGroupProjectWorkspaceKey(memberItem.roleWorktreeWorkspaceId)
    )
    const worktreeId =
      scope?.type === 'worktree' ? scope.worktreeId : memberItem.roleWorktreeWorkspaceId
    return [
      {
        groupId: group.id,
        ...(threadId ? { threadId } : {}),
        botId: memberItem.botId,
        botName: memberItem.botId,
        roleBranch: memberItem.roleBranch,
        roleWorktreeWorkspaceId: memberItem.roleWorktreeWorkspaceId,
        worktreeId,
        baseBranch,
        aheadCount: 0,
        behindCount: 0,
        dirtyFileCount: 0,
        state: 'clean',
        updatedAt: 0
      }
    ]
  })
  return {
    groupId: group.id,
    ...(threadId ? { threadId } : {}),
    ...(baseBranch ? { baseBranch } : {}),
    mergePolicy: resolveBotGroupMergePolicy(group.projectConfig),
    ...(group.projectConfig.verifyCommand
      ? { verifyCommand: group.projectConfig.verifyCommand }
      : {}),
    hasReviewer,
    branches
  }
}

export function formatRoleBranchStateLabel(
  branchItem: Pick<BotGroupRoleBranchStatus, 'state' | 'aheadCount' | 'dirtyFileCount'>,
  t: ReturnType<typeof useTranslate>
): string {
  switch (branchItem.state) {
    case 'approved':
      return t('bots.groups.merge.stateApproved', 'Approved')
    case 'review_pending':
      return t('bots.groups.merge.stateInReview', 'In review')
    case 'changes_requested':
      return t('bots.groups.merge.stateChangesRequested', 'Changes requested')
    case 'conflict':
      return t('bots.groups.merge.stateConflict', 'Conflict')
    case 'merged':
      return t('bots.groups.merge.stateMerged', 'Merged')
    case 'ahead':
      return t('bots.groups.merge.stateAhead', 'Ahead +{{count}}', {
        count: Math.max(branchItem.aheadCount, 1)
      })
    case 'clean':
      return branchItem.dirtyFileCount > 0
        ? t('bots.groups.merge.stateDirtyOnly', '{{count}} dirty', {
            count: branchItem.dirtyFileCount
          })
        : t('bots.groups.merge.stateClean', 'Up to date')
  }
}

export function canMergeCoderRoleBranch(
  branchItem: Pick<BotGroupRoleBranchStatus, 'state' | 'aheadCount'>,
  hasReviewer: boolean
): boolean {
  if (branchItem.state === 'approved') {
    return true
  }
  if (!hasReviewer && branchItem.aheadCount > 0 && branchItem.state !== 'conflict') {
    return true
  }
  return false
}

export function canRequestCoderRoleReview(
  branchItem: Pick<BotGroupRoleBranchStatus, 'state' | 'aheadCount' | 'dirtyFileCount'>,
  hasReviewer: boolean
): boolean {
  if (!hasReviewer || branchItem.state === 'review_pending') {
    return false
  }
  return (
    branchItem.aheadCount > 0 ||
    branchItem.dirtyFileCount > 0 ||
    branchItem.state === 'ahead' ||
    branchItem.state === 'changes_requested' ||
    branchItem.state === 'conflict'
  )
}

export async function runRoleBranchAction(
  task: () => Promise<void>,
  onError: (err: unknown) => void,
  onSettled: () => void
): Promise<void> {
  try {
    await task()
  } catch (err) {
    onError(err)
  } finally {
    onSettled()
  }
}

export function notifyRoleBranchMergeResult(
  result: BotGroupMergeRoleBranchResult,
  t: ReturnType<typeof useTranslate>
): void {
  if (result.outcome === 'merged') {
    toast.success(
      t('bots.groups.merge.mergedToast', 'Merged {{branch}} into {{baseBranch}}', {
        branch: result.branch.roleBranch,
        baseBranch: result.branch.baseBranch
      })
    )
    return
  }
  const bounced =
    result.message.mergeEvent?.kind === 'merge_conflict' &&
    Boolean(result.message.mergeEvent.bouncedToBotId)
  toast.warning(
    bounced
      ? t(
          'bots.groups.merge.conflictToast',
          'Merge conflict on {{branch}} — bounced back to @{{name}}',
          { branch: result.branch.roleBranch, name: result.branch.botName }
        )
      : t(
          'bots.groups.merge.conflictManualToast',
          'Merge conflict on {{branch}} — resolve in role worktree',
          { branch: result.branch.roleBranch }
        )
  )
}
