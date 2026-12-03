import { botRefKey } from '@/lib/bot-hosts'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { Bot } from '../../../../shared/bot-types'
import type { WorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { BOT_GROUP_NAME_MAX_LENGTH } from '../../../../shared/bots/bot-group-pick'
import { BotGroupMemberHostGroup, BotGroupMemberRow } from './BotGroupMemberRow'
import { BotNameSuggestion, takeSuggestionOnTab } from './BotNameSuggestion'
import { BotPickFilter, BotPickRows } from './BotPickList'
import { BotGroupFaceCluster } from './BotGroupFaceCluster'
import {
  BotGroupNonGitFolderPrompt,
  BotGroupProjectPicker,
  BotGroupSquadTemplateBar
} from './BotGroupProjectPickerSection'
import { BotGroupMergePolicySection } from './BotGroupMergePolicySection'
import { suggestGroupName } from './bot-group-members-dialog-save'
import { useBotGroupMembersDialogForm } from './use-bot-group-members-dialog-form'
import { useBotGroupDelete } from './use-bot-group-delete'

export { suggestGroupName }

export function BotGroupMembersDialog({
  group,
  initialProjectWorkspaceKey,
  focusProjectPicker = false,
  onClose
}: {
  group?: BotGroup
  initialProjectWorkspaceKey?: WorkspaceKey
  focusProjectPicker?: boolean
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const deleteGroup = useBotGroupDelete()
  const form = useBotGroupMembersDialogForm({ group, initialProjectWorkspaceKey, onClose })

  const renderMember = (bot: Bot, hostLabel?: string) => {
    const key = botRefKey(bot)
    const unavailable = form.elsewhere(bot)
    return (
      <BotGroupMemberRow
        key={key}
        bot={bot}
        purpose={form.purposes.get(key) ?? null}
        on={!unavailable && form.effectiveSelected.includes(key)}
        pop={!unavailable && form.popped === key}
        role={form.effectiveRoles[bot.id] ?? null}
        disabled={form.saving || unavailable}
        describedBy={unavailable ? 'bot-group-same-computer' : undefined}
        showHost={group !== undefined && form.manyHosts}
        hostLabel={hostLabel}
        compact={!group}
        onToggle={() => form.toggle(bot)}
        onRoleChange={(nextRole) => form.setMemberRole(bot.id, nextRole)}
      />
    )
  }

  const actions = (
    <>
      <Button variant="ghost" size="sm" onClick={onClose} disabled={form.saving}>
        {t('bots.groups.cancel', 'Cancel')}
      </Button>
      <Button
        size="sm"
        data-bot-group-submit=""
        onClick={() => void form.save()}
        disabled={form.saving || form.missing !== null || form.unchanged}
      >
        {form.saving
          ? t('bots.groups.saving', 'Saving…')
          : group
            ? t('bots.groups.save', 'Save')
            : t('bots.groups.create', 'Create')}
      </Button>
    </>
  )
  return (
    <Dialog open onOpenChange={(open) => !open && !form.saving && onClose()}>
      <DialogContent
        scrollable
        density={group ? 'default' : 'compact'}
        className={
          group
            ? 'sm:max-w-md'
            : 'w-[calc(100%-2rem)] max-w-md grid-rows-[auto_auto_auto_minmax(3.5rem,1fr)] sm:max-w-md'
        }
        {...(!group && { 'aria-describedby': undefined })}
      >
        <DialogHeader className={group ? undefined : 'shrink-0 text-left'}>
          <DialogTitle size={group ? 'default' : 'compact'} className={group ? undefined : 'mr-6'}>
            {group
              ? t('bots.groups.manageMembers', 'Manage members')
              : t('bots.groups.newGroup', 'New group')}
          </DialogTitle>
          {group ? (
            <DialogDescription>
              {t('bots.groups.dialogDescription', 'Bots in a group share one room.')}
            </DialogDescription>
          ) : null}
        </DialogHeader>
        {group ? (
          <div className="flex h-28 items-center justify-center">
            <BotGroupFaceCluster members={form.picked} />
          </div>
        ) : null}
        <div className={group ? 'space-y-3' : 'shrink-0 space-y-2.5'}>
          <div>
            <div className={group ? undefined : 'flex items-center gap-2'}>
              {!group ? (
                <div className="grid size-9.5 shrink-0 place-items-center rounded-md border border-input bg-input/30">
                  <BotGroupFaceCluster members={form.picked} compact />
                </div>
              ) : null}
              <Label htmlFor="bot-group-name" className="sr-only">
                {t('bots.groups.name', 'Name')}
              </Label>
              <Input
                id="bot-group-name"
                variant={group ? 'heading' : 'name'}
                autoFocus={!group && !focusProjectPicker}
                autoComplete="off"
                spellCheck={false}
                value={form.effectiveName}
                maxLength={BOT_GROUP_NAME_MAX_LENGTH}
                placeholder={t('bots.groups.namePlaceholder', 'Name your group')}
                onChange={(event) => form.setName(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    !takeSuggestionOnTab(event, form.suggestion, form.setName) &&
                    event.key === 'Enter'
                  ) {
                    void form.save()
                  }
                }}
              />
            </div>
            <BotNameSuggestion
              suggestion={form.suggestion}
              onTake={form.setName}
              compact={!group}
            />
          </div>
          <BotGroupProjectPicker
            candidates={form.projectCandidates}
            selectedKey={form.selectedProjectKey}
            onSelectKey={form.selectProjectKey}
            onBrowseLocalFolder={
              form.canBrowseLocalFolder ? () => void form.browseLocalFolder() : undefined
            }
            browsingFolder={form.browsingFolder}
            disabled={form.saving}
            autoFocus={focusProjectPicker}
          />
          {form.needsNonGitPrompt && form.selectedProject ? (
            <BotGroupNonGitFolderPrompt
              folderName={form.selectedProject.name}
              choice={form.nonGitChoice}
              onChoiceChange={form.setNonGitChoice}
              gitInitError={form.gitInitError}
              initializingGit={form.initializingGit}
              disabled={form.saving}
              onContinueWithoutGit={() => {
                form.setNonGitChoice('shared-serialized')
                void form.save('shared-serialized')
              }}
            />
          ) : null}
          {form.usesRoleWorktrees ? (
            <BotGroupMergePolicySection
              mergePolicy={form.mergePolicy}
              onMergePolicyChange={form.setMergePolicy}
              verifyCommand={form.verifyCommand}
              onVerifyCommandChange={form.setVerifyCommand}
              hasReviewer={form.hasReviewer}
              disabled={form.saving}
            />
          ) : null}
        </div>
        <div className={group ? undefined : 'contents'}>
          <div className={group ? 'space-y-1.5' : '-mb-2 grid gap-1.5'}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Label id="bot-group-members">{t('bots.groups.members', 'Members')}</Label>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {form.effectiveSelected.length > 0
                    ? t('bots.groups.picked', '{{count}} picked', {
                        count: form.effectiveSelected.length
                      })
                    : null}
                </span>
              </div>
              <BotGroupSquadTemplateBar
                templates={form.squadTemplates.templates}
                activeTemplateId={form.effectiveTemplateId}
                canSaveDefault={form.localPicked.length > 0}
                savingTemplate={form.squadTemplates.savingTemplate}
                disabled={form.saving}
                onApplyTemplate={form.applyTemplate}
                onSaveDefaultTemplate={() => void form.handleSaveDefaultTemplate()}
                onDeleteTemplate={form.handleDeleteTemplate}
              />
            </div>
            {form.showFilter ? (
              <BotPickFilter
                value={form.query}
                onChange={form.setQuery}
                onFocus={group ? undefined : form.markFilterUsed}
                compact={!group}
              />
            ) : null}
          </div>
          <BotPickRows role="group" labelledBy="bot-group-members" compact={!group}>
            {!group && form.showFilter ? (
              <p
                role="status"
                aria-atomic="true"
                className={form.noMatches ? 'px-2 py-1.5 text-xs text-muted-foreground' : 'sr-only'}
              >
                {form.noMatches ? t('bots.search.noMatches', 'No matches') : null}
              </p>
            ) : null}
            {form.shownByHost
              ? [...form.shownByHost].map(([hostId, bots]) => (
                  <BotGroupMemberHostGroup
                    key={hostId}
                    hostId={hostId}
                    showLabel={form.manyHosts}
                    renderMembers={(hostLabel) => bots.map((bot) => renderMember(bot, hostLabel))}
                  />
                ))
              : form.shownBots.map((bot) => renderMember(bot))}
          </BotPickRows>
          {form.someElsewhere ? (
            <p id="bot-group-same-computer" className="mt-2 text-xs text-muted-foreground">
              {form.canMix
                ? t(
                    'bots.groups.pairedComputersOnly',
                    'Groups can add bots only from paired computers.'
                  )
                : t('bots.groups.sameComputer', 'Bots in a group must be on the same computer.')}
            </p>
          ) : null}
        </div>
        {form.removedDefault ? (
          <p className="text-xs text-muted-foreground">
            {t(
              'bots.groups.removingDefault',
              'Removing {{name}} changes Replies to Only when mentioned.',
              { name: form.defaultName }
            )}
          </p>
        ) : null}
        {form.error ? (
          <p role="alert" className="text-sm text-destructive">
            {form.error}
          </p>
        ) : null}
        <DialogFooter
          className={
            group ? 'items-center' : 'shrink-0 flex-row flex-wrap items-center justify-end'
          }
        >
          {group ? (
            <Button
              variant="ghost-destructive"
              size="sm"
              className="mr-auto"
              disabled={form.saving}
              onClick={() =>
                void deleteGroup(group).then((deleted) => {
                  if (deleted) {
                    onClose()
                  }
                })
              }
            >
              {t('bots.groups.deleteGroup', 'Delete group')}
            </Button>
          ) : null}
          {form.missing ? (
            <span className="mr-auto text-xs text-muted-foreground">{form.missing}</span>
          ) : null}
          {group ? (
            actions
          ) : (
            <div className="ml-auto flex max-w-full items-center gap-2">{actions}</div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
