import { useState } from 'react'
import type React from 'react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { useTranslate } from '@/i18n/use-translate'
import type { AppState } from '@/store/types'
import type { AgentCliUpdateGroup } from '../updates/AgentCliUpdateList'
import { EMPTY_RESUME_HOST, type ResumeHostSummary } from './attention-summary'
import {
  agentCliUpdatesFact,
  appUpdateNotice,
  serverUpdatesNotice,
  skillUpdateNotice,
  type AttentionUpdateNotice
} from './attention-update-notices'
import type { AttentionHostRow } from './StatusBarAttentionPopover'
import {
  StatusBarAttentionPillPresenter,
  type StatusBarAttentionHandlers,
  type StatusBarAttentionInput
} from './StatusBarAttentionPill'

// Invented computers and agents only.
const host = (
  key: string,
  name: string | null,
  summary: Partial<ResumeHostSummary>
): AttentionHostRow => ({ key, name, summary: { ...EMPTY_RESUME_HOST, ...summary } })
const ids = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix}${i}`)

const update = (agent: 'claude' | 'codex', installed: string, latest: string) => ({
  hostKey: '',
  agent,
  update: {
    agent,
    installedVersion: installed,
    latestVersion: latest,
    command: `${agent} update`,
    runnable: true
  },
  run: null
})
const CLI_GROUPS: AgentCliUpdateGroup[] = [
  { hostKey: '', label: null, rows: [update('claude', '2.1.250', '2.1.327')] }
]
const TWO_CLI_GROUPS: AgentCliUpdateGroup[] = [
  {
    hostKey: '',
    label: null,
    rows: [update('claude', '2.1.250', '2.1.327'), update('codex', '0.140.0', '0.170.0')]
  }
]
const READY: AppState['updateStatus'] = { state: 'downloaded', version: '1.5.0' }

type Scenario = {
  hosts: AttentionHostRow[]
  updates: 'all' | 'none' | 'cli' | 'two-clis'
  /** Buttons above the bar that clear and republish everything (stale open-state check). */
  toggles?: boolean
}

// Read back from the page as window.__attentionLog during the interaction check.
const actionLog: string[] = []
function log(entry: string): void {
  actionLog.push(entry)
  console.info(`[attention-fixture] ${entry}`)
}
const HANDLERS: StatusBarAttentionHandlers = {
  onOpen: () => log('open popover'),
  onShowHost: (key) => log(`show ${key}`),
  onResumeHost: (key) => log(`resume ${key}`),
  onRetryHost: (key) => log(`retry ${key}`),
  onResumeAll: () => log('resume all'),
  onOpenUpdate: (id) => log(`open ${id}`),
  onUpdateCli: (row) => log(`update cli ${row.agent}`),
  onUpdateAllClis: () => log('update all clis')
}

function Bar({ hosts, updates, toggles }: Scenario): React.JSX.Element {
  const t = useTranslate()
  const [cleared, setCleared] = useState(false)
  const cliGroups = updates === 'two-clis' ? TWO_CLI_GROUPS : updates === 'none' ? [] : CLI_GROUPS
  const notices: AttentionUpdateNotice[] =
    updates === 'all'
      ? [
          appUpdateNotice(READY, t),
          serverUpdatesNotice(
            [{ phase: 'updated' }, { phase: 'downloading' }, { phase: 'queued' }],
            true,
            t
          ),
          skillUpdateNotice(
            { state: 'error', targetKey: 'local', names: ['example'], finishedAt: 1, message: 'x' },
            t
          )
        ].filter((notice): notice is AttentionUpdateNotice => notice !== null)
      : []
  const input: StatusBarAttentionInput = cleared
    ? { hosts: [], notices: [], cliGroups: [], cliFact: null }
    : {
        hosts,
        notices,
        cliGroups,
        cliFact: agentCliUpdatesFact(cliGroups.flatMap((group) => group.rows))
      }
  return (
    <div className="flex h-[30rem] flex-col justify-end bg-background">
      {toggles ? (
        <div className="mb-auto flex gap-2 p-2 text-xs">
          <button type="button" data-fixture-clear="" onClick={() => setCleared(true)}>
            Clear
          </button>
          <button type="button" data-fixture-republish="" onClick={() => setCleared(false)}>
            Republish
          </button>
        </div>
      ) : null}
      {/* A status bar row at the narrowest window: a quiet stand-in for the usage meters. */}
      <div className="relative flex h-6 min-h-[24px] items-center gap-4 overflow-clip border-t border-border bg-[var(--bg-titlebar,var(--card))] px-3 text-xs whitespace-nowrap">
        <div className="flex min-w-0 flex-1 items-center gap-3 text-muted-foreground">
          <span>Used</span>
          <span className="tabular-nums text-foreground">34%</span>
          <span className="tabular-nums text-foreground">20%</span>
        </div>
        <StatusBarAttentionPillPresenter input={input} handlers={HANDLERS} />
      </div>
    </div>
  )
}

function scenario(value: Scenario, width = 600) {
  return defineFixture({
    width,
    setup: () => Reflect.set(window, '__attentionLog', actionLog),
    render: () => <Bar {...value} />
  })
}

export const resumeOneComputer = scenario({
  hosts: [host('local', null, { pendingIds: ids('l', 5) })],
  updates: 'none'
})

export const twoComputers = scenario({
  hosts: [
    host('env-studio', 'studio-mac', { pendingIds: ids('s', 2) }),
    host('env-build', 'build-box', { pendingIds: ids('b', 5) })
  ],
  updates: 'none'
})

export const worstCase = scenario({
  hosts: [
    host('local', null, { pendingIds: ids('l', 3) }),
    host('env-long', 'studio-mac-upstairs-office-render-node-2', { pendingIds: ids('s', 2) }),
    host('env-build', 'build-box', {
      running: { done: 2, total: 5 },
      failureIds: ['f1'],
      retryIds: ['f1']
    })
  ],
  updates: 'all'
})

export const unconfirmedOnly = scenario({
  hosts: [host('env-build', 'build-box', { failureIds: ['f1', 'f2'], unconfirmed: true })],
  updates: 'none'
})

export const updatesOnly = scenario({ hosts: [], updates: 'all' })

export const oneCliUpdate = scenario({ hosts: [], updates: 'cli' })

export const twoCliUpdates = scenario({ hosts: [], updates: 'two-clis' })

export const staleOpenCheck = scenario({ hosts: [], updates: 'cli', toggles: true })

export const calm = scenario({ hosts: [], updates: 'none' })
