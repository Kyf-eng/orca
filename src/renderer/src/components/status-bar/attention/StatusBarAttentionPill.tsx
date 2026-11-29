import React, { useState } from 'react'
import { AlertCircle, CheckCircle2, Download, Loader2, RotateCcw } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { agentCliUpdateHostTarget } from '@/store/slices/runtime-host-updates/agent-cli-updates'
import { agentCliUpdateStartable } from '../../../../../shared/agent-launch/installation/agent-cli-update-runs'
import { requestSkillFreshnessUpdateDialog } from '../../skills/freshness/skill-freshness-update-dialog'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '../composition/status-bar-context-menu-policy'
import { runAgentCliUpdateRow, type AgentCliUpdateGroup } from '../updates/AgentCliUpdateList'
import {
  summarizeAttention,
  type AttentionHeadline,
  type AttentionUpdateFact
} from './attention-summary'
import type { AttentionUpdateId, AttentionUpdateNotice } from './attention-update-notices'
import {
  StatusBarAttentionPopoverBody,
  type AttentionHostRow,
  type AttentionPopoverActions
} from './StatusBarAttentionPopover'
import { useStatusBarAttention } from './use-status-bar-attention'

function headlineIcon(headline: AttentionHeadline): React.ReactNode {
  switch (headline.kind) {
    case 'resume':
      return <RotateCcw className="size-3" />
    case 'resuming':
      return <Loader2 className="size-3 animate-spin" />
    case 'failed':
      return <AlertCircle className="size-3 text-status-warning-text" />
    case 'resumed':
      return <CheckCircle2 className="size-3 text-status-success" />
    case 'updates':
      return <Download className="size-3" />
  }
}

function headlineLabel(headline: AttentionHeadline): string {
  return headline.kind === 'resuming'
    ? `${headline.done}/${headline.total}`
    : String(headline.count)
}

function headlineAria(headline: AttentionHeadline, t: Translate): string {
  switch (headline.kind) {
    case 'resume':
      return t(
        'auto.components.status.bar.NativeChatResumeStatusSegment.labelCount',
        '{{count}} agents to resume',
        {
          count: headline.count,
          defaultValue_one: '{{count}} agent to resume'
        }
      )
    case 'resuming':
      return t(
        'auto.components.status.bar.NativeChatResumeStatusSegment.resumingProgressLabel',
        'Resuming agents {{value0}}/{{value1}}',
        { value0: headline.done, value1: headline.total }
      )
    case 'failed':
      // Why: an unconfirmed agent may still be working, so it is never called failed.
      return headline.unconfirmed
        ? t('statusBar.attention.agentsToCheck', '{{count}} agents to check', {
            count: headline.count,
            defaultValue_one: '{{count}} agent to check'
          })
        : t(
            'auto.components.status.bar.NativeChatResumeStatusSegment.chatsFailedLabel',
            '{{count}} agents failed to resume',
            { count: headline.count, defaultValue_one: '{{count}} agent failed to resume' }
          )
    case 'resumed':
      return t(
        'auto.components.status.bar.NativeChatResumeStatusSegment.resumedLabelCount',
        '{{count}} agents resumed',
        { count: headline.count, defaultValue_one: '{{count}} agent resumed' }
      )
    case 'updates':
      return t('statusBar.attention.updatesCount', '{{count}} updates', {
        count: headline.count,
        defaultValue_one: '{{count}} update'
      })
  }
}

export type StatusBarAttentionInput = Readonly<{
  hosts: readonly AttentionHostRow[]
  notices: readonly AttentionUpdateNotice[]
  cliGroups: readonly AgentCliUpdateGroup[]
  cliFact: AttentionUpdateFact | null
}>

/** What the pill does when a row is pressed; the pill closes itself around these. */
export type StatusBarAttentionHandlers = Readonly<{
  onOpen: () => void
  onShowHost: (key: string) => void
  onResumeHost: (key: string) => void
  onRetryHost: (key: string) => void
  onResumeAll: () => void
  onOpenUpdate: (id: AttentionUpdateId) => void
  onUpdateCli: AttentionPopoverActions['onUpdateCli']
  onUpdateAllClis: () => void
}>

function OpenablePill({
  input,
  headline,
  dot,
  handlers
}: {
  input: StatusBarAttentionInput
  headline: AttentionHeadline
  dot: boolean
  handlers: StatusBarAttentionHandlers
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const closing =
    <A extends unknown[]>(run: (...args: A) => void) =>
    (...args: A): void => {
      setOpen(false)
      run(...args)
    }
  const actions: AttentionPopoverActions = {
    onShowHost: closing(handlers.onShowHost),
    onResumeHost: closing(handlers.onResumeHost),
    onRetryHost: closing(handlers.onRetryHost),
    onResumeAll: closing(handlers.onResumeAll),
    onOpenUpdate: closing(handlers.onOpenUpdate),
    // Updating a CLI keeps the list open, as its own popover did, so progress stays in view.
    onUpdateCli: handlers.onUpdateCli,
    onUpdateAllClis: handlers.onUpdateAllClis
  }
  const aria = dot
    ? t('statusBar.attention.ariaWithMore', '{{headline}}, more waiting', {
        headline: headlineAria(headline, t)
      })
    : headlineAria(headline, t)
  const tooltip =
    headline.kind === 'updates'
      ? t('statusBar.attention.updates', 'Updates')
      : t('statusBar.attention.agents', 'Agents')
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          handlers.onOpen()
        }
        setOpen(next)
      }}
    >
      {/* The tooltip stays closed while the popover is open, so the two never overlap. */}
      <Tooltip open={open ? false : undefined}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-status-bar-attention=""
              {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
              // Why -ml-1: keeps the strip's 12px item gap rather than the bar's 16px.
              className="-ml-1 inline-flex h-[18px] shrink-0 cursor-pointer items-center gap-1 rounded-full bg-foreground/[0.06] px-1.5 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring data-[state=open]:bg-foreground/10"
              aria-label={aria}
            >
              <span className="relative inline-flex">
                {headlineIcon(headline)}
                {dot ? (
                  // Why: warning-text, not warning, keeps 3:1 against the light bar.
                  <span
                    aria-hidden
                    data-attention-dot=""
                    className="pointer-events-none absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-status-warning-text ring-1 ring-[var(--bg-titlebar,var(--card))]"
                  />
                ) : null}
              </span>
              <span className="text-[11px] tabular-nums text-foreground">
                {headlineLabel(headline)}
              </span>
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>
          {tooltip}
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
        side="top"
        align="end"
        sideOffset={6}
        aria-label={t('statusBar.attention.popoverLabel', 'Agents and updates')}
        className="w-80 max-w-[calc(100vw-1rem)]"
      >
        {/* Why a wrapper: the popover owns its own styling; the scroll box lives inside it. */}
        <div className="max-h-[min(32rem,var(--radix-popover-content-available-height))] overflow-y-auto scrollbar-sleek">
          <StatusBarAttentionPopoverBody
            hosts={input.hosts}
            notices={input.notices}
            cliGroups={input.cliGroups}
            actions={actions}
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** One pill at the bar's right edge: the most pressing agent count, a dot for anything else.
 *  Nothing renders when nothing waits, which also drops the popover's open state, so new
 *  attention never reopens it on its own. */
export function StatusBarAttentionPillPresenter({
  input,
  handlers
}: {
  input: StatusBarAttentionInput
  handlers: StatusBarAttentionHandlers
}): React.JSX.Element | null {
  const { headline, dot } = summarizeAttention(
    input.hosts.map((host) => host.summary),
    input.cliFact ? [...input.notices, input.cliFact] : input.notices
  )
  return headline ? (
    <OpenablePill input={input} headline={headline} dot={dot} handlers={handlers} />
  ) : null
}

function openUpdate(id: AttentionUpdateId): void {
  const state = useAppStore.getState()
  if (id === 'app') {
    state.setUpdateCardCollapsed(false)
  } else if (id === 'servers') {
    state.setRemoteServerUpdateDialogOpen(true)
  } else {
    requestSkillFreshnessUpdateDialog()
  }
}

/** Replaces the resume and update status items; each row runs the action its item had. */
export function StatusBarAttentionPill(): React.JSX.Element | null {
  const attention = useStatusBarAttention()
  const { hosts, cliGroups } = attention
  const hostByKey = (key: string) => hosts.find((host) => host.key === key)
  const handlers: StatusBarAttentionHandlers = {
    // A CLI the user updated in a terminal clears once its host is asked again.
    onOpen: () => {
      const { checkAgentCliUpdatesOnOpen } = useAppStore.getState()
      for (const group of cliGroups) {
        void checkAgentCliUpdatesOnOpen(agentCliUpdateHostTarget(group.hostKey))
      }
    },
    onShowHost: (key) => void hostByKey(key)?.store.reopenNativeChatRestartOffer(),
    onResumeHost: (key) => {
      const host = hostByKey(key)
      if (host) {
        void host.store.continueNativeChatRestartOffer(host.summary.pendingIds)
      }
    },
    onRetryHost: (key) => {
      const host = hostByKey(key)
      if (host) {
        void host.store.continueNativeChatRestartOffer(host.summary.retryIds)
      }
    },
    onResumeAll: () => {
      for (const host of hosts) {
        if (host.summary.pendingIds.length > 0) {
          void host.store.continueNativeChatRestartOffer(host.summary.pendingIds)
        }
      }
    },
    onOpenUpdate: openUpdate,
    onUpdateCli: runAgentCliUpdateRow,
    onUpdateAllClis: () => {
      cliGroups
        .flatMap((group) => group.rows)
        .filter(agentCliUpdateStartable)
        .forEach(runAgentCliUpdateRow)
    }
  }
  return <StatusBarAttentionPillPresenter input={attention} handlers={handlers} />
}
