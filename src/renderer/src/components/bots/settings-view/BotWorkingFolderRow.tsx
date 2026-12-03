import { useContext, useState } from 'react'
import { Copy, Folder, FolderOpen, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { useBotNotificationToggles } from '../../settings/bots/use-bot-notification-toggles'
import { botFolderDisplay } from '../bot-presentation'
import { SettingsControlsOffContext, SettingsInsetGroup, SettingsInsetRow } from './BotSettingsRows'

type Update = (updates: BotUpdateParams['updates']) => Promise<Bot | null>

function folderBaseName(folderPath: string): string {
  const normalized = folderPath.replace(/[\\/]+$/, '')
  const segments = normalized.split(/[\\/]/)
  return segments.at(-1) || folderPath
}

async function pickLocalWorkingFolder(update: Update): Promise<void> {
  const picked = await window.api?.repos?.pickFolder?.()
  if (!picked) {
    return
  }
  const saved = await update({ workingDirectory: picked })
  if (saved) {
    await useAppStore
      .getState()
      .fetchRepos?.({ runtimeEnvironmentId: null })
      .catch(() => {})
  }
}

export function BotWorkingFolderRootRow({
  bot,
  update
}: {
  bot: Bot
  update: Update
}): React.JSX.Element {
  const t = useTranslate()
  const controlsOff = useContext(SettingsControlsOffContext)
  const [busy, setBusy] = useState(false)
  const canPick = bot.hostId === LOCAL_EXECUTION_HOST_ID && Boolean(window.api?.repos?.pickFolder)
  const customDir = bot.workingDirectory ?? null

  const handleChoose = async (): Promise<void> => {
    if (busy || !canPick) {
      return
    }
    setBusy(true)
    try {
      await pickLocalWorkingFolder(update)
    } finally {
      setBusy(false)
    }
  }

  const handleReset = async (): Promise<void> => {
    if (busy) {
      return
    }
    setBusy(true)
    try {
      await update({ workingDirectory: null })
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsInsetRow
      icon={<FolderOpen />}
      title={t('bots.settingsView.workingFolder', 'Working folder')}
      detail={
        customDir
          ? customDir
          : t('bots.settingsView.workingFolderDefault', 'Bot home ({{path}})', {
              path: botFolderDisplay(bot.folder)
            })
      }
      end={
        canPick ? (
          <div className="flex shrink-0 items-center gap-1">
            {customDir ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={controlsOff || busy}
                data-bot-working-folder-reset=""
                aria-label={t('bots.settingsView.resetWorkingFolder', 'Reset working folder')}
                onClick={() => void handleReset()}
              >
                <RotateCcw className="size-3" />
                {t('bots.settingsView.resetFolder', 'Reset')}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={controlsOff || busy}
              data-bot-working-folder-pick=""
              onClick={() => void handleChoose()}
            >
              {customDir
                ? t('bots.settingsView.changeFolder', 'Change…')
                : t('bots.settingsView.chooseFolder', 'Choose…')}
            </Button>
          </div>
        ) : customDir ? (
          <span className="max-w-32 truncate text-xs text-muted-foreground">
            {folderBaseName(customDir)}
          </span>
        ) : null
      }
    />
  )
}

export function BotWorkingFolderComputerRows({
  bot,
  folderPath,
  update
}: {
  bot: Bot
  folderPath: string | null
  update: Update
}): React.JSX.Element {
  const t = useTranslate()
  const controlsOff = useContext(SettingsControlsOffContext)
  const [busy, setBusy] = useState(false)
  const canPick = bot.hostId === LOCAL_EXECUTION_HOST_ID && Boolean(window.api?.repos?.pickFolder)
  const customDir = bot.workingDirectory ?? null

  const copyPath = (target: string | null): void => {
    if (target) {
      void window.api.ui.writeClipboardText(target)
      toast.success(t('bots.settingsView.pathCopied', 'Path copied'))
    }
  }

  const handleChoose = async (): Promise<void> => {
    if (busy || !canPick) {
      return
    }
    setBusy(true)
    try {
      await pickLocalWorkingFolder(update)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <SettingsInsetRow
        icon={<FolderOpen />}
        title={t('bots.settingsView.workingFolder', 'Working folder')}
        detail={customDir ?? t('bots.settingsView.workingFolderSameAsHome', 'Bot home (default)')}
        end={
          <div className="flex shrink-0 items-center gap-1">
            {customDir ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('bots.settingsView.copyPath', 'Copy path')}
                  onClick={() => copyPath(customDir)}
                >
                  <Copy />
                </Button>
                {canPick ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={controlsOff || busy}
                    onClick={() => {
                      setBusy(true)
                      void update({ workingDirectory: null }).finally(() => setBusy(false))
                    }}
                  >
                    <RotateCcw className="size-3" />
                    {t('bots.settingsView.resetFolder', 'Reset')}
                  </Button>
                ) : null}
              </>
            ) : null}
            {canPick ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={controlsOff || busy}
                onClick={() => void handleChoose()}
              >
                {customDir
                  ? t('bots.settingsView.changeFolder', 'Change…')
                  : t('bots.settingsView.chooseFolder', 'Choose…')}
              </Button>
            ) : null}
          </div>
        }
      />
      <SettingsInsetRow
        icon={<Folder />}
        title={t('bots.settingsView.folder', 'Folder')}
        detail={botFolderDisplay(bot.folder)}
        end={
          folderPath ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('bots.settingsView.copyPath', 'Copy path')}
              onClick={() => copyPath(folderPath)}
            >
              <Copy />
            </Button>
          ) : undefined
        }
      />
    </>
  )
}

export function BotNotificationsSettingsGroup({
  bot,
  update
}: {
  bot: Bot
  update: Update
}): React.JSX.Element {
  const t = useTranslate()
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  const notificationsMuted = useAppStore(
    (s) => s.notificationsMutedByWorktree?.[workspaceId] === true
  )
  const toggleWorktreeNotificationsMuted = useAppStore((s) => s.toggleWorktreeNotificationsMuted)
  const muteLabel = t('settings.bots.muteNotifications', 'Mute notifications')
  return (
    <SettingsInsetGroup title={t('settings.bots.notifications', 'Notifications')}>
      <SettingsInsetRow
        title={muteLabel}
        detail={t(
          'settings.bots.muteNotificationsDescription',
          'Stop sending system notifications. Unread indicators still appear.'
        )}
        wrapDetail
        end={
          <Switch
            size="compact"
            className="after:absolute after:-inset-2"
            checked={notificationsMuted}
            aria-label={muteLabel}
            onCheckedChange={() => toggleWorktreeNotificationsMuted(workspaceId)}
          />
        }
      />
      {useBotNotificationToggles(bot).map((toggle) => (
        <SettingsInsetRow
          key={toggle.key}
          title={toggle.label}
          end={
            <Switch
              size="compact"
              className="after:absolute after:-inset-2"
              checked={bot.notifications[toggle.key]}
              aria-label={toggle.label}
              onCheckedChange={() =>
                void update({
                  notifications: {
                    ...bot.notifications,
                    [toggle.key]: !bot.notifications[toggle.key]
                  }
                })
              }
            />
          }
        />
      ))}
    </SettingsInsetGroup>
  )
}
