import type { Bot } from '../../shared/bot-types'
import {
  resolveBotGroupCurrentPhase,
  type BotGroup,
  type BotGroupHandoffCard,
  type BotGroupMember,
  type BotGroupMessage,
  type BotGroupRotationMode
} from '../../shared/bots/bot-group'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  cleanHandoffBulletLine,
  collectBotGroupProjectCodeBullets
} from './bot-group-handoff-git-snapshot'

export const HANDOFF_CARD_MIN_TOKENS = 300
export const HANDOFF_CARD_MAX_TOKENS = 600

const CJK_CHAR = /[\u3000-\u9fff\uff00-\uffef]/g

export function estimateHandoffTokens(markdown: string): number {
  const cjkCount = markdown.match(CJK_CHAR)?.length ?? 0
  const otherCount = Math.max(0, markdown.length - cjkCount)
  return Math.ceil(cjkCount * 1.15 + otherCount * 0.28)
}

function parseMarkdownSectionBullets(markdown: string | undefined, heading: string): string[] {
  if (!markdown) {
    return []
  }
  const lines = markdown.split(/\r?\n/)
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`)
  if (start === -1) {
    return []
  }
  const collected: string[] = []
  for (let i = start + 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim()
    if (trimmed.startsWith('## ')) {
      break
    }
    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      const item = cleanHandoffBulletLine(trimmed.slice(2), 140)
      if (item) {
        collected.push(item)
      }
    }
  }
  return collected
}

function renderSections(sections: {
  completed: string[]
  codeState: string[]
  conventions: string[]
  nextSteps: string[]
}): string {
  const block = (title: string, items: string[]) =>
    `## ${title}\n${items.map((item) => `- ${item}`).join('\n')}`
  return [
    block('已完成', sections.completed),
    block('代码与分支状态', sections.codeState),
    block('技术约定', sections.conventions),
    block('下一步待办', sections.nextSteps)
  ].join('\n\n')
}

export function clampHandoffMarkdownToBudget(sections: {
  completed: string[]
  codeState: string[]
  conventions: string[]
  nextSteps: string[]
}): string {
  const state = {
    completed: [...sections.completed],
    codeState: [...sections.codeState],
    conventions: [...sections.conventions],
    nextSteps: [...sections.nextSteps]
  }
  const trimOrder: ('completed' | 'nextSteps' | 'conventions')[] = [
    'completed',
    'nextSteps',
    'conventions'
  ]
  let markdown = renderSections(state)

  while (estimateHandoffTokens(markdown) > HANDOFF_CARD_MAX_TOKENS) {
    const removable =
      trimOrder.find((key) => state[key].length > 2) ??
      trimOrder.find((key) => state[key].length > 1)
    if (!removable) {
      for (const key of trimOrder) {
        state[key] = state[key].map((line) => cleanHandoffBulletLine(line, 64))
      }
      state.codeState = state.codeState.map((line) => cleanHandoffBulletLine(line, 90))
      markdown = renderSections(state)
      break
    }
    if (removable === 'completed') {
      state[removable].pop()
    } else {
      state[removable].shift()
    }
    markdown = renderSections(state)
  }
  return markdown
}

export async function buildBotGroupHandoffMarkdown(input: {
  runtime: OrcaRuntimeService
  group: BotGroup
  mode: BotGroupRotationMode
  targetMember?: BotGroupMember
  bots: readonly Bot[]
  messages: readonly BotGroupMessage[]
  completedReplies: ReadonlyMap<string, string>
  previousCard?: BotGroupHandoffCard | null
  nextAgent?: string
  nextModel?: string
}): Promise<string> {
  const currentPhase = resolveBotGroupCurrentPhase(input.group)
  const nextPhase = input.mode === 'phase' ? currentPhase + 1 : currentPhase
  const lastBoundaryIndex = input.messages.findLastIndex(
    (msg) =>
      msg.rotation?.kind === 'phase_started' ||
      (input.mode === 'single_member' &&
        msg.rotation?.kind === 'session_rotated' &&
        msg.rotation.botId === input.targetMember?.botId)
  )
  const phaseMessages = input.messages
    .slice(lastBoundaryIndex === -1 ? 0 : lastBoundaryIndex + 1)
    .filter((msg) => !msg.rotation)

  const completed: string[] = []
  for (const msg of phaseMessages.slice(-12)) {
    for (const turn of msg.turns) {
      if (
        input.mode === 'single_member' &&
        input.targetMember &&
        turn.botId !== input.targetMember.botId
      ) {
        continue
      }
      const reply = input.completedReplies.get(turn.operationId) ?? turn.reply ?? turn.answer
      if (reply?.trim()) {
        const summary = cleanHandoffBulletLine(reply, 120)
        if (summary) {
          completed.push(`@${turn.botName}：${summary}`)
        }
      }
    }
  }
  const uniqueCompleted = [...new Set(completed)].slice(-4)
  if (uniqueCompleted.length === 0) {
    const prevCompleted = parseMarkdownSectionBullets(input.previousCard?.markdown, '已完成').slice(
      -2
    )
    uniqueCompleted.push(
      ...(prevCompleted.length > 0
        ? prevCompleted
        : [`已完成阶段 #${currentPhase} 基础上下文对齐，准备切换到干净的新会话上下文继续执行。`])
    )
  }
  if (input.mode === 'single_member' && input.targetMember) {
    const bot = input.bots.find((entry) => entry.id === input.targetMember?.botId)
    if (bot) {
      uniqueCompleted.unshift(
        `角色 @${bot.name}（职责：${input.targetMember.roleKind ?? 'member'}）归档阶段 #${currentPhase} 旧会话，无缝切换至新 Session${input.nextAgent ? `（引擎：${input.nextAgent}${input.nextModel ? ` / ${input.nextModel}` : ''}）` : ''}。`
      )
    }
  } else {
    uniqueCompleted.unshift(
      `群聊「${input.group.name}」完成阶段 #${currentPhase} 里程碑收敛，全员同步进入阶段 #${nextPhase} 新会话。`
    )
  }

  const codeState = await collectBotGroupProjectCodeBullets(input.runtime, input.group)
  const prevConventions = parseMarkdownSectionBullets(input.previousCard?.markdown, '技术约定')
  const rosterSummary = input.group.members
    .map(
      (m) =>
        `@${input.bots.find((b) => b.id === m.botId)?.name ?? m.botId}(${m.roleKind ?? 'member'})`
    )
    .join('、')
  const conventions = [
    ...prevConventions.slice(0, 2),
    `团队席位保持不变：${rosterSummary}；严禁将 SOUL.md、MEMORY.md 或 bot.json 写入用户项目代码库。`,
    input.group.projectConfig?.isolationMode === 'shared-serialized'
      ? '当前处于共享目录串行队列模式（shared-serialized），单回合完成后及时释放锁并汇报改动文件。'
      : '遵循项目既有代码规范与跨平台路径安全要求，仅依赖本交接卡与最新实盘代码状态推进，不复读旧阶段历史废话。'
  ]

  const prevNext = parseMarkdownSectionBullets(input.previousCard?.markdown, '下一步待办')
  const recentOwnerPrompts = phaseMessages
    .filter((msg) => msg.author.kind === 'owner' && msg.text.trim().length > 0)
    .slice(-2)
    .map((msg) => `跟进业主近期指令：${cleanHandoffBulletLine(msg.text, 115)}`)
  const nextSteps = [
    ...prevNext.slice(0, 2),
    ...recentOwnerPrompts,
    input.mode === 'phase'
      ? `基于当前工作区代码快照启动阶段 #${nextPhase} 任务，遇到阻塞通过 @角色 协同确认。`
      : '读取最新工作区文件状态，紧接上一轮进度继续完成当前角色待办修改与自测验证。'
  ]

  return clampHandoffMarkdownToBudget({
    completed: [...new Set(uniqueCompleted)].slice(0, 5),
    codeState: codeState.slice(0, 4),
    conventions: [...new Set(conventions)].slice(0, 3),
    nextSteps: [...new Set(nextSteps)].slice(0, 4)
  })
}
