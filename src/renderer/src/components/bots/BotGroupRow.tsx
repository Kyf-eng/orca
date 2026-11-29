import React, { useState } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { FolderGit2, FolderInput, Trash2, Unlink, Users } from 'lucide-react'
import { toast } from 'sonner'
import { useShallow } from 'zustand/react/shallow'
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { createAgentStatusEpochSelector } from '@/lib/agent-status/evidence/agent-status-epoch-selector'
import { useNow } from '@/lib/window-activity/use-now'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { useTranslate } from '@/i18n/use-translate'
import { openBotGroup } from '@/lib/bot-group-catalog'
import { refreshBotGroups } from '@/lib/bot-group-list'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { BotAvatar } from './BotAvatar'
import { botRowLineAge, BotHoverLatestLine, BotRowLineView } from './BotRowActivityLine'
import type { BotRowLine } from './bot-row-activity-line'
import { botGroupStatus } from '../../../../shared/bots/bot-group-status'
import { botGroupRowLine } from '../../../../shared/bots/bot-sidebar-entries'
import { BotSidebarRow } from './BotSidebarRow'
import { botErrorMessage, botErrorText } from './bot-presentation'
import { botGroupFaces } from '../../../../shared/bots/bot-group-face-layout'
import { BotGroupFaces } from './BotGroupFaces'
import { openBotGroupDialog } from './bot-group-dialog-open'
import { resolveBotGroupProjectSummary } from './bot-group-project-targets'

const createBotGroupStatusSelector = () =>
  createAgentStatusEpochSelector((state: AppState, group: Pick<BotGroup, 'members' | 'threads'>) =>
    botGroupStatus(group, state.agentStatusByPaneKey, Date.now())
  )

/** A group in the Bots section or mounted under a Project: its members' faces, then the room's newest post. */
export function BotGroupRow({
  group,
  home,
  members,
  isActive,
  onOpen,
  onManageMembers,
  onBindProject,
  onDelete,
  inProjectSection = false,
  dragHandle = false
}: {
  group: BotGroup
  home: FolderWorkspace
  /** Its members' bots, as loaded. */
  members: readonly Bot[]
  isActive: boolean
  onOpen: () => void
  onManageMembers: () => void
  onBindProject?: () => void
  onDelete: () => void
  inProjectSection?: boolean
  dragHandle?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const workspaceId = folderWorkspaceKey(home.id)
  const now = useNow(60_000)
  const [selectGroupStatus] = useState(createBotGroupStatusSelector)
  const status = useAppStore((state) => selectGroupStatus(state, group))
  const projectSummary = useAppStore(
    useShallow((state) => resolveBotGroupProjectSummary(state, group))
  )
  const line: BotRowLine = {
    kind: 'activity',
    place:
      !inProjectSection && projectSummary ? { source: null, label: projectSummary.name } : null,
    ...botGroupRowLine(group, members, t('bots.groups.you', 'You'))
  }
  const openProjectPicker =
    onBindProject ?? (() => openBotGroupDialog({ group, focusProjectPicker: true }))

  const handleUnbind = async (): Promise<void> => {
    try {
      await callBotGroupRpc(group, 'bots.groups.update', {
        groupId: group.id,
        revision: group.revision,
        projectConfig: null
      })
      await refreshBotGroups()
    } catch (err) {
      toast.error(botErrorText(err))
    }
  }

  return (
    <BotSidebarRow
      avatar={
        <BotGroupFaces
          faces={botGroupFaces(members, (bot) => bot.id)}
          className={inProjectSection ? 'size-7' : 'size-8'}
          slot={inProjectSection ? 28 : 32}
        />
      }
      name={group.name}
      workspaceId={workspaceId}
      hostId={group.hostId}
      status={status}
      isUnread={home.isUnread}
      isActive={isActive}
      dragHandle={dragHandle}
      onOpen={() => {
        void openBotGroup(group)
          .then(onOpen)
          .catch((error: unknown) => toast.error(String(error)))
      }}
      onRename={async (name) => {
        try {
          await callBotRpc(group, 'bots.groups.update', {
            groupId: group.id,
            revision: group.revision,
            name
          })
          await refreshBotGroups()
        } catch (error) {
          throw new Error(botErrorMessage(error))
        }
      }}
      age={botRowLineAge(line, now)}
      line={<BotRowLineView line={line} unread={home.isUnread} now={now} />}
      hoverDetails={() => (
        <BotGroupHoverDetails
          group={group}
          projectName={projectSummary?.name ?? null}
          members={members}
          latest={<BotHoverLatestLine line={line} now={now} />}
        />
      )}
      menuItems={
        <>
          <ContextMenuItem onSelect={onManageMembers}>
            <Users className="size-3.5" />
            {t('bots.groups.manageMembersMenu', 'Manage members…')}
          </ContextMenuItem>
          <ContextMenuItem onSelect={openProjectPicker}>
            {group.projectConfig ? (
              <FolderGit2 className="size-3.5" />
            ) : (
              <FolderInput className="size-3.5" />
            )}
            {group.projectConfig
              ? t('bots.groups.changeProjectMenu', 'Change project…')
              : t('bots.groups.bindToProjectMenu', 'Bind to project…')}
          </ContextMenuItem>
          {group.projectConfig ? (
            <ContextMenuItem onSelect={() => void handleUnbind()}>
              <Unlink className="size-3.5" />
              {t('bots.groups.project.unbind', 'Unbind project')}
            </ContextMenuItem>
          ) : null}
        </>
      }
      menuFooter={
        <>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onSelect={onDelete}>
            <Trash2 className="size-3.5" />
            {t('bots.groups.deleteGroupMenu', 'Delete group…')}
          </ContextMenuItem>
        </>
      }
    />
  )
}

function BotGroupHoverDetails({
  group,
  projectName,
  members,
  latest
}: {
  group: BotGroup
  projectName: string | null
  members: readonly Bot[]
  latest: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2">
      <div>
        <div className="break-words text-[13px] font-semibold leading-snug text-foreground">
          {group.name}
        </div>
        {projectName ? (
          <div className="mt-0.5 truncate text-2xs text-muted-foreground">{projectName}</div>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        {members.map((bot) => (
          <div key={bot.id} className="flex items-center gap-2 text-xs text-foreground">
            <BotAvatar bot={bot} className="size-5 rounded text-2xs" />
            <span className="min-w-0 truncate">{bot.name}</span>
          </div>
        ))}
      </div>
      {latest}
    </div>
  )
}
