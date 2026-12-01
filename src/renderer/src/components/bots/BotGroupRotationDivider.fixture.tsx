import { cn } from '@/lib/class-names'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { fixtureCos } from '../../component-fixtures/fixture-bot-panel'
import { mascotAvatar } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import type {
  BotGroup,
  BotGroupMergeEvent,
  BotGroupRotationEvent
} from '../../../../shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { worktreeWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { NATIVE_CHAT_APPEARANCE_ROOT_CLASS } from '../native-chat/appearance/native-chat-appearance-style'
import { BotGroupMergeDivider } from './BotGroupMergeDivider'
import { BotGroupRotationDivider } from './BotGroupRotationDivider'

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

const SQUAD_GROUP: BotGroup = {
  id: 'g-orca',
  name: 'Core architecture squad',
  hostId: LOCAL_EXECUTION_HOST_ID,
  revision: 4,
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
      roleWorktreeWorkspaceId: worktreeWorkspaceKey('orca::/orca-worktrees/g-orca-frontend'),
      runtimeOverride: { agent: 'codex', model: 'gpt-5.3-codex' }
    },
    {
      botId: BOT_BACKEND.id,
      sessionId: 's-be-2',
      roleKind: 'coder',
      roleBranch: 'orca/g-orca/backend',
      roleWorktreeWorkspaceId: worktreeWorkspaceKey('orca::/orca-worktrees/g-orca-backend')
    }
  ]
}

const BRANCH_MERGED_EVENT: BotGroupMergeEvent = {
  kind: 'branch_merged',
  coderBotId: BOT_FRONTEND.id,
  coderBotName: BOT_FRONTEND.name,
  roleBranch: 'orca/g-orca/frontend',
  baseBranch: 'main',
  mergedCommitSha: 'a1b2c3d4e5f60718',
  aheadCount: 3,
  syncedBotIds: [BOT_BACKEND.id],
  reviewerBotId: 'bot-rev',
  reviewerBotName: 'Reviewer',
  verifyCommand: 'pnpm test',
  verifyExitCode: 0
}

const MERGE_CONFLICT_EVENT: BotGroupMergeEvent = {
  kind: 'merge_conflict',
  coderBotId: BOT_BACKEND.id,
  coderBotName: BOT_BACKEND.name,
  roleBranch: 'orca/g-orca/backend',
  baseBranch: 'main',
  conflictFiles: [
    'src/shared/bots/bot-group-merge-schema.ts',
    'src/main/bots/bot-group-merge-controller.ts'
  ],
  bouncedToBotId: BOT_BACKEND.id,
  bouncedToBotName: BOT_BACKEND.name,
  mainCheckoutClean: true
}

const SINGLE_ROTATED_COLLAPSED: BotGroupRotationEvent = {
  kind: 'session_rotated',
  botId: BOT_FRONTEND.id,
  botName: BOT_FRONTEND.name,
  phase: 1,
  handoffCardId: 'hc-fe-1',
  handoffMarkdown: `## 已完成\n- 群顶部容量状态灯组件开发完毕\n\n## 下一步待办\n- 切换至 Codex 完成时间线分割卡样式细节`,
  previousSessionId: 's-fe-0',
  nextSessionId: 's-fe-1',
  previousAgent: 'claude',
  nextAgent: 'codex',
  nextModel: 'gpt-5.3-codex'
}

const PHASE_STARTED_EXPANDED: BotGroupRotationEvent = {
  kind: 'phase_started',
  phase: 2,
  handoffCardId: 'hc-phase-2',
  handoffMarkdown: `## 已完成
- 完成阶段 #1 共享契约、SQLite \`bot_group_handoff_cards\` 存储与顶部容量灯
- 旧会话已全部冻结（\`frozenItems\`）并归档至 \`formerSessionIds\`

## 代码与分支状态
- Branch: \`feat/bot-group-session-rotation\`
- Status: clean · 11 files updated across \`src/shared\`, \`src/main\`, \`src/renderer\`

## 技术约定
- 新阶段会话仅注入 Bot Home 人设 + 本交接卡，不回放旧阶段长消息流

## 下一步待办
- @Frontend 与 @Backend 协同完成阶段 #2 端到端旋转验收与双门禁检查`,
  rotatedMembers: [
    {
      botId: BOT_PM.id,
      botName: BOT_PM.name,
      previousSessionId: 's-pm-1',
      nextSessionId: 's-pm-2',
      previousAgent: 'claude',
      nextAgent: 'claude'
    },
    {
      botId: BOT_FRONTEND.id,
      botName: BOT_FRONTEND.name,
      previousSessionId: 's-fe-1',
      nextSessionId: 's-fe-2',
      previousAgent: 'claude',
      nextAgent: 'codex',
      nextModel: 'gpt-5.3-codex'
    },
    {
      botId: BOT_BACKEND.id,
      botName: BOT_BACKEND.name,
      previousSessionId: 's-be-1',
      nextSessionId: 's-be-2',
      previousAgent: 'claude',
      nextAgent: 'claude'
    }
  ]
}

export const timeline = defineFixture({
  width: 760,
  setup: () => stubBots(FIXTURE_BOTS, undefined, { groups: [SQUAD_GROUP] }),
  render: () => (
    <div className="bg-background p-4">
      <div
        className={cn(
          NATIVE_CHAT_APPEARANCE_ROOT_CLASS,
          'space-y-5 rounded-lg border border-border bg-chat-canvas px-6 py-5'
        )}
      >
        <div className="rounded-lg border border-chat-user-border bg-chat-user-surface px-3.5 py-2.5 text-sm text-chat-foreground">
          @Frontend Context is getting full on Claude — let’s rotate your session to Codex and keep
          going.
        </div>

        <BotGroupRotationDivider
          group={SQUAD_GROUP}
          event={SINGLE_ROTATED_COLLAPSED}
          bots={FIXTURE_BOTS}
        />

        <div className="text-sm text-chat-foreground">
          <span className="font-medium text-chat-foreground-strong">@Frontend:</span> Picked up from
          the handoff card on Codex — header capacity indicators and rotation dialog are green.
        </div>

        <BotGroupRotationDivider
          group={SQUAD_GROUP}
          event={PHASE_STARTED_EXPANDED}
          bots={FIXTURE_BOTS}
          defaultExpanded
        />

        <div className="rounded-lg border border-chat-user-border bg-chat-user-surface px-3.5 py-2.5 text-sm text-chat-foreground">
          @everyone Welcome to Phase #2! Let’s run the final integration checks.
        </div>
      </div>
    </div>
  )
})

export const previousSessionsMenuOpen = defineFixture({
  width: 760,
  setup: () => stubBots(FIXTURE_BOTS, undefined, { groups: [SQUAD_GROUP] }),
  render: () => (
    <div className="h-64 bg-background p-4">
      <div
        className={cn(
          NATIVE_CHAT_APPEARANCE_ROOT_CLASS,
          'space-y-5 rounded-lg border border-border bg-chat-canvas px-6 py-5'
        )}
      >
        <BotGroupRotationDivider
          group={SQUAD_GROUP}
          event={PHASE_STARTED_EXPANDED}
          bots={FIXTURE_BOTS}
        />
      </div>
    </div>
  ),
  interact: async (frame) => {
    const trigger = frame.querySelector<HTMLButtonElement>(
      '[data-bot-group-divider-previous-sessions-menu]'
    )
    trigger?.focus()
    trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
})

export const mergeAndConflictTimeline = defineFixture({
  width: 760,
  setup: () => stubBots(FIXTURE_BOTS, undefined, { groups: [SQUAD_GROUP] }),
  render: () => (
    <div className="bg-background p-4">
      <div
        className={cn(
          NATIVE_CHAT_APPEARANCE_ROOT_CLASS,
          'space-y-5 rounded-lg border border-border bg-chat-canvas px-6 py-5'
        )}
      >
        <div className="text-sm text-chat-foreground">
          <span className="font-medium text-chat-foreground-strong">@Reviewer:</span> Diff looks
          solid and unit checks pass. Ready to merge into main.
        </div>

        <BotGroupMergeDivider group={SQUAD_GROUP} event={BRANCH_MERGED_EVENT} />

        <div className="text-sm text-chat-foreground">
          <span className="font-medium text-chat-foreground-strong">@Backend:</span> Submitting my
          merge controller branch next.
        </div>

        <BotGroupMergeDivider group={SQUAD_GROUP} event={MERGE_CONFLICT_EVENT} />

        <div className="text-sm text-chat-foreground">
          <span className="font-medium text-chat-foreground-strong">@Backend:</span> Rebasing onto{' '}
          <span className="font-mono text-xs">main@a1b2c3d</span> inside my worktree and re-running
          review now.
        </div>
      </div>
    </div>
  )
})
