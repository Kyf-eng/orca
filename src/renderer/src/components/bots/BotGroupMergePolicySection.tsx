import React from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { BotGroupMergePolicy } from '../../../../shared/bots/bot-group'

export function BotGroupMergePolicySection({
  mergePolicy,
  onMergePolicyChange,
  verifyCommand,
  onVerifyCommandChange,
  hasReviewer,
  disabled
}: {
  mergePolicy: BotGroupMergePolicy
  onMergePolicyChange: (next: BotGroupMergePolicy) => void
  verifyCommand: string
  onVerifyCommandChange: (next: string) => void
  hasReviewer: boolean
  disabled?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const isAuto = mergePolicy === 'auto-after-review'
  return (
    <div className="space-y-2.5" data-bot-group-dialog-merge-settings="">
      <div className="space-y-1">
        <Label htmlFor="bot-group-merge-policy">
          {t('bots.groups.merge.policyLabel', 'Merge policy')}
        </Label>
        <Select
          value={mergePolicy}
          disabled={disabled}
          onValueChange={(value) =>
            onMergePolicyChange(
              value === 'auto-after-review' ? 'auto-after-review' : 'manual-confirm'
            )
          }
        >
          <SelectTrigger
            id="bot-group-merge-policy"
            size="sm"
            className="w-full"
            data-bot-group-dialog-merge-policy=""
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectItem value="manual-confirm">
              {t('bots.groups.merge.policyManualOption', 'Manual confirm (Default)')}
            </SelectItem>
            <SelectItem value="auto-after-review" disabled={!hasReviewer && !isAuto}>
              {t('bots.groups.merge.policyAutoOption', 'Auto-merge after review')}
            </SelectItem>
          </SelectContent>
        </Select>
        {!hasReviewer ? (
          <p className="text-2xs text-muted-foreground">
            {t(
              'bots.groups.merge.policyAutoNeedsReviewer',
              'Add a reviewer member to enable auto-merge'
            )}
          </p>
        ) : null}
      </div>
      {isAuto ? (
        <div className="space-y-1">
          <Label htmlFor="bot-group-verify-command">
            {t('bots.groups.merge.verifyCommandLabel', 'Verify command (optional)')}
          </Label>
          <Input
            id="bot-group-verify-command"
            variant="code"
            className="h-8"
            value={verifyCommand}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            placeholder={t('bots.groups.merge.verifyCommandPlaceholder', 'e.g. pnpm test')}
            onChange={(event) => onVerifyCommandChange(event.target.value)}
            data-bot-group-verify-command-input=""
          />
          <p className="text-2xs text-muted-foreground">
            {t(
              'bots.groups.merge.verifyCommandHelper',
              'Runs directly without a shell (no &&, pipes, or redirects) before auto-merging; exit 0 required.'
            )}
          </p>
        </div>
      ) : null}
    </div>
  )
}
