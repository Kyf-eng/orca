import React from 'react'
import { MessageSquarePlus } from 'lucide-react'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useAppStore } from '@/store'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type { Repo } from '../../../../../shared/repository/repo-types'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey
} from '../../../../../shared/workspace/identity/workspace-scope'
import { getRepoMainWorktreeId } from '../../../../../shared/worktree/id'
import type { Worktree } from '../../../../../shared/worktree/types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import { openBotGroupDialog } from '../bot-group-dialog-open'
import {
  isBotGroupEligibleExecutionHost,
  isEligibleBotGroupRepo,
  isEligibleUserFolderWorkspace
} from '../bot-group-project-targets'

export function WorktreeNewGroupChatMenuItem({
  worktree,
  repo,
  folderWorkspaceId,
  disabled,
  withLeadingSeparator = false
}: {
  worktree: Worktree
  repo: Repo | null | undefined
  folderWorkspaceId: string | null
  disabled: boolean
  withLeadingSeparator?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled)
  const groups = useBotGroups(botsEnabled && Boolean(folderWorkspaceId))
  const folder = useAppStore((state) =>
    folderWorkspaceId
      ? (selectFolderWorkspaces(state).find((entry) => entry.id === folderWorkspaceId) ?? null)
      : null
  )

  if (!botsEnabled || bots.length < 2) {
    return null
  }

  if (folderWorkspaceId) {
    if (!folder || !isEligibleUserFolderWorkspace(folder, bots, groups)) {
      return null
    }
    return (
      <>
        {withLeadingSeparator ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem
          disabled={disabled}
          onSelect={() =>
            openBotGroupDialog({
              initialProjectWorkspaceKey: folderWorkspaceKey(folderWorkspaceId)
            })
          }
        >
          <MessageSquarePlus className="size-3.5" />
          {t('bots.groups.newGroupChatMenu', 'New Group Chat…')}
        </DropdownMenuItem>
      </>
    )
  }

  if (
    !repo ||
    !isEligibleBotGroupRepo(repo) ||
    !isBotGroupEligibleExecutionHost(worktree.hostId ?? LOCAL_EXECUTION_HOST_ID) ||
    isWslUncPath(worktree.path)
  ) {
    return null
  }
  const primaryWorktreeId = worktree.isMainWorktree ? worktree.id : getRepoMainWorktreeId(repo)
  return (
    <>
      {withLeadingSeparator ? <DropdownMenuSeparator /> : null}
      <DropdownMenuItem
        disabled={disabled}
        onSelect={() =>
          openBotGroupDialog({
            initialProjectWorkspaceKey: worktreeWorkspaceKey(primaryWorktreeId)
          })
        }
      >
        <MessageSquarePlus className="size-3.5" />
        {t('bots.groups.newGroupChatMenu', 'New Group Chat…')}
      </DropdownMenuItem>
    </>
  )
}
