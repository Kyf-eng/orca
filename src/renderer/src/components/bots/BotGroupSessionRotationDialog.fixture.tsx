import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { fixtureCos } from '../../component-fixtures/fixture-bot-panel'
import { mascotAvatar } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup, BotGroupPrepareRotationResult } from '../../../../shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { BotGroupSessionRotationDialog } from './BotGroupSessionRotationDialog'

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
  revision: 3,
  folder: 'group-orca',
  folderWorkspaceId: 'fw-g-orca',
  createdAt: 1,
  currentPhase: 1,
  replyMode: { kind: 'mentions' },
  members: [
    { botId: BOT_PM.id, sessionId: 's-pm-1', roleKind: 'coordinator' },
    {
      botId: BOT_FRONTEND.id,
      sessionId: 's-fe-1',
      roleKind: 'coder',
      runtimeOverride: { agent: 'codex', model: 'gpt-5.3-codex' }
    },
    { botId: BOT_BACKEND.id, sessionId: 's-be-1', roleKind: 'coder' }
  ]
}

const SAMPLE_HANDOFF_MARKDOWN = `## 已完成
- 完成群聊顶部绿/黄/红容量状态灯与悬停详情卡片
- 对齐 Phase 1 共享 Zod 契约与 \`bots.groups.prepareRotation\` RPC

## 代码与分支状态
- Branch: \`feat/bot-group-session-rotation\` (base: \`feat/project-bot-groups\`)
- Modified: \`BotGroupChatHeader.tsx\`, \`BotGroupMemberCapacityBar.tsx\`

## 技术约定
- 严格遵循 \`docs/STYLEGUIDE.md\` 语义颜色变量，禁止硬编码色值
- 角色 \`SOUL.md\` 与 \`MEMORY.md\` 保留在 Bot Home，绝不写入项目目录

## 下一步待办
- 使用 Codex 接力完成时间线分割卡折叠展开与旧会话跳转验证`

function stubPrepareRotation(result: BotGroupPrepareRotationResult): void {
  stubBots(FIXTURE_BOTS, undefined, {
    groups: [SQUAD_GROUP],
    handlers: {
      'bots.groups.prepareRotation': () => result
    }
  })
}

export const singleMemberOverride = defineFixture({
  width: 600,
  setup: () =>
    stubPrepareRotation({
      currentPhase: 1,
      nextPhase: 1,
      handoffMarkdown: SAMPLE_HANDOFF_MARKDOWN,
      inFlightBotIds: [],
      targetMembers: [
        {
          botId: BOT_FRONTEND.id,
          botName: BOT_FRONTEND.name,
          sessionId: 's-fe-1',
          roleKind: 'coder',
          previousAgent: 'claude',
          nextAgent: 'codex',
          nextModel: 'gpt-5.3-codex',
          inFlight: false,
          capacity: {
            botId: BOT_FRONTEND.id,
            sessionId: 's-fe-1',
            level: 'red',
            percentage: 85,
            source: 'report',
            usedTokens: 170_000,
            windowTokens: 200_000,
            turnCount: 18,
            charCount: 145_000,
            isRunning: false,
            activeAgent: 'claude',
            hasRuntimeOverride: false
          }
        }
      ]
    }),
  render: () => (
    <div className="h-[640px] bg-background">
      <BotGroupSessionRotationDialog
        group={SQUAD_GROUP}
        request={{ mode: 'single_member', botId: BOT_FRONTEND.id }}
        bots={FIXTURE_BOTS}
        onClose={() => {}}
      />
    </div>
  ),
  interact: async () => {
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
})

export const inFlightWarning = defineFixture({
  width: 600,
  setup: () =>
    stubPrepareRotation({
      currentPhase: 1,
      nextPhase: 1,
      handoffMarkdown: SAMPLE_HANDOFF_MARKDOWN,
      inFlightBotIds: [BOT_BACKEND.id],
      targetMembers: [
        {
          botId: BOT_BACKEND.id,
          botName: BOT_BACKEND.name,
          sessionId: 's-be-1',
          roleKind: 'coder',
          previousAgent: 'claude',
          nextAgent: 'claude',
          inFlight: true,
          capacity: {
            botId: BOT_BACKEND.id,
            sessionId: 's-be-1',
            level: 'red',
            percentage: 88,
            source: 'report',
            usedTokens: 176_000,
            windowTokens: 200_000,
            turnCount: 20,
            charCount: 162_000,
            isRunning: true,
            activeAgent: 'claude',
            hasRuntimeOverride: false
          }
        }
      ]
    }),
  render: () => (
    <div className="h-[700px] bg-background">
      <BotGroupSessionRotationDialog
        group={SQUAD_GROUP}
        request={{ mode: 'single_member', botId: BOT_BACKEND.id }}
        bots={FIXTURE_BOTS}
        onClose={() => {}}
      />
    </div>
  ),
  interact: async () => {
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
})

export const wholeGroupPhase = defineFixture({
  width: 600,
  setup: () =>
    stubPrepareRotation({
      currentPhase: 1,
      nextPhase: 2,
      handoffMarkdown: `## 已完成
- 阶段 #1 数据模型、SQLite \`bot_group_handoff_cards\` 与前端容量灯全部就绪

## 代码与分支状态
- Branch: \`feat/bot-group-session-rotation\` · Working tree clean (\`ee41c9a\`)

## 技术约定
- 新阶段所有角色开启全新 Session，旧会话归档至 \`formerSessionIds\` 与 \`archivedSessions\`

## 下一步待办
- 开启阶段 #2：完成全链路联调、Windows 句柄释放测试与双基准门禁验收`,
      inFlightBotIds: [],
      targetMembers: [
        {
          botId: BOT_PM.id,
          botName: BOT_PM.name,
          sessionId: 's-pm-1',
          roleKind: 'coordinator',
          previousAgent: 'claude',
          nextAgent: 'claude',
          inFlight: false,
          capacity: {
            botId: BOT_PM.id,
            sessionId: 's-pm-1',
            level: 'yellow',
            percentage: 62,
            source: 'report',
            usedTokens: 124_000,
            windowTokens: 200_000,
            turnCount: 11,
            charCount: 84_000,
            isRunning: false,
            activeAgent: 'claude',
            hasRuntimeOverride: false
          }
        },
        {
          botId: BOT_FRONTEND.id,
          botName: BOT_FRONTEND.name,
          sessionId: 's-fe-1',
          roleKind: 'coder',
          previousAgent: 'claude',
          nextAgent: 'codex',
          nextModel: 'gpt-5.3-codex',
          inFlight: false,
          capacity: {
            botId: BOT_FRONTEND.id,
            sessionId: 's-fe-1',
            level: 'red',
            percentage: 85,
            source: 'report',
            usedTokens: 170_000,
            windowTokens: 200_000,
            turnCount: 18,
            charCount: 145_000,
            isRunning: false,
            activeAgent: 'codex',
            activeModel: 'gpt-5.3-codex',
            hasRuntimeOverride: true
          }
        },
        {
          botId: BOT_BACKEND.id,
          botName: BOT_BACKEND.name,
          sessionId: 's-be-1',
          roleKind: 'coder',
          previousAgent: 'claude',
          nextAgent: 'claude',
          inFlight: false,
          capacity: {
            botId: BOT_BACKEND.id,
            sessionId: 's-be-1',
            level: 'yellow',
            percentage: 74,
            source: 'report',
            usedTokens: 148_000,
            windowTokens: 200_000,
            turnCount: 15,
            charCount: 118_000,
            isRunning: false,
            activeAgent: 'claude',
            hasRuntimeOverride: false
          }
        }
      ]
    }),
  render: () => (
    <div className="h-[620px] bg-background">
      <BotGroupSessionRotationDialog
        group={SQUAD_GROUP}
        request={{ mode: 'phase' }}
        bots={FIXTURE_BOTS}
        onClose={() => {}}
      />
    </div>
  ),
  interact: async () => {
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
})
