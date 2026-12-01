import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { BotGroupMergePolicy } from './bot-group-project-schema'
import type { BotGroup } from './bot-group-record-schema'
import type { BotGroupMessage } from './bot-group-schema'

export const BotGroupRoleBranchStateSchema = lazyZodSchema(() =>
  z.enum([
    'clean',
    'ahead',
    'review_pending',
    'approved',
    'changes_requested',
    'conflict',
    'merged'
  ])
)
export type BotGroupRoleBranchState = z.infer<typeof BotGroupRoleBranchStateSchema>

export const BotGroupRoleBranchRecordSchema = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1),
    threadId: z.string().min(1).optional(),
    botId: z.string().min(1),
    botName: z.string().min(1),
    roleBranch: z.string().min(1),
    roleWorktreeWorkspaceId: z.string().min(1),
    worktreeId: z.string().min(1),
    baseBranch: z.string().min(1),
    headSha: z.string().min(1).optional(),
    baseSha: z.string().min(1).optional(),
    aheadCount: z.number().int().nonnegative(),
    behindCount: z.number().int().nonnegative(),
    dirtyFileCount: z.number().int().nonnegative(),
    changedFilesCount: z.number().int().nonnegative().optional(),
    diffStatSummary: z.string().optional(),
    commitSummaries: z.array(z.string()).optional(),
    state: BotGroupRoleBranchStateSchema,
    reviewerBotId: z.string().min(1).optional(),
    reviewerBotName: z.string().min(1).optional(),
    reviewTurnId: z.string().min(1).optional(),
    reviewSummary: z.string().optional(),
    reviewDispatchedHeadSha: z.string().min(1).optional(),
    reviewedHeadSha: z.string().min(1).optional(),
    conflictFiles: z.array(z.string()).optional(),
    verifyExitCode: z.number().int().nullable().optional(),
    verifyOutputSummary: z.string().optional(),
    lastMergedCommitSha: z.string().min(1).optional(),
    updatedAt: z.number()
  })
)
export type BotGroupRoleBranchRecord = z.infer<typeof BotGroupRoleBranchRecordSchema>

export const BotGroupRoleBranchStatusSchema = lazyZodSchema(() =>
  BotGroupRoleBranchRecordSchema.extend({
    worktreePath: z.string().min(1).optional()
  })
)
export type BotGroupRoleBranchStatus = z.infer<typeof BotGroupRoleBranchStatusSchema>

export const BotGroupBranchMergedEventSchema = lazyZodSchema(() =>
  z.object({
    kind: z.literal('branch_merged'),
    coderBotId: z.string().min(1),
    coderBotName: z.string().min(1),
    roleBranch: z.string().min(1),
    baseBranch: z.string().min(1),
    mergedCommitSha: z.string().min(1),
    aheadCount: z.number().int().nonnegative().optional(),
    syncedBotIds: z.array(z.string().min(1)),
    autoMerged: z.boolean().optional(),
    reviewerBotId: z.string().min(1).optional(),
    reviewerBotName: z.string().min(1).optional(),
    verifyCommand: z.string().min(1).optional(),
    verifyExitCode: z.number().int().nullable().optional()
  })
)
export type BotGroupBranchMergedEvent = z.infer<typeof BotGroupBranchMergedEventSchema>

export const BotGroupMergeConflictEventSchema = lazyZodSchema(() =>
  z.object({
    kind: z.literal('merge_conflict'),
    coderBotId: z.string().min(1),
    coderBotName: z.string().min(1),
    roleBranch: z.string().min(1),
    baseBranch: z.string().min(1),
    conflictFiles: z.array(z.string().min(1)),
    bouncedToBotId: z.string().min(1).optional(),
    bouncedToBotName: z.string().min(1).optional(),
    mainCheckoutClean: z.boolean()
  })
)
export type BotGroupMergeConflictEvent = z.infer<typeof BotGroupMergeConflictEventSchema>

export const BotGroupMergeEventSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [BotGroupBranchMergedEventSchema, BotGroupMergeConflictEventSchema])
)
export type BotGroupMergeEvent = z.infer<typeof BotGroupMergeEventSchema>

export const BotGroupRoleBranchesQuery = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1),
    threadId: z.string().min(1).optional()
  })
)
export type BotGroupRoleBranchesQueryInput = z.infer<typeof BotGroupRoleBranchesQuery>

export type BotGroupRoleBranchesQueryResult = {
  groupId: string
  threadId?: string
  baseBranch?: string
  mergePolicy: BotGroupMergePolicy
  verifyCommand?: string
  hasReviewer: boolean
  branches: BotGroupRoleBranchStatus[]
}

export const BotGroupRequestReview = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1),
    threadId: z.string().min(1).optional(),
    coderBotId: z.string().min(1),
    note: z.string().trim().max(4000).optional()
  })
)
export type BotGroupRequestReviewInput = z.infer<typeof BotGroupRequestReview>

export type BotGroupRequestReviewResult = {
  branch: BotGroupRoleBranchStatus
  dispatchedToReviewerBotId?: string
  message?: BotGroupMessage
}

export const BotGroupMergeRoleBranch = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1),
    revision: z.number().int().positive().optional(),
    threadId: z.string().min(1).optional(),
    coderBotId: z.string().min(1)
  })
)
export type BotGroupMergeRoleBranchInput = z.infer<typeof BotGroupMergeRoleBranch>

export type BotGroupMergeRoleBranchResult = {
  outcome: 'merged' | 'conflict'
  group: BotGroup
  branch: BotGroupRoleBranchStatus
  mergedCommitSha?: string
  syncedBotIds: string[]
  conflictFiles: string[]
  message: BotGroupMessage
}

export const BOT_GROUP_REVIEW_APPROVED_TAG = '[ORCA_REVIEW_VERDICT: APPROVED]'
export const BOT_GROUP_REVIEW_CHANGES_REQUESTED_TAG = '[ORCA_REVIEW_VERDICT: CHANGES_REQUESTED]'

const REVIEW_VERDICT_PATTERN =
  /\[\s*ORCA_REVIEW_VERDICT\s*:\s*(APPROVED|CHANGES_REQUESTED)(?:\s+([^\]]+?))?\s*\]/gi

export function parseBotGroupReviewVerdict(
  text: string
): { verdict: 'approved' | 'changes_requested'; roleBranch?: string } | null {
  let latest: { verdict: 'approved' | 'changes_requested'; roleBranch?: string } | null = null
  for (const match of text.matchAll(REVIEW_VERDICT_PATTERN)) {
    const rawVerdict = match[1]?.toUpperCase()
    const rawBranch = match[2]?.trim().replace(/^branch\s*=\s*/i, '')
    if (rawVerdict === 'APPROVED' || rawVerdict === 'CHANGES_REQUESTED') {
      latest = {
        verdict: rawVerdict === 'APPROVED' ? 'approved' : 'changes_requested',
        ...(rawBranch ? { roleBranch: rawBranch } : {})
      }
    }
  }
  return latest
}
