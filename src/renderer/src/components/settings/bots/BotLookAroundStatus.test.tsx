// @vitest-environment happy-dom
// The status's reason for a missed look and its catch-up promise follow what the scheduler did.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LOOK_AROUND_DEFAULTS, type UpNextState } from '../../../../../shared/bots/bot-look-around'
import { BotLookAroundStatus } from './BotLookAroundStatus'
import { lookAroundEditorBot as bot } from './look-around-editor.test-fixture'

vi.mock('@/components/bots/BotUpNextSection', () => ({
  useLooking: () => ({ looking: false, lookNowClicked: () => {} })
}))

afterEach(cleanup)

const MISSED_AT = new Date(2026, 9, 26, 16).getTime()

function show(state: Partial<UpNextState>): string {
  render(
    <BotLookAroundStatus
      bot={bot}
      setting={LOOK_AROUND_DEFAULTS}
      state={{ running: false, seenAt: 0, catchUp: true, ...state }}
      suggestions={0}
      unsaved={false}
      where="this computer"
    />
  )
  return document.body.textContent ?? ''
}

it('blames a usage limit, not sleep, for a look a usage limit held', () => {
  const text = show({ missedAt: MISSED_AT, missedLimited: true })
  expect(text).toContain('A usage limit was reached, and it reset too late for this look.')
  expect(text).not.toContain('was asleep')
})

it('still names Orca or sleep for a look missed otherwise', () => {
  expect(show({ missedAt: MISSED_AT })).toContain(
    'Orca wasn’t running or this computer was asleep.'
  )
})

it.each<[string, Partial<NonNullable<UpNextState['repeatTrouble']>>, string]>([
  ['all held by a usage limit', { limited: 3 }, 'A usage limit kept them from running.'],
  ['none held by a usage limit', {}, 'Orca wasn’t running or this computer was asleep.'],
  [
    'some held by a usage limit',
    { limited: 1 },
    'Orca wasn’t running, this computer was asleep, or a usage limit was reached.'
  ]
])('words repeated misses %s', (_name, extra, reason) => {
  const text = show({
    repeatTrouble: { scheduledFor: MISSED_AT, failed: 0, missed: 3, of: 3, ...extra }
  })
  expect(text).toContain(reason)
})

it('promises a catch-up only until the next look or the day’s end', () => {
  const text = show({})
  expect(text).toContain(
    'A missed look runs once when it wakes, unless the next look or the day’s end comes first.'
  )
  expect(screen.queryByText(/the same day\./)).toBeNull()
})
