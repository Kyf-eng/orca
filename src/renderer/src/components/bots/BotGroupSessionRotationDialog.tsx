import React from 'react'
import { AlertTriangle, GitBranch, RefreshCw, Rocket } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup, BotGroupRotateSessionResult } from '../../../../shared/bots/bot-group'
import { BotAvatar } from './BotAvatar'
import type { BotGroupSession } from './BotGroupSessionReader'
import { formatBotGroupRuntimeSummary } from './bot-group-member-capacity'
import { botAgentLabel } from './bot-presentation'
import {
  BOT_DEFAULT_RUNTIME_VALUE,
  useBotGroupSessionRotation,
  type BotGroupRotationRequest
} from './use-bot-group-session-rotation'

export function BotGroupSessionRotationDialog({
  group,
  threadId,
  request,
  bots,
  sessions,
  onRotated,
  onClose
}: {
  group: BotGroup
  threadId?: string
  request: BotGroupRotationRequest
  bots: readonly Bot[]
  sessions?: ReadonlyMap<string, BotGroupSession>
  onRotated?: (result: BotGroupRotateSessionResult) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const state = useBotGroupSessionRotation({
    group,
    threadId,
    request,
    bots,
    sessions,
    onRotated,
    onClose
  })
  const isPhase = request.mode === 'phase'
  const memberName =
    state.targetBot?.name ?? (request.mode === 'single_member' ? request.botId : '')
  const hasInFlight = state.inFlightBotNames.length > 0
  const defaultRuntimeLabel = state.targetBot
    ? formatBotGroupRuntimeSummary(state.targetBot.agent, state.targetBot.launch?.model)
    : botAgentLabel('claude')
  const phaseMembers = state.prepared?.targetMembers ?? []
  const unmergedMembers = phaseMembers.filter(
    (m) => (m.unmergedCommitCount ?? 0) > 0 || (m.dirtyFileCount ?? 0) > 0
  )
  const baseBranchName =
    group.projectConfig?.baseBranch ?? t('bots.groups.merge.baseBranchFallback', 'the base branch')

  return (
    <Dialog open onOpenChange={(open) => !open && !state.rotating && onClose()}>
      <DialogContent
        size="form"
        scrollable
        busy={state.rotating}
        data-bot-group-rotation-dialog={request.mode}
      >
        <DialogHeader>
          <div className="flex items-center gap-2">
            {isPhase ? (
              <Rocket className="size-4 shrink-0 text-muted-foreground" />
            ) : state.targetBot ? (
              <BotAvatar bot={state.targetBot} className="size-5 rounded-sm text-xs" />
            ) : (
              <RefreshCw className="size-4 shrink-0 text-muted-foreground" />
            )}
            <DialogTitle>
              {isPhase
                ? t('bots.groups.rotation.phaseDialogTitle', 'Start Phase #{{phase}}', {
                    phase: String(state.nextPhase)
                  })
                : t('bots.groups.rotation.memberDialogTitle', 'Rotate session for @{{name}}', {
                    name: memberName
                  })}
            </DialogTitle>
          </div>
          <DialogDescription>
            {isPhase
              ? t(
                  'bots.groups.rotation.phaseDialogDescription',
                  'Moves all {{count}} members in “{{group}}” to fresh sessions with a compact milestone handoff card. Previous sessions remain viewable in the room timeline.',
                  {
                    count: group.members.length,
                    group: group.name
                  }
                )
              : t(
                  'bots.groups.rotation.memberDialogDescription',
                  'Starts a fresh session in this room while keeping @{{name}}’s role, SOUL.md, and MEMORY.md unchanged.',
                  { name: memberName }
                )}
          </DialogDescription>
        </DialogHeader>

        {!isPhase ? (
          <div className="grid gap-3 sm:grid-cols-2" data-bot-group-runtime-override="">
            <div className="space-y-1.5">
              <Label htmlFor="bot-group-rotation-agent">
                {t('bots.groups.rotation.runtimeAgentLabel', 'Session CLI')}
              </Label>
              <Select
                value={state.overrideChoice}
                onValueChange={state.setOverrideChoice}
                disabled={state.rotating}
              >
                <SelectTrigger
                  id="bot-group-rotation-agent"
                  size="sm"
                  className="w-full"
                  data-bot-group-rotation-agent-trigger=""
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="start">
                  <SelectItem value={BOT_DEFAULT_RUNTIME_VALUE}>
                    {t('bots.groups.rotation.botDefaultOption', 'Bot default ({{runtime}})', {
                      runtime: defaultRuntimeLabel
                    })}
                  </SelectItem>
                  {state.agentOptions.map((agent) => (
                    <SelectItem key={agent} value={agent}>
                      {botAgentLabel(agent)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-group-rotation-model">
                {t('bots.groups.rotation.runtimeModelLabel', 'Model override (optional)')}
              </Label>
              <Input
                id="bot-group-rotation-model"
                value={state.overrideModel}
                onChange={(event) => state.setOverrideModel(event.target.value)}
                disabled={state.rotating}
                autoComplete="off"
                spellCheck={false}
                placeholder={t('bots.groups.rotation.runtimeModelPlaceholder', 'CLI default model')}
                data-bot-group-rotation-model-input=""
              />
            </div>
          </div>
        ) : phaseMembers.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {phaseMembers.map((member) => (
              <Badge key={member.botId} variant="secondary">
                @{member.botName} · {botAgentLabel(member.nextAgent)}
              </Badge>
            ))}
          </div>
        ) : null}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="bot-group-handoff-markdown">
              {t('bots.groups.rotation.handoffLabel', 'Compact handoff card')}
            </Label>
            <div className="flex items-center gap-2">
              {state.showLoadingSpinner ? (
                <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
                  <LoadingSpinner className="size-3" />
                  {t('bots.groups.rotation.generatingPreview', 'Preparing…')}
                </span>
              ) : null}
              {state.isDirty && state.prepared ? (
                <Button
                  type="button"
                  variant="link-muted"
                  size="inlineText"
                  disabled={state.rotating}
                  onClick={state.resetMarkdown}
                >
                  {t('bots.groups.rotation.resetHandoff', 'Reset to suggested')}
                </Button>
              ) : null}
            </div>
          </div>
          <Textarea
            id="bot-group-handoff-markdown"
            variant="code"
            rows={10}
            value={state.handoffMarkdown}
            onChange={(event) => state.updateMarkdown(event.target.value)}
            disabled={state.rotating}
            placeholder={t(
              'bots.groups.rotation.handoffPlaceholder',
              '## 已完成\n- ...\n\n## 下一步待办\n- ...'
            )}
            data-bot-group-handoff-textarea=""
          />
          <p className="text-2xs text-muted-foreground">
            {t(
              'bots.groups.rotation.handoffHelper',
              'Injected into the new session’s opening context (300–600 tokens) without replaying older room messages.'
            )}
          </p>
        </div>

        {unmergedMembers.length > 0 ? (
          <div
            role="alert"
            data-bot-group-rotation-unmerged-warning=""
            className="flex items-start gap-2.5 rounded-md border border-status-warning-border bg-status-warning-background px-3 py-2.5 text-xs text-foreground"
          >
            <GitBranch className="mt-0.5 size-4 shrink-0 text-status-warning-text" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="font-medium text-foreground">
                {isPhase
                  ? t(
                      'bots.groups.rotation.unmergedPhaseTitle',
                      'Unmerged coder worktree changes detected'
                    )
                  : t(
                      'bots.groups.rotation.unmergedMemberTitle',
                      'Unmerged worktree changes on @{{name}}',
                      { name: memberName }
                    )}
              </p>
              <ul className="space-y-1">
                {unmergedMembers.map((memberItem) => {
                  const unmergedCount = memberItem.unmergedCommitCount ?? 0
                  const dirtyCount = memberItem.dirtyFileCount ?? 0
                  const details: string[] = []
                  if (unmergedCount === 1) {
                    details.push(
                      t('bots.groups.rotation.unmergedCommitsSingle', '1 unmerged commit')
                    )
                  } else if (unmergedCount > 1) {
                    details.push(
                      t('bots.groups.rotation.unmergedCommitsCount', '{{count}} unmerged commits', {
                        count: unmergedCount
                      })
                    )
                  }
                  if (dirtyCount === 1) {
                    details.push(t('bots.groups.rotation.dirtyFilesSingle', '1 uncommitted file'))
                  } else if (dirtyCount > 1) {
                    details.push(
                      t('bots.groups.rotation.dirtyFilesCount', '{{count}} uncommitted files', {
                        count: dirtyCount
                      })
                    )
                  }
                  return (
                    <li
                      key={memberItem.botId}
                      data-bot-group-rotation-unmerged-member={memberItem.botId}
                      className="min-w-0"
                    >
                      <div className="flex min-w-0 items-center gap-1.5 text-foreground">
                        <span className="shrink-0 font-medium">@{memberItem.botName}</span>
                        {memberItem.roleBranch ? (
                          <span
                            className="truncate font-mono text-2xs text-muted-foreground"
                            title={memberItem.roleBranch}
                          >
                            {memberItem.roleBranch}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-muted-foreground">{details.join(' · ')}</div>
                    </li>
                  )
                })}
              </ul>
              <p className="text-muted-foreground">
                {isPhase
                  ? t(
                      'bots.groups.rotation.unmergedPhaseBody',
                      'Starting Phase #{{phase}} fast-forwards clean coder worktrees to {{baseBranch}} while keeping unmerged or uncommitted branch changes intact. Merge ready branches first if they belong in {{baseBranch}}.',
                      {
                        phase: String(state.nextPhase),
                        baseBranch: baseBranchName
                      }
                    )
                  : t(
                      'bots.groups.rotation.unmergedMemberBody',
                      'Rotating starts a fresh session in @{{name}}’s role worktree while keeping existing branch files intact.',
                      { name: memberName }
                    )}
              </p>
            </div>
          </div>
        ) : null}

        {hasInFlight ? (
          <div
            role="alert"
            data-bot-group-rotation-inflight-warning=""
            className="flex items-start gap-2.5 rounded-md border border-status-warning-border bg-status-warning-background px-3 py-2.5 text-xs text-foreground"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-warning-text" />
            <div className="space-y-1">
              <p className="font-medium text-foreground">
                {t('bots.groups.rotation.inFlightTitle', 'Turn currently running: {{names}}', {
                  names: state.inFlightBotNames.map((name) => `@${name}`).join(', ')
                })}
              </p>
              <p className="text-muted-foreground">
                {t(
                  'bots.groups.rotation.inFlightBody',
                  'Wait for the active turn to finish so partial edits settle cleanly, or abort the running turn and rotate immediately.'
                )}
              </p>
            </div>
          </div>
        ) : null}

        {state.previewError || state.rotateError ? (
          <p role="alert" className="text-xs text-destructive">
            {state.rotateError ?? state.previewError}
          </p>
        ) : null}

        <DialogFooter>
          {hasInFlight ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-dialog-cancel=""
                disabled={state.rotating}
                onClick={onClose}
              >
                {t('bots.groups.rotation.waitForTurn', 'Wait for turn to finish')}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                data-bot-group-rotation-abort-confirm=""
                disabled={state.rotating || (state.loadingPreview && !state.handoffMarkdown)}
                onClick={() => void state.submit(true)}
              >
                {state.rotating
                  ? t('bots.groups.rotation.rotating', 'Rotating…')
                  : t('bots.groups.rotation.abortAndRotate', 'Abort running turn & rotate')}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-dialog-cancel=""
                disabled={state.rotating}
                onClick={onClose}
              >
                {t('bots.groups.rotation.cancel', 'Cancel')}
              </Button>
              <Button
                type="button"
                size="sm"
                data-bot-group-rotation-confirm=""
                disabled={state.rotating || (state.loadingPreview && !state.handoffMarkdown)}
                onClick={() => void state.submit(false)}
              >
                {state.rotating
                  ? t('bots.groups.rotation.rotating', 'Rotating…')
                  : isPhase
                    ? t('bots.groups.rotation.confirmPhase', 'Start Phase #{{phase}}', {
                        phase: String(state.nextPhase)
                      })
                    : t('bots.groups.rotation.confirmMember', 'Rotate session')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
