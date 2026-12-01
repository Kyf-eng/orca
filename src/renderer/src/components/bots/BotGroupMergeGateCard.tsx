import React from 'react'
import { ArrowUpRight, GitMerge, GitPullRequest } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup, BotGroupRoleBranchStatus } from '../../../../shared/bots/bot-group'
import { BotAvatar, BotAvatarTile } from './BotAvatar'
import { ConflictFileBadges, RoleBranchStateBadge } from './BotGroupRoleBranchStateBadge'
import {
  canMergeCoderRoleBranch,
  canRequestCoderRoleReview,
  openBotGroupRoleWorktree
} from './bot-group-role-branch-state'
import type { BotGroupRoleBranchesController } from './use-bot-group-role-branches'

export function BotGroupMergeGateCard({
  group,
  branchItem,
  bot,
  hasReviewer,
  requestingReview = false,
  merging = false,
  onOpenWorktree,
  onRequestReview,
  onMerge
}: {
  group: Pick<BotGroup, 'id' | 'hostId'>
  branchItem: BotGroupRoleBranchStatus
  bot?: Bot
  hasReviewer: boolean
  requestingReview?: boolean
  merging?: boolean
  onOpenWorktree?: () => void
  onRequestReview: () => void
  onMerge: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const displayName = bot?.name ?? branchItem.botName
  const canMerge = canMergeCoderRoleBranch(branchItem, hasReviewer)
  const canRequest = canRequestCoderRoleReview(branchItem, hasReviewer)
  const busy = requestingReview || merging
  const conflictFiles = branchItem.conflictFiles ?? []
  const commitSummaries = branchItem.commitSummaries ?? []

  const aheadLabel =
    branchItem.aheadCount === 1
      ? t('bots.groups.merge.commitsAheadSingle', '1 commit ahead')
      : branchItem.aheadCount > 1
        ? t('bots.groups.merge.commitsAheadCount', '{{count}} commits ahead', {
            count: branchItem.aheadCount
          })
        : null

  return (
    <div
      data-bot-group-merge-gate-card={branchItem.botId}
      data-merge-gate-state={branchItem.state}
      className={cn(
        'rounded-xl border bg-card p-3.5 text-card-foreground shadow-xs',
        branchItem.state === 'approved'
          ? 'border-status-success-border'
          : branchItem.state === 'conflict'
            ? 'border-destructive/40'
            : 'border-border'
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {bot ? (
            <BotAvatar bot={bot} className="size-5 rounded-sm text-xs" />
          ) : (
            <BotAvatarTile
              src={null}
              fallback={displayName.slice(0, 1).toUpperCase()}
              className="size-5 rounded-sm text-xs"
            />
          )}
          <span className="truncate text-sm font-medium text-foreground">@{displayName}</span>
          <Badge variant="outline" title={`${branchItem.roleBranch} → ${branchItem.baseBranch}`}>
            <span className="max-w-56 truncate font-mono text-3xs">
              {branchItem.roleBranch} → {branchItem.baseBranch}
            </span>
          </Badge>
        </div>
        <RoleBranchStateBadge branchItem={branchItem} showReviewer />
      </div>

      <div className="mt-2 space-y-1.5 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-1.5">
          {aheadLabel ? <span className="font-medium text-foreground">{aheadLabel}</span> : null}
          {branchItem.behindCount > 0 ? (
            <span>
              ·{' '}
              {t('bots.groups.merge.commitsBehindCount', '{{count}} behind', {
                count: branchItem.behindCount
              })}
            </span>
          ) : null}
          {branchItem.dirtyFileCount > 0 ? (
            <span>
              ·{' '}
              {t('bots.groups.merge.uncommittedFilesCount', '{{count}} uncommitted', {
                count: branchItem.dirtyFileCount
              })}
            </span>
          ) : null}
          {branchItem.diffStatSummary ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-2xs">{branchItem.diffStatSummary}</span>
            </>
          ) : null}
          {branchItem.verifyExitCode === 0 ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-status-success">
                {t('bots.groups.merge.checksPassed', 'Checks passed')}
              </span>
            </>
          ) : typeof branchItem.verifyExitCode === 'number' ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-destructive">
                {t('bots.groups.merge.checksFailed', 'Checks failed (exit {{code}})', {
                  code: String(branchItem.verifyExitCode)
                })}
              </span>
            </>
          ) : null}
        </div>

        {commitSummaries.length > 0 ? (
          <ul className="space-y-0.5 font-mono text-2xs text-muted-foreground">
            {commitSummaries.slice(0, 2).map((commitLine) => (
              <li key={commitLine} className="truncate" title={commitLine}>
                {commitLine}
              </li>
            ))}
          </ul>
        ) : null}

        {branchItem.reviewSummary ? (
          <p className="line-clamp-2 text-xs text-foreground">{branchItem.reviewSummary}</p>
        ) : null}

        {branchItem.verifyOutputSummary &&
        typeof branchItem.verifyExitCode === 'number' &&
        branchItem.verifyExitCode !== 0 ? (
          <p
            className="truncate font-mono text-2xs text-destructive"
            title={branchItem.verifyOutputSummary}
          >
            {branchItem.verifyOutputSummary}
          </p>
        ) : null}

        {branchItem.state === 'conflict' ? (
          <div
            role="alert"
            data-bot-group-merge-gate-conflict={branchItem.botId}
            className="space-y-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-xs text-foreground"
          >
            <p>
              {conflictFiles.length === 1
                ? t(
                    'bots.groups.merge.conflictCalloutSingle',
                    'Merge conflict against {{baseBranch}} (1 file) · Resolve in @{{name}}’s role worktree and re-run review.',
                    { baseBranch: branchItem.baseBranch, name: displayName }
                  )
                : t(
                    'bots.groups.merge.conflictCallout',
                    'Merge conflict against {{baseBranch}} ({{count}} files) · Resolve in @{{name}}’s role worktree and re-run review.',
                    {
                      baseBranch: branchItem.baseBranch,
                      count: conflictFiles.length,
                      name: displayName
                    }
                  )}
            </p>
            <ConflictFileBadges files={conflictFiles} />
          </div>
        ) : !hasReviewer && canMerge ? (
          <p className="text-2xs text-muted-foreground">
            {t(
              'bots.groups.merge.noReviewerHint',
              'No @reviewer in group — manual merge available'
            )}
          </p>
        ) : hasReviewer && !canMerge && branchItem.state !== 'changes_requested' ? (
          <p className="text-2xs text-muted-foreground">
            {t(
              'bots.groups.merge.awaitingReviewHint',
              'Waiting for @reviewer approval before merging into {{baseBranch}}',
              { baseBranch: branchItem.baseBranch }
            )}
          </p>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-bot-group-gate-open-worktree={branchItem.botId}
            onClick={() => {
              if (onOpenWorktree) {
                onOpenWorktree()
                return
              }
              openBotGroupRoleWorktree(
                branchItem.roleWorktreeWorkspaceId || branchItem.worktreeId,
                group.hostId
              )
            }}
          >
            <ArrowUpRight />
            <span>{t('bots.groups.merge.openWorktreeShort', 'Open worktree')}</span>
          </Button>
          {hasReviewer ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={!canRequest || busy}
              data-bot-group-gate-request-review={branchItem.botId}
              onClick={onRequestReview}
            >
              {requestingReview ? <LoadingSpinner /> : <GitPullRequest />}
              <span>
                {requestingReview
                  ? t('bots.groups.merge.requestingReview', 'Requesting…')
                  : branchItem.state === 'changes_requested' || branchItem.state === 'conflict'
                    ? t('bots.groups.merge.reRequestReview', 'Re-request review')
                    : t('bots.groups.merge.requestReview', 'Request review')}
              </span>
            </Button>
          ) : null}
        </div>

        <Button
          type="button"
          variant={canMerge ? 'merge' : 'secondary'}
          size="xs"
          disabled={!canMerge || busy}
          data-bot-group-gate-merge={branchItem.botId}
          onClick={onMerge}
        >
          {merging ? <LoadingSpinner /> : <GitMerge />}
          <span>
            {merging
              ? t('bots.groups.merge.merging', 'Merging…')
              : t('bots.groups.merge.mergeIntoBase', 'Merge into {{baseBranch}}', {
                  baseBranch: branchItem.baseBranch
                })}
          </span>
        </Button>
      </div>
    </div>
  )
}

export function BotGroupMergeGateList({
  group,
  bots,
  controller
}: {
  group: BotGroup
  bots: readonly Bot[]
  controller: BotGroupRoleBranchesController
}): React.JSX.Element | null {
  if (!controller.enabled || controller.actionableBranches.length === 0) {
    return null
  }
  return (
    <div data-bot-group-merge-gate-list="" className="space-y-3">
      {controller.actionableBranches.map((branchItem) => {
        const bot = bots.find(
          (candidate) => candidate.id === branchItem.botId && candidate.hostId === group.hostId
        )
        return (
          <BotGroupMergeGateCard
            key={branchItem.botId}
            group={group}
            branchItem={branchItem}
            bot={bot}
            hasReviewer={controller.hasReviewer}
            requestingReview={controller.requestingBotId === branchItem.botId}
            merging={controller.mergingBotId === branchItem.botId}
            onRequestReview={() => void controller.requestReview(branchItem.botId)}
            onMerge={() => void controller.mergeRoleBranch(branchItem.botId)}
          />
        )
      })}
    </div>
  )
}
