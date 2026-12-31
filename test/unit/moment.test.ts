import { expect, test } from 'bun:test'
import { momentAt } from '../../src/shared/moment.ts'
import { applyChanges } from '../../src/shared/project.ts'
import { applyTap } from '../../src/shared/tap.ts'
import { inNight } from '../../src/shared/time.ts'
import type { Entry, TapAction } from '../../src/shared/types.ts'

const t = (hhmm: string, s = 0) => inNight('2027-01-05', hhmm) + s * 1000
let n = 0
function run(...presses: [TapAction, number, string?][]) {
  let entries: Entry[] = [], message = ''
  for (const [action, at, who = 'A'] of presses) {
    const r = applyTap(entries, action, at, `m${++n}`, who)
    entries = applyChanges(entries, r.changes, at)
    message = r.message
  }
  return { entries, message }
}

test('asleep, awake in the night, asleep again, up', () => {
  const { entries } = run(['down', t('19:40')], ['awake', t('02:10')], ['asleep', t('02:20')], ['up', t('07:00')])
  expect(momentAt(entries, t('19:30'))).toEqual({ state: 'unknown', night: false, since: null })
  expect(momentAt(entries, t('23:00'))).toEqual({ state: 'asleep', night: true, since: t('19:40') })
  expect(momentAt(entries, t('02:15'))).toEqual({ state: 'awake', night: true, since: t('02:10') })
  expect(momentAt(entries, t('03:00'))).toEqual({ state: 'asleep', night: true, since: t('02:20') })
  expect(momentAt(entries, t('08:00'))).toEqual({ state: 'awake', night: false, since: t('07:00') })
})

test('a waking nobody closed counts until it goes stale', () => {
  const { entries } = run(['down', t('19:40')], ['awake', t('22:00')])
  expect(momentAt(entries, t('22:40'))).toMatchObject({ state: 'awake', night: true })
  expect(momentAt(entries, t('02:00'))).toMatchObject({ state: 'asleep', night: true })
})

test('« Réveillé » pressed just after bedtime by the same person is the same press going on', () => {
  const slip = run(['down', t('19:02', 43)], ['awake', t('19:02', 46)])
  expect(slip.message).toBe('Déjà noté, endormi à 19:02')
  expect(slip.entries.map((e) => e.kind)).toEqual(['sleep'])
  // He may really open his eyes: a little later, or seen by the other parent, it counts.
  expect(run(['down', t('19:02', 43)], ['awake', t('19:02', 54)]).message).toBe('Noté 19:02, réveillé')
  expect(run(['down', t('19:02', 43)], ['awake', t('19:02', 46), 'B']).message).toBe('Noté 19:02, réveillé')
})
