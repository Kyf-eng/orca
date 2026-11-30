import { randomUUID } from 'node:crypto'
import { inProcessWorker } from '../worker-threads/in-process-worker.test-fixture'
import type { BotGroupMetaRemote } from './bot-group-meta-ops'
import { BotsDbWorkerClient } from './db-worker/bots-db-worker-client'
import { closeBotsDbStores, handleBotsDbRequest } from './db-worker/bots-db-worker-entry'

export function workerBotGroupMeta(path = `:memory:${randomUUID()}`): {
  store: BotGroupMetaRemote
  dispose: () => void
} {
  const client = new BotsDbWorkerClient(inProcessWorker(handleBotsDbRequest).factory)
  return {
    store: client.groupMeta(path),
    dispose: () => {
      client.dispose()
      closeBotsDbStores()
    }
  }
}
