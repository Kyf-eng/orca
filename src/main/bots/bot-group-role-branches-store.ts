import {
  BotGroupRoleBranchRecordSchema,
  type BotGroupRoleBranchRecord
} from '../../shared/bots/bot-group'
import type SyncDatabase from '../sqlite/sync-database'

export function saveBotGroupRoleBranchRecord(
  db: SyncDatabase,
  record: BotGroupRoleBranchRecord
): BotGroupRoleBranchRecord {
  const validated = BotGroupRoleBranchRecordSchema.parse(record)
  db.prepare(
    `INSERT INTO bot_group_role_branches(group_id, thread_id, bot_id, updated_at, record)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(group_id, thread_id, bot_id) DO UPDATE SET
       updated_at = excluded.updated_at,
       record = excluded.record`
  ).run(
    validated.groupId,
    validated.threadId ?? '',
    validated.botId,
    validated.updatedAt,
    JSON.stringify(validated)
  )
  return validated
}

export function getBotGroupRoleBranchRecord(
  db: SyncDatabase,
  groupId: string,
  threadId: string | undefined,
  botId: string
): BotGroupRoleBranchRecord | null {
  const row = db
    .prepare(
      'SELECT record FROM bot_group_role_branches WHERE group_id = ? AND thread_id = ? AND bot_id = ?'
    )
    .get(groupId, threadId ?? '', botId)
  if (!row) {
    return null
  }
  const parsed = BotGroupRoleBranchRecordSchema.safeParse(JSON.parse(String(row.record)))
  return parsed.success ? parsed.data : null
}

export function listBotGroupRoleBranchRecords(
  db: SyncDatabase,
  groupId: string,
  threadId?: string
): BotGroupRoleBranchRecord[] {
  const rows = db
    .prepare(
      'SELECT record FROM bot_group_role_branches WHERE group_id = ? AND thread_id = ? ORDER BY updated_at DESC, rowid ASC'
    )
    .all(groupId, threadId ?? '')
  return rows.flatMap((row) => {
    const parsed = BotGroupRoleBranchRecordSchema.safeParse(JSON.parse(String(row.record)))
    return parsed.success ? [parsed.data] : []
  })
}

export function deleteBotGroupRoleBranchRecord(
  db: SyncDatabase,
  groupId: string,
  threadId: string | undefined,
  botId: string
): void {
  db.prepare(
    'DELETE FROM bot_group_role_branches WHERE group_id = ? AND thread_id = ? AND bot_id = ?'
  ).run(groupId, threadId ?? '', botId)
}

export function deleteBotGroupRoleBranchRecordsForGroup(db: SyncDatabase, groupId: string): void {
  db.prepare('DELETE FROM bot_group_role_branches WHERE group_id = ?').run(groupId)
}
