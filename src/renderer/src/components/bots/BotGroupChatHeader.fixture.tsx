import React from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { fixtureCos } from '../../component-fixtures/fixture-bot-panel'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import { NATIVE_CHAT_APPEARANCE_ROOT_CLASS } from '../native-chat/appearance/native-chat-appearance-style'
import { BotGroupChatHeader } from './BotGroupChatHeader'

const ORCA_REPO: Repo = {
  id: 'orca',
  path: '/workspace/orca',
  displayName: 'orca',
  badgeColor: '',
  addedAt: 1,
  worktreeBaseRef: 'main'
}
const ORCA_MAIN = makeWorktree({
  id: 'orca::/workspace/orca',
  repoId: 'orca',
  path: '/workspace/orca',
  displayName: 'main',
  branch: 'main',
  isMainWorktree: true,
  hostId: 'local'
})
const SPECS_FOLDER = makeFolderWorkspace({
  id: 'fw-design-specs',
  projectGroupId: 'docs',
  name: 'design-specs',
  folderPath: '/workspace/design-specs'
})

const GIT_BOUND_GROUP: BotGroup = {
  id: 'g-orca',
  name: 'Core architecture squad',
  hostId: LOCAL_EXECUTION_HOST_ID,
  revision: 2,
  folder: 'group-orca',
  folderWorkspaceId: 'fw-g-orca',
  createdAt: 1,
  replyMode: { kind: 'mentions' },
  members: [{ botId: fixtureCos.id, sessionId: 's-1', roleKind: 'coordinator' }],
  projectConfig: {
    targetWorkspaceId: worktreeWorkspaceKey(ORCA_MAIN.id),
    repoId: 'orca',
    baseBranch: 'main',
    isolationMode: 'role-worktree'
  }
}

const SERIALIZED_FOLDER_GROUP: BotGroup = {
  id: 'g-specs',
  name: 'Docs & specs crew',
  hostId: LOCAL_EXECUTION_HOST_ID,
  revision: 1,
  folder: 'group-specs',
  folderWorkspaceId: 'fw-g-specs',
  createdAt: 1,
  replyMode: { kind: 'mentions' },
  members: [{ botId: fixtureCos.id, sessionId: 's-2' }],
  projectConfig: {
    targetWorkspaceId: folderWorkspaceKey(SPECS_FOLDER.id),
    isolationMode: 'shared-serialized'
  }
}

const UNBOUND_LEGACY_GROUP: BotGroup = {
  id: 'g-legacy',
  name: 'Release crew',
  hostId: LOCAL_EXECUTION_HOST_ID,
  revision: 1,
  folder: 'group-legacy',
  folderWorkspaceId: 'fw-g-legacy',
  createdAt: 1,
  replyMode: { kind: 'mentions' },
  members: [{ botId: fixtureCos.id, sessionId: 's-3' }]
}

const STORE = {
  repos: [ORCA_REPO],
  worktreesByRepo: { orca: [ORCA_MAIN] },
  folderWorkspaces: [SPECS_FOLDER]
}

function ChatHeaderCard({
  caption,
  group
}: {
  caption: string
  group: BotGroup
}): React.JSX.Element {
  return (
    <div className="space-y-1">
      <div className="text-2xs text-muted-foreground">{caption}</div>
      <div
        className={`${NATIVE_CHAT_APPEARANCE_ROOT_CLASS} overflow-hidden rounded-lg border border-border bg-chat-canvas`}
      >
        <BotGroupChatHeader group={group} />
        <div className="px-4 py-3 text-xs text-chat-foreground-faint">
          @Star 管家王 Let’s align the sidebar mounting and non-Git fallback before writing code.
        </div>
      </div>
    </div>
  )
}

export const states = defineFixture({
  width: 620,
  store: STORE,
  setup: () =>
    stubBots([fixtureCos], undefined, {
      groups: [GIT_BOUND_GROUP, SERIALIZED_FOLDER_GROUP, UNBOUND_LEGACY_GROUP]
    }),
  render: () => (
    <div className="flex flex-col gap-3 bg-background p-4">
      <ChatHeaderCard
        caption="Bound to Git project (role-worktree · main)"
        group={GIT_BOUND_GROUP}
      />
      <ChatHeaderCard
        caption="Bound to plain Non-Git folder (shared-serialized badge)"
        group={SERIALIZED_FOLDER_GROUP}
      />
      <ChatHeaderCard
        caption="Unbound legacy group (1-click Bind to project…)"
        group={UNBOUND_LEGACY_GROUP}
      />
    </div>
  )
})

export const menuOpen = defineFixture({
  width: 620,
  store: STORE,
  setup: () => stubBots([fixtureCos], undefined, { groups: [GIT_BOUND_GROUP] }),
  render: () => (
    <div className="h-56 bg-background p-4">
      <ChatHeaderCard caption="Project menu open (Jump, Change, Unbind)" group={GIT_BOUND_GROUP} />
    </div>
  ),
  interact: async (frame) => {
    const trigger = frame.querySelector<HTMLButtonElement>('[data-bot-group-project-menu]')
    trigger?.focus()
    trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
})
