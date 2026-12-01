import React from 'react'
import { AlertTriangle, CheckCircle2, Clock, GitBranch, GitMerge } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { BotGroupRoleBranchStatus } from '../../../../shared/bots/bot-group'
import { formatRoleBranchStateLabel } from './bot-group-role-branch-state'

export function RoleBranchStateBadge({
  branchItem,
  showReviewer = false
}: {
  branchItem: Pick<
    BotGroupRoleBranchStatus,
    'state' | 'aheadCount' | 'dirtyFileCount' | 'reviewerBotName'
  >
  showReviewer?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const label =
    showReviewer && branchItem.state === 'approved' && branchItem.reviewerBotName
      ? t('bots.groups.merge.stateApprovedBy', 'Approved by @{{reviewer}}', {
          reviewer: branchItem.reviewerBotName
        })
      : formatRoleBranchStateLabel(branchItem, t)
  switch (branchItem.state) {
    case 'approved':
      return (
        <Badge variant="outline">
          <CheckCircle2 className="text-status-success" />
          <span>{label}</span>
        </Badge>
      )
    case 'conflict':
      return (
        <Badge variant="outline">
          <AlertTriangle className="text-destructive" />
          <span>{label}</span>
        </Badge>
      )
    case 'review_pending':
    case 'changes_requested':
      return (
        <Badge variant="warning">
          <Clock />
          <span>{label}</span>
        </Badge>
      )
    case 'merged':
      return (
        <Badge variant="outline">
          <GitMerge />
          <span>{label}</span>
        </Badge>
      )
    case 'ahead':
    case 'clean':
      return (
        <Badge variant="outline">
          <GitBranch />
          <span>{label}</span>
        </Badge>
      )
  }
}

export function ConflictFileBadges({
  files,
  limit,
  centered = false
}: {
  files: readonly string[]
  limit?: number
  centered?: boolean
}): React.JSX.Element | null {
  if (files.length === 0) {
    return null
  }
  const shown = limit === undefined ? files : files.slice(0, limit)
  return (
    <div
      className={
        centered
          ? 'flex flex-wrap items-center justify-center gap-1'
          : 'flex flex-wrap items-center gap-1'
      }
    >
      {shown.map((fileItem) => (
        <Badge key={fileItem} variant="outline" title={fileItem}>
          <span className="max-w-56 truncate font-mono text-3xs">{fileItem}</span>
        </Badge>
      ))}
      {files.length > shown.length ? (
        <Badge variant="outline" title={files.slice(shown.length).join('\n')}>
          <span className="font-mono text-3xs">+{files.length - shown.length}</span>
        </Badge>
      ) : null}
    </div>
  )
}
