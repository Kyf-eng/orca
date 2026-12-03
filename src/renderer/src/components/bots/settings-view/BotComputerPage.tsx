// Where the bot runs: its computer, the Orca account that computer runs as, its working folder, and its Bot home.
import { Laptop, Server, UserRound } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOrcaAccount, useBotHostOrcaAccountSettled } from '@/lib/bot-host-orca-account'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import { getLocalExecutionHostLabel } from '../../../../../shared/execution-host/execution-host'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { useBotHostLabel } from '../use-bot-host-label'
import { translateLocalExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import { SettingsInsetGroup, SettingsInsetRow } from './BotSettingsRows'
import { BotWorkingFolderComputerRows } from './BotWorkingFolderRow'

type Update = (updates: BotUpdateParams['updates']) => Promise<Bot | null>

/** This computer's label, as Settings › Bots names its group; the server's name for a paired one. */
export function useBotComputerName(bot: Pick<Bot, 'hostId'>): string {
  const t = useTranslate()
  return (
    useBotHostLabel(bot.hostId) ?? translateLocalExecutionHostLabel(getLocalExecutionHostLabel(), t)
  )
}

export function BotComputerPage({
  bot,
  folderPath,
  update
}: {
  bot: Bot
  folderPath: string | null
  update: Update
}): React.JSX.Element {
  const t = useTranslate()
  const host = useBotHostLabel(bot.hostId)
  const name = useBotComputerName(bot)
  const serverAccount = useBotHostOrcaAccount(bot.hostId)
  const serverAccountSettled = useBotHostOrcaAccountSettled(bot.hostId)
  const ownAccount = useAppStore((state) => state.orcaProfileAuthStatus)
  const offline = useBotHostOffline(bot.hostId)
  // Checking… until the sign-in is read; nothing when it can't be (offline, an older server).
  const accountLine = (): string | undefined => {
    if (!(host ? serverAccount : ownAccount)) {
      return offline || (host && serverAccountSettled)
        ? undefined
        : t('bots.settingsView.accountChecking', 'Checking…')
    }
    const email = host
      ? serverAccount?.state === 'signed-in'
        ? serverAccount.email
        : undefined
      : ownAccount?.cloud?.email
    return email ?? t('settings.bots.group.signedOut', 'Signed out of Orca')
  }
  return (
    <SettingsInsetGroup
      foot={
        host
          ? t(
              'bots.settingsView.computerOnHostFoot',
              'Its connectors, tools and files live on {{host}}. Settings for all of {{host}}’s bots are in Settings › Bots.',
              { host }
            )
          : t(
              'bots.settingsView.computerFoot',
              'Its connectors, tools and files live on this computer.'
            )
      }
    >
      <SettingsInsetRow
        icon={host ? <Server /> : <Laptop />}
        title={name}
        detail={
          host
            ? t(
                'bots.settingsView.pairedServer',
                'Paired server · runs this bot’s chats, tools and automations'
              )
            : t('bots.settingsView.thisComputerDetail', 'This computer')
        }
      />
      <SettingsInsetRow
        icon={<UserRound />}
        title={t('bots.settingsView.orcaAccount', 'Orca account')}
        detail={accountLine()}
      />
      <BotWorkingFolderComputerRows bot={bot} folderPath={folderPath} update={update} />
    </SettingsInsetGroup>
  )
}
