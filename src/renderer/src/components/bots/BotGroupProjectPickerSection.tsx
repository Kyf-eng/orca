import React from 'react'
import { Bookmark, Check, Folder, FolderGit2, FolderOpen, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  normalizeBotGroupProjectWorkspaceKey,
  type BotGroupSquadTemplate
} from '../../../../shared/bots/bot-group'
import {
  parseWorkspaceKey,
  type WorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import type { BotGroupProjectCandidate } from './bot-group-project-targets'

export const UNBOUND_PROJECT_VALUE = '__none__'

export type NonGitPlainFolderChoice = 'init-git' | 'shared-serialized'

export function BotGroupProjectPicker({
  candidates,
  selectedKey,
  onSelectKey,
  onBrowseLocalFolder,
  browsingFolder,
  disabled,
  autoFocus
}: {
  candidates: readonly BotGroupProjectCandidate[]
  selectedKey: WorkspaceKey | null
  onSelectKey: (next: WorkspaceKey | null) => void
  onBrowseLocalFolder?: () => void
  browsingFolder?: boolean
  disabled?: boolean
  autoFocus?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const gitProjects = candidates.filter((item) => item.kind === 'git-repo')
  const folderProjects = candidates.filter(
    (item) =>
      item.kind === 'folder-repo' || item.kind === 'plain-folder' || item.kind === 'unresolved'
  )
  return (
    <div className="space-y-1">
      <Label htmlFor="bot-group-project-select">{t('bots.groups.project.label', 'Project')}</Label>
      <div className="flex items-center gap-1.5">
        <Select
          value={selectedKey ?? UNBOUND_PROJECT_VALUE}
          disabled={disabled || browsingFolder}
          onValueChange={(value) =>
            onSelectKey(
              value !== UNBOUND_PROJECT_VALUE && parseWorkspaceKey(value)
                ? normalizeBotGroupProjectWorkspaceKey(value)
                : null
            )
          }
        >
          <SelectTrigger
            id="bot-group-project-select"
            size="sm"
            autoFocus={autoFocus}
            className="min-w-0 flex-1"
            aria-label={t('bots.groups.project.label', 'Project')}
          >
            <SelectValue
              placeholder={t('bots.groups.project.none', 'No project (Standalone group)')}
            />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectItem value={UNBOUND_PROJECT_VALUE}>
              <span className="text-muted-foreground">
                {t('bots.groups.project.none', 'No project (Standalone group)')}
              </span>
            </SelectItem>
            {gitProjects.length > 0 ? (
              <>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>{t('bots.groups.project.gitProjects', 'Git projects')}</SelectLabel>
                  {gitProjects.map((project) => (
                    <SelectItem key={project.workspaceKey} value={project.workspaceKey}>
                      <FolderGit2 className="size-3.5 text-muted-foreground" />
                      <span className="truncate">{project.name}</span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              </>
            ) : null}
            {folderProjects.length > 0 ? (
              <>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>{t('bots.groups.project.folderWorkspaces', 'Folders')}</SelectLabel>
                  {folderProjects.map((project) => (
                    <SelectItem key={project.workspaceKey} value={project.workspaceKey}>
                      <Folder className="size-3.5 text-muted-foreground" />
                      <span className="truncate">{project.name}</span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              </>
            ) : null}
          </SelectContent>
        </Select>
        {onBrowseLocalFolder ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            disabled={disabled || browsingFolder}
            data-bot-group-browse-folder=""
            onClick={onBrowseLocalFolder}
          >
            {browsingFolder ? (
              <LoadingSpinner className="size-3.5" />
            ) : (
              <FolderOpen className="size-3.5" />
            )}
            {t('bots.groups.project.browseFolder', 'Browse…')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

export function BotGroupSquadTemplateBar({
  templates,
  activeTemplateId,
  canSaveDefault,
  savingTemplate,
  disabled,
  onApplyTemplate,
  onSaveDefaultTemplate,
  onDeleteTemplate
}: {
  templates: readonly BotGroupSquadTemplate[]
  activeTemplateId: string | null
  canSaveDefault: boolean
  savingTemplate: boolean
  disabled?: boolean
  onApplyTemplate: (template: BotGroupSquadTemplate) => void
  onSaveDefaultTemplate: () => void
  onDeleteTemplate: (templateId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeTemplate = templates.find((entry) => entry.id === activeTemplateId) ?? null
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {templates.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={disabled}
              data-bot-group-template-trigger=""
            >
              <Bookmark className="size-3" />
              <span className="max-w-36 truncate">
                {activeTemplate
                  ? activeTemplate.name
                  : t('bots.groups.templates.pick', 'Squad template')}
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuLabel>
              {t('bots.groups.templates.savedHeading', 'Saved squad templates')}
            </DropdownMenuLabel>
            {templates.map((template) => (
              <DropdownMenuItem key={template.id} onSelect={() => onApplyTemplate(template)}>
                <span className="flex w-full min-w-0 items-center justify-between gap-2">
                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                    {activeTemplateId === template.id ? (
                      <Check className="size-3.5 shrink-0" />
                    ) : (
                      <span className="size-3.5 shrink-0" />
                    )}
                    <span className="truncate">{template.name}</span>
                    {template.isDefault ? (
                      <Badge variant="accountRuntimeTag">
                        {t('bots.groups.templates.defaultBadge', 'Default')}
                      </Badge>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                    {template.members.length}
                  </span>
                </span>
              </DropdownMenuItem>
            ))}
            {activeTemplate ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => onDeleteTemplate(activeTemplate.id)}
                >
                  <Trash2 className="size-3.5" />
                  {t('bots.groups.templates.delete', 'Delete selected template')}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="xs"
        disabled={disabled || !canSaveDefault || savingTemplate}
        onClick={onSaveDefaultTemplate}
        data-save-default-squad=""
      >
        {savingTemplate ? <LoadingSpinner className="size-3" /> : <Bookmark className="size-3" />}
        {t('bots.groups.templates.saveDefault', 'Save as default template')}
      </Button>
    </div>
  )
}

export function BotGroupNonGitFolderPrompt({
  folderName,
  choice,
  onChoiceChange,
  gitInitError,
  initializingGit,
  disabled,
  onContinueWithoutGit
}: {
  folderName: string
  choice: NonGitPlainFolderChoice
  onChoiceChange: (next: NonGitPlainFolderChoice) => void
  gitInitError: string | null
  initializingGit: boolean
  disabled?: boolean
  onContinueWithoutGit: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-non-git-folder-prompt=""
      className="space-y-2 rounded-lg border border-border bg-muted/30 p-2.5"
    >
      <div className="space-y-0.5">
        <div className="text-xs font-medium text-foreground">
          {t('bots.groups.nonGit.title', '“{{name}}” is not a Git repository yet', {
            name: folderName
          })}
        </div>
        <p className="text-2xs text-muted-foreground">
          {t(
            'bots.groups.nonGit.description',
            'Initialize Git for isolated bot branches, or share this folder one turn at a time.'
          )}
        </p>
      </div>
      <RadioGroup
        aria-label={t('bots.groups.nonGit.modeLabel', 'Folder collaboration mode')}
        value={choice}
        onValueChange={(value) =>
          onChoiceChange(value === 'shared-serialized' ? 'shared-serialized' : 'init-git')
        }
      >
        <RadioGroupItem value="init-git" variant="card" disabled={disabled}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium">
              {t('bots.groups.nonGit.optionInitTitle', 'Initialize Git')}
            </span>
            <Badge variant="accountRuntimeTag">
              {t('bots.groups.nonGit.recommended', 'Recommended')}
            </Badge>
          </div>
          <p className="mt-0.5 text-2xs text-muted-foreground">
            {initializingGit
              ? t('bots.groups.nonGit.initializing', 'Initializing Git repository…')
              : t(
                  'bots.groups.nonGit.optionInitBody',
                  'Runs git init and creates an initial commit so bots can use isolated branches.'
                )}
          </p>
        </RadioGroupItem>
        <RadioGroupItem value="shared-serialized" variant="card" disabled={disabled}>
          <div className="text-xs font-medium">
            {t(
              'bots.groups.nonGit.optionSerializedTitle',
              'Continue without Git (Serialized shared folder)'
            )}
          </div>
          <p className="mt-0.5 text-2xs text-muted-foreground">
            {t(
              'bots.groups.nonGit.optionSerializedBody',
              'Turns run one at a time in the shared folder to prevent concurrent file edits.'
            )}
          </p>
        </RadioGroupItem>
      </RadioGroup>
      {gitInitError ? (
        <div
          role="alert"
          className="space-y-2 rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive"
        >
          <p>{gitInitError}</p>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            disabled={disabled}
            onClick={onContinueWithoutGit}
          >
            {t('bots.groups.nonGit.useSerializedInstead', 'Continue without Git instead')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
