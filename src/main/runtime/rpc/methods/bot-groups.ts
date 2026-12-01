import {
  BotGroupCapacityQuery,
  BotGroupCreate,
  BotGroupInitProjectGit,
  BotGroupListHandoffCards,
  BotGroupMergeRoleBranch,
  BotGroupPrepareRotation,
  BotGroupRead,
  BotGroupRequestReview,
  BotGroupRoleBranchesQuery,
  BotGroupRotateSession,
  BotGroupSend,
  BotGroupSquadTemplateDelete,
  BotGroupSquadTemplateSave,
  BotGroupUpdate,
  BotGroupStop,
  BotGroupDelete,
  BotGroupNewThread,
  BotGroupRenameThread,
  BotGroupReorder
} from '../../../../shared/bots/bot-group'
import { readBotGroupSessionLocations } from '../../../bots/bot-group-member-retirement'
import { runtimeBotGroups } from '../../../bots/bot-group-runtime'
import { defineMethod, type RpcContext } from '../core'

/** Rooms are run by their human owner, on the desktop or a paired device. */
export function assertBotGroupOwner(context: Pick<RpcContext, 'caller'>): void {
  if (context.caller?.kind === 'desktop' || context.caller?.kind === 'paired-device') {
    return
  }
  throw new Error(
    'Use the group chat as its human owner. Bots use the explicit question or handoff action.'
  )
}

/** Bots on other computers join or leave only from this computer's own window. */
function assertRemoteRosterCaller(
  context: Pick<RpcContext, 'caller' | 'runtime'>,
  remoteBots: readonly unknown[] | undefined
): void {
  if (remoteBots !== undefined && context.caller?.kind !== 'desktop') {
    throw new Error(
      `To add or remove bots from other computers, use ${context.runtime.readMachineName()}.`
    )
  }
}

export const BOT_GROUP_METHODS = [
  defineMethod({
    name: 'bots.groups.list',
    permission: 'workspace',
    params: null,
    handler: (_params, { runtime }) => ({
      groups: runtime.bots.enabled() ? runtimeBotGroups(runtime).store.listing() : []
    })
  }),
  defineMethod({
    name: 'bots.groups.create',
    permission: 'workspace',
    params: BotGroupCreate,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      assertRemoteRosterCaller(context, params.remoteBots)
      return { group: await runtimeBotGroups(context.runtime).create(params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.update',
    permission: 'workspace',
    params: BotGroupUpdate,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      assertRemoteRosterCaller(context, params.remoteBots)
      return { group: await runtimeBotGroups(context.runtime).update(params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.reorder',
    permission: 'workspace',
    params: BotGroupReorder,
    handler: (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = runtimeBotGroups(context.runtime)
      groups.store.get(params.groupId)
      groups.store.setSidebarOrder(params.groupId, params.sidebarOrder)
      groups.changed()
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'bots.groups.read',
    permission: 'workspace',
    params: BotGroupRead,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      await context.runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
      const page = runtimeBotGroups(context.runtime).read(
        params.groupId,
        params.beforeSequence,
        params.threadId
      )
      const sessionLocations = readBotGroupSessionLocations(
        context.runtime.bots.list(),
        page.group,
        page.messages
      )
      return sessionLocations ? { ...page, sessionLocations } : page
    }
  }),
  defineMethod({
    name: 'bots.groups.send',
    permission: 'workspace',
    params: BotGroupSend,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return {
        message: await runtimeBotGroups(context.runtime).send(params, {
          local: context.caller?.kind === 'desktop'
        })
      }
    }
  }),
  defineMethod({
    name: 'bots.groups.stop',
    permission: 'workspace',
    params: BotGroupStop,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return {
        results: await runtimeBotGroups(context.runtime).stop(
          params.groupId,
          params.botId,
          params.threadId
        )
      }
    }
  }),
  defineMethod({
    name: 'bots.groups.newThread',
    permission: 'workspace',
    params: BotGroupNewThread,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      return runtimeBotGroups(context.runtime).newThread(params.groupId)
    }
  }),
  defineMethod({
    name: 'bots.groups.renameThread',
    permission: 'workspace',
    params: BotGroupRenameThread,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      return { group: await runtimeBotGroups(context.runtime).renameThread(params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.delete',
    permission: 'workspace',
    params: BotGroupDelete,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      await runtimeBotGroups(context.runtime).delete(params.groupId)
      return { deleted: true }
    }
  }),
  defineMethod({
    name: 'bots.groups.templates.list',
    permission: 'workspace',
    params: null,
    handler: async (_params, { runtime }) => ({
      templates: runtime.bots.enabled() ? await runtimeBotGroups(runtime).listTemplates() : []
    })
  }),
  defineMethod({
    name: 'bots.groups.templates.save',
    permission: 'workspace',
    params: BotGroupSquadTemplateSave,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return runtimeBotGroups(context.runtime).saveTemplate(params)
    }
  }),
  defineMethod({
    name: 'bots.groups.templates.delete',
    permission: 'workspace',
    params: BotGroupSquadTemplateDelete,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return runtimeBotGroups(context.runtime).deleteTemplate(params.templateId)
    }
  }),
  defineMethod({
    name: 'bots.groups.initProjectGit',
    permission: 'workspace',
    params: BotGroupInitProjectGit,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return runtimeBotGroups(context.runtime).initProjectGit(params.folderWorkspaceId)
    }
  }),
  defineMethod({
    name: 'bots.groups.capacity',
    permission: 'workspace',
    params: BotGroupCapacityQuery,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return runtimeBotGroups(context.runtime).capacity(params)
    }
  }),
  defineMethod({
    name: 'bots.groups.prepareRotation',
    permission: 'workspace',
    params: BotGroupPrepareRotation,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return runtimeBotGroups(context.runtime).prepareRotation(params)
    }
  }),
  defineMethod({
    name: 'bots.groups.rotateSession',
    permission: 'workspace',
    params: BotGroupRotateSession,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return runtimeBotGroups(context.runtime).rotateSession(params)
    }
  }),
  defineMethod({
    name: 'bots.groups.listHandoffCards',
    permission: 'workspace',
    params: BotGroupListHandoffCards,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return runtimeBotGroups(context.runtime).listHandoffCards(params)
    }
  }),
  defineMethod({
    name: 'bots.groups.roleBranches',
    permission: 'workspace',
    params: BotGroupRoleBranchesQuery,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return runtimeBotGroups(context.runtime).roleBranches(params)
    }
  }),
  defineMethod({
    name: 'bots.groups.requestReview',
    permission: 'workspace',
    params: BotGroupRequestReview,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return runtimeBotGroups(context.runtime).requestReview(params)
    }
  }),
  defineMethod({
    name: 'bots.groups.mergeRoleBranch',
    permission: 'workspace',
    params: BotGroupMergeRoleBranch,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return runtimeBotGroups(context.runtime).mergeRoleBranch(params)
    }
  })
]
