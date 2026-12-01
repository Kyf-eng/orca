import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { workspaceKeyOfRow, type WorkspaceKey } from '../workspace/identity/workspace-scope'

export const BotGroupIsolationModeSchema = lazyZodSchema(() =>
  z.enum(['role-worktree', 'shared-serialized'])
)
export type BotGroupIsolationMode = z.infer<typeof BotGroupIsolationModeSchema>

export const BotGroupRoleKindSchema = lazyZodSchema(() =>
  z.enum(['coordinator', 'coder', 'reviewer'])
)
export type BotGroupRoleKind = z.infer<typeof BotGroupRoleKindSchema>

export const BotGroupMergePolicySchema = lazyZodSchema(() =>
  z.enum(['manual-confirm', 'auto-after-review'])
)
export type BotGroupMergePolicy = z.infer<typeof BotGroupMergePolicySchema>

/** Canonical `WorkspaceKey` (`worktree:<id>` or `folder:<id>`), accepting `id:` or bare worktree ids. */
export function normalizeBotGroupProjectWorkspaceKey(value: string): WorkspaceKey {
  const trimmed = value.trim()
  const stripped = trimmed.startsWith('id:') ? trimmed.slice(3) : trimmed
  return workspaceKeyOfRow(stripped)
}

const ProjectTargetWorkspaceIdSchema = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .min(1)
    .transform((value): string => normalizeBotGroupProjectWorkspaceKey(value))
)

export const BotGroupProjectConfigSchema = lazyZodSchema(() =>
  z.object({
    targetWorkspaceId: ProjectTargetWorkspaceIdSchema,
    repoId: z.string().min(1).optional(),
    baseBranch: z.string().min(1).optional(),
    isolationMode: BotGroupIsolationModeSchema,
    mergePolicy: BotGroupMergePolicySchema.optional().catch(undefined),
    verifyCommand: z.string().min(1).max(2048).optional().catch(undefined),
    currentPhase: z.number().int().positive().optional()
  })
)
export type BotGroupProjectConfig = z.infer<typeof BotGroupProjectConfigSchema>

export const BotGroupProjectBindingInputSchema = lazyZodSchema(() =>
  z.object({
    targetWorkspaceId: ProjectTargetWorkspaceIdSchema,
    repoId: z.string().min(1).optional(),
    baseBranch: z.string().min(1).optional(),
    isolationMode: BotGroupIsolationModeSchema.optional(),
    mergePolicy: BotGroupMergePolicySchema.optional(),
    verifyCommand: z.string().max(2048).nullable().optional()
  })
)
export type BotGroupProjectBindingInput = z.infer<typeof BotGroupProjectBindingInputSchema>

export function resolveBotGroupMergePolicy(
  projectConfig: { mergePolicy?: BotGroupMergePolicy } | null | undefined
): BotGroupMergePolicy {
  return projectConfig?.mergePolicy ?? 'manual-confirm'
}

export const BotGroupInitProjectGit = lazyZodSchema(() =>
  z.object({
    folderWorkspaceId: z.string().trim().min(1)
  })
)
export type BotGroupInitProjectGitInput = z.infer<typeof BotGroupInitProjectGit>

export type BotGroupInitProjectGitResult = {
  targetWorkspaceId: string
  repoId: string
  baseBranch: string
  isolationMode: 'role-worktree'
}
