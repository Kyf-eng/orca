import React, { useState } from 'react'
import { ChevronDown, ChevronRight, History, RefreshCw, Rocket } from 'lucide-react'
import CommentMarkdown from '@/components/comment-markdown/CommentMarkdown'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup, BotGroupRotationEvent } from '../../../../shared/bots/bot-group'
import { openBotGroupArchivedSession } from './bot-group-archived-session-open'
import { formatBotGroupRuntimeTransition } from './bot-group-member-capacity'

export function BotGroupRotationDivider({
  group,
  event,
  bots,
  defaultExpanded = false
}: {
  group: Pick<BotGroup, 'id' | 'hostId' | 'folderWorkspaceId' | 'projectConfig'> &
    Partial<Pick<BotGroup, 'members'>>
  event: BotGroupRotationEvent
  bots?: readonly Bot[]
  defaultExpanded?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(defaultExpanded)

  const summaryText =
    event.kind === 'phase_started'
      ? t(
          'bots.groups.rotation.dividerPhaseStarted',
          'Phase #{{phase}} started · All members moved to fresh sessions',
          { phase: String(event.phase) }
        )
      : t(
          'bots.groups.rotation.dividerMemberRotated',
          '@{{name}} moved to a fresh session ({{runtime}})',
          {
            name: event.botName,
            runtime: formatBotGroupRuntimeTransition({
              previousAgent: event.previousAgent,
              nextAgent: event.nextAgent,
              previousModel: event.previousModel,
              nextModel: event.nextModel
            })
          }
        )

  const singlePreviousSession =
    event.kind === 'session_rotated'
      ? {
          sessionId: event.previousSessionId,
          botId: event.botId,
          agent: event.previousAgent,
          roleWorktreeWorkspaceId: event.roleWorktreeWorkspaceId
        }
      : event.rotatedMembers.length === 1
        ? {
            sessionId: event.rotatedMembers[0]!.previousSessionId,
            botId: event.rotatedMembers[0]!.botId,
            agent: event.rotatedMembers[0]!.previousAgent,
            roleWorktreeWorkspaceId: event.rotatedMembers[0]!.roleWorktreeWorkspaceId
          }
        : null

  return (
    <Collapsible
      open={expanded}
      onOpenChange={setExpanded}
      data-bot-group-rotation-divider={event.kind}
      data-expanded={expanded ? 'true' : 'false'}
    >
      <div className="flex items-center gap-3 py-1">
        <span aria-hidden="true" className="h-px min-w-6 flex-1 bg-border/70" />
        <div className="flex min-w-0 flex-wrap items-center justify-center gap-1.5 text-xs text-chat-foreground-faint">
          {event.kind === 'phase_started' ? (
            <Rocket className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <RefreshCw className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="font-medium text-chat-foreground">{summaryText}</span>
          <span aria-hidden="true" className="text-chat-foreground-faint">
            ·
          </span>
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="xs-compact"
              data-bot-group-divider-handoff-toggle=""
            >
              {expanded ? <ChevronDown /> : <ChevronRight />}
              <span>
                {expanded
                  ? t('bots.groups.rotation.hideHandoffCard', 'Hide handoff card')
                  : t('bots.groups.rotation.viewHandoffCard', 'View handoff card')}
              </span>
            </Button>
          </CollapsibleTrigger>
          {singlePreviousSession ? (
            <Button
              type="button"
              variant="ghost"
              size="xs-compact"
              data-bot-group-divider-previous-session={singlePreviousSession.sessionId}
              onClick={() =>
                openBotGroupArchivedSession(group, singlePreviousSession.sessionId, {
                  botId: singlePreviousSession.botId,
                  agent: singlePreviousSession.agent,
                  bots,
                  roleWorktreeWorkspaceId: singlePreviousSession.roleWorktreeWorkspaceId
                })
              }
            >
              <History />
              <span>{t('bots.groups.rotation.viewPreviousSession', 'View previous session')}</span>
            </Button>
          ) : event.kind === 'phase_started' && event.rotatedMembers.length > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs-compact"
                  data-bot-group-divider-previous-sessions-menu=""
                >
                  <History />
                  <span>
                    {t('bots.groups.rotation.previousSessionsMenu', 'View previous session')}
                  </span>
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" density="compact" className="w-56">
                <DropdownMenuLabel>
                  {t(
                    'bots.groups.rotation.previousPhaseSessionsLabel',
                    'Retired sessions before Phase #{{phase}}',
                    { phase: String(event.phase) }
                  )}
                </DropdownMenuLabel>
                {event.rotatedMembers.map((member) => (
                  <DropdownMenuItem
                    key={member.previousSessionId}
                    data-bot-group-divider-previous-session={member.previousSessionId}
                    onSelect={() =>
                      openBotGroupArchivedSession(group, member.previousSessionId, {
                        botId: member.botId,
                        agent: member.previousAgent,
                        bots,
                        roleWorktreeWorkspaceId: member.roleWorktreeWorkspaceId
                      })
                    }
                  >
                    <History />
                    <span className="truncate">
                      @{member.botName} ·{' '}
                      {formatBotGroupRuntimeTransition({
                        previousAgent: member.previousAgent,
                        nextAgent: member.nextAgent,
                        previousModel: member.previousModel,
                        nextModel: member.nextModel
                      })}
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
        <span aria-hidden="true" className="h-px min-w-6 flex-1 bg-border/70" />
      </div>

      <CollapsibleContent animation="fade">
        <div
          data-bot-group-divider-handoff-card=""
          className="mx-auto mt-2 max-w-2xl rounded-lg border border-border bg-card px-4 py-3 text-card-foreground shadow-xs"
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
            <span className="text-xs font-medium text-foreground">
              {t('bots.groups.rotation.handoffSnapshotTitle', 'Handoff card · Phase #{{phase}}', {
                phase: String(event.phase)
              })}
            </span>
            {event.kind === 'phase_started' && event.rotatedMembers.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1">
                {event.rotatedMembers.map((member) => (
                  <Badge key={member.botId} variant="accountRuntimeTag">
                    @{member.botName} ·{' '}
                    {formatBotGroupRuntimeTransition({
                      previousAgent: member.previousAgent,
                      nextAgent: member.nextAgent,
                      previousModel: member.previousModel,
                      nextModel: member.nextModel
                    })}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>
          {event.handoffMarkdown.trim() ? (
            <CommentMarkdown
              content={event.handoffMarkdown}
              variant="compact"
              singleTildeStrikethrough={false}
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              {t('bots.groups.rotation.emptyHandoffCard', 'No handoff notes recorded.')}
            </p>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
