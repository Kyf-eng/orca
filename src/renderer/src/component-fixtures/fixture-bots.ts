import { publishBots } from '@/lib/bot-catalog-snapshot'
import { publishBotGroups } from '@/lib/bot-group-catalog-snapshot'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup, BotGroupSquadTemplate } from '../../../shared/bots/bot-group'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'

/** `bots.roster`'s answer when a fixture gives purposes (by bot id); absent, it stays unanswered. */
function rosterResult(bots: Bot[], purposes?: Record<string, string>): Record<string, unknown> {
  return purposes
    ? {
        'bots.roster': {
          bots: bots.map((bot) => ({ id: bot.id, specialty: purposes[bot.id] ?? null }))
        }
      }
    : {}
}

/** A fixture's view of the bot RPCs it stubs: more methods to answer, and each call as it arrives. */
export type StubBotCalls = {
  groups?: BotGroup[]
  templates?: BotGroupSquadTemplate[]
  handlers?: Record<string, (params: unknown) => unknown>
  results?: Record<string, unknown>
  record?: (call: { method: string; params?: unknown }) => void
}

// The bot reads a mounted bot list makes, answered without a runtime: these bots, optional groups/templates.
// `purposes`, by bot id, is what each bot is for, as its SOUL.md says.
export function stubBots(
  bots: Bot[],
  purposes?: Record<string, string>,
  calls: StubBotCalls = {}
): void {
  publishBots(bots)
  const groups = calls.groups ?? []
  publishBotGroups(groups, 'local')
  const results: Record<string, unknown> = {
    ...rosterResult(bots, purposes),
    'bots.list': { bots },
    'bots.groups.list': { groups },
    'bots.groups.templates.list': { templates: calls.templates ?? [] },
    'bots.upNext.unseen': { unseen: {} },
    'bots.chatTree': { chats: [], workspaceChats: {} },
    ...calls.results
  }
  const runtime: unknown = window.api.runtime
  Reflect.set(window.api, 'runtime', {
    ...(typeof runtime === 'object' ? runtime : {}),
    call: async ({ method, params }: { method: string; params?: unknown }) => {
      calls.record?.({ method, params })
      if (calls.handlers && method in calls.handlers) {
        try {
          const result = await calls.handlers[method]!(params)
          return { ok: true, result }
        } catch (err) {
          return {
            ok: false,
            error: {
              code: 'runtime_error',
              message: err instanceof Error ? err.message : String(err)
            }
          }
        }
      }
      return method in results
        ? { ok: true, result: results[method] }
        : { ok: false, error: { code: 'runtime_error', message: method } }
    }
  })
}

/**
 * Paired servers' bot reads, answered without a runtime: each server lists its bots, and every
 * server is as new as this app. A server left out of `byServer` answers as unreachable. `souls`,
 * by bot id, is each server bot's SOUL.md as its own server reads it; `purposes` as in `stubBots`.
 */
export function stubServerBots(
  byServer: Record<string, Bot[]>,
  souls: Record<string, string> = {},
  purposes?: Record<string, string>
): void {
  const environments: unknown = window.api.runtimeEnvironments
  Reflect.set(window.api, 'runtimeEnvironments', {
    ...(typeof environments === 'object' ? environments : {}),
    call: async ({
      selector,
      method,
      params
    }: {
      selector: string
      method: string
      params?: { worktree?: string; relativePath?: string }
    }) => {
      const bots = byServer[selector]
      if (!bots) {
        return { ok: false, error: { code: 'runtime_unavailable', message: selector } }
      }
      const soulOf = bots.find(
        (bot) => souls[bot.id] && params?.worktree?.endsWith(bot.folderWorkspaceId)
      )
      if (method === 'files.read' && params?.relativePath === 'SOUL.md' && soulOf) {
        return { ok: true, result: { content: souls[soulOf.id], isBinary: false } }
      }
      const results: Record<string, unknown> = {
        ...rosterResult(bots, purposes),
        'status.get': createCompatibleRuntimeStatusResponse(selector).result,
        'bots.list': { bots },
        'bots.groups.list': { groups: [] },
        'bots.groups.templates.list': { templates: [] },
        'bots.upNext.unseen': { unseen: {} },
        'bots.chatTree': { chats: [], workspaceChats: {} }
      }
      return method in results
        ? { ok: true, result: results[method] }
        : { ok: false, error: { code: 'runtime_error', message: method } }
    }
  })
}
