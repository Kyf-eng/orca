import { useId } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { getTranslatedExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroupRoleKind } from '../../../../shared/bots/bot-group'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { BotAvatar } from './BotAvatar'
import { BotPickRow } from './BotPickList'
import { useBotHostLabel } from './use-bot-host-label'

const NO_ROLE_VALUE = '__none__'

function isRoleKind(value: string): value is BotGroupRoleKind {
  return value === 'coordinator' || value === 'coder' || value === 'reviewer'
}

function MemberRoleSelect({
  botName,
  role,
  disabled,
  onChange
}: {
  botName: string
  role: BotGroupRoleKind | null
  disabled: boolean
  onChange: (next: BotGroupRoleKind | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Select
      value={role ?? NO_ROLE_VALUE}
      disabled={disabled}
      onValueChange={(value) => onChange(isRoleKind(value) ? value : null)}
    >
      <SelectTrigger
        size="xs"
        density="compact"
        data-bot-group-role-select=""
        className="w-28 shrink-0"
        aria-label={t('bots.groups.roles.selectAria', 'Role for {{name}}', { name: botName })}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="end">
        <SelectItem value={NO_ROLE_VALUE}>
          <span className="text-muted-foreground">{t('bots.groups.roles.none', 'No role')}</span>
        </SelectItem>
        <SelectItem value="coordinator">
          {t('bots.groups.roles.coordinator', 'Coordinator')}
        </SelectItem>
        <SelectItem value="coder">{t('bots.groups.roles.coder', 'Coder')}</SelectItem>
        <SelectItem value="reviewer">{t('bots.groups.roles.reviewer', 'Reviewer')}</SelectItem>
      </SelectContent>
    </Select>
  )
}

export function BotGroupMemberRow({
  bot,
  purpose,
  on,
  pop,
  role,
  disabled,
  showHost,
  hostLabel,
  compact,
  describedBy,
  onToggle,
  onRoleChange
}: {
  bot: Bot
  purpose: string | null
  on: boolean
  pop: boolean
  role?: BotGroupRoleKind | null
  disabled: boolean
  /** Bots span more than one computer: say which one this is. */
  showHost: boolean
  hostLabel?: string
  compact: boolean
  /** Why it can't be picked. */
  describedBy?: string
  onToggle: () => void
  onRoleChange?: (next: BotGroupRoleKind | null) => void
}): React.JSX.Element {
  const showRoleSelect = on && Boolean(onRoleChange) && bot.hostId === LOCAL_EXECUTION_HOST_ID
  const row = (
    <BotPickRow
      role="checkbox"
      aria-checked={on}
      aria-label={hostLabel ? [bot.name, purpose, hostLabel].filter(Boolean).join(' ') : undefined}
      disabled={disabled}
      aria-describedby={describedBy}
      // A pointer pick leaves focus in the name field, so its Tab suggestion still works.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onToggle}
      picture={
        <BotAvatar
          bot={bot}
          className={compact ? 'size-6 rounded-md text-xs' : 'size-7 rounded-lg text-sm'}
        />
      }
      name={bot.name}
      detail={purpose}
      on={on}
      pop={pop}
      indicator={compact ? 'checkbox' : 'badge'}
      trailing={showHost && !showRoleSelect ? <MemberHost hostId={bot.hostId} /> : null}
    />
  )
  if (!showRoleSelect || !onRoleChange) {
    return row
  }
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <div className="min-w-0 flex-1">{row}</div>
      <MemberRoleSelect
        botName={bot.name}
        role={role ?? null}
        disabled={disabled}
        onChange={onRoleChange}
      />
    </div>
  )
}

function useMemberHost(hostId: ExecutionHostId): string {
  const t = useTranslate()
  const remote = useBotHostLabel(hostId)
  // Matches the dialog's own words ("…at least one bot on this computer").
  return hostId === LOCAL_EXECUTION_HOST_ID
    ? t('bots.groups.thisComputer', 'This computer')
    : (remote ?? getTranslatedExecutionHostLabel(hostId, t))
}

function MemberHost({ hostId }: { hostId: ExecutionHostId }): React.JSX.Element {
  const host = useMemberHost(hostId)
  return <span className="max-w-32 shrink-0 truncate text-xs text-muted-foreground">{host}</span>
}

export function BotGroupMemberHostGroup({
  hostId,
  showLabel,
  renderMembers
}: {
  hostId: ExecutionHostId
  showLabel: boolean
  renderMembers: (hostLabel?: string) => React.ReactNode
}): React.JSX.Element {
  const host = useMemberHost(hostId)
  const labelId = useId()
  return (
    <div
      role={showLabel ? 'group' : undefined}
      aria-labelledby={showLabel ? labelId : undefined}
      className="shrink-0"
    >
      {showLabel ? (
        <div
          id={labelId}
          className="truncate px-2 pt-1 pb-0.5 text-2xs font-medium text-muted-foreground"
        >
          {host}
        </div>
      ) : null}
      {renderMembers(showLabel ? host : undefined)}
    </div>
  )
}
