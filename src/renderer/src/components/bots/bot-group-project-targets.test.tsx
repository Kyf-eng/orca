// @vitest-environment happy-dom

import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import {
  botGroupMatchesFolderWorkspace,
  botGroupMatchesRepo,
  isBotGroupProjectMountedInSidebar
} from './bot-group-project-matching'
import { toggleBotGroupMemberSelection } from './bot-group-members-dialog-save'
import { buildBotGroupProjectCandidates } from './bot-group-project-targets'
import {
  buildBotGroupRoomMemberSessions,
  buildBotGroupRoomSessionReaders
} from './bot-group-room-sessions'
import { useBotGroupFileContexts } from './BotGroupTranscriptOwner'
import {
  resolveLeadingSectionHeaderRepo,
  sectionHasWorkspaceRowBelowHeader
} from '../sidebar/worktree-list/rows/ProjectBoundBotGroups'
import type { RenderRow } from '../sidebar/worktree-list/listing/render-row'

function makeTestBot(id: string): Bot {
  return {
    id,
    name: id,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'claude',
    avatar: null,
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

describe('bot-group-project-targets & migrated transcript link contexts', () => {
  const bots = [makeTestBot('fe'), makeTestBot('be')]
  const gitRepo: Repo = {
    id: 'orca',
    path: '/projects/orca',
    displayName: 'orca',
    badgeColor: '',
    addedAt: 1,
    worktreeBaseRef: 'refs/heads/main'
  }
  const sshRepo: Repo = {
    id: 'remote-ssh',
    path: '/srv/remote',
    displayName: 'remote-ssh',
    badgeColor: '',
    connectionId: 'ssh-box',
    executionHostId: 'ssh:ssh-box',
    addedAt: 1
  }
  const wslRuntimeRepo: Repo = {
    id: 'wsl-runtime',
    path: '/home/dev/orca',
    displayName: 'wsl-runtime',
    badgeColor: '',
    executionHostId: 'runtime:wsl-ubuntu',
    addedAt: 1
  }
  const wslUncRepo: Repo = {
    id: 'wsl-unc',
    path: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
    displayName: 'wsl-unc',
    badgeColor: '',
    addedAt: 1
  }
  const mainWorktree = makeWorktree({
    id: 'orca::/projects/orca',
    repoId: 'orca',
    path: '/projects/orca',
    displayName: 'main',
    branch: 'main',
    isMainWorktree: true,
    hostId: 'local'
  })

  const botHomeFolder = makeFolderWorkspace({
    id: 'fw-fe',
    projectGroupId: 'bots',
    name: 'fe',
    folderPath: '/Users/dev/.orca/bots/fe'
  })
  const groupHomeFolder = makeFolderWorkspace({
    id: 'fw-group-1',
    projectGroupId: 'bots',
    name: 'Squad',
    folderPath: '/Users/dev/.orca/bots/group-1'
  })
  const userDocsFolder = makeFolderWorkspace({
    id: 'fw-docs',
    projectGroupId: 'user-folders',
    name: '产品规格文档',
    folderPath: '/projects/产品规格文档'
  })
  const duplicateRepoFolder = makeFolderWorkspace({
    id: 'fw-orca-dup',
    projectGroupId: 'user-folders',
    name: 'orca-folder',
    folderPath: '/projects/orca/'
  })
  const wslUncFolder = makeFolderWorkspace({
    id: 'fw-wsl-unc',
    projectGroupId: 'user-folders',
    name: 'wsl-folder',
    folderPath: '\\\\wsl$\\Ubuntu\\home\\dev\\notes'
  })

  const migratedGroup: BotGroup = {
    id: 'group-1',
    name: 'Squad',
    hostId: 'local',
    revision: 2,
    folder: 'group-1',
    folderWorkspaceId: 'fw-group-1',
    createdAt: 1,
    replyMode: { kind: 'mentions' },
    members: [{ botId: 'fe', sessionId: 's-fe-active', roleKind: 'coder' }],
    formerSessionIds: ['s-fe-legacy'],
    projectConfig: {
      targetWorkspaceId: worktreeWorkspaceKey(mainWorktree.id),
      repoId: 'orca',
      baseBranch: 'main',
      isolationMode: 'role-worktree'
    }
  }

  it('excludes Bot Homes, Bot Group Homes, SSH/WSL targets, and repo-duplicate folders from candidates', () => {
    const candidates = buildBotGroupProjectCandidates({
      repos: [gitRepo, sshRepo, wslRuntimeRepo, wslUncRepo],
      worktreesByRepo: { orca: [mainWorktree] },
      folderWorkspaces: [
        botHomeFolder,
        groupHomeFolder,
        userDocsFolder,
        duplicateRepoFolder,
        wslUncFolder
      ],
      hostId: 'local',
      bots,
      groups: [migratedGroup]
    })

    expect(
      candidates.map((c) => ({ key: c.workspaceKey, kind: c.kind, branch: c.baseBranch }))
    ).toEqual([
      {
        key: 'worktree:orca::/projects/orca',
        kind: 'git-repo',
        branch: 'main'
      },
      {
        key: 'folder:fw-docs',
        kind: 'plain-folder',
        branch: undefined
      }
    ])
  })

  it('matches bound groups to Git repos and plain folder workspaces without matching SSH or hidden repos', () => {
    expect(botGroupMatchesRepo(migratedGroup, gitRepo)).toBe(true)
    expect(botGroupMatchesRepo(migratedGroup, sshRepo)).toBe(false)
    expect(isBotGroupProjectMountedInSidebar([gitRepo], [userDocsFolder], migratedGroup)).toBe(true)
    expect(
      isBotGroupProjectMountedInSidebar(
        [{ ...gitRepo, hiddenAt: 100 }],
        [userDocsFolder],
        migratedGroup
      )
    ).toBe(false)

    const folderBound: BotGroup = {
      ...migratedGroup,
      projectConfig: {
        targetWorkspaceId: folderWorkspaceKey(userDocsFolder.id),
        isolationMode: 'shared-serialized'
      }
    }
    expect(botGroupMatchesFolderWorkspace(folderBound, userDocsFolder)).toBe(true)
  })

  it('resolves owner and active member file links to the bound project while keeping retired pre-migration sessions on Bot Home', () => {
    act(() => {
      useAppStore.setState({
        repos: [gitRepo],
        worktreesByRepo: { orca: [mainWorktree] },
        folderWorkspaces: [
          botHomeFolder,
          makeFolderWorkspace({
            id: 'fw-be',
            projectGroupId: 'bots',
            name: 'be',
            folderPath: '/Users/dev/.orca/bots/be'
          }),
          groupHomeFolder
        ]
      })
    })

    const { result } = renderHook(() =>
      useBotGroupFileContexts(bots, migratedGroup, 'tab-room-1', [
        { botId: 'fe', sessionId: 's-fe-active' },
        { botId: 'fe', sessionId: 's-fe-legacy', retired: true }
      ])
    )

    const ownerRoomCtx = result.current.get(migratedGroup.id)
    const activeTurnCtx = result.current.get('s-fe-active')
    const legacyTurnCtx = result.current.get('s-fe-legacy')

    expect(ownerRoomCtx?.fileLinkContext.pathBase).toBe('/projects/orca')
    expect(ownerRoomCtx?.runtimeContext.worktreePath).toBe('/projects/orca')

    expect(activeTurnCtx?.fileLinkContext.pathBase).toBe('/projects/orca')
    expect(activeTurnCtx?.runtimeContext.worktreePath).toBe('/projects/orca')

    expect(legacyTurnCtx?.fileLinkContext.pathBase).toBe('/Users/dev/.orca/bots/fe')
    expect(legacyTurnCtx?.runtimeContext.worktreePath).toBe('/Users/dev/.orca/bots/fe')
  })

  it('preserves default squad roles and replyMode when toggling a member and cleans up removed member role', () => {
    const qaBot = makeTestBot('qa')
    const added = toggleBotGroupMemberSelection({
      bot: qaBot,
      effectiveSelected: [botRefKey(bots[0]!), botRefKey(bots[1]!)],
      effectiveRoles: { fe: 'coordinator', be: 'coder' },
      effectiveReplyMode: { kind: 'mentions' }
    })
    expect(added.selected).toEqual([botRefKey(bots[0]!), botRefKey(bots[1]!), botRefKey(qaBot)])
    expect(added.roles).toEqual({ fe: 'coordinator', be: 'coder' })
    expect(added.replyMode).toEqual({ kind: 'mentions' })

    const removedLead = toggleBotGroupMemberSelection({
      bot: bots[0]!,
      effectiveSelected: added.selected,
      effectiveRoles: added.roles,
      effectiveReplyMode: { kind: 'bot', botId: 'fe' }
    })
    expect(removedLead.selected).toEqual([botRefKey(bots[1]!), botRefKey(qaBot)])
    expect(removedLead.roles).toEqual({ be: 'coder' })
    expect(removedLead.replyMode).toBeNull()
  })

  it('mounts project groups across sidebar pending/notice rows without vanishing or duplicating', () => {
    const headerRow: RenderRow = {
      type: 'header',
      key: 'orca',
      label: 'orca',
      count: 1,
      icon: { kind: 'project' },
      repo: gitRepo
    }
    const pendingRow: RenderRow = {
      type: 'pending-creation',
      key: 'pending:c1',
      creationId: 'c1',
      repo: gitRepo
    }
    const itemRow: RenderRow = {
      type: 'item',
      rowKey: mainWorktree.id,
      sectionKey: 'orca',
      worktree: mainWorktree,
      repo: gitRepo,
      depth: 0,
      groupDepth: 0,
      isLastLineageChild: false,
      lineageChildCount: 0
    }

    const withNoticeAndItem: RenderRow[] = [headerRow, pendingRow, itemRow]
    expect(sectionHasWorkspaceRowBelowHeader(withNoticeAndItem, 0)).toBe(true)
    expect(resolveLeadingSectionHeaderRepo(withNoticeAndItem, 2)).toBe(gitRepo)

    const onlyNoticeRows: RenderRow[] = [headerRow, pendingRow]
    expect(sectionHasWorkspaceRowBelowHeader(onlyNoticeRows, 0)).toBe(false)
  })

  it('keeps rotated archivedSessions bound to the project path for file links while pre-migration formerSessionIds stay on Bot Home', () => {
    act(() => {
      useAppStore.setState({
        repos: [gitRepo],
        worktreesByRepo: { orca: [mainWorktree] },
        folderWorkspaces: [
          botHomeFolder,
          makeFolderWorkspace({
            id: 'fw-be',
            projectGroupId: 'bots',
            name: 'be',
            folderPath: '/Users/dev/.orca/bots/be'
          }),
          groupHomeFolder
        ]
      })
    })

    const rotatedGroup: BotGroup = {
      ...migratedGroup,
      members: [
        {
          botId: 'fe',
          sessionId: 's-fe-phase-2',
          roleKind: 'coder',
          runtimeOverride: { agent: 'codex', model: 'gpt-5.3-codex' },
          archivedSessions: [
            {
              sessionId: 's-fe-phase-1',
              phase: 1,
              agent: 'claude',
              archivedAt: 100
            }
          ]
        }
      ],
      formerSessionIds: ['s-fe-legacy', 's-fe-phase-1']
    }

    const memberSessions = buildBotGroupRoomMemberSessions(rotatedGroup, [
      {
        turns: [
          {
            operationId: 'op-leg',
            botId: 'fe',
            botName: 'fe',
            avatar: null,
            agent: 'claude',
            sessionId: 's-fe-legacy'
          }
        ]
      }
    ])
    const { result } = renderHook(() =>
      useBotGroupFileContexts(bots, rotatedGroup, 'tab-room-1', memberSessions)
    )

    expect(result.current.get('s-fe-phase-2')?.runtimeContext.worktreePath).toBe('/projects/orca')
    expect(result.current.get('s-fe-phase-1')?.runtimeContext.worktreePath).toBe('/projects/orca')
    expect(result.current.get('s-fe-legacy')?.runtimeContext.worktreePath).toBe(
      '/Users/dev/.orca/bots/fe'
    )
  })

  it('uses runtimeOverride.agent for active session readers while preserving historical turn agents', () => {
    const rotatedGroup: BotGroup = {
      ...migratedGroup,
      members: [
        {
          botId: 'fe',
          sessionId: 's-fe-phase-2',
          runtimeOverride: { agent: 'codex', model: 'gpt-5.3-codex' }
        },
        {
          botId: 'be',
          sessionId: 's-be-phase-2'
        }
      ]
    }

    const readers = buildBotGroupRoomSessionReaders(rotatedGroup, bots, [
      {
        turns: [
          {
            operationId: 'op-1',
            botId: 'fe',
            botName: 'fe',
            avatar: null,
            agent: 'claude',
            sessionId: 's-fe-phase-1'
          }
        ]
      }
    ])

    expect(readers).toEqual([
      { sessionId: 's-fe-phase-2', agent: 'codex', operationIds: [] },
      { sessionId: 's-be-phase-2', agent: 'claude', operationIds: [] },
      { sessionId: 's-fe-phase-1', agent: 'claude', operationIds: ['op-1'] }
    ])
  })

  it('resolves active and archived coder sessions in role-worktree mode to their dedicated managed role worktrees while keeping coordinator/reviewer on main checkout', () => {
    const pmBot = makeTestBot('pm')
    const reviewerBot = makeTestBot('rev')
    const feRoleWorktree = makeWorktree({
      id: 'orca::/orca-worktrees/orca-fe',
      repoId: 'orca',
      path: '/orca-worktrees/orca-fe',
      displayName: 'orca-fe',
      branch: 'orca/group-1/fe',
      isMainWorktree: false,
      hostId: 'local'
    })
    const fePhase1Worktree = makeWorktree({
      id: 'orca::/orca-worktrees/orca-fe-phase1',
      repoId: 'orca',
      path: '/orca-worktrees/orca-fe-phase1',
      displayName: 'orca-fe-phase1',
      branch: 'orca/group-1/fe-p1',
      isMainWorktree: false,
      hostId: 'local'
    })

    const fePhase0Worktree = makeWorktree({
      id: 'orca::/orca-worktrees/orca-fe-phase0',
      repoId: 'orca',
      path: '/orca-worktrees/orca-fe-phase0',
      displayName: 'orca-fe-phase0',
      branch: 'orca/group-1/fe-p0',
      isMainWorktree: false,
      hostId: 'local'
    })

    act(() => {
      useAppStore.setState({
        repos: [gitRepo],
        worktreesByRepo: {
          orca: [mainWorktree, feRoleWorktree, fePhase1Worktree, fePhase0Worktree]
        },
        folderWorkspaces: [
          botHomeFolder,
          makeFolderWorkspace({
            id: 'fw-pm',
            projectGroupId: 'bots',
            name: 'pm',
            folderPath: '/Users/dev/.orca/bots/pm'
          }),
          makeFolderWorkspace({
            id: 'fw-rev',
            projectGroupId: 'bots',
            name: 'rev',
            folderPath: '/Users/dev/.orca/bots/rev'
          }),
          groupHomeFolder
        ]
      })
    })

    const roleWorktreeGroup: BotGroup = {
      ...migratedGroup,
      members: [
        { botId: 'pm', sessionId: 's-pm-2', roleKind: 'coordinator' },
        {
          botId: 'fe',
          sessionId: 's-fe-2',
          roleKind: 'coder',
          roleBranch: 'orca/group-1/fe',
          roleWorktreeWorkspaceId: worktreeWorkspaceKey(feRoleWorktree.id),
          archivedSessions: [
            {
              sessionId: 's-fe-1',
              phase: 1,
              agent: 'claude',
              roleBranch: 'orca/group-1/fe-p1',
              roleWorktreeWorkspaceId: worktreeWorkspaceKey(fePhase1Worktree.id),
              archivedAt: 100
            }
          ]
        },
        { botId: 'rev', sessionId: 's-rev-2', roleKind: 'reviewer' }
      ],
      formerSessionIds: ['s-fe-legacy', 's-fe-0', 's-fe-1']
    }

    const memberSessions = buildBotGroupRoomMemberSessions(roleWorktreeGroup, [
      {
        turns: [
          {
            operationId: 'op-legacy-fe',
            botId: 'fe',
            botName: 'fe',
            avatar: null,
            agent: 'claude',
            sessionId: 's-fe-legacy'
          }
        ]
      },
      {
        turns: [],
        rotation: {
          kind: 'session_rotated',
          botId: 'fe',
          botName: 'fe',
          phase: 1,
          handoffCardId: 'hc-0',
          handoffMarkdown: '',
          previousSessionId: 's-fe-0',
          nextSessionId: 's-fe-1',
          previousAgent: 'claude',
          nextAgent: 'claude',
          roleWorktreeWorkspaceId: worktreeWorkspaceKey(fePhase0Worktree.id),
          roleBranch: 'orca/group-1/fe-p0'
        }
      }
    ])
    const { result } = renderHook(() =>
      useBotGroupFileContexts(
        [pmBot, bots[0]!, reviewerBot],
        roleWorktreeGroup,
        'tab-room-worktrees',
        memberSessions
      )
    )

    expect(result.current.get(roleWorktreeGroup.id)?.fileLinkContext.pathBase).toBe(
      '/projects/orca'
    )
    expect(result.current.get('s-pm-2')?.runtimeContext.worktreePath).toBe('/projects/orca')
    expect(result.current.get('s-rev-2')?.runtimeContext.worktreePath).toBe('/projects/orca')
    expect(result.current.get('s-fe-2')?.fileLinkContext.pathBase).toBe('/orca-worktrees/orca-fe')
    expect(result.current.get('s-fe-2')?.runtimeContext.worktreeId).toBe(
      'orca::/orca-worktrees/orca-fe'
    )
    expect(result.current.get('s-fe-1')?.fileLinkContext.pathBase).toBe(
      '/orca-worktrees/orca-fe-phase1'
    )
    expect(result.current.get('s-fe-0')?.fileLinkContext.pathBase).toBe(
      '/orca-worktrees/orca-fe-phase0'
    )
    expect(result.current.get('s-fe-1')?.runtimeContext.worktreeId).toBe(
      'orca::/orca-worktrees/orca-fe-phase1'
    )
    expect(result.current.get('s-fe-legacy')?.runtimeContext.worktreePath).toBe(
      '/Users/dev/.orca/bots/fe'
    )
  })
})
