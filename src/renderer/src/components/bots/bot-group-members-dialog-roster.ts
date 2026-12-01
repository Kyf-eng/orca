import { translate } from '@/i18n/i18n'
import { stampBotHost } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type {
  BotGroup,
  BotGroupReplyMode,
  BotGroupRoleKind
} from '../../../../shared/bots/bot-group'
import {
  botGroupMissing,
  botGroupPickOrder,
  botGroupUnchanged
} from '../../../../shared/bots/bot-group-pick'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { filterByName, FILTER_FROM } from './BotPickList'
import { missingGroupFieldText } from './bot-group-members-dialog-save'

// The members dialog's roster across computers: which hosts a room here can hold, and how a
// group's saved remote members map to and from the catalog's bots.

export function deriveBotGroupDialogRoster(args: {
  group: BotGroup | undefined
  canMix: boolean
  allBots: readonly Bot[]
  savedKeys: readonly string[]
  effectiveSelected: readonly string[]
  effectiveName: string
  activeHostId: ExecutionHostId
  query: string
  filterUsed: boolean
}) {
  const { group, canMix, allBots, savedKeys, effectiveSelected, effectiveName } = args
  const defaultKey =
    group?.replyMode.kind === 'bot'
      ? botRefKey({ hostId: group.hostId, id: group.replyMode.botId })
      : null
  const removedDefault = defaultKey !== null && !effectiveSelected.includes(defaultKey)
  const defaultName = allBots.find((bot) => botRefKey(bot) === defaultKey)?.name
  const order = botGroupPickOrder([...savedKeys], effectiveSelected)
  const picked = order.flatMap((key) => allBots.find((bot) => botRefKey(bot) === key) ?? [])
  const pickHosts = new Set(picked.map((bot) => bot.hostId))
  const hostedHere = group ? group.hostId === LOCAL_EXECUTION_HOST_ID : pickHosts.size > 1
  const needsLocal =
    canMix && hostedHere && order.length > 0 && !pickHosts.has(LOCAL_EXECUTION_HOST_ID)
  const missing = needsLocal
    ? group
      ? translate(
          'bots.groups.needsLocalBot',
          'This group needs at least one bot on this computer.'
        )
      : translate('bots.groups.pickLocalBot', 'Pick a bot on this computer')
    : missingGroupFieldText(botGroupMissing(order.length, effectiveName, group !== undefined))
  const shownBots = filterByName(allBots, args.query, (bot) => bot.name)
  const showFilter =
    allBots.length > FILTER_FROM || (!group && (args.query !== '' || args.filterUsed))
  const noMatches = shownBots.length === 0 && args.query.trim() !== ''
  const shownByHost = group ? null : Map.groupBy(shownBots, (bot) => bot.hostId)
  const pickHost = group?.hostId ?? picked[0]?.hostId ?? null
  const elsewhere = (bot: Bot) =>
    canMix ? !mixable(bot.hostId) : pickHost !== null && bot.hostId !== pickHost
  const someElsewhere = shownBots.some(elsewhere)
  const localPicked = picked.filter((bot) => bot.hostId === args.activeHostId)
  return {
    removedDefault,
    defaultName,
    order,
    picked,
    pickHostsCount: pickHosts.size,
    missing,
    shownBots,
    showFilter,
    noMatches,
    shownByHost,
    elsewhere,
    someElsewhere,
    localPicked
  }
}

export function isBotGroupEditUnchanged(args: {
  group: BotGroup | undefined
  savedKeys: readonly string[]
  effectiveName: string
  order: readonly string[]
  projectChanged: boolean
  mergeSettingsChanged?: boolean
  effectiveReplyMode: BotGroupReplyMode | null
  effectiveRoles: Readonly<Record<string, BotGroupRoleKind>>
}): boolean {
  const { group } = args
  if (
    !group ||
    args.projectChanged ||
    args.mergeSettingsChanged ||
    args.effectiveReplyMode !== null
  ) {
    return false
  }
  const savedRoles = Object.fromEntries(
    group.members.flatMap((m) => (m.roleKind ? [[m.botId, m.roleKind]] : []))
  )
  return (
    botGroupUnchanged(
      { name: group.name, botIds: [...args.savedKeys] },
      args.effectiveName,
      args.order
    ) && JSON.stringify(savedRoles) === JSON.stringify(args.effectiveRoles)
  )
}

/** A room here can hold this computer's bots and paired computers' bots, never an SSH host's. */
export function mixable(hostId: ExecutionHostId): boolean {
  const parsed = parseRoutableExecutionHostId(hostId)
  return parsed?.kind === 'local' || parsed?.kind === 'runtime'
}

/** The catalog's bots, and any remote member of `group` it doesn't list (its computer is offline or
 *  no longer paired), drawn from what the room saved when it joined. */
export function withUnlistedMembers(bots: readonly Bot[], group: BotGroup | undefined): Bot[] {
  const listed = new Set(bots.map(botRefKey))
  const unlisted = (group?.remoteMembers ?? []).flatMap((member): Bot[] => {
    const hostId = `runtime:${member.environmentId}` as const
    return listed.has(botRefKey({ hostId, id: member.botId }))
      ? []
      : [
          stampBotHost(hostId, {
            id: member.botId,
            name: member.name,
            hostId: LOCAL_EXECUTION_HOST_ID,
            folder: member.botId,
            folderWorkspaceId: '',
            agent: member.agent,
            avatar: member.avatar,
            ...(member.avatarColor ? { avatarColor: member.avatarColor } : {}),
            ...(member.avatarOutfit ? { avatarOutfit: member.avatarOutfit } : {}),
            paused: false,
            notifications: { needsPermission: false, taskComplete: false, couldNotFinish: false },
            members: [],
            slack: null,
            linear: null,
            github: null,
            chatSessionId: member.chatSessionId,
            createdAt: 0,
            updatedAt: 0
          })
        ]
  })
  return unlisted.length === 0 ? [...bots] : [...bots, ...unlisted]
}

/** The group's members by host-qualified key, local ones first as saved, then remote ones. */
export function groupMemberKeys(group: BotGroup): string[] {
  return [
    ...group.members.map((member) => botRefKey({ hostId: group.hostId, id: member.botId })),
    ...(group.remoteMembers ?? []).map((member) =>
      botRefKey({ hostId: `runtime:${member.environmentId}`, id: member.botId })
    )
  ]
}

/** The picked bots on paired computers, as the room here saves them. A member whose computer is
 *  offline isn't listed; it stays unless unpicked, so an edit never drops it silently. */
export function remoteRoster(
  order: readonly string[],
  allBots: readonly Bot[],
  group: BotGroup | undefined
) {
  return order.flatMap((key) => {
    const bot = allBots.find((entry) => botRefKey(entry) === key)
    const parsed = parseRoutableExecutionHostId(bot?.hostId)
    if (bot && parsed?.kind === 'runtime') {
      // Questions go to the bot's own Home Chat, so one that never chatted has nowhere to take them.
      if (!bot.chatSessionId) {
        throw new Error(
          translate(
            'bots.groups.remoteNeedsChat',
            'Open a chat with {{name}} once, then add it to the group.',
            { name: bot.name }
          )
        )
      }
      return [
        {
          environmentId: parsed.environmentId,
          botId: bot.id,
          chatSessionId: bot.chatSessionId,
          name: bot.name,
          avatar: bot.avatar,
          ...(bot.avatarColor ? { avatarColor: bot.avatarColor } : {}),
          ...(bot.avatarOutfit ? { avatarOutfit: bot.avatarOutfit } : {}),
          agent: bot.agent
        }
      ]
    }
    const kept = bot
      ? undefined
      : group?.remoteMembers?.find(
          (member) =>
            botRefKey({ hostId: `runtime:${member.environmentId}`, id: member.botId }) === key
        )
    return kept
      ? [(({ computer: _computer, joinedAfter: _joinedAfter, ...rest }) => rest)(kept)]
      : []
  })
}
