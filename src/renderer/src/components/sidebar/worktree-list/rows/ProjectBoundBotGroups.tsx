import React, { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { MessageSquarePlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { BotGroupRow } from '@/components/bots/BotGroupRow'
import { openBotGroupDialog } from '@/components/bots/bot-group-dialog-open'
import {
  botGroupMatchesFolderWorkspace,
  botGroupMatchesRepo
} from '@/components/bots/bot-group-project-matching'
import { isEligibleBotGroupRepo } from '@/components/bots/bot-group-project-targets'
import { useBotGroupDelete } from '@/components/bots/use-bot-group-delete'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHomeWorkspaces, useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { findBotGroupRoom, type BotGroup } from '../../../../../../shared/bots/bot-group'
import { isBotHome } from '../../../../../../shared/bots/bot-homes'
import { botGroupMemberBots } from '../../../../../../shared/bots/bot-sidebar-entries'
import type { FolderWorkspace } from '../../../../../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { worktreeWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import { getRepoMainWorktreeId } from '../../../../../../shared/worktree/id'
import type { RenderRow } from '../listing/render-row'
import {
  handleRepoHeaderActionPointerDown,
  stopRepoHeaderKeyboardToggle
} from './header-event-guards'
import {
  RepoHeaderCreateWorkspaceButton,
  RepoHeaderProjectActionsMenu,
  type RepoHeaderProjectActions
} from './repo-header-project-actions'
import type { ProjectGroup } from '../../../../../../shared/project/groups/project-group-types'

const stopBubble = (event: React.SyntheticEvent) => event.stopPropagation()

function fallbackGroupHome(group: BotGroup): FolderWorkspace {
  return {
    id: group.folderWorkspaceId,
    projectGroupId: 'bots',
    name: group.name,
    folderPath: '',
    executionHostId: group.hostId,
    linkedTask: null,
    comment: '',
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: group.latest?.at ?? group.createdAt,
    createdAt: group.createdAt,
    updatedAt: group.createdAt
  }
}

function isSectionNoticeRow(row: RenderRow | undefined): boolean {
  return (
    row?.type === 'imported-worktrees-card' ||
    row?.type === 'new-external-worktrees-inbox' ||
    row?.type === 'pending-creation'
  )
}

export function sectionHasWorkspaceRowBelowHeader(
  rows: readonly RenderRow[],
  headerIndex: number
): boolean {
  for (let i = headerIndex + 1; i < rows.length; i += 1) {
    const candidate = rows[i]
    if (candidate.type === 'header' || candidate.type === 'host-header') {
      return false
    }
    if (!isSectionNoticeRow(candidate)) {
      return true
    }
  }
  return false
}

export function resolveLeadingSectionHeaderRepo(
  rows: readonly RenderRow[],
  index: number
): Extract<RenderRow, { type: 'header' }>['repo'] {
  for (let i = index - 1; i >= 0; i -= 1) {
    const prev = rows[i]
    if (isSectionNoticeRow(prev)) {
      continue
    }
    return prev.type === 'header' ? prev.repo : undefined
  }
  return undefined
}

export function openNewGroupChatForRepo(repo: Repo): void {
  const worktrees = selectWorktreesByRepo(useAppStore.getState())[repo.id] ?? []
  const primary = worktrees.find((wt) => wt.isMainWorktree && !wt.isArchived) ?? worktrees[0]
  const worktreeId = primary?.id ?? getRepoMainWorktreeId(repo)
  openBotGroupDialog({
    initialProjectWorkspaceKey: worktreeWorkspaceKey(worktreeId)
  })
}

export const RepoHeaderCreateGroupChatButton = React.memo(function RepoHeaderCreateGroupChatButton({
  repo,
  label
}: {
  repo: Repo
  label: string
}): React.JSX.Element | null {
  const t = useTranslate()
  useTranslation()
  const botsEnabled = useBotsEnabled()
  const repoEligible = isEligibleBotGroupRepo(repo)
  const bots = useBots(botsEnabled && repoEligible)
  if (!botsEnabled || !repoEligible || bots.length < 2) {
    return null
  }
  const actionLabel = t('bots.groups.newProjectGroupChatFor', 'New group chat for {{project}}', {
    project: label
  })
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          data-repo-header-action=""
          data-repo-header-new-group-chat=""
          aria-label={actionLabel}
          onKeyDown={stopRepoHeaderKeyboardToggle}
          onPointerDown={handleRepoHeaderActionPointerDown}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            openNewGroupChatForRepo(repo)
          }}
        >
          <MessageSquarePlus className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {actionLabel}
      </TooltipContent>
    </Tooltip>
  )
})

export function RepoHeaderActionsCluster({
  repo,
  hostRepos,
  label,
  projectGroups,
  actions,
  pinHost
}: {
  repo: Repo
  hostRepos?: ReadonlyMap<string, Repo>
  label: string
  projectGroups: readonly ProjectGroup[]
  actions: RepoHeaderProjectActions
  pinHost: boolean
}): React.JSX.Element {
  return (
    <>
      <RepoHeaderCreateGroupChatButton repo={repo} label={label} />
      <RepoHeaderProjectActionsMenu
        repo={repo}
        hostRepos={hostRepos}
        label={label}
        projectGroups={projectGroups}
        actions={actions}
      />
      <RepoHeaderCreateWorkspaceButton
        key={`${repo.executionHostId ?? 'local'}:${repo.connectionId ?? ''}`}
        repo={repo}
        label={label}
        pinHost={pinHost}
        onCreateForRepo={actions.onCreateForRepo}
      />
    </>
  )
}

export function ProjectBoundBotGroups({
  repo,
  folderWorkspace,
  indent = 12,
  className,
  onOpenGroup
}: {
  repo?: Repo
  folderWorkspace?: FolderWorkspace
  indent?: number
  className?: string
  onOpenGroup?: () => void
}): React.JSX.Element | null {
  const botsEnabled = useBotsEnabled()
  const eligible = Boolean(
    botsEnabled &&
    ((repo && !repo.connectionId) || (folderWorkspace && !folderWorkspace.connectionId))
  )
  const groups = useBotGroups(eligible)
  const bots = useBots(eligible)
  const matched = useMemo(() => {
    if (!eligible) {
      return []
    }
    if (repo) {
      return groups.filter((group) => botGroupMatchesRepo(group, repo))
    }
    if (folderWorkspace) {
      return groups.filter((group) => botGroupMatchesFolderWorkspace(group, folderWorkspace))
    }
    return []
  }, [eligible, groups, repo, folderWorkspace])

  const homes = useBotHomeWorkspaces(bots, matched)
  const activeRoomId = useAppStore(selectActiveBotGroupRoomId)
  const activeGroupId = activeRoomId ? findBotGroupRoom(groups, activeRoomId)?.group.id : null
  const deleteGroup = useBotGroupDelete()

  if (matched.length === 0) {
    return null
  }

  return (
    <div
      data-project-bound-bot-groups=""
      className={cn('flex flex-col gap-0.5 pr-1', className)}
      style={{ paddingLeft: indent }}
      onClick={stopBubble}
      onDoubleClick={stopBubble}
      onPointerDown={stopBubble}
    >
      {matched.map((group) => {
        const home =
          homes.find((candidate) => isBotHome(candidate, group)) ?? fallbackGroupHome(group)
        return (
          <BotGroupRow
            key={`${group.hostId}/${group.id}`}
            group={group}
            home={home}
            members={botGroupMemberBots(group, bots)}
            isActive={activeGroupId === group.id}
            inProjectSection
            onOpen={() => onOpenGroup?.()}
            onManageMembers={() => openBotGroupDialog({ group })}
            onBindProject={() => openBotGroupDialog({ group, focusProjectPicker: true })}
            onDelete={() => void deleteGroup(group)}
          />
        )
      })}
    </div>
  )
}
