import React from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { fixtureCos } from '../../component-fixtures/fixture-bot-panel'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { mascotAvatar } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import type {
  BotGroup,
  BotGroupCapacityQueryResult,
  BotGroupMemberCapacityStatus
} from '../../../../shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import { NATIVE_CHAT_APPEARANCE_ROOT_CLASS } from '../native-chat/appearance/native-chat-appearance-style'
import { BotGroupChatHeader } from './BotGroupChatHeader'

const BOT_PM: Bot = {
  ...fixtureCos,
  id: 'bot-pm',
  name: 'PM',
  folder: 'pm',
  folderWorkspaceId: 'fw-pm',
  agent: 'claude',
  avatar: mascotAvatar('G1')
}

const BOT_FRONTEND: Bot = {
  ...fixtureCos,
  id: 'bot-fe',
  name: 'Frontend',
  folder: 'frontend',
  folderWorkspaceId: 'fw-fe',
  agent: 'claude',
  avatar: mascotAvatar('A1')
}

const BOT_BACKEND: Bot = {
  ...fixtureCos,
  id: 'bot-be',
  name: 'Backend',
  folder: 'backend',
  folderWorkspaceId: 'fw-be',
  agent: 'claude',
  avatar: mascotAvatar('B1')
}

const FIXTURE_BOTS: Bot[] = [BOT_PM, BOT_FRONTEND, BOT_BACKEND]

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
  revision: 3,
  folder: 'group-orca',
  folderWorkspaceId: 'fw-g-orca',
  createdAt: 1,
  currentPhase: 2,
  replyMode: { kind: 'mentions' },
  members: [
    { botId: BOT_PM.id, sessionId: 's-pm-2', roleKind: 'coordinator' },
    {
      botId: BOT_FRONTEND.id,
      sessionId: 's-fe-2',
      roleKind: 'coder',
      runtimeOverride: { agent: 'codex', model: 'gpt-5.3-codex' },
      archivedSessions: [
        {
          sessionId: 's-fe-1',
          phase: 1,
          agent: 'claude',
          archivedAt: 1_700_000_000_000
        }
      ]
    },
    { botId: BOT_BACKEND.id, sessionId: 's-be-2', roleKind: 'coder' }
  ],
  formerSessionIds: ['s-fe-1'],
  projectConfig: {
    targetWorkspaceId: worktreeWorkspaceKey(ORCA_MAIN.id),
    repoId: 'orca',
    baseBranch: 'main',
    isolationMode: 'role-worktree',
    currentPhase: 2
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
  members: [
    { botId: BOT_PM.id, sessionId: 's-specs-pm' },
    { botId: BOT_FRONTEND.id, sessionId: 's-specs-fe' }
  ],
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
  members: [
    { botId: BOT_PM.id, sessionId: 's-leg-pm' },
    { botId: BOT_BACKEND.id, sessionId: 's-leg-be' }
  ]
}

const CAPACITY_BY_GROUP: Record<string, BotGroupMemberCapacityStatus[]> = {
  'g-orca': [
    {
      botId: BOT_PM.id,
      sessionId: 's-pm-2',
      level: 'green',
      percentage: 28,
      source: 'report',
      usedTokens: 56_000,
      windowTokens: 200_000,
      turnCount: 4,
      charCount: 18_000,
      isRunning: false,
      activeAgent: 'claude',
      hasRuntimeOverride: false
    },
    {
      botId: BOT_FRONTEND.id,
      sessionId: 's-fe-2',
      level: 'yellow',
      percentage: 68,
      source: 'report',
      usedTokens: 136_000,
      windowTokens: 200_000,
      turnCount: 13,
      charCount: 92_000,
      isRunning: false,
      activeAgent: 'codex',
      activeModel: 'gpt-5.3-codex',
      hasRuntimeOverride: true
    },
    {
      botId: BOT_BACKEND.id,
      sessionId: 's-be-2',
      level: 'red',
      percentage: 86,
      source: 'report',
      usedTokens: 172_000,
      windowTokens: 200_000,
      turnCount: 19,
      charCount: 158_000,
      isRunning: false,
      activeAgent: 'claude',
      hasRuntimeOverride: false
    }
  ],
  'g-specs': [
    {
      botId: BOT_PM.id,
      sessionId: 's-specs-pm',
      level: 'green',
      percentage: 18,
      source: 'fallback',
      turnCount: 3,
      charCount: 14_000,
      isRunning: false,
      activeAgent: 'claude',
      hasRuntimeOverride: false
    },
    {
      botId: BOT_FRONTEND.id,
      sessionId: 's-specs-fe',
      level: 'yellow',
      percentage: 64,
      source: 'fallback',
      turnCount: 13,
      charCount: 126_000,
      isRunning: false,
      activeAgent: 'claude',
      hasRuntimeOverride: false
    }
  ],
  'g-legacy': [
    {
      botId: BOT_PM.id,
      sessionId: 's-leg-pm',
      level: 'green',
      percentage: 22,
      source: 'report',
      usedTokens: 44_000,
      windowTokens: 200_000,
      turnCount: 4,
      charCount: 19_000,
      isRunning: false,
      activeAgent: 'claude',
      hasRuntimeOverride: false
    },
    {
      botId: BOT_BACKEND.id,
      sessionId: 's-leg-be',
      level: 'red',
      percentage: 84,
      source: 'report',
      usedTokens: 168_000,
      windowTokens: 200_000,
      turnCount: 17,
      charCount: 148_000,
      isRunning: false,
      activeAgent: 'claude',
      hasRuntimeOverride: false
    }
  ]
}

function setupHeaderStubs(groups: BotGroup[]): void {
  stubBots(FIXTURE_BOTS, undefined, {
    groups,
    handlers: {
      'bots.groups.capacity': (params): BotGroupCapacityQueryResult => {
        const groupId =
          typeof params === 'object' && params !== null && 'groupId' in params
            ? String(params.groupId)
            : 'g-orca'
        return {
          groupId,
          currentPhase: groupId === 'g-orca' ? 2 : 1,
          members: CAPACITY_BY_GROUP[groupId] ?? []
        }
      }
    }
  })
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
          @PM @Frontend @Backend Ready for Phase #2 session handoff and API integration.
        </div>
      </div>
    </div>
  )
}

export const states = defineFixture({
  width: 760,
  store: STORE,
  setup: () => setupHeaderStubs([GIT_BOUND_GROUP, SERIALIZED_FOLDER_GROUP, UNBOUND_LEGACY_GROUP]),
  render: () => (
    <div className="flex flex-col gap-3 bg-background p-4">
      <ChatHeaderCard
        caption="Bound Git project (Green / Yellow / Red capacity lights · Phase #2 · New phase…)"
        group={GIT_BOUND_GROUP}
      />
      <ChatHeaderCard
        caption="Bound plain Non-Git folder (Serialized folder · capacity lights · Phase #1)"
        group={SERIALIZED_FOLDER_GROUP}
      />
      <ChatHeaderCard
        caption="Unbound group (capacity lights · Phase #1 · New phase… · Bind to project…)"
        group={UNBOUND_LEGACY_GROUP}
      />
    </div>
  ),
  interact: async () => {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
})

export const memberMenuOpen = defineFixture({
  width: 760,
  store: STORE,
  setup: () => setupHeaderStubs([GIT_BOUND_GROUP]),
  render: () => (
    <div className="h-64 bg-background p-4">
      <ChatHeaderCard
        caption="Member menu open (@Frontend: Rotate session…, Archived sessions, Open bot home)"
        group={GIT_BOUND_GROUP}
      />
    </div>
  ),
  interact: async (frame) => {
    await new Promise((resolve) => setTimeout(resolve, 80))
    const trigger = frame.querySelector<HTMLButtonElement>('[data-bot-group-member-chip="bot-fe"]')
    trigger?.focus()
    trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 160))
  }
})

export const memberTooltipOpen = defineFixture({
  width: 760,
  store: STORE,
  setup: () => setupHeaderStubs([GIT_BOUND_GROUP]),
  render: () => (
    <div className="h-64 bg-background p-4">
      <ChatHeaderCard
        caption="Member hover tooltip (@Backend 86% Red light · token usage · quick Rotate session…)"
        group={GIT_BOUND_GROUP}
      />
    </div>
  ),
  interact: async (frame) => {
    await new Promise((resolve) => setTimeout(resolve, 80))
    const trigger = frame.querySelector<HTMLButtonElement>('[data-bot-group-member-chip="bot-be"]')
    trigger?.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }))
    trigger?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 260))
  }
})

export const menuOpen = defineFixture({
  width: 760,
  store: STORE,
  setup: () => setupHeaderStubs([GIT_BOUND_GROUP]),
  render: () => (
    <div className="h-56 bg-background p-4">
      <ChatHeaderCard caption="Project menu open (Jump, Change, Unbind)" group={GIT_BOUND_GROUP} />
    </div>
  ),
  interact: async (frame) => {
    await new Promise((resolve) => setTimeout(resolve, 80))
    const trigger = frame.querySelector<HTMLButtonElement>('[data-bot-group-project-menu]')
    trigger?.focus()
    trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
})
