import type { z } from 'zod'
import {
  botGroupRoom,
  type BotGroup,
  type BotGroupMessage,
  type BotGroupRenameThread
} from '../../shared/bots/bot-group'
import { BOT_GROUP_THREAD_TITLE_MAX_LENGTH } from '../../shared/bots/bot-group-schema'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { botGroupMessageSummary } from './bot-group-attachments'
import type { BotGroupRuntime } from './bot-group-runtime'

/** A thread is named by its first post, cut to one line, unless its owner named it first. */
export function titleBotGroupThreadFromFirstPost(
  groups: BotGroupRuntime,
  threadId: string,
  message: BotGroupMessage
): void {
  const group = groups.store.get(message.groupId)
  if (group.threads?.find((thread) => thread.id === threadId)?.title) {
    return
  }
  const title = botGroupMessageSummary(message).slice(0, BOT_GROUP_THREAD_TITLE_MAX_LENGTH)
  const titled = {
    ...group,
    threads: group.threads?.map((thread) =>
      thread.id === threadId ? { ...thread, title } : thread
    )
  }
  groups.store.put(titled)
  groups.named(titled)
}

/** A thread's own name, which its first post then keeps. Like that name, it is no roster change,
 *  so the revision stays and posts composed before it still send. */
export function renameBotGroupThread(
  groups: BotGroupRuntime,
  input: z.infer<typeof BotGroupRenameThread>
): Promise<BotGroup> {
  return runKeyedSerializedOperation(groups.queues, input.groupId, async () => {
    const previous = groups.store.get(input.groupId)
    // Refuses a thread that is no longer in the group.
    botGroupRoom(previous, input.threadId)
    const group: BotGroup = {
      ...previous,
      threads: previous.threads?.map((thread) =>
        thread.id === input.threadId ? { ...thread, title: input.title } : thread
      )
    }
    groups.store.put(group)
    groups.changed(input.groupId)
    return group
  })
}
