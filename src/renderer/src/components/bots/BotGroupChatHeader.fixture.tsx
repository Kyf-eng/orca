import React from 'react'
import { cn } from '@/lib/class-names'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { fixtureCos } from '../../component-fixtures/fixture-bot-panel'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { mascotAvatar, type BotMascotId } from '../../../../shared/bot-avatar'
import type { Bot, BotAgent } from '../../../../shared/bot-types'
import type {
  BotGroup,
  BotGroupCapacityQueryResult,
  BotGroupMemberCapacityStatus,
  BotGroupRoleBranchesQueryResult
} from '../../../../shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import { NATIVE_CHAT_APPEARANCE_ROOT_CLASS } from '../native-chat/appearance/native-chat-appearance-style'
import { BotGroupChatHeader } from './BotGroupChatHeader'

function makeBot(id: string, name: string, mascot: BotMascotId): Bot {
  return {
    ...fixtureCos,
    id,
    name,
    folder: name.toLowerCase(),
    folderWorkspaceId: `fw-${id}`,
    agent: 'claude',
    avatar: mascotAvatar(mascot)
  }
}

const BOT_PM = makeBot('bot-pm', 'PM', 'G1')
const BOT_FRONTEND = makeBot('bot-fe', 'Frontend', 'A1')
const BOT_BACKEND = makeBot('bot-be', 'Backend', 'B1')
const BOT_REVIEWER = makeBot('bot-rev', 'Reviewer', 'D1')
const FIXTURE_BOTS: Bot[] = [BOT_PM, BOT_FRONTEND, BOT_BACKEND, BOT_REVIEWER]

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
const ORCA_FE_WORKTREE = makeWorktree({
  id: 'orca::/orca-worktrees/g-orca-frontend',
  repoId: 'orca',
  path: '/orca-worktrees/g-orca-frontend',
  displayName: 'g-orca-frontend',
  branch: 'orca/g-orca/frontend',
  isMainWorktree: false,
  hostId: 'local'
})
const ORCA_BE_WORKTREE = makeWorktree({
  id: 'orca::/orca-worktrees/g-orca-backend',
  repoId: 'orca',
  path: '/orca-worktrees/g-orca-backend',
  displayName: 'g-orca-backend',
  branch: 'orca/g-orca/backend',
  isMainWorktree: false,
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
      roleBranch: 'orca/g-orca/frontend',
      roleWorktreeWorkspaceId: worktreeWorkspaceKey(ORCA_FE_WORKTREE.id),
      runtimeOverride: { agent: 'codex', model: 'gpt-5.3-codex' },
      archivedSessions: [
        {
          sessionId: 's-fe-1',
          phase: 1,
          agent: 'claude',
          roleBranch: 'orca/g-orca/frontend',
          roleWorktreeWorkspaceId: worktreeWorkspaceKey(ORCA_FE_WORKTREE.id),
          archivedAt: 1_700_000_000_000
        }
      ]
    },
    {
      botId: BOT_BACKEND.id,
      sessionId: 's-be-2',
      roleKind: 'coder',
      roleBranch: 'orca/g-orca/backend',
      roleWorktreeWorkspaceId: worktreeWorkspaceKey(ORCA_BE_WORKTREE.id)
    },
    { botId: BOT_REVIEWER.id, sessionId: 's-rev-2', roleKind: 'reviewer' }
  ],
  formerSessionIds: ['s-fe-1'],
  projectConfig: {
    targetWorkspaceId: worktreeWorkspaceKey(ORCA_MAIN.id),
    repoId: 'orca',
    baseBranch: 'main',
    isolationMode: 'role-worktree',
    mergePolicy: 'manual-confirm',
    verifyCommand: 'pnpm test',
    currentPhase: 2
  }
}

const AUTO_MERGE_GIT_GROUP: BotGroup = {
  ...GIT_BOUND_GROUP,
  id: 'g-orca-auto',
  projectConfig: {
    ...GIT_BOUND_GROUP.projectConfig!,
    mergePolicy: 'auto-after-review',
    verifyCommand: 'pnpm test'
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

function makeCapacity(
  botId: string,
  sessionId: string,
  level: 'green' | 'yellow' | 'red',
  percentage: number,
  turns: number,
  agent: BotAgent = 'claude',
  model?: string
): BotGroupMemberCapacityStatus {
  return {
    botId,
    sessionId,
    level,
    percentage,
    source: 'report',
    usedTokens: percentage * 2_000,
    windowTokens: 200_000,
    turnCount: turns,
    charCount: turns * 7_500,
    isRunning: false,
    activeAgent: agent,
    ...(model ? { activeModel: model } : {}),
    hasRuntimeOverride: Boolean(model)
  }
}

const ORCA_CAPACITY = [
  makeCapacity(BOT_PM.id, 's-pm-2', 'green', 28, 4),
  makeCapacity(BOT_FRONTEND.id, 's-fe-2', 'yellow', 68, 13, 'codex', 'gpt-5.3-codex'),
  makeCapacity(BOT_BACKEND.id, 's-be-2', 'red', 86, 19),
  makeCapacity(BOT_REVIEWER.id, 's-rev-2', 'green', 34, 6)
]

const CAPACITY_BY_GROUP: Record<string, BotGroupMemberCapacityStatus[]> = {
  'g-orca': ORCA_CAPACITY,
  'g-orca-auto': ORCA_CAPACITY,
  'g-specs': [
    makeCapacity(BOT_PM.id, 's-specs-pm', 'green', 18, 3),
    makeCapacity(BOT_FRONTEND.id, 's-specs-fe', 'yellow', 64, 13)
  ],
  'g-legacy': [
    makeCapacity(BOT_PM.id, 's-leg-pm', 'green', 22, 4),
    makeCapacity(BOT_BACKEND.id, 's-leg-be', 'red', 84, 17)
  ]
}

const ROLE_BRANCHES_RESULT: BotGroupRoleBranchesQueryResult = {
  groupId: 'g-orca',
  baseBranch: 'main',
  mergePolicy: 'manual-confirm',
  verifyCommand: 'pnpm test',
  hasReviewer: true,
  branches: [
    {
      groupId: 'g-orca',
      botId: BOT_FRONTEND.id,
      botName: BOT_FRONTEND.name,
      roleBranch: 'orca/g-orca/frontend',
      roleWorktreeWorkspaceId: worktreeWorkspaceKey(ORCA_FE_WORKTREE.id),
      worktreeId: ORCA_FE_WORKTREE.id,
      baseBranch: 'main',
      aheadCount: 3,
      behindCount: 0,
      dirtyFileCount: 0,
      diffStatSummary: '4 files changed, +184 -19',
      state: 'approved',
      reviewerBotId: BOT_REVIEWER.id,
      reviewerBotName: BOT_REVIEWER.name,
      updatedAt: 1_700_000_000_000
    },
    {
      groupId: 'g-orca',
      botId: BOT_BACKEND.id,
      botName: BOT_BACKEND.name,
      roleBranch: 'orca/g-orca/backend',
      roleWorktreeWorkspaceId: worktreeWorkspaceKey(ORCA_BE_WORKTREE.id),
      worktreeId: ORCA_BE_WORKTREE.id,
      baseBranch: 'main',
      aheadCount: 2,
      behindCount: 0,
      dirtyFileCount: 0,
      diffStatSummary: '3 files changed, +142 -28',
      state: 'ahead',
      updatedAt: 1_700_000_001_000
    }
  ]
}

function roleBranchesForGroup(groupId: string): BotGroupRoleBranchesQueryResult {
  return {
    ...ROLE_BRANCHES_RESULT,
    groupId,
    mergePolicy: groupId === 'g-orca-auto' ? 'auto-after-review' : 'manual-confirm'
  }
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
          currentPhase: groupId === 'g-orca' || groupId === 'g-orca-auto' ? 2 : 1,
          members: CAPACITY_BY_GROUP[groupId] ?? []
        }
      },
      'bots.groups.roleBranches': (params): BotGroupRoleBranchesQueryResult => {
        const groupId =
          typeof params === 'object' && params !== null && 'groupId' in params
            ? String(params.groupId)
            : 'g-orca'
        return roleBranchesForGroup(groupId)
      }
    }
  })
}

const STORE = {
  repos: [ORCA_REPO],
  worktreesByRepo: { orca: [ORCA_MAIN, ORCA_FE_WORKTREE, ORCA_BE_WORKTREE] },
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
        className={cn(
          NATIVE_CHAT_APPEARANCE_ROOT_CLASS,
          'overflow-hidden rounded-lg border border-border bg-chat-canvas'
        )}
      >
        <BotGroupChatHeader
          group={group}
          initialRoleBranches={
            group.id === 'g-orca' || group.id === 'g-orca-auto'
              ? roleBranchesForGroup(group.id)
              : null
          }
        />
        <div className="px-4 py-3 text-xs text-chat-foreground-faint">
          @PM @Frontend @Backend Ready for Phase #2 review and merge into main.
        </div>
      </div>
    </div>
  )
}

const pause = (ms: number): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function openTrigger(frame: ParentNode, selector: string): Promise<void> {
  await pause(80)
  const trigger = frame.querySelector<HTMLButtonElement>(selector)
  trigger?.focus()
  trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await pause(160)
}

export const states = defineFixture({
  width: 840,
  store: STORE,
  setup: () =>
    setupHeaderStubs([
      GIT_BOUND_GROUP,
      AUTO_MERGE_GIT_GROUP,
      SERIALIZED_FOLDER_GROUP,
      UNBOUND_LEGACY_GROUP
    ]),
  render: () => (
    <div className="flex flex-col gap-3 bg-background p-4">
      <ChatHeaderCard
        caption="Bound Git project (Role worktrees · Approved / Ahead +2 · Manual confirm)"
        group={GIT_BOUND_GROUP}
      />
      <ChatHeaderCard
        caption="Bound Git project (Role worktrees · Auto-merge after review · Verify: pnpm test)"
        group={AUTO_MERGE_GIT_GROUP}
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
  interact: () => pause(100)
})

function menuScene(caption: string, group: BotGroup, selector: string, height = 'h-72') {
  return defineFixture({
    width: group.id === 'g-orca' && selector.includes('member-chip') ? 760 : 840,
    store: STORE,
    setup: () => setupHeaderStubs([group]),
    render: () => (
      <div className={cn(height, 'bg-background p-4')}>
        <ChatHeaderCard caption={caption} group={group} />
      </div>
    ),
    interact: (frame) => openTrigger(frame, selector)
  })
}

export const memberMenuOpen = menuScene(
  'Member menu open (@Frontend: Rotate session…, Archived sessions, Open bot home)',
  GIT_BOUND_GROUP,
  '[data-bot-group-member-chip="bot-fe"]',
  'h-64'
)

export const mergePolicyMenuOpen = menuScene(
  'Merge policy dropdown (Auto-merge after review · Verify: pnpm test)',
  AUTO_MERGE_GIT_GROUP,
  '[data-bot-group-merge-policy-trigger]'
)

export const roleBranchMenuOpen = menuScene(
  'Coder role-branch menu (@Frontend: Open role worktree, Request review, Merge into main)',
  GIT_BOUND_GROUP,
  '[data-bot-group-role-branch-chip="bot-fe"]'
)
