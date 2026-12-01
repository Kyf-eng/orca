import React, { useEffect, useMemo, useState } from 'react'
import {
  ArrowUpRight,
  ChevronDown,
  Folder,
  FolderGit2,
  FolderInput,
  GitBranch,
  Rocket,
  Settings,
  Unlink
} from 'lucide-react'
import { toast } from 'sonner'
import { useShallow } from 'zustand/react/shallow'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { refreshBotGroups } from '@/lib/bot-group-list'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { callBotRpc } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import {
  resolveBotGroupCurrentPhase,
  type BotGroup,
  type BotGroupCapacityQueryResult,
  type BotGroupMemberCapacityStatus,
  type BotGroupMessage,
  type BotGroupRoleBranchesQueryResult,
  type BotGroupRotateSessionResult
} from '../../../../shared/bots/bot-group'
import { BotGroupMemberCapacityBar } from './BotGroupMemberCapacityBar'
import { BotGroupRoleBranchBar } from './BotGroupRoleBranchBar'
import type { BotGroupSession } from './BotGroupSessionReader'
import { BotGroupSessionRotationDialog } from './BotGroupSessionRotationDialog'
import { openBotGroupDialog } from './bot-group-dialog-open'
import { buildBotGroupMemberCapacities } from './bot-group-member-capacity'
import { openBotGroupBoundProject } from './bot-group-project-matching'
import { resolveBotGroupProjectSummary } from './bot-group-project-targets'
import { botErrorText } from './bot-presentation'
import {
  useBotGroupRoleBranches,
  type BotGroupRoleBranchesController
} from './use-bot-group-role-branches'
import type { BotGroupRotationRequest } from './use-bot-group-session-rotation'

async function unbindProjectFromGroup(
  group: BotGroup,
  onGroupUpdated?: (group: BotGroup) => void
): Promise<void> {
  const { group: saved } = await callBotGroupRpc<{ group: BotGroup }>(group, 'bots.groups.update', {
    groupId: group.id,
    revision: group.revision,
    projectConfig: null
  })
  onGroupUpdated?.(saved)
  await refreshBotGroups()
}

export function BotGroupChatHeader({
  group,
  threadId,
  sessions,
  messages,
  roleBranches,
  initialRoleBranches,
  onGroupUpdated,
  onRotated,
  onTimelineMessage
}: {
  group: BotGroup
  threadId?: string
  sessions?: ReadonlyMap<string, BotGroupSession>
  messages?: readonly BotGroupMessage[]
  roleBranches?: BotGroupRoleBranchesController
  initialRoleBranches?: BotGroupRoleBranchesQueryResult | null
  onGroupUpdated?: (group: BotGroup) => void
  onRotated?: (result: BotGroupRotateSessionResult) => void
  onTimelineMessage?: (message: BotGroupMessage) => void
}): React.JSX.Element {
  const t = useTranslate()
  const bots = useBots()
  const [unbinding, setUnbinding] = useState(false)
  const [rotationRequest, setRotationRequest] = useState<BotGroupRotationRequest | null>(null)
  const [queriedBySessionId, setQueriedBySessionId] = useState<
    ReadonlyMap<string, BotGroupMemberCapacityStatus>
  >(() => new Map())
  const summary = useAppStore(useShallow((state) => resolveBotGroupProjectSummary(state, group)))
  const fallbackRoleBranches = useBotGroupRoleBranches({
    group: roleBranches ? undefined : group,
    threadId,
    initialData: initialRoleBranches,
    onGroupUpdated,
    onTimelineMessage
  })
  const activeRoleBranches = roleBranches ?? fallbackRoleBranches
  const currentPhase = resolveBotGroupCurrentPhase(group)
  const memberSessionKey = group.members.map((m) => m.sessionId).join(',')

  useEffect(() => {
    let cancelled = false
    void callBotRpc<BotGroupCapacityQueryResult>(group, 'bots.groups.capacity', {
      groupId: group.id,
      ...(threadId ? { threadId } : {})
    })
      .then((result) => {
        if (!cancelled) {
          setQueriedBySessionId(new Map(result.members.map((item) => [item.sessionId, item])))
        }
      })
      .catch(() => {
        /* Older hosts or offline fixtures compute directly from live sessions/messages. */
      })
    return () => {
      cancelled = true
    }
  }, [group, memberSessionKey, threadId])

  const capacityEntries = useMemo(
    () =>
      buildBotGroupMemberCapacities({
        group,
        bots,
        sessions,
        messages,
        queriedBySessionId
      }),
    [bots, group, messages, queriedBySessionId, sessions]
  )

  const handleUnbind = (): void => {
    if (unbinding) {
      return
    }
    setUnbinding(true)
    void unbindProjectFromGroup(group, onGroupUpdated)
      .then(() => {
        toast.success(
          t('bots.groups.project.unboundToast', 'Unbound “{{name}}” from project', {
            name: group.name
          })
        )
      })
      .catch((err: unknown) => {
        toast.error(botErrorText(err))
      })
      .finally(() => {
        setUnbinding(false)
      })
  }

  const phaseControls = (
    <div className="flex shrink-0 items-center gap-1.5">
      <Badge
        variant={currentPhase > 1 ? 'secondary' : 'accountRuntimeTag'}
        data-bot-group-phase-badge={currentPhase}
      >
        {t('bots.groups.rotation.phaseBadge', 'Phase #{{phase}}', {
          phase: String(currentPhase)
        })}
      </Badge>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-bot-group-new-phase=""
            onClick={() => setRotationRequest({ mode: 'phase' })}
          >
            <Rocket />
            <span>{t('bots.groups.rotation.newPhaseButton', 'New phase…')}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {t(
            'bots.groups.rotation.newPhaseTooltip',
            'Move all members to fresh sessions for the next milestone'
          )}
        </TooltipContent>
      </Tooltip>
    </div>
  )

  const rotationDialog = rotationRequest ? (
    <BotGroupSessionRotationDialog
      key={rotationRequest.mode === 'single_member' ? `member:${rotationRequest.botId}` : 'phase'}
      group={group}
      threadId={threadId}
      request={rotationRequest}
      bots={bots}
      sessions={sessions}
      onRotated={(result) => {
        onGroupUpdated?.(result.group)
        onRotated?.(result)
      }}
      onClose={() => setRotationRequest(null)}
    />
  ) : null

  if (!summary) {
    return (
      <TooltipProvider>
        <div
          data-bot-group-chat-header="unbound"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-1"
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <span className="truncate text-xs text-chat-foreground-faint">{group.name}</span>
            <BotGroupMemberCapacityBar
              group={group}
              entries={capacityEntries}
              bots={bots}
              onRotateMember={(botId) => setRotationRequest({ mode: 'single_member', botId })}
            />
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {phaseControls}
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => openBotGroupDialog({ group, focusProjectPicker: true })}
            >
              <FolderInput className="size-3.5 text-muted-foreground" />
              <span>{t('bots.groups.bindToProjectMenu', 'Bind to project…')}</span>
            </Button>
          </div>
        </div>
        {rotationDialog}
      </TooltipProvider>
    )
  }

  const ProjectIcon = summary.kind === 'git' ? FolderGit2 : Folder
  const isSerialized = summary.isolationMode === 'shared-serialized'
  const showRoleBranchBar = summary.kind === 'git' && summary.isolationMode === 'role-worktree'

  return (
    <TooltipProvider>
      <div data-bot-group-chat-header="bound" className="shrink-0 border-b border-border/60">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-1">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="max-w-72"
                  onClick={() => openBotGroupBoundProject(summary, group.hostId)}
                  data-bot-group-project-jump=""
                >
                  <ProjectIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium text-chat-foreground">{summary.name}</span>
                  {summary.baseBranch ? (
                    <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-2xs text-chat-foreground-faint">
                      <GitBranch className="size-2.5" />
                      {summary.baseBranch}
                    </span>
                  ) : null}
                  <ArrowUpRight className="size-3 shrink-0 text-muted-foreground" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={4}>
                {t('bots.groups.project.jumpTooltip', 'Open project workspace')}
              </TooltipContent>
            </Tooltip>
            {isSerialized ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Badge variant="accountRuntimeTag" data-bot-group-serialized-badge="">
                    {t('bots.groups.project.serializedBadge', 'Serialized folder')}
                  </Badge>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={4}>
                  {t(
                    'bots.groups.project.serializedTooltip',
                    'Non-Git folder: turns run one at a time to prevent concurrent file edits'
                  )}
                </TooltipContent>
              </Tooltip>
            ) : null}
            <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border/70" />
            <BotGroupMemberCapacityBar
              group={group}
              entries={capacityEntries}
              bots={bots}
              onRotateMember={(botId) => setRotationRequest({ mode: 'single_member', botId })}
            />
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {phaseControls}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={unbinding}
                  aria-label={t('bots.groups.project.menuLabel', 'Project binding options')}
                  data-bot-group-project-menu=""
                >
                  <span className="text-xs text-chat-foreground-faint">
                    {t('bots.groups.project.manageShort', 'Project')}
                  </span>
                  <ChevronDown className="size-3 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onSelect={() => openBotGroupBoundProject(summary, group.hostId)}>
                  <ArrowUpRight className="size-3.5" />
                  {t('bots.groups.project.openWorkspace', 'Open project workspace')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => openBotGroupDialog({ group, focusProjectPicker: true })}
                >
                  <Settings className="size-3.5" />
                  {t('bots.groups.changeProjectMenu', 'Change project…')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={unbinding} onSelect={() => void handleUnbind()}>
                  <Unlink className="size-3.5" />
                  {t('bots.groups.project.unbind', 'Unbind project')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {showRoleBranchBar ? (
          <BotGroupRoleBranchBar group={group} bots={bots} controller={activeRoleBranches} />
        ) : null}
      </div>
      {rotationDialog}
    </TooltipProvider>
  )
}
