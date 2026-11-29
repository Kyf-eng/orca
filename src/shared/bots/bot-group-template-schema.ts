import * as z from 'zod'
import { BotNameSchema } from '../bot-types'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { BotGroupRoleKindSchema } from './bot-group-project-schema'
import { BotGroupReplyMode } from './bot-group-record-schema'

export const BotGroupSquadTemplateMemberSchema = lazyZodSchema(() =>
  z.object({
    botId: z.string().min(1),
    roleKind: BotGroupRoleKindSchema.optional()
  })
)
export type BotGroupSquadTemplateMember = z.infer<typeof BotGroupSquadTemplateMemberSchema>

export const BotGroupSquadTemplateSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    name: BotNameSchema,
    members: z.array(BotGroupSquadTemplateMemberSchema).min(1).max(32),
    replyMode: BotGroupReplyMode,
    isDefault: z.boolean(),
    updatedAt: z.number()
  })
)
export type BotGroupSquadTemplate = z.infer<typeof BotGroupSquadTemplateSchema>

export const BotGroupSquadTemplateSave = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).optional(),
    name: BotNameSchema,
    members: z.array(BotGroupSquadTemplateMemberSchema).min(1).max(32),
    replyMode: BotGroupReplyMode,
    isDefault: z.boolean().optional()
  })
)
export type BotGroupSquadTemplateSaveInput = z.infer<typeof BotGroupSquadTemplateSave>

export const BotGroupSquadTemplateDelete = lazyZodSchema(() =>
  z.object({
    templateId: z.string().min(1)
  })
)
export type BotGroupSquadTemplateDeleteInput = z.infer<typeof BotGroupSquadTemplateDelete>
