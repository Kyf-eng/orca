import React from 'react'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { stubBots } from '../../../../component-fixtures/fixture-bots'
import { ConfirmationDialogProvider } from '../../../dismiss/confirmation/confirmation-dialog'
import { SidebarBotsSection } from '../../../bots/SidebarBotsSection'
import { SidebarBotsSplit, SidebarProjectsListSlot } from '../../SidebarBotsSplit'
import { SidebarContentViewport } from '../../SidebarContentViewport'
import SidebarHeader from '../../chrome/SidebarHeader'
import WorktreeContextMenu from '../../workspace-actions/context-menu/WorktreeContextMenu'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeTabGroup, makeUnifiedTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { mascotAvatar, type BotMascotId } from '../../../../../../shared/bot-avatar'
import type { Bot } from '../../../../../../shared/bot-types'
import type { BotGroup } from '../../../../../../shared/bots/bot-group'
import type { ProjectGroup } from '../../../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { folderWorkspaceToWorktree } from '../../../../../../shared/folder-workspaces/folder-workspace-worktree'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey
} from '../../../../../../shared/workspace/identity/workspace-scope'
import { buildLineageRowProjection } from '../listing/lineage-row-projection'
import type { RenderRow } from '../listing/render-row'
import { renderFolderWorkspaceOption, type FolderWorkspaceRowContext } from './folder-row'
import { renderWorktreeItemRow, type WorktreeItemRowContext } from './item-row'
import { ProjectBoundBotGroups, RepoHeaderActionsCluster } from './ProjectBoundBotGroups'

const now = Date.now()

function makeBot(id: string, name: string, mascot: BotMascotId, sidebarOrder: number): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'claude',
    avatar: mascotAvatar(mascot),
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `chat-${id}`,
    sidebarOrder,
    createdAt: 1,
    updatedAt: 1
  }
}

const BOTS = [
  makeBot('pm', 'PM Lead', 'K2', 0),
  makeBot('fe', 'Frontend Bot', 'H1', 1),
  makeBot('be', 'Backend Bot', 'F1', 2),
  makeBot('rev', 'Reviewer Bot', 'D1', 3)
]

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
  hostId: 'local',
  lastActivityAt: now - 180_000
})

const DOCS_PROJECT_GROUP: ProjectGroup = {
  id: 'pg-docs',
  name: 'Folders',
  parentPath: null,
  parentGroupId: null,
  createdFrom: 'manual',
  tabOrder: 0,
  isCollapsed: false,
  color: null,
  createdAt: 1,
  updatedAt: 1
}
const SPECS_FOLDER = makeFolderWorkspace({
  id: 'fw-design-specs',
  projectGroupId: DOCS_PROJECT_GROUP.id,
  name: 'design-specs',
  folderPath: '/workspace/design-specs',
  lastActivityAt: now - 600_000
})

function makeGroup(
  id: string,
  name: string,
  members: BotGroup['members'],
  latestText: string,
  agoMs: number,
  projectConfig?: BotGroup['projectConfig']
): BotGroup {
  return {
    id,
    name,
    hostId: 'local',
    revision: 1,
    folder: `group-${id}`,
    folderWorkspaceId: `fw-${id}`,
    sidebarOrder: 0,
    createdAt: 1,
    replyMode: { kind: 'mentions' },
    members,
    latest: { authorName: 'Frontend Bot', text: latestText, at: now - agoMs },
    ...(projectConfig ? { projectConfig } : {})
  }
}

const GROUPS: BotGroup[] = [
  makeGroup(
    'g-arch',
    'Core architecture squad',
    [
      { botId: 'pm', sessionId: 's-pm', roleKind: 'coordinator' },
      { botId: 'fe', sessionId: 's-fe', roleKind: 'coder' },
      { botId: 'be', sessionId: 's-be', roleKind: 'coder' },
      { botId: 'rev', sessionId: 's-rev', roleKind: 'reviewer' }
    ],
    'Mounted project groups under sidebar headers.',
    120_000,
    {
      targetWorkspaceId: worktreeWorkspaceKey(ORCA_MAIN.id),
      repoId: 'orca',
      baseBranch: 'main',
      isolationMode: 'role-worktree'
    }
  ),
  makeGroup(
    'g-specs',
    'Docs & specs crew',
    [
      { botId: 'pm', sessionId: 's-pm-2' },
      { botId: 'rev', sessionId: 's-rev-2' }
    ],
    'Verified serialized folder lock across turns.',
    300_000,
    { targetWorkspaceId: folderWorkspaceKey(SPECS_FOLDER.id), isolationMode: 'shared-serialized' }
  ),
  makeGroup(
    'g-legacy',
    'Night shift (unbound)',
    [
      { botId: 'be', sessionId: 's-be-3' },
      { botId: 'rev', sessionId: 's-rev-3' }
    ],
    'Ready to bind this legacy group to a project.',
    900_000
  )
]

const GROUP_HOMES = GROUPS.map((g, idx) =>
  makeFolderWorkspace({
    id: g.folderWorkspaceId,
    projectGroupId: 'bots',
    name: g.name,
    folderPath: `/home/me/.orca/bots/${g.folder}`,
    isUnread: idx === 1
  })
)
const BOT_HOMES = BOTS.map((b) =>
  makeFolderWorkspace({
    id: b.folderWorkspaceId,
    projectGroupId: 'bots',
    name: b.name,
    folderPath: `/home/me/.orca/bots/${b.folder}`
  })
)

const noop = (): void => {}
const settings = getDefaultSettings('/home/me')
const idleDrag = {
  draggingWorktreeId: null,
  sourceGroupKey: null,
  dropIndex: null,
  dropIndicatorY: null,
  previewOffsetsByWorktreeId: new Map(),
  pointerY: null,
  lineageDropTargetIdentity: null
}

const itemCtx: WorktreeItemRowContext = {
  settings,
  groupBy: 'repo',
  groupKeyByRowKey: new Map(),
  groupIndexByRowKey: new Map(),
  agentSendTargetWorktreeId: null,
  worktreeDragState: idleDrag,
  nativeLineageDropTargetIdentity: null,
  activeWorktreeId: null,
  activeWorkspaceExecutionHostId: null,
  currentWorktreeId: null,
  highlightedRevealRowKey: null,
  selectedWorktreeIds: new Set(),
  selectedWorktrees: [],
  getActiveSurfaceVariant: () => 'primary',
  getLineageToggleHandler: () => noop,
  onSelectionGesture: () => false,
  onContextMenuSelect: () => [],
  onImmediateActivate: noop,
  onRowClickCapture: noop,
  onRowPointerDown: noop,
  onCardDragStart: noop,
  onCardDragEnd: noop
}

const folderCtx: FolderWorkspaceRowContext = {
  ...itemCtx,
  newCardStyle: true,
  repoMap: new Map([[ORCA_REPO.id, ORCA_REPO]]),
  worktreeMap: new Map([[ORCA_MAIN.id, ORCA_MAIN]]),
  childrenByParentIdentity: new Map(),
  prCache: null,
  hostedReviewCache: null,
  getCachedFolderWorkspacePathStatus: () => null
}

const rows: RenderRow[] = [
  {
    type: 'item',
    rowKey: ORCA_MAIN.id,
    sectionKey: 'repo:orca',
    worktree: ORCA_MAIN,
    repo: ORCA_REPO,
    depth: 0,
    groupDepth: 0,
    isLastLineageChild: true,
    lineageChildCount: 0,
    lineageChildWorktreeIds: []
  },
  {
    type: 'folder-workspace',
    key: `folder:${SPECS_FOLDER.id}`,
    folderWorkspace: SPECS_FOLDER,
    projectGroup: DOCS_PROJECT_GROUP,
    depth: 0,
    groupDepth: 0,
    lineageChildCount: 0,
    lineageChildWorktreeIds: []
  }
]

const repoActions = {
  getWorktreeVisibilityDefaults: () => undefined,
  onOpenRepoSettings: noop,
  onOpenWorktreeVisibility: noop,
  onCreateGroupFromRepo: noop,
  onMoveProjectToGroup: noop,
  onRemoveProjectFromGroup: noop,
  onRemoveProject: noop,
  onCreateForRepo: noop
}

function ProjectsWithMountedGroups(): React.JSX.Element {
  const projection = buildLineageRowProjection(rows, 'repo', true)
  return (
    <div className="worktree-sidebar-scrollbar flex flex-col gap-1 overflow-y-auto pb-2">
      <div className="group relative flex h-7 w-full items-center justify-between gap-1.5 pr-2 pl-2.5">
        <span className="truncate text-[13px] font-semibold leading-4">orca</span>
        <div className="flex items-center gap-0.5">
          <RepoHeaderActionsCluster
            repo={ORCA_REPO}
            label="orca"
            projectGroups={[]}
            pinHost
            actions={repoActions}
          />
        </div>
      </div>
      <ProjectBoundBotGroups repo={ORCA_REPO} indent={14} className="pb-0.5" />
      {rows[0]?.type === 'item'
        ? renderWorktreeItemRow(itemCtx, rows[0], projection.frames[0]!)
        : null}
      <div className="mt-1 px-2.5 text-[13px] font-semibold leading-4 text-muted-foreground">
        Folders
      </div>
      {rows[1]?.type === 'folder-workspace'
        ? renderFolderWorkspaceOption({
            ctx: folderCtx,
            row: rows[1],
            frame: projection.frames[1]
          })
        : null}
    </div>
  )
}

const ARCH_HOME_KEY = folderWorkspaceKey('fw-g-arch')
const ROOM_TAB = makeUnifiedTab({
  id: 'tab-arch-room',
  worktreeId: ARCH_HOME_KEY,
  groupId: 'tg-arch',
  contentType: 'room',
  entityId: 'g-arch',
  label: 'Core architecture squad'
})

const BASE_STORE = {
  sidebarBody: 'workspaces' as const,
  sidebarBotsHeight: 155,
  repos: [ORCA_REPO],
  projectGroups: [DOCS_PROJECT_GROUP],
  worktreesByRepo: { orca: [ORCA_MAIN] },
  folderWorkspaces: [...BOT_HOMES, ...GROUP_HOMES, SPECS_FOLDER],
  activeWorkspaceKey: ARCH_HOME_KEY,
  unifiedTabsByWorktree: { [ARCH_HOME_KEY]: [ROOM_TAB] },
  groupsByWorktree: {
    [ARCH_HOME_KEY]: [
      makeTabGroup({
        id: 'tg-arch',
        worktreeId: ARCH_HOME_KEY,
        activeTabId: ROOM_TAB.id,
        tabOrder: [ROOM_TAB.id]
      })
    ]
  },
  activeGroupIdByWorktree: { [ARCH_HOME_KEY]: 'tg-arch' }
}

function SidebarShell({
  height,
  children
}: {
  height: number
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <ConfirmationDialogProvider>
      <div
        className="flex flex-col bg-worktree-sidebar text-worktree-sidebar-foreground"
        style={{ height }}
      >
        <SidebarContentViewport>
          <SidebarBotsSplit>
            <SidebarBotsSection onOpenBot={noop} />
          </SidebarBotsSplit>
          {children}
        </SidebarContentViewport>
      </div>
    </ConfirmationDialogProvider>
  )
}

export const projectSidebarMounted = defineFixture({
  width: 300,
  store: BASE_STORE,
  setup: () => stubBots(BOTS, undefined, { groups: GROUPS }),
  render: () => (
    <SidebarShell height={560}>
      <SidebarHeader collapsible onWorkspaceBoardMenuOpenChange={noop} />
      <SidebarProjectsListSlot botsShown>
        <ProjectsWithMountedGroups />
      </SidebarProjectsListSlot>
    </SidebarShell>
  )
})

export const legacyGroupBindContextMenu = defineFixture({
  width: 340,
  store: { ...BASE_STORE, sidebarBotsHeight: 220 },
  setup: () => stubBots(BOTS, undefined, { groups: GROUPS }),
  render: () => <SidebarShell height={420} />,
  interact: async (frame) => {
    await new Promise((resolve) => setTimeout(resolve, 120))
    const row = [
      ...frame.querySelectorAll<HTMLElement>('[data-worktree-card-surface="true"]')
    ].find((entry) => entry.textContent?.includes('Night shift'))
    row?.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 60 })
    )
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
})

/** 3 · Plain Folder Workspace context menu: `New Group Chat…` available directly from any user folder row. */
export const folderNewGroupContextMenu = defineFixture({
  width: 360,
  store: BASE_STORE,
  setup: () => stubBots(BOTS, undefined, { groups: GROUPS }),
  render: () => (
    <ConfirmationDialogProvider>
      <div className="h-[520px] bg-background p-4 text-foreground">
        <WorktreeContextMenu worktree={folderWorkspaceToWorktree(SPECS_FOLDER)}>
          <div className="text-sm font-medium">design-specs</div>
        </WorktreeContextMenu>
      </div>
    </ConfirmationDialogProvider>
  ),
  interact: async (frame) => {
    await new Promise((resolve) => setTimeout(resolve, 80))
    frame
      .querySelector('[data-worktree-context-menu-scope]')
      ?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 16, clientY: 40 })
      )
    await new Promise((resolve) => setTimeout(resolve, 180))
  }
})
