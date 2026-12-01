import * as z from 'zod'
import { BOT_AGENTS, BotAgentReadSchema, type BotAgent } from '../bot-types'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { BotGroupMemberCapacityStatus } from './bot-group-context-health'
import type { BotGroupRoleKind } from './bot-group-project-schema'
import type { BotGroup } from './bot-group-record-schema'
import type { BotGroupMessage } from './bot-group-schema'

export type BotAgentRead = z.infer<typeof BotAgentReadSchema>

export const BotAgentSchema = lazyZodSchema(() => z.enum(BOT_AGENTS))

const ModelIdSchema = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .min(1)
    .max(512)
    .refine((value) => !value.includes('\0'), 'Invalid model id')
)

export const BotGroupMemberRuntimeOverrideSchema = lazyZodSchema(() =>
  z.object({
    agent: BotAgentReadSchema,
    model: ModelIdSchema.optional()
  })
)

export const BotGroupRuntimeOverrideInputSchema = lazyZodSchema(() =>
  z.object({
    agent: BotAgentSchema,
    model: ModelIdSchema.optional()
  })
)

export type BotGroupMemberRuntimeOverride = {
  agent: BotAgent
  model?: string
}

export const BotGroupArchivedSessionSchema = lazyZodSchema(() =>
  z.object({
    sessionId: z.string().min(1),
    phase: z.number().int().positive(),
    agent: BotAgentReadSchema,
    model: ModelIdSchema.optional(),
    roleWorktreeWorkspaceId: z.string().min(1).optional().catch(undefined),
    roleBranch: z.string().min(1).optional().catch(undefined),
    archivedAt: z.number(),
    handoffCardId: z.string().min(1).optional(),
    fromSequence: z.number().int().nonnegative().optional(),
    toSequence: z.number().int().nonnegative().optional()
  })
)

export type BotGroupArchivedSession = z.infer<typeof BotGroupArchivedSessionSchema>

export const BotGroupRotationModeSchema = lazyZodSchema(() => z.enum(['single_member', 'phase']))

export type BotGroupRotationMode = z.infer<typeof BotGroupRotationModeSchema>

export const BotGroupHandoffCardSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    groupId: z.string().min(1),
    threadId: z.string().min(1).optional(),
    mode: BotGroupRotationModeSchema,
    phase: z.number().int().positive(),
    botId: z.string().min(1).optional(),
    markdown: z.string(),
    previousAgent: BotAgentReadSchema.optional(),
    nextAgent: BotAgentReadSchema.optional(),
    previousModel: ModelIdSchema.optional(),
    nextModel: ModelIdSchema.optional(),
    createdAt: z.number()
  })
)

export type BotGroupHandoffCard = z.infer<typeof BotGroupHandoffCardSchema>

export const BotGroupRotatedMemberSummarySchema = lazyZodSchema(() =>
  z.object({
    botId: z.string().min(1),
    botName: z.string().min(1),
    previousSessionId: z.string().min(1),
    nextSessionId: z.string().min(1),
    previousAgent: BotAgentReadSchema,
    nextAgent: BotAgentReadSchema,
    previousModel: ModelIdSchema.optional(),
    nextModel: ModelIdSchema.optional(),
    roleWorktreeWorkspaceId: z.string().min(1).optional().catch(undefined),
    roleBranch: z.string().min(1).optional().catch(undefined)
  })
)

export type BotGroupRotatedMemberSummary = z.infer<typeof BotGroupRotatedMemberSummarySchema>

export const BotGroupSessionRotatedEventSchema = lazyZodSchema(() =>
  z.object({
    kind: z.literal('session_rotated'),
    botId: z.string().min(1),
    botName: z.string().min(1),
    phase: z.number().int().positive(),
    handoffCardId: z.string().min(1),
    handoffMarkdown: z.string(),
    previousSessionId: z.string().min(1),
    nextSessionId: z.string().min(1),
    previousAgent: BotAgentReadSchema,
    nextAgent: BotAgentReadSchema,
    previousModel: ModelIdSchema.optional(),
    nextModel: ModelIdSchema.optional(),
    roleWorktreeWorkspaceId: z.string().min(1).optional().catch(undefined),
    roleBranch: z.string().min(1).optional().catch(undefined)
  })
)

export type BotGroupSessionRotatedEvent = z.infer<typeof BotGroupSessionRotatedEventSchema>

export const BotGroupPhaseStartedEventSchema = lazyZodSchema(() =>
  z.object({
    kind: z.literal('phase_started'),
    phase: z.number().int().positive(),
    handoffCardId: z.string().min(1),
    handoffMarkdown: z.string(),
    rotatedMembers: z.array(BotGroupRotatedMemberSummarySchema)
  })
)

export type BotGroupPhaseStartedEvent = z.infer<typeof BotGroupPhaseStartedEventSchema>

export const BotGroupRotationEventSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [BotGroupSessionRotatedEventSchema, BotGroupPhaseStartedEventSchema])
)

export type BotGroupRotationEvent = z.infer<typeof BotGroupRotationEventSchema>

export const BotGroupCapacityQuery = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1),
    threadId: z.string().min(1).optional()
  })
)

export type BotGroupCapacityQueryInput = z.infer<typeof BotGroupCapacityQuery>

export type BotGroupCapacityQueryResult = {
  groupId: string
  threadId?: string
  currentPhase: number
  members: BotGroupMemberCapacityStatus[]
}

export const BotGroupPrepareRotation = lazyZodSchema(() =>
  z
    .object({
      groupId: z.string().min(1),
      threadId: z.string().min(1).optional(),
      mode: BotGroupRotationModeSchema,
      botId: z.string().min(1).optional(),
      runtimeOverride: BotGroupRuntimeOverrideInputSchema.nullable().optional()
    })
    .refine(
      (value) => value.mode === 'phase' || Boolean(value.botId),
      'botId is required when rotating a single member.'
    )
)

export type BotGroupPrepareRotationInput = z.infer<typeof BotGroupPrepareRotation>

export const BotGroupRotationTargetMemberSchema = lazyZodSchema(() =>
  z.object({
    botId: z.string().min(1),
    botName: z.string().min(1),
    sessionId: z.string().min(1),
    roleKind: z.enum(['coordinator', 'coder', 'reviewer']).optional(),
    roleBranch: z.string().min(1).optional(),
    roleWorktreeWorkspaceId: z.string().min(1).optional(),
    unmergedCommitCount: z.number().int().nonnegative().optional(),
    dirtyFileCount: z.number().int().nonnegative().optional(),
    previousAgent: BotAgentSchema,
    nextAgent: BotAgentSchema,
    previousModel: ModelIdSchema.optional(),
    nextModel: ModelIdSchema.optional(),
    inFlight: z.boolean()
  })
)

export type BotGroupRotationTargetMember = {
  botId: string
  botName: string
  sessionId: string
  roleKind?: BotGroupRoleKind
  roleBranch?: string
  roleWorktreeWorkspaceId?: string
  unmergedCommitCount?: number
  dirtyFileCount?: number
  previousAgent: BotAgent
  nextAgent: BotAgent
  previousModel?: string
  nextModel?: string
  inFlight: boolean
  capacity: BotGroupMemberCapacityStatus
}

export type BotGroupPrepareRotationResult = {
  currentPhase: number
  nextPhase: number
  handoffMarkdown: string
  inFlightBotIds: string[]
  targetMembers: BotGroupRotationTargetMember[]
}

export const BotGroupRotateSession = lazyZodSchema(() =>
  z
    .object({
      groupId: z.string().min(1),
      revision: z.number().int().positive(),
      threadId: z.string().min(1).optional(),
      mode: BotGroupRotationModeSchema,
      botId: z.string().min(1).optional(),
      runtimeOverride: BotGroupRuntimeOverrideInputSchema.nullable().optional(),
      handoffMarkdown: z.string().trim().max(16_000),
      abortInFlight: z.boolean().optional()
    })
    .refine(
      (value) => value.mode === 'phase' || Boolean(value.botId),
      'botId is required when rotating a single member.'
    )
)

export type BotGroupRotateSessionInput = z.infer<typeof BotGroupRotateSession>

export type BotGroupRotateSessionResult = {
  group: BotGroup
  message: BotGroupMessage
  handoffCard: BotGroupHandoffCard
}

export const BotGroupListHandoffCards = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1),
    threadId: z.string().min(1).optional()
  })
)

export type BotGroupListHandoffCardsInput = z.infer<typeof BotGroupListHandoffCards>

export type BotGroupListHandoffCardsResult = {
  handoffCards: BotGroupHandoffCard[]
}

export function resolveBotGroupCurrentPhase(group: {
  currentPhase?: number
  projectConfig?: { currentPhase?: number }
}): number {
  return group.projectConfig?.currentPhase ?? group.currentPhase ?? 1
}
