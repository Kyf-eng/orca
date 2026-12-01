// A bot session's launch instructions, recorded in its turn context as what its agent was given.
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import {
  BOT_GROUP_REVIEW_APPROVED_TAG,
  BOT_GROUP_REVIEW_CHANGES_REQUESTED_TAG,
  resolveBotGroupMergePolicy,
  type BotGroup,
  type BotGroupMember
} from '../../shared/bots/bot-group'
import { botRulesBlock, botSessionPreamble } from './bot-preamble'
import { type BotHomeFilesystem, localBotHomeFilesystem } from './bot-home'
import type { BotTurnContext } from './bot-turn-context'

export function buildBotGroupRoleWorktreeInstructions(
  group: Pick<BotGroup, 'projectConfig'>,
  member: Pick<BotGroupMember, 'roleKind' | 'roleBranch'>,
  fallbackBaseBranch?: string
): string | null {
  if (group.projectConfig?.isolationMode !== 'role-worktree' || !member.roleKind) {
    return null
  }
  const baseBranch = group.projectConfig.baseBranch ?? fallbackBaseBranch ?? 'HEAD'
  const mergePolicy = resolveBotGroupMergePolicy(group.projectConfig)
  if (member.roleKind === 'coder') {
    const branch = member.roleBranch ?? '<role-branch>'
    return [
      `Role Worktree Workflow (coder · branch \`${branch}\` -> \`${baseBranch}\`):`,
      `- Your session runs inside an isolated Orca-managed Git worktree on branch \`${branch}\` branched off \`${baseBranch}\`.`,
      `- Commit completed work on \`${branch}\` with clean \`git status\` so \`@reviewer\` can inspect \`git diff ${baseBranch}...${branch}\` and merge into \`${baseBranch}\`.`,
      `- If a merge conflict is bounced back to you, run \`git rebase ${baseBranch}\` (or \`git merge ${baseBranch}\`) in this worktree, resolve all conflict markers cleanly, and commit.`
    ].join('\n')
  }
  if (member.roleKind === 'reviewer') {
    return [
      `Role Worktree Review Workflow (reviewer · main checkout \`${baseBranch}\`):`,
      `- You run on the main checkout (\`${baseBranch}\`). Coder members commit on isolated role branches.`,
      `- Inspect submitted coder branches using \`git log ${baseBranch}..<roleBranch> --oneline\` and \`git diff ${baseBranch}...<roleBranch>\`.`,
      `- End every code review reply with an explicit machine-readable verdict tag: \`${BOT_GROUP_REVIEW_APPROVED_TAG}\` (or \`[ORCA_REVIEW_VERDICT: APPROVED <roleBranch>]\`) when ready to merge, or \`${BOT_GROUP_REVIEW_CHANGES_REQUESTED_TAG}\` (or \`[ORCA_REVIEW_VERDICT: CHANGES_REQUESTED <roleBranch>]\`) with actionable feedback.`
    ].join('\n')
  }
  return [
    `Role Worktree Coordination (coordinator · main checkout \`${baseBranch}\` · merge policy: \`${mergePolicy}\`):`,
    `- You coordinate from the main checkout (\`${baseBranch}\`) while coder members edit in isolated role worktrees.`
  ].join('\n')
}

function startsFresh(record: BotSessionLaunch): boolean {
  return record.instructionsEachStart || record.providerHandleChain.length === 0
}

/** Orca's Tools and Rules reach the context only when its prompt is built now: a fork may carry on
 *  its source's thread, so only an agent that rebuilds its prompt counts it as given. */
function rulesDelivered(record: BotSessionLaunch): boolean {
  return (
    record.instructionsEachStart || (record.providerHandleChain.length === 0 && !record.forkedFrom)
  )
}

type BotSessionLaunch = Pick<
  AgentSessionRecord,
  'sessionId' | 'provider' | 'instructionsKey' | 'forkedFrom'
> &
  Partial<Pick<AgentSessionRecord, 'botId'>> & {
    location: Pick<AgentSessionRecord['location'], 'workspaceId'>
    /** Empty until the provider has a conversation to resume. */
    providerHandleChain: readonly unknown[]
    /** See `StructuredAgentDefinition.instructionsEachStart`. */
    instructionsEachStart: boolean
  }

/** A bot session's preamble, read from its Bot Home folder, recorded as what its agent has. */
export async function botSessionInstructions(
  context: Pick<BotTurnContext, 'launched' | 'linkedSkillsLaunched'>,
  bots: readonly (Pick<Bot, 'id' | 'name' | 'agent' | 'folderWorkspaceId'> &
    Partial<Pick<Bot, 'folder' | 'skillProjects'>>)[],
  record: BotSessionLaunch,
  launchDirectory: string,
  /** How to use its linked projects' skills; a resumed agent gets it on its next turn. */
  linkedSkills: string | null = null,
  fs: Pick<BotHomeFilesystem, 'readText'> = localBotHomeFilesystem,
  botHomePath?: string,
  extraInstructions?: string | null
): Promise<string | null> {
  let neverLinked = false
  const preamble = await botSessionPreamble(
    bots,
    {
      sessionId: record.sessionId,
      botId: record.botId,
      workspaceId: record.location.workspaceId,
      launchDirectory,
      botHomePath,
      provider: record.provider
    },
    fs,
    (bot, files, agent, homePath) => {
      // Unlinking leaves an empty list, so a bot without one never had linked skills to replace.
      neverLinked = bot.skillProjects === undefined
      context.launched(
        record.sessionId,
        bot.id,
        homePath,
        files,
        startsFresh(record),
        {
          block: botRulesBlock(agent),
          name: bot.name,
          delivered: rulesDelivered(record),
          recorded: record.instructionsKey ?? null,
          rebuilt: record.instructionsEachStart
        },
        launchDirectory
      )
    }
  )
  if (preamble === null) {
    return null
  }
  context.linkedSkillsLaunched(
    record.sessionId,
    linkedSkills,
    startsFresh(record) || (neverLinked && linkedSkills === null)
  )
  return [preamble, linkedSkills, extraInstructions].filter(Boolean).join('\n\n')
}
