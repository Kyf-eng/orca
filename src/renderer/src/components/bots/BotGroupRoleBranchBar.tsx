import React from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Clock,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Settings
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type {
  BotGroup,
  BotGroupMergePolicy,
  BotGroupRoleBranchStatus
} from '../../../../shared/bots/bot-group'
import { BotAvatar, BotAvatarTile } from './BotAvatar'
import { RoleBranchStateBadge } from './BotGroupRoleBranchStateBadge'
import { openBotGroupDialog } from './bot-group-dialog-open'
import {
  canMergeCoderRoleBranch,
  canRequestCoderRoleReview,
  formatRoleBranchStateLabel,
  openBotGroupRoleWorktree
} from './bot-group-role-branch-state'
import type { BotGroupRoleBranchesController } from './use-bot-group-role-branches'

function RoleBranchStateIcon({
  state
}: {
  state: BotGroupRoleBranchStatus['state']
}): React.JSX.Element {
  if (state === 'approved') {
    return <CheckCircle2 className="size-3 shrink-0 text-status-success" />
  }
  if (state === 'conflict') {
    return <AlertTriangle className="size-3 shrink-0 text-destructive" />
  }
  if (state === 'review_pending' || state === 'changes_requested') {
    return <Clock className="size-3 shrink-0 text-status-warning-text" />
  }
  if (state === 'merged') {
    return <GitMerge className="size-3 shrink-0 text-muted-foreground" />
  }
  return <GitBranch className="size-3 shrink-0 text-muted-foreground" />
}

function CoderRoleBranchChip({
  group,
  branchItem,
  bot,
  hasReviewer,
  requesting,
  merging,
  onRequestReview,
  onMerge
}: {
  group: BotGroup
  branchItem: BotGroupRoleBranchStatus
  bot: Bot | undefined
  hasReviewer: boolean
  requesting: boolean
  merging: boolean
  onRequestReview: () => void
  onMerge: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const displayName = bot?.name ?? branchItem.botName
  const shortBranch = branchItem.roleBranch.split('/').at(-1) || branchItem.roleBranch
  const stateLabel = formatRoleBranchStateLabel(branchItem, t)
  const canMerge = canMergeCoderRoleBranch(branchItem, hasReviewer)
  const canRequest = canRequestCoderRoleReview(branchItem, hasReviewer)
  const busy = requesting || merging

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="xs-compact"
          className="max-w-64"
          data-bot-group-role-branch-chip={branchItem.botId}
          data-role-branch-state={branchItem.state}
        >
          {bot ? (
            <BotAvatar bot={bot} className="size-3.5 rounded-xs text-3xs" />
          ) : (
            <BotAvatarTile
              src={null}
              fallback={displayName.slice(0, 1).toUpperCase()}
              className="size-3.5 rounded-xs text-3xs"
            />
          )}
          <span className="max-w-28 shrink-0 truncate font-medium text-foreground">
            {displayName}
          </span>
          <span className="max-w-24 truncate font-mono text-3xs text-muted-foreground">
            {shortBranch}
          </span>
          <span aria-hidden="true" className="text-muted-foreground">
            ·
          </span>
          {busy ? (
            <span className="inline-flex shrink-0 text-muted-foreground">
              <LoadingSpinner className="size-3" />
            </span>
          ) : (
            <RoleBranchStateIcon state={branchItem.state} />
          )}
          <span
            className={cn(
              'shrink-0 text-2xs font-medium',
              branchItem.state === 'approved'
                ? 'text-status-success'
                : branchItem.state === 'conflict'
                  ? 'text-destructive'
                  : branchItem.state === 'review_pending' ||
                      branchItem.state === 'changes_requested'
                    ? 'text-status-warning-text'
                    : 'text-muted-foreground'
            )}
          >
            {stateLabel}
          </span>
          <ChevronDown className="size-2.5 shrink-0 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        density="compact"
        className="w-64"
        data-bot-group-role-branch-menu={branchItem.botId}
      >
        <DropdownMenuLabel>
          <div className="space-y-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-foreground">@{displayName}</span>
              <RoleBranchStateBadge branchItem={branchItem} />
            </div>
            <div className="truncate font-mono text-2xs font-normal text-muted-foreground">
              {branchItem.roleBranch} → {branchItem.baseBranch}
            </div>
            {branchItem.diffStatSummary ? (
              <div className="truncate font-mono text-3xs font-normal text-muted-foreground">
                {branchItem.diffStatSummary}
              </div>
            ) : null}
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          data-bot-group-open-role-worktree={branchItem.botId}
          onSelect={() =>
            openBotGroupRoleWorktree(
              branchItem.roleWorktreeWorkspaceId || branchItem.worktreeId,
              group.hostId
            )
          }
        >
          <ArrowUpRight />
          <span>{t('bots.groups.merge.openRoleWorktree', 'Open role worktree')}</span>
        </DropdownMenuItem>
        {hasReviewer ? (
          <DropdownMenuItem
            disabled={!canRequest || busy}
            data-bot-group-request-review={branchItem.botId}
            onSelect={onRequestReview}
          >
            <GitPullRequest />
            <span>
              {branchItem.state === 'changes_requested' || branchItem.state === 'conflict'
                ? t('bots.groups.merge.reRequestReview', 'Re-request review')
                : t('bots.groups.merge.requestReview', 'Request review')}
            </span>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          disabled={!canMerge || busy}
          data-bot-group-merge-branch={branchItem.botId}
          onSelect={onMerge}
        >
          <GitMerge />
          <span>
            {t('bots.groups.merge.mergeIntoBase', 'Merge into {{baseBranch}}', {
              baseBranch: branchItem.baseBranch
            })}
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function BotGroupRoleBranchBar({
  group,
  bots,
  controller
}: {
  group: BotGroup
  bots: readonly Bot[]
  controller: BotGroupRoleBranchesController
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!controller.enabled) {
    return null
  }
  const isAuto = controller.mergePolicy === 'auto-after-review'
  const policyLabel = isAuto
    ? t('bots.groups.merge.policyAutoShort', 'Auto-merge after review')
    : t('bots.groups.merge.policyManualShort', 'Manual confirm')
  const baseBranchLabel =
    controller.baseBranch ?? t('bots.groups.merge.baseBranchFallback', 'the base branch')

  return (
    <div
      data-bot-group-role-branch-bar=""
      className="flex flex-wrap items-center justify-between gap-2 border-t border-border/40 bg-muted/15 px-4 py-1"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        <span className="inline-flex shrink-0 items-center gap-1 text-2xs text-chat-foreground-faint">
          <GitBranch className="size-3 text-muted-foreground" />
          <span>{t('bots.groups.merge.roleBranchesLabel', 'Role worktrees')}</span>
        </span>
        {controller.branches.map((branchItem) => {
          const bot = bots.find(
            (candidate) => candidate.id === branchItem.botId && candidate.hostId === group.hostId
          )
          return (
            <CoderRoleBranchChip
              key={branchItem.botId}
              group={group}
              branchItem={branchItem}
              bot={bot}
              hasReviewer={controller.hasReviewer}
              requesting={controller.requestingBotId === branchItem.botId}
              merging={controller.mergingBotId === branchItem.botId}
              onRequestReview={() => void controller.requestReview(branchItem.botId)}
              onMerge={() => void controller.mergeRoleBranch(branchItem.botId)}
            />
          )
        })}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {isAuto && controller.verifyCommand ? (
          <Badge
            variant="secondary"
            title={controller.verifyCommand}
            data-bot-group-verify-badge=""
          >
            <span className="max-w-36 truncate font-mono">
              {t('bots.groups.merge.verifyBadge', 'Verify: {{command}}', {
                command: controller.verifyCommand
              })}
            </span>
          </Badge>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="xs-compact"
              disabled={controller.updatingPolicy}
              data-bot-group-merge-policy-trigger=""
              data-merge-policy={controller.mergePolicy}
            >
              {controller.updatingPolicy ? (
                <LoadingSpinner className="size-3" />
              ) : (
                <GitMerge className="size-3 text-muted-foreground" />
              )}
              <span>{policyLabel}</span>
              <ChevronDown className="size-2.5 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72" data-bot-group-merge-policy-menu="">
            <DropdownMenuLabel>
              {t('bots.groups.merge.policyLabel', 'Merge policy')}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={controller.mergePolicy}
              onValueChange={(value) => {
                const nextPolicy: BotGroupMergePolicy =
                  value === 'auto-after-review' ? 'auto-after-review' : 'manual-confirm'
                void controller.updateMergePolicy(nextPolicy)
              }}
            >
              <DropdownMenuRadioItem
                value="manual-confirm"
                indicator="check"
                data-bot-group-merge-policy-option="manual-confirm"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-medium text-foreground">
                    {t('bots.groups.merge.policyManualShort', 'Manual confirm')}
                  </span>
                  <span className="text-2xs text-muted-foreground">
                    {controller.hasReviewer
                      ? t(
                          'bots.groups.merge.policyManualHint',
                          'Show Merge into {{baseBranch}} once @reviewer approves',
                          { baseBranch: baseBranchLabel }
                        )
                      : t(
                          'bots.groups.merge.policyManualNoReviewerHint',
                          'Show Merge into {{baseBranch}} once a coder branch has commits',
                          { baseBranch: baseBranchLabel }
                        )}
                  </span>
                </div>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem
                value="auto-after-review"
                indicator="check"
                disabled={!controller.hasReviewer && !isAuto}
                data-bot-group-merge-policy-option="auto-after-review"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-medium text-foreground">
                    {t('bots.groups.merge.policyAutoShort', 'Auto-merge after review')}
                  </span>
                  <span className="text-2xs text-muted-foreground">
                    {!controller.hasReviewer
                      ? t(
                          'bots.groups.merge.policyAutoNeedsReviewer',
                          'Add a reviewer member to enable auto-merge'
                        )
                      : controller.verifyCommand
                        ? t(
                            'bots.groups.merge.policyAutoWithVerifyHint',
                            'Merge into {{baseBranch}} when @reviewer approves and {{command}} passes',
                            {
                              baseBranch: baseBranchLabel,
                              command: controller.verifyCommand
                            }
                          )
                        : t(
                            'bots.groups.merge.policyAutoHint',
                            'Merge into {{baseBranch}} automatically when @reviewer approves',
                            { baseBranch: baseBranchLabel }
                          )}
                  </span>
                </div>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              data-bot-group-configure-merge-settings=""
              onSelect={() => openBotGroupDialog({ group, focusProjectPicker: true })}
            >
              <Settings />
              <span>{t('bots.groups.merge.configureSettings', 'Configure merge settings…')}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
