// Worker-only SQLite store for bot group squad templates and session rotation handoff cards.
// Runtime-imported ONLY by `db-worker/bots-db-worker-entry.ts`; main-process callers use `bot-group-meta-ops.ts`.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  BotGroupHandoffCardSchema,
  type BotGroupHandoffCard,
  type BotGroupRoleBranchRecord,
  type BotGroupSquadTemplate,
  type BotGroupSquadTemplateSaveInput
} from '../../shared/bots/bot-group'
import { hardenSqliteDatabaseFiles } from '../sqlite/harden-database-files'
import SyncDatabase from '../sqlite/sync-database'
import {
  deleteBotGroupRoleBranchRecord,
  deleteBotGroupRoleBranchRecordsForGroup,
  getBotGroupRoleBranchRecord,
  listBotGroupRoleBranchRecords,
  saveBotGroupRoleBranchRecord
} from './bot-group-role-branches-store'
import {
  deleteBotGroupSquadTemplate,
  listBotGroupSquadTemplates,
  saveBotGroupSquadTemplate
} from './bot-group-templates-store'

const BOT_GROUP_META_SCHEMA = `
  CREATE TABLE IF NOT EXISTS bot_group_templates (
    id TEXT PRIMARY KEY,
    is_default INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    record TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS bot_group_handoff_cards (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL,
    thread_id TEXT NOT NULL DEFAULT '',
    phase INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    record TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS bot_group_handoff_cards_room
    ON bot_group_handoff_cards(group_id, thread_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS bot_group_role_branches (
    group_id TEXT NOT NULL,
    thread_id TEXT NOT NULL DEFAULT '',
    bot_id TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    record TEXT NOT NULL,
    PRIMARY KEY (group_id, thread_id, bot_id)
  );
`

export class BotGroupMetaStore {
  private constructor(private readonly db: SyncDatabase) {}

  dispose(): void {
    this.db.close()
  }

  static open(path: string): BotGroupMetaStore {
    const sqlitePath = path.startsWith(':memory:') ? ':memory:' : path
    if (sqlitePath !== ':memory:') {
      mkdirSync(dirname(sqlitePath), { recursive: true })
    }
    const db = new SyncDatabase(sqlitePath)
    db.pragma('journal_mode = WAL')
    db.pragma('busy_timeout = 5000')
    db.exec(BOT_GROUP_META_SCHEMA)
    if (sqlitePath !== ':memory:') {
      hardenSqliteDatabaseFiles(sqlitePath)
    }
    return new BotGroupMetaStore(db)
  }

  private readonly inTransaction = <T>(work: () => T): T => {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = work()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  listTemplates(): BotGroupSquadTemplate[] {
    return listBotGroupSquadTemplates(this.db)
  }

  saveTemplate(input: BotGroupSquadTemplateSaveInput): {
    template: BotGroupSquadTemplate
    templates: BotGroupSquadTemplate[]
  } {
    return saveBotGroupSquadTemplate(this.db, this.inTransaction, input)
  }

  deleteTemplate(templateId: string): { deleted: true; templates: BotGroupSquadTemplate[] } {
    return deleteBotGroupSquadTemplate(this.db, templateId)
  }

  saveHandoffCard(card: BotGroupHandoffCard): BotGroupHandoffCard {
    const validated = BotGroupHandoffCardSchema.parse(card)
    this.db
      .prepare(
        `INSERT INTO bot_group_handoff_cards(id, group_id, thread_id, phase, created_at, record)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           group_id = excluded.group_id,
           thread_id = excluded.thread_id,
           phase = excluded.phase,
           created_at = excluded.created_at,
           record = excluded.record`
      )
      .run(
        validated.id,
        validated.groupId,
        validated.threadId ?? '',
        validated.phase,
        validated.createdAt,
        JSON.stringify(validated)
      )
    return validated
  }

  getHandoffCard(cardId: string): BotGroupHandoffCard | null {
    const row = this.db
      .prepare('SELECT record FROM bot_group_handoff_cards WHERE id = ?')
      .get(cardId)
    if (!row) {
      return null
    }
    const parsed = BotGroupHandoffCardSchema.safeParse(JSON.parse(String(row.record)))
    return parsed.success ? parsed.data : null
  }

  listHandoffCards(groupId: string, threadId?: string): BotGroupHandoffCard[] {
    const rows = this.db
      .prepare(
        'SELECT record FROM bot_group_handoff_cards WHERE group_id = ? AND thread_id = ? ORDER BY created_at DESC, rowid DESC'
      )
      .all(groupId, threadId ?? '')
    return rows.flatMap((row) => {
      const parsed = BotGroupHandoffCardSchema.safeParse(JSON.parse(String(row.record)))
      return parsed.success ? [parsed.data] : []
    })
  }

  latestHandoffCard(
    groupId: string,
    threadId: string | undefined,
    botId?: string
  ): BotGroupHandoffCard | null {
    const cards = this.listHandoffCards(groupId, threadId)
    if (!botId) {
      return cards[0] ?? null
    }
    return cards.find((card) => card.botId === botId || card.mode === 'phase') ?? null
  }

  deleteGroupHandoffCards(groupId: string): void {
    this.db.prepare('DELETE FROM bot_group_handoff_cards WHERE group_id = ?').run(groupId)
  }

  saveRoleBranchRecord(record: BotGroupRoleBranchRecord): BotGroupRoleBranchRecord {
    return saveBotGroupRoleBranchRecord(this.db, record)
  }

  getRoleBranchRecord(
    groupId: string,
    threadId: string | undefined,
    botId: string
  ): BotGroupRoleBranchRecord | null {
    return getBotGroupRoleBranchRecord(this.db, groupId, threadId, botId)
  }

  listRoleBranchRecords(groupId: string, threadId?: string): BotGroupRoleBranchRecord[] {
    return listBotGroupRoleBranchRecords(this.db, groupId, threadId)
  }

  deleteRoleBranchRecord(groupId: string, threadId: string | undefined, botId: string): void {
    deleteBotGroupRoleBranchRecord(this.db, groupId, threadId, botId)
  }

  deleteGroupRoleBranchRecords(groupId: string): void {
    deleteBotGroupRoleBranchRecordsForGroup(this.db, groupId)
  }

  shrinkMemory(): void {
    if (!this.db.isTransaction) {
      try {
        this.db.pragma('shrink_memory')
      } catch {
        // Best-effort release of idle SQLite page cache.
      }
    }
  }
}
