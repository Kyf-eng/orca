import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { refreshBotGroups } from '@/lib/bot-group-list'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { callBotRpc } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { botGroupRoomConcerned } from '../../../../shared/bots/bot-change-scope'
import {
  resolveBotGroupMergePolicy,
  type BotGroup,
  type BotGroupMergePolicy,
  type BotGroupMergeRoleBranchResult,
  type BotGroupMessage,
  type BotGroupRequestReviewResult,
  type BotGroupRoleBranchesQueryResult,
  type BotGroupRoleBranchStatus
} from '../../../../shared/bots/bot-group'
import { botErrorText } from './bot-presentation'
import { buildInPlaceMergeSettingsConfig } from './bot-group-project-binding-submit'
import {
  buildFallbackRoleBranches,
  getActionableRoleBranches,
  isBotGroupRoleWorktreeMode,
  notifyRoleBranchMergeResult,
  openBotGroupRoleWorktree,
  runRoleBranchAction
} from './bot-group-role-branch-state'

export { getActionableRoleBranches, isBotGroupRoleWorktreeMode, openBotGroupRoleWorktree }

const EMPTY_ROLE_BRANCHES: readonly BotGroupRoleBranchStatus[] = []

export type BotGroupRoleBranchesController = {
  enabled: boolean
  baseBranch?: string
  mergePolicy: BotGroupMergePolicy
  verifyCommand?: string
  hasReviewer: boolean
  branches: readonly BotGroupRoleBranchStatus[]
  actionableBranches: readonly BotGroupRoleBranchStatus[]
  requestingBotId: string | null
  mergingBotId: string | null
  updatingPolicy: boolean
  refresh: () => void
  requestReview: (coderBotId: string) => Promise<void>
  mergeRoleBranch: (coderBotId: string) => Promise<void>
  updateMergePolicy: (nextPolicy: BotGroupMergePolicy) => Promise<void>
}

export function useBotGroupRoleBranches({
  group,
  threadId,
  initialData,
  onGroupUpdated,
  onTimelineMessage
}: {
  group: BotGroup | undefined
  threadId?: string
  initialData?: BotGroupRoleBranchesQueryResult | null
  onGroupUpdated?: (group: BotGroup) => void
  onTimelineMessage?: (message: BotGroupMessage) => void
}): BotGroupRoleBranchesController {
  const t = useTranslate()
  const enabled = isBotGroupRoleWorktreeMode(group)
  const [queried, setQueried] = useState<BotGroupRoleBranchesQueryResult | null>(
    () => initialData ?? null
  )
  const [requestingBotId, setRequestingBotId] = useState<string | null>(null)
  const [mergingBotId, setMergingBotId] = useState<string | null>(null)
  const [updatingPolicy, setUpdatingPolicy] = useState(false)
  const [refreshNonce, setRefreshNonce] = useState(0)
  const groupId = group?.id
  const hostId = group?.hostId
  const revision = group?.revision

  const refresh = useCallback(() => setRefreshNonce((prev) => prev + 1), [])

  useEffect(() => {
    if (initialData !== undefined) {
      setQueried(initialData)
    }
  }, [initialData])

  useEffect(() => {
    if (!groupId || !hostId || !enabled) {
      return
    }
    let cancelled = false
    let inFlight = false
    let pending = false
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    // Coalesce bursts of room change events into one in-flight git status read plus one trailing read.
    const fetchRoleBranches = (): void => {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer)
        debounceTimer = null
      }
      if (inFlight) {
        pending = true
        return
      }
      inFlight = true
      void callBotRpc<BotGroupRoleBranchesQueryResult>({ hostId }, 'bots.groups.roleBranches', {
        groupId,
        ...(threadId ? { threadId } : {})
      })
        .then((result) => {
          if (!cancelled) {
            setQueried(result)
          }
        })
        .catch(() => {})
        .finally(() => {
          inFlight = false
          if (pending && !cancelled) {
            pending = false
            fetchRoleBranches()
          }
        })
    }
    fetchRoleBranches()
    const stopListening = onBotsChanged(
      (_host, scope) => {
        if (botGroupRoomConcerned(scope, groupId)) {
          if (debounceTimer !== null) {
            clearTimeout(debounceTimer)
          }
          debounceTimer = setTimeout(() => {
            debounceTimer = null
            if (!cancelled) {
              fetchRoleBranches()
            }
          }, 250)
        }
      },
      hostId,
      { kinds: ['groups'] }
    )
    return () => {
      cancelled = true
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer)
      }
      stopListening()
    }
  }, [enabled, groupId, hostId, revision, refreshNonce, threadId])

  const fallback = useMemo(() => buildFallbackRoleBranches(group, threadId), [group, threadId])
  const effective = (queried?.groupId === groupId ? queried : null) ?? fallback
  const baseBranch = effective?.baseBranch ?? group?.projectConfig?.baseBranch
  const mergePolicy = resolveBotGroupMergePolicy(
    group?.projectConfig ?? (effective ? { mergePolicy: effective.mergePolicy } : undefined)
  )
  const verifyCommand = group?.projectConfig?.verifyCommand ?? effective?.verifyCommand
  const hasReviewer =
    effective?.hasReviewer ??
    Boolean(group?.members.some((memberItem) => memberItem.roleKind === 'reviewer'))
  const branches = effective?.branches ?? EMPTY_ROLE_BRANCHES
  const actionableBranches = useMemo(() => getActionableRoleBranches(branches), [branches])

  const replaceBranch = useCallback((coderBotId: string, branch: BotGroupRoleBranchStatus) => {
    setQueried((prev) =>
      prev
        ? { ...prev, branches: prev.branches.map((b) => (b.botId === coderBotId ? branch : b)) }
        : prev
    )
  }, [])

  const requestReview = useCallback(
    async (coderBotId: string): Promise<void> => {
      if (!group || requestingBotId) {
        return
      }
      setRequestingBotId(coderBotId)
      await runRoleBranchAction(
        async () => {
          const result = await callBotRpc<BotGroupRequestReviewResult>(
            group,
            'bots.groups.requestReview',
            { groupId: group.id, ...(threadId ? { threadId } : {}), coderBotId }
          )
          replaceBranch(coderBotId, result.branch)
          if (result.message) {
            onTimelineMessage?.(result.message)
          }
          toast.success(
            t(
              'bots.groups.merge.reviewRequestedToast',
              'Requested review for @{{name}} ({{branch}})',
              {
                name: result.branch.botName,
                branch: result.branch.roleBranch
              }
            )
          )
          refresh()
        },
        (err) => toast.error(botErrorText(err)),
        () => setRequestingBotId(null)
      )
    },
    [group, onTimelineMessage, refresh, replaceBranch, requestingBotId, t, threadId]
  )

  const mergeRoleBranch = useCallback(
    async (coderBotId: string): Promise<void> => {
      if (!group || mergingBotId) {
        return
      }
      setMergingBotId(coderBotId)
      await runRoleBranchAction(
        async () => {
          const result = await callBotGroupRpc<BotGroupMergeRoleBranchResult>(
            group,
            'bots.groups.mergeRoleBranch',
            {
              groupId: group.id,
              revision: group.revision,
              ...(threadId ? { threadId } : {}),
              coderBotId
            }
          )
          onGroupUpdated?.(result.group)
          onTimelineMessage?.(result.message)
          replaceBranch(coderBotId, result.branch)
          await refreshBotGroups()
          refresh()
          notifyRoleBranchMergeResult(result, t)
        },
        (err) => toast.error(botErrorText(err)),
        () => setMergingBotId(null)
      )
    },
    [group, mergingBotId, onGroupUpdated, onTimelineMessage, refresh, replaceBranch, t, threadId]
  )

  const updateMergePolicy = useCallback(
    async (nextPolicy: BotGroupMergePolicy): Promise<void> => {
      const currentConfig = group?.projectConfig
      if (!group || !currentConfig || updatingPolicy || nextPolicy === mergePolicy) {
        return
      }
      setUpdatingPolicy(true)
      await runRoleBranchAction(
        async () => {
          const projectConfig = buildInPlaceMergeSettingsConfig(
            currentConfig,
            nextPolicy,
            currentConfig.verifyCommand ?? ''
          )
          const { group: saved } = await callBotGroupRpc<{ group: BotGroup }>(
            group,
            'bots.groups.update',
            {
              groupId: group.id,
              revision: group.revision,
              projectConfig
            }
          )
          onGroupUpdated?.(saved)
          setQueried((prev) => (prev ? { ...prev, mergePolicy: nextPolicy } : prev))
          await refreshBotGroups()
          toast.success(
            nextPolicy === 'auto-after-review'
              ? t(
                  'bots.groups.merge.policyUpdatedAutoToast',
                  'Merge policy set to Auto-merge after review'
                )
              : t(
                  'bots.groups.merge.policyUpdatedManualToast',
                  'Merge policy set to Manual confirm'
                )
          )
        },
        (err) => toast.error(botErrorText(err)),
        () => setUpdatingPolicy(false)
      )
    },
    [group, mergePolicy, onGroupUpdated, t, updatingPolicy]
  )

  return {
    enabled,
    baseBranch,
    mergePolicy,
    verifyCommand,
    hasReviewer,
    branches,
    actionableBranches,
    requestingBotId,
    mergingBotId,
    updatingPolicy,
    refresh,
    requestReview,
    mergeRoleBranch,
    updateMergePolicy
  }
}
