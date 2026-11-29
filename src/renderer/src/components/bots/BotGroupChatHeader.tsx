import React, { useState } from 'react'
import {
  ArrowUpRight,
  ChevronDown,
  Folder,
  FolderGit2,
  FolderInput,
  GitBranch,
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { refreshBotGroups } from '@/lib/bot-group-list'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { useAppStore } from '@/store'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { openBotGroupDialog } from './bot-group-dialog-open'
import { openBotGroupBoundProject } from './bot-group-project-matching'
import { resolveBotGroupProjectSummary } from './bot-group-project-targets'
import { botErrorText } from './bot-presentation'

export function BotGroupChatHeader({
  group,
  onGroupUpdated
}: {
  group: BotGroup
  onGroupUpdated?: (group: BotGroup) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [unbinding, setUnbinding] = useState(false)
  const summary = useAppStore(useShallow((state) => resolveBotGroupProjectSummary(state, group)))

  const handleUnbind = async (): Promise<void> => {
    if (unbinding) {
      return
    }
    setUnbinding(true)
    try {
      const { group: saved } = await callBotGroupRpc<{ group: BotGroup }>(
        group,
        'bots.groups.update',
        {
          groupId: group.id,
          revision: group.revision,
          projectConfig: null
        }
      )
      onGroupUpdated?.(saved)
      await refreshBotGroups()
      toast.success(
        t('bots.groups.project.unboundToast', 'Unbound “{{name}}” from project', {
          name: group.name
        })
      )
    } catch (err) {
      toast.error(botErrorText(err))
    } finally {
      setUnbinding(false)
    }
  }

  if (!summary) {
    return (
      <div
        data-bot-group-chat-header="unbound"
        className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-4 py-1"
      >
        <span className="truncate text-xs text-chat-foreground-faint">{group.name}</span>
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
    )
  }

  const ProjectIcon = summary.kind === 'git' ? FolderGit2 : Folder
  const isSerialized = summary.isolationMode === 'shared-serialized'

  return (
    <div
      data-bot-group-chat-header="bound"
      className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-4 py-1"
    >
      <div className="flex min-w-0 items-center gap-1.5">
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
      </div>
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
  )
}
