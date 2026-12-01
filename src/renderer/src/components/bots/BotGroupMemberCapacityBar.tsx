import React, { useState } from 'react'
import { ArrowUpRight, History, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Progress } from '@/components/ui/progress'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { BotAvatar, BotAvatarTile } from './BotAvatar'
import { openBotGroupArchivedSession } from './bot-group-archived-session-open'
import {
  formatBotGroupCapacityUsageLine,
  formatBotGroupRuntimeSummary,
  type BotGroupMemberCapacityEntry
} from './bot-group-member-capacity'
import { botAgentLabel } from './bot-presentation'

function BotGroupMemberChip({
  group,
  entry,
  bots,
  onRotateMember
}: {
  group: BotGroup
  entry: BotGroupMemberCapacityEntry
  bots: readonly Bot[]
  onRotateMember: (botId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [menuOpen, setMenuOpen] = useState(false)
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const { member, bot, displayName, capacity } = entry
  const archivedSessions = member.archivedSessions
    ? member.archivedSessions.toReversed().slice(0, 5)
    : []
  const usageLine = formatBotGroupCapacityUsageLine(capacity, t)
  const runtimeSummary = formatBotGroupRuntimeSummary(capacity.activeAgent, capacity.activeModel)
  const clampedPercent = Math.min(Math.max(capacity.percentage, 0), 100)

  const handleOpenRotate = (): void => {
    setTooltipOpen(false)
    setMenuOpen(false)
    onRotateMember(member.botId)
  }

  return (
    <DropdownMenu
      open={menuOpen}
      onOpenChange={(next) => {
        setMenuOpen(next)
        if (next) {
          setTooltipOpen(false)
        }
      }}
    >
      <Tooltip
        open={tooltipOpen && !menuOpen}
        onOpenChange={setTooltipOpen}
        delayDuration={150}
        disableHoverableContent={false}
      >
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="max-w-36"
              data-bot-group-member-chip={member.botId}
              data-capacity-level={capacity.level}
              aria-label={t('bots.groups.rotation.memberChipLabel', '{{name}} — {{usage}}', {
                name: displayName,
                usage: usageLine
              })}
            >
              {bot ? (
                <BotAvatar bot={bot} className="size-4 rounded-xs text-3xs" />
              ) : (
                <BotAvatarTile
                  src={null}
                  fallback={displayName.slice(0, 1).toUpperCase()}
                  className="size-4 rounded-xs text-3xs"
                />
              )}
              <span className="truncate text-xs text-chat-foreground">{displayName}</span>
              <span
                aria-hidden="true"
                data-bot-group-capacity-dot={capacity.level}
                className={cn(
                  'size-2 shrink-0 rounded-full',
                  capacity.level === 'red'
                    ? 'bg-destructive ring-2 ring-destructive/25'
                    : capacity.level === 'yellow'
                      ? 'bg-status-warning'
                      : 'bg-status-success'
                )}
              />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent
          variant="tab-preview-interactive"
          showArrow={false}
          side="bottom"
          align="start"
          sideOffset={4}
          className="w-64"
          data-bot-group-member-tooltip={member.botId}
        >
          <div className="space-y-2 text-left">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-medium text-popover-foreground">
                @{displayName}
              </span>
              <span
                className={cn(
                  'shrink-0 font-mono text-2xs tabular-nums',
                  capacity.level === 'red'
                    ? 'text-destructive'
                    : capacity.level === 'yellow'
                      ? 'text-status-warning-text'
                      : 'text-muted-foreground'
                )}
              >
                {capacity.percentage}%
              </span>
            </div>
            <Progress value={clampedPercent} aria-label={usageLine} className="h-1.5" />
            <div className="text-2xs text-muted-foreground">{usageLine}</div>
            <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
              <span className="truncate">{runtimeSummary}</span>
              {capacity.hasRuntimeOverride ? (
                <Badge variant="accountRuntimeTag">
                  {t('bots.groups.rotation.overrideBadge', 'Override')}
                </Badge>
              ) : null}
              {member.roleKind ? (
                <Badge variant="accountRuntimeTag">{member.roleKind}</Badge>
              ) : null}
            </div>
            {capacity.isRunning ? (
              <p className="text-2xs text-muted-foreground">
                {t('bots.groups.rotation.runningTurnHint', 'Turn in progress')}
              </p>
            ) : capacity.level === 'red' ? (
              <p className="text-2xs text-destructive">
                {t('bots.groups.rotation.redHint', 'Context is high — rotate session when ready')}
              </p>
            ) : capacity.level === 'yellow' ? (
              <p className="text-2xs text-status-warning-text">
                {t(
                  'bots.groups.rotation.yellowHint',
                  'Context above 60% — consider rotating at a clean checkpoint'
                )}
              </p>
            ) : null}
            <div className="pt-0.5">
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="w-full"
                data-bot-group-tooltip-rotate={member.botId}
                onClick={handleOpenRotate}
              >
                <RefreshCw />
                <span>{t('bots.groups.rotation.rotateAction', 'Rotate session…')}</span>
              </Button>
            </div>
          </div>
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="start"
        density="compact"
        className="w-56"
        data-bot-group-member-menu={member.botId}
      >
        <DropdownMenuLabel>
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-foreground">@{displayName}</span>
            <span className="font-mono text-2xs text-muted-foreground tabular-nums">
              {capacity.percentage}%
            </span>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuItem data-bot-group-menu-rotate={member.botId} onSelect={handleOpenRotate}>
          <RefreshCw />
          <span>{t('bots.groups.rotation.rotateAction', 'Rotate session…')}</span>
        </DropdownMenuItem>
        {archivedSessions.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>
              {t('bots.groups.rotation.archivedSessionsHeader', 'Archived sessions')}
            </DropdownMenuLabel>
            {archivedSessions.map((archived) => (
              <DropdownMenuItem
                key={archived.sessionId}
                data-bot-group-archived-session={archived.sessionId}
                onSelect={() =>
                  openBotGroupArchivedSession(group, archived.sessionId, {
                    botId: member.botId,
                    agent: archived.agent,
                    bots,
                    roleWorktreeWorkspaceId:
                      archived.roleWorktreeWorkspaceId ?? member.roleWorktreeWorkspaceId
                  })
                }
              >
                <History />
                <span className="truncate">
                  {t('bots.groups.rotation.archivedSessionRow', 'Phase #{{phase}} · {{agent}}', {
                    phase: String(archived.phase),
                    agent: botAgentLabel(archived.agent)
                  })}
                </span>
              </DropdownMenuItem>
            ))}
          </>
        ) : null}
        {bot ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              data-bot-group-open-bot-home={member.botId}
              onSelect={() => {
                void openBotHomeTab(bot)
              }}
            >
              <ArrowUpRight />
              <span>{t('bots.groups.rotation.openBotHome', 'Open bot home')}</span>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function BotGroupMemberCapacityBar({
  group,
  entries,
  bots,
  onRotateMember
}: {
  group: BotGroup
  entries: readonly BotGroupMemberCapacityEntry[]
  bots: readonly Bot[]
  onRotateMember: (botId: string) => void
}): React.JSX.Element | null {
  if (entries.length === 0) {
    return null
  }
  return (
    <div
      data-bot-group-member-capacity-bar=""
      className="flex min-w-0 flex-wrap items-center gap-1"
    >
      {entries.map((entry) => (
        <BotGroupMemberChip
          key={entry.member.botId}
          group={group}
          entry={entry}
          bots={bots}
          onRotateMember={onRotateMember}
        />
      ))}
    </div>
  )
}
