import { join } from 'node:path'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import type { BotGroupMetaStore } from './bot-group-meta-store'
import type { BotsDbWorkerClient } from './db-worker/bots-db-worker-client'

export const BOT_GROUP_META_OPS = [
  'listTemplates',
  'saveTemplate',
  'deleteTemplate',
  'saveHandoffCard',
  'getHandoffCard',
  'listHandoffCards',
  'latestHandoffCard',
  'deleteGroupHandoffCards',
  'saveRoleBranchRecord',
  'getRoleBranchRecord',
  'listRoleBranchRecords',
  'deleteRoleBranchRecord',
  'deleteGroupRoleBranchRecords'
] as const satisfies readonly (keyof BotGroupMetaStore)[]

export type BotGroupMetaOp = (typeof BOT_GROUP_META_OPS)[number]

export type BotGroupMetaRemote = {
  [K in BotGroupMetaOp]: BotGroupMetaStore[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : never
}

export function botGroupMetaStoreFile(userDataPath: string): string {
  return join(userDataPath, 'bot-groups.sqlite')
}

export function isBotGroupMetaOp(op: string): op is BotGroupMetaOp {
  return BOT_GROUP_META_OPS.some((entry) => entry === op)
}

export function callBotGroupMetaOp(
  store: BotGroupMetaStore,
  op: BotGroupMetaOp,
  args: readonly unknown[]
): unknown {
  const method: (...args: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the args crossed the worker boundary from a BotGroupMetaRemote call of this same op.
  return method.apply(store, args as never[])
}

export function createRuntimeBotGroupMetaAccessor(
  db: Pick<BotsDbWorkerClient, 'groupMeta'>
): () => BotGroupMetaRemote {
  const stores = new Map<string, BotGroupMetaRemote>()
  return () => {
    const path = botGroupMetaStoreFile(getProfileUserDataPath())
    let store = stores.get(path)
    if (!store) {
      store = db.groupMeta(path)
      stores.set(path, store)
    }
    return store
  }
}
