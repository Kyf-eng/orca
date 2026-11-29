import { randomUUID } from 'node:crypto'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import {
  BotGroupSquadTemplateSchema,
  type BotGroupSquadTemplate,
  type BotGroupSquadTemplateSaveInput
} from '../../shared/bots/bot-group'
import type Database from '../sqlite/sync-database'

export function listBotGroupSquadTemplates(db: Database): BotGroupSquadTemplate[] {
  return db
    .prepare(
      'SELECT record FROM bot_group_templates ORDER BY is_default DESC, updated_at DESC, id ASC'
    )
    .all()
    .flatMap((row) => {
      const parsed = BotGroupSquadTemplateSchema.safeParse(JSON.parse(String(row.record)))
      return parsed.success ? [parsed.data] : []
    })
}

export function saveBotGroupSquadTemplate(
  db: Database,
  transaction: (work: () => void) => void,
  input: BotGroupSquadTemplateSaveInput
): { template: BotGroupSquadTemplate; templates: BotGroupSquadTemplate[] } {
  const memberBotIds = input.members.map((member) => member.botId)
  if (new Set(memberBotIds).size !== memberBotIds.length) {
    throw new BotFailureError('groupBotTwice')
  }
  if (input.replyMode.kind === 'bot' && !memberBotIds.includes(input.replyMode.botId)) {
    throw new BotFailureError('groupReplierGone')
  }

  const existingRow = input.id
    ? db.prepare('SELECT record FROM bot_group_templates WHERE id = ?').get(input.id)
    : undefined
  const existing = existingRow
    ? BotGroupSquadTemplateSchema.safeParse(JSON.parse(String(existingRow.record))).data
    : undefined

  const id = input.id ?? randomUUID()
  const isDefault = input.isDefault ?? existing?.isDefault ?? false
  const updatedAt = Date.now()
  const template = BotGroupSquadTemplateSchema.parse({
    id,
    name: input.name,
    members: input.members,
    replyMode: input.replyMode,
    isDefault,
    updatedAt
  })

  transaction(() => {
    if (template.isDefault) {
      db.prepare(
        "UPDATE bot_group_templates SET is_default = 0, record = json_set(record, '$.isDefault', json('false')) WHERE id != ?"
      ).run(template.id)
    }
    db.prepare(
      `INSERT INTO bot_group_templates(id, is_default, updated_at, record)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         is_default = excluded.is_default,
         updated_at = excluded.updated_at,
         record = excluded.record`
    ).run(template.id, template.isDefault ? 1 : 0, template.updatedAt, JSON.stringify(template))
  })

  return { template, templates: listBotGroupSquadTemplates(db) }
}

export function deleteBotGroupSquadTemplate(
  db: Database,
  templateId: string
): { deleted: true; templates: BotGroupSquadTemplate[] } {
  db.prepare('DELETE FROM bot_group_templates WHERE id = ?').run(templateId)
  return { deleted: true, templates: listBotGroupSquadTemplates(db) }
}
