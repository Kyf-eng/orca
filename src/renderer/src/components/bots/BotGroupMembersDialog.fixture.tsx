import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots, stubServerBots } from '../../component-fixtures/fixture-bots'
import { publishBots, setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { mascotAvatar, type BotMascotId } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroupSquadTemplate } from '../../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey,
  type WorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'
import { BotGroupMembersDialog } from './BotGroupMembersDialog'
import { Toaster } from '../ui/sonner'
import { useState } from 'react'

// Bots on two computers: two here, two on a paired workstation. A group here can hold both.
const WORKSTATION: ExecutionHostId = 'runtime:workstation'

function bot(id: string, name: string, mascot: BotMascotId): Bot {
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
    chatSessionId: null,
    createdAt: 1,
    updatedAt: 1
  }
}

const here = [
  bot('star', 'Star 管家王', 'K2'),
  bot('notes', 'Release notes', 'H1'),
  bot('reviewer', 'Code Reviewer', 'D1')
]
const away = [bot('dispatch', 'Workstation 管家', 'B1'), bot('builds', 'Nightly builds', 'F1')]
const PURPOSES: Record<string, string> = {
  star: '我是你的私人管家：盯住各台设备和各个项目，每天早上汇报进度',
  notes: 'Drafts release notes from merged pull requests',
  reviewer: 'Audits diffs, edge cases, and regression coverage before merge',
  dispatch: '我负责接收、分配和监控各 agent 提交给 windows-workstation 的任务',
  builds: 'Runs the nightly build and reports failures'
}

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

const DEFAULT_SQUAD_TEMPLATE: BotGroupSquadTemplate = {
  id: 'tpl-default-squad',
  name: 'Core feature squad',
  isDefault: true,
  updatedAt: 1,
  replyMode: { kind: 'bot', botId: 'star' },
  members: [
    { botId: 'star', roleKind: 'coordinator' },
    { botId: 'notes', roleKind: 'coder' },
    { botId: 'reviewer', roleKind: 'reviewer' }
  ]
}

/** The server makes the group, but its home isn't in the server's workspace list. */
function stubCreateWithoutHome(): void {
  const environments = window.api.runtimeEnvironments
  const call = environments.call.bind(environments)
  Reflect.set(window.api, 'runtimeEnvironments', {
    ...environments,
    call: async (request: Parameters<typeof call>[0]) =>
      request.method === 'bots.groups.create'
        ? {
            ok: true,
            result: {
              group: {
                id: 'crew',
                name: 'Night shift',
                hostId: 'local',
                revision: 1,
                folder: 'group-night-shift',
                folderWorkspaceId: 'fw-night-shift',
                createdAt: 1,
                members: [
                  { botId: 'dispatch', sessionId: 's-dispatch' },
                  { botId: 'builds', sessionId: 's-builds' }
                ],
                replyMode: { kind: 'mentions' }
              }
            }
          }
        : call(request)
  })
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const runs = new WeakMap<Element, Promise<void>>()

function interactOnceFor(pick: string, opts: { createWithoutHome?: boolean }): Promise<void> {
  const dialog = document.querySelector('[role="dialog"]')
  if (!dialog) {
    return Promise.resolve()
  }
  const run = runs.get(dialog) ?? interactOnce(pick, opts)
  runs.set(dialog, run)
  return run
}

async function interactOnce(pick: string, opts: { createWithoutHome?: boolean }): Promise<void> {
  for (const name of pick.split('|')) {
    const row = [...document.querySelectorAll<HTMLElement>('[role="checkbox"]')].find((entry) =>
      entry.textContent?.includes(name)
    )
    row?.click()
    await pause(50)
  }
  if (!opts.createWithoutHome) {
    return
  }
  const input = document.querySelector<HTMLInputElement>('#bot-group-name')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
    input,
    'Night shift'
  )
  input?.dispatchEvent(new Event('input', { bubbles: true }))
  await pause(50)
  ;[...document.querySelectorAll<HTMLButtonElement>('button')]
    .find((button) => button.textContent === 'Create')
    ?.click()
  for (let tries = 0; tries < 60 && !document.querySelector('[data-sonner-toast]'); tries++) {
    await pause(50)
  }
  await pause(500)
}

function ClosingDialog(): React.JSX.Element {
  const [open, setOpen] = useState(true)
  return (
    <>
      {open ? (
        <BotGroupMembersDialog onClose={() => setOpen(false)} />
      ) : (
        <div className="h-[900px]" />
      )}
      <Toaster toastOptions={{ className: 'font-sans text-sm' }} />
    </>
  )
}

function scene(pick?: string, opts: { createWithoutHome?: boolean } = {}) {
  return defineFixture({
    width: opts.createWithoutHome ? 1280 : 560,
    store: {
      repos: [ORCA_REPO],
      worktreesByRepo: { orca: [ORCA_MAIN] },
      folderWorkspaces: [SPECS_FOLDER],
      runtimeEnvironments: [
        {
          id: 'workstation',
          name: 'Workstation',
          createdAt: 1,
          updatedAt: 1,
          lastUsedAt: null,
          runtimeId: null,
          endpoints: [],
          preferredEndpointId: 'workstation'
        }
      ],
      runtimeStatusByEnvironmentId: new Map([
        [
          'workstation',
          { status: createCompatibleRuntimeStatusResponse('workstation').result, checkedAt: 1 }
        ]
      ]),
      ...(opts.createWithoutHome ? { fetchFolderWorkspaces: async () => {} } : {})
    },
    setup: () => {
      setBotHostListing({
        hosts: [
          { hostId: 'local', state: 'live' },
          { hostId: WORKSTATION, state: 'live' }
        ],
        updateNeeded: []
      })
      stubBots(here.slice(0, 2), PURPOSES)
      publishBots(away, { threadReplies: false, webhooks: undefined }, WORKSTATION)
      stubServerBots({ workstation: away }, {}, PURPOSES)
      if (opts.createWithoutHome) {
        stubCreateWithoutHome()
      }
    },
    render: () => (
      <ConfirmationDialogProvider>
        {opts.createWithoutHome ? <ClosingDialog /> : <BotGroupMembersDialog onClose={() => {}} />}
      </ConfirmationDialogProvider>
    ),
    interact: pick ? () => interactOnceFor(pick, opts) : undefined
  })
}

export const twoComputers = scene()
export const pickedOnWorkstation = scene('Workstation 管家')
export const homeUnavailable = scene('Workstation 管家|Nightly builds', { createWithoutHome: true })
export const acrossComputers = scene('Star 管家王|Workstation 管家')
export const onlyWorkstation = scene('Workstation 管家|Nightly builds')

function m2ProjectScene(
  initialProjectWorkspaceKey: WorkspaceKey,
  opts: { failGitInit?: boolean } = {}
) {
  return defineFixture({
    width: 560,
    store: {
      repos: [ORCA_REPO],
      worktreesByRepo: { orca: [ORCA_MAIN] },
      folderWorkspaces: [SPECS_FOLDER]
    },
    setup: () => {
      setBotHostListing({ hosts: [{ hostId: 'local', state: 'live' }], updateNeeded: [] })
      stubBots(here, PURPOSES, {
        templates: [DEFAULT_SQUAD_TEMPLATE],
        handlers: opts.failGitInit
          ? {
              'bots.groups.initProjectGit': () => {
                throw new Error(
                  'Git author identity is not configured. Set git config --global user.name and user.email, or continue without Git.'
                )
              }
            }
          : undefined
      })
    },
    render: () => (
      <ConfirmationDialogProvider>
        <BotGroupMembersDialog
          initialProjectWorkspaceKey={initialProjectWorkspaceKey}
          onClose={() => {}}
        />
      </ConfirmationDialogProvider>
    ),
    interact: async () => {
      await pause(120)
      if (opts.failGitInit) {
        document.querySelector<HTMLButtonElement>('[data-bot-group-submit]')?.click()
        await pause(150)
      }
    }
  })
}

/** 6 · Opened from `+ New Group Chat` on Git project `orca`: name & Default Squad Template prefilled, 1-click ready. */
export const projectPrefilledDefaultSquad = m2ProjectScene(worktreeWorkspaceKey(ORCA_MAIN.id))

/** 7 · Non-Git plain folder `design-specs`: calm Option A (Initialize Git) vs Option B (Serialized folder) prompt. */
export const nonGitFolderPrompt = m2ProjectScene(folderWorkspaceKey(SPECS_FOLDER.id))

/** 8 · Non-Git plain folder when `git config user.name/email` is missing: inline error + 1-click Option B fallback. */
export const nonGitFolderInitError = m2ProjectScene(folderWorkspaceKey(SPECS_FOLDER.id), {
  failGitInit: true
})

/** 9 · M4 Git role-worktree group settings with Auto-merge after review and `pnpm test` verify command. */
export const mergePolicySettings = defineFixture({
  width: 560,
  store: {
    repos: [ORCA_REPO],
    worktreesByRepo: { orca: [ORCA_MAIN] },
    folderWorkspaces: [SPECS_FOLDER]
  },
  setup: () => {
    setBotHostListing({ hosts: [{ hostId: 'local', state: 'live' }], updateNeeded: [] })
    stubBots(here, PURPOSES, {
      templates: [DEFAULT_SQUAD_TEMPLATE]
    })
  },
  render: () => (
    <ConfirmationDialogProvider>
      <BotGroupMembersDialog
        group={{
          id: 'g-orca',
          name: 'orca',
          hostId: 'local',
          revision: 2,
          folder: 'group-orca',
          folderWorkspaceId: 'fw-g-orca',
          createdAt: 1,
          replyMode: { kind: 'bot', botId: 'star' },
          members: [
            { botId: 'star', sessionId: 's-star', roleKind: 'coordinator' },
            { botId: 'notes', sessionId: 's-notes', roleKind: 'coder' },
            { botId: 'reviewer', sessionId: 's-rev', roleKind: 'reviewer' }
          ],
          projectConfig: {
            targetWorkspaceId: worktreeWorkspaceKey(ORCA_MAIN.id),
            repoId: 'orca',
            baseBranch: 'main',
            isolationMode: 'role-worktree',
            mergePolicy: 'auto-after-review',
            verifyCommand: 'pnpm test'
          }
        }}
        onClose={() => {}}
      />
    </ConfirmationDialogProvider>
  ),
  interact: async () => {
    await pause(120)
  }
})
