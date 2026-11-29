import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { openBotGroup } from '@/lib/bot-group-catalog'
import { refreshBotGroups } from '@/lib/bot-group-list'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { botHostTarget, botRefKey, callBotRpc } from '@/lib/bot-hosts'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type {
  BotGroup,
  BotGroupInitProjectGitResult,
  BotGroupProjectBindingInput,
  BotGroupReplyMode,
  BotGroupRoleKind,
  BotGroupSquadTemplate
} from '../../../../shared/bots/bot-group'
import {
  BOT_GROUP_NAME_MAX_LENGTH,
  botGroupNameSuggestion,
  type botGroupMissing
} from '../../../../shared/bots/bot-group-pick'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { botErrorText } from './bot-presentation'
import { remoteRoster } from './bot-group-members-dialog-roster'
import type { BotGroupProjectCandidate } from './bot-group-project-targets'
import type { NonGitPlainFolderChoice } from './BotGroupProjectPickerSection'

export const GIT_INIT_ABORTED = Symbol('git-init-aborted')

export function initialMemberRoles(group: BotGroup | undefined): Record<string, BotGroupRoleKind> {
  if (!group) {
    return {}
  }
  return Object.fromEntries(
    group.members.flatMap((m) => (m.roleKind ? [[m.botId, m.roleKind]] : []))
  )
}

export function toggleBotGroupMemberSelection(args: {
  bot: Bot
  effectiveSelected: readonly string[]
  effectiveRoles: Readonly<Record<string, BotGroupRoleKind>>
  effectiveReplyMode: BotGroupReplyMode | null
}): {
  selected: string[]
  roles: Record<string, BotGroupRoleKind>
  replyMode: BotGroupReplyMode | null
  popped: string | null
} {
  const key = botRefKey(args.bot)
  const on = args.effectiveSelected.includes(key)
  return {
    selected: on
      ? args.effectiveSelected.filter((x) => x !== key)
      : [...args.effectiveSelected, key],
    roles: on
      ? Object.fromEntries(
          Object.entries(args.effectiveRoles).filter(([botId]) => botId !== args.bot.id)
        )
      : { ...args.effectiveRoles },
    replyMode:
      on && args.effectiveReplyMode?.kind === 'bot' && args.effectiveReplyMode.botId === args.bot.id
        ? null
        : args.effectiveReplyMode,
    popped: on ? null : key
  }
}

export function resolveSquadTemplateKeysAndRoles(
  template: BotGroupSquadTemplate | null,
  allBots: readonly Bot[],
  hostId: ExecutionHostId
): { keys: string[]; roles: Record<string, BotGroupRoleKind> } | null {
  if (!template) {
    return null
  }
  const keys = template.members.flatMap((member) => {
    const bot = allBots.find((b) => b.hostId === hostId && b.id === member.botId)
    return bot ? [botRefKey(bot)] : []
  })
  if (keys.length === 0) {
    return null
  }
  const roles = Object.fromEntries(
    template.members.flatMap((m) => (m.roleKind ? [[m.botId, m.roleKind]] : []))
  )
  return { keys, roles }
}

export async function persistDefaultSquadTemplate(args: {
  group: BotGroup | undefined
  localPicked: readonly Bot[]
  effectiveReplyMode: BotGroupReplyMode | null
  effectiveRoles: Readonly<Record<string, BotGroupRoleKind>>
  defaultName: string
  saveDefaultTemplate: (input: {
    name: string
    botIds: readonly string[]
    memberRoles: Readonly<Record<string, BotGroupRoleKind>>
    replyMode: BotGroupReplyMode
  }) => Promise<BotGroupSquadTemplate>
  savedToastText: string
}): Promise<string | null> {
  if (args.localPicked.length === 0) {
    return null
  }
  try {
    const replyMode: BotGroupReplyMode = args.effectiveReplyMode ??
      args.group?.replyMode ?? { kind: 'bot', botId: args.localPicked[0]!.id }
    const saved = await args.saveDefaultTemplate({
      name: args.defaultName,
      botIds: args.localPicked.map((bot) => bot.id),
      memberRoles: args.effectiveRoles,
      replyMode
    })
    toast.success(args.savedToastText)
    return saved.id
  } catch (err) {
    toast.error(botErrorText(err))
    return null
  }
}

export async function resolveBotGroupProjectBindingInput(
  hostId: ExecutionHostId,
  project: BotGroupProjectCandidate,
  nonGitChoice: NonGitPlainFolderChoice | null,
  setInitializingGit: (busy: boolean) => void,
  setGitInitError: (err: string | null) => void
): Promise<BotGroupProjectBindingInput> {
  if (nonGitChoice === 'init-git' && project.folderWorkspaceId) {
    setInitializingGit(true)
    try {
      const initialized = await callBotRpc<BotGroupInitProjectGitResult>(
        { hostId },
        'bots.groups.initProjectGit',
        { folderWorkspaceId: project.folderWorkspaceId }
      )
      const runtimeEnvironmentId = runtimeTargetEnvironmentId(botHostTarget(hostId))
      const state = useAppStore.getState()
      await state.fetchRepos?.({ runtimeEnvironmentId }).catch(() => {})
      await state.fetchWorktrees?.(initialized.repoId, { executionHostId: hostId }).catch(() => {})
      await state.fetchFolderWorkspaces?.({ runtimeEnvironmentId }).catch(() => {})
      return {
        targetWorkspaceId: initialized.targetWorkspaceId,
        repoId: initialized.repoId,
        baseBranch: initialized.baseBranch,
        isolationMode: initialized.isolationMode
      }
    } catch (err) {
      setGitInitError(botErrorText(err))
      throw GIT_INIT_ABORTED
    } finally {
      setInitializingGit(false)
    }
  }
  if (project.kind === 'plain-folder' || project.kind === 'folder-repo') {
    return {
      targetWorkspaceId: project.workspaceKey,
      ...(project.repoId ? { repoId: project.repoId } : {}),
      isolationMode: 'shared-serialized'
    }
  }
  return {
    targetWorkspaceId: project.workspaceKey,
    ...(project.repoId ? { repoId: project.repoId } : {}),
    ...(project.baseBranch ? { baseBranch: project.baseBranch } : {}),
    isolationMode: 'role-worktree'
  }
}

export async function submitBotGroupMembersDialog(args: {
  group: BotGroup | undefined
  canMix: boolean
  allBots: readonly Bot[]
  order: readonly string[]
  picked: readonly Bot[]
  pickHostsCount: number
  effectiveName: string
  effectiveReplyMode: BotGroupReplyMode | null
  effectiveRoles: Readonly<Record<string, BotGroupRoleKind>>
  selectedProject: BotGroupProjectCandidate | null
  projectChanged: boolean
  needsNonGitPrompt: boolean
  nonGitChoice: NonGitPlainFolderChoice
  setInitializingGit: (busy: boolean) => void
  setGitInitError: (err: string | null) => void
}): Promise<BotGroup> {
  const spans = args.pickHostsCount > 1 || (args.group?.remoteMembers?.length ?? 0) > 0
  const host = args.group ?? (spans ? { hostId: LOCAL_EXECUTION_HOST_ID } : args.picked[0]!)
  const local = args.picked.filter((bot) => bot.hostId === host.hostId)
  const remoteBots =
    args.canMix && host.hostId === LOCAL_EXECUTION_HOST_ID
      ? remoteRoster(args.order, args.allBots, args.group)
      : undefined
  let projectConfigPayload: BotGroupProjectBindingInput | null | undefined
  if (!args.group) {
    if (args.selectedProject) {
      projectConfigPayload = await resolveBotGroupProjectBindingInput(
        host.hostId,
        args.selectedProject,
        args.needsNonGitPrompt ? args.nonGitChoice : null,
        args.setInitializingGit,
        args.setGitInitError
      )
    }
  } else if (args.projectChanged) {
    projectConfigPayload = args.selectedProject
      ? await resolveBotGroupProjectBindingInput(
          host.hostId,
          args.selectedProject,
          args.needsNonGitPrompt ? args.nonGitChoice : null,
          args.setInitializingGit,
          args.setGitInitError
        )
      : null
  }
  const reply = args.effectiveReplyMode
  const validReplyMode =
    reply && (reply.kind !== 'bot' || local.some((bot) => bot.id === reply.botId))
      ? reply
      : undefined
  const filteredRoles = Object.fromEntries(
    local.flatMap((bot) =>
      args.effectiveRoles[bot.id] ? [[bot.id, args.effectiveRoles[bot.id]!]] : []
    )
  )
  const roster = {
    name: args.effectiveName.trim(),
    botIds: local.map((bot) => bot.id),
    ...(spans && remoteBots ? { remoteBots } : {}),
    ...(validReplyMode ? { replyMode: validReplyMode } : {}),
    ...(Object.keys(filteredRoles).length > 0 ? { memberRoles: filteredRoles } : {}),
    ...(projectConfigPayload !== undefined ? { projectConfig: projectConfigPayload } : {})
  }
  const { group: saved } = await callBotGroupRpc<{ group: BotGroup }>(
    host,
    args.group ? 'bots.groups.update' : 'bots.groups.create',
    args.group ? { groupId: args.group.id, revision: args.group.revision, ...roster } : roster
  )
  await refreshBotGroups()
  return saved
}

export function openCreatedBotGroup(group: BotGroup): void {
  void openBotGroup(group).catch((error: unknown) =>
    toast.error(
      translate('bots.groups.createdNotOpened', 'Created “{{name}}”, but couldn’t open it.', {
        name: group.name
      }),
      {
        id: `bot-group-open:${group.id}`,
        description: botErrorText(error),
        duration: 10000,
        action: {
          label: translate('bots.groups.retryOpen', 'Retry'),
          onClick: () => openCreatedBotGroup(group)
        }
      }
    )
  )
}

export function suggestGroupName(names: readonly string[]): string | null {
  const suggestion = botGroupNameSuggestion(names)
  if (!suggestion) {
    return null
  }
  const text =
    suggestion.key === 'suggestTwo'
      ? translate('bots.groups.suggestTwo', '{{a}} & {{b}}', suggestion.values)
      : suggestion.key === 'suggestThree'
        ? translate('bots.groups.suggestThree', '{{a}}, {{b}} & {{c}}', suggestion.values)
        : translate('bots.groups.suggestMore', '{{a}}, {{b}} & {{count}} more', suggestion.values)
  return text.slice(0, BOT_GROUP_NAME_MAX_LENGTH)
}

export function missingGroupFieldText(missing: ReturnType<typeof botGroupMissing>): string | null {
  return missing === 'pickTwo'
    ? translate('bots.groups.pickTwo', 'Pick 2 or more bots')
    : missing === 'pickOne'
      ? translate('bots.groups.pickOne', 'Pick a bot')
      : missing === 'nameIt'
        ? translate('bots.groups.nameIt', 'Name the group')
        : null
}
