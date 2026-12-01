import React from 'react'
import { AlertTriangle, ArrowUpRight, CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { BotGroup, BotGroupMergeEvent } from '../../../../shared/bots/bot-group'
import { ConflictFileBadges } from './BotGroupRoleBranchStateBadge'
import { openBotGroupRoleWorktree } from './bot-group-role-branch-state'

export function BotGroupMergeDivider({
  group,
  event
}: {
  group: Pick<BotGroup, 'id' | 'hostId' | 'members'>
  event: BotGroupMergeEvent
}): React.JSX.Element {
  const t = useTranslate()

  if (event.kind === 'branch_merged') {
    const shortSha = event.mergedCommitSha.slice(0, 7)
    const primaryLine = t(
      'bots.groups.merge.dividerBranchMerged',
      'Merged @{{name}} ({{branch}}) into {{baseBranch}}@{{sha}}',
      {
        name: event.coderBotName,
        branch: event.roleBranch,
        baseBranch: event.baseBranch,
        sha: shortSha
      }
    )
    const metaSegments: string[] = []
    if (event.autoMerged) {
      metaSegments.push(t('bots.groups.merge.dividerAutoMergedSuffix', 'Auto-merged'))
    }
    if (event.verifyCommand && event.verifyExitCode === 0) {
      metaSegments.push(t('bots.groups.merge.dividerVerifiedSuffix', 'Checks passed'))
    }
    if (event.syncedBotIds.length > 0) {
      metaSegments.push(t('bots.groups.merge.dividerWorktreesSynced', 'Coder worktrees synced'))
    }

    return (
      <div data-bot-group-merge-divider="branch_merged" className="flex items-center gap-3 py-1">
        <span aria-hidden="true" className="h-px min-w-6 flex-1 bg-border/70" />
        <div className="flex min-w-0 flex-wrap items-center justify-center gap-1.5 text-xs text-chat-foreground-faint">
          <CheckCircle2 className="size-3.5 shrink-0 text-status-success" />
          <span className="font-medium text-chat-foreground">{primaryLine}</span>
          {metaSegments.map((segment) => (
            <React.Fragment key={segment}>
              <span aria-hidden="true" className="text-chat-foreground-faint">
                ·
              </span>
              <span>{segment}</span>
            </React.Fragment>
          ))}
        </div>
        <span aria-hidden="true" className="h-px min-w-6 flex-1 bg-border/70" />
      </div>
    )
  }

  const conflictCount = event.conflictFiles.length
  const primaryLine =
    conflictCount === 1
      ? t('bots.groups.merge.dividerMergeConflictSingle', 'Merge conflict on {{branch}} (1 file)', {
          branch: event.roleBranch
        })
      : t(
          'bots.groups.merge.dividerMergeConflict',
          'Merge conflict on {{branch}} ({{count}} files)',
          {
            branch: event.roleBranch,
            count: conflictCount
          }
        )
  const coderWorkspaceId = group.members.find(
    (memberItem) => memberItem.botId === event.coderBotId
  )?.roleWorktreeWorkspaceId
  const bouncedName = event.bouncedToBotId
    ? (event.bouncedToBotName ?? event.coderBotName)
    : undefined

  return (
    <div data-bot-group-merge-divider="merge_conflict" className="space-y-1.5 py-1">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="h-px min-w-6 flex-1 bg-border/70" />
        <div className="flex min-w-0 flex-wrap items-center justify-center gap-1.5 text-xs text-chat-foreground-faint">
          <AlertTriangle className="size-3.5 shrink-0 text-status-warning-text" />
          <span className="font-medium text-chat-foreground">{primaryLine}</span>
          {event.mainCheckoutClean ? (
            <>
              <span aria-hidden="true" className="text-chat-foreground-faint">
                ·
              </span>
              <span>
                {t('bots.groups.merge.dividerMainCheckoutClean', 'Main checkout kept clean')}
              </span>
            </>
          ) : null}
          {bouncedName ? (
            <>
              <span aria-hidden="true" className="text-chat-foreground-faint">
                ·
              </span>
              <span>
                {t('bots.groups.merge.dividerBouncedTo', 'Bounced to @{{name}}', {
                  name: bouncedName
                })}
              </span>
            </>
          ) : null}
          {coderWorkspaceId ? (
            <>
              <span aria-hidden="true" className="text-chat-foreground-faint">
                ·
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs-compact"
                data-bot-group-conflict-open-worktree={event.coderBotId}
                onClick={() => openBotGroupRoleWorktree(coderWorkspaceId, group.hostId)}
              >
                <ArrowUpRight />
                <span>{t('bots.groups.merge.openWorktreeShort', 'Open worktree')}</span>
              </Button>
            </>
          ) : null}
        </div>
        <span aria-hidden="true" className="h-px min-w-6 flex-1 bg-border/70" />
      </div>
      <ConflictFileBadges files={event.conflictFiles} limit={6} centered />
    </div>
  )
}
