import { BotUpdate, type BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import { prepareBotWorkingDirectory } from '../../../bots/bot-configured-working-directory'
import { runtimeBotChats } from '../../../bots/bot-chat-session'
import { botHomeFolder } from '../../../bots/bot-home'
import { linkBotOwnSkills } from '../../../bots/bot-own-skills'
import { releaseHeldBotMail } from '../../../bots/bot-paused-mail'
import { relinkBotSkills } from '../../../bots/bot-skill-projects'
import { ownerOnly } from './bots-caller-gates'
import { defineMethod, type RpcContext } from '../core'
import { dropUnreadBotRequests } from './orchestration/messaging/bot-request-outcome'

async function updateBot(params: BotUpdateParams, context: RpcContext) {
  if (params.updates.slackMirror !== undefined) {
    ownerOnly(context, 'Only the owner can change what posts to Slack')
  }
  const { members, addMembers: added, permissionMode, workingDirectory } = params.updates
  if (
    members !== undefined ||
    added !== undefined ||
    permissionMode !== undefined ||
    workingDirectory !== undefined
  ) {
    ownerOnly(context, 'Only your owner changes your Who can ask or permissions, in Orca.')
  }
  const previousBot = context.runtime.bots.list().find((entry) => entry.id === params.botId)
  let updates = params.updates
  if (workingDirectory !== undefined) {
    const normalizedWorkingDir =
      workingDirectory === null
        ? null
        : await prepareBotWorkingDirectory(context.runtime, workingDirectory, previousBot)
    updates = { ...updates, workingDirectory: normalizedWorkingDir }
  }
  const bot = await context.runtime.bots.update(params.botId, updates)
  if (
    workingDirectory !== undefined &&
    bot.workingDirectory !== previousBot?.workingDirectory &&
    bot.chatSessionId
  ) {
    await runtimeBotChats(context.runtime)
      .reset(bot.id)
      .catch((err: unknown) => {
        console.warn('[bots] failed to rotate chat after working folder change:', err)
      })
  }
  if (params.updates.skillProjects !== undefined) {
    // Replies after the links and caches change, so a `/` menu opened next lists them.
    await relinkBotSkills(bot, context.runtime.listRepos())
  }
  if (params.updates.agent !== undefined) {
    void linkBotOwnSkills(botHomeFolder(bot)).catch(() => {})
  }
  if (params.updates.paused === true) {
    await dropUnreadBotRequests(context.runtime, bot.id, 'paused')
  } else if (params.updates.paused === false && !bot.paused) {
    // Every resume, not only a seen transition: a pause still being saved reads as unpaused here.
    releaseHeldBotMail(context.runtime, bot)
  }
  const { removeMember, removeMembers = [], addMembers = [] } = params.updates
  // Who can ask decides who may make this host run commands, so the device that changed it is kept on record.
  const changes = [
    ...[...(removeMember ? [removeMember] : []), ...removeMembers].map((key) => ({
      change: 'removed',
      key
    })),
    ...addMembers.map((member) => ({ change: 'added', key: member }))
  ]
  for (const { change, key } of changes) {
    console.info(`[bots] person ${change} ${change === 'added' ? 'to' : 'from'} Who can ask`, {
      botId: params.botId,
      source: key.source ?? 'slack',
      memberId: key.id,
      deviceId: context.pairedDeviceId ?? null
    })
  }
  return { bot }
}

export const BOT_UPDATE_METHOD = defineMethod({
  name: 'bots.update',
  permission: 'workspace',
  params: BotUpdate,
  handler: updateBot
})
