import { describe, expect, test } from 'bun:test'
import { applyChanges } from '../../src/shared/project.ts'
import { applyTap } from '../../src/shared/tap.ts'
import { buildNight } from '../../src/shared/nights.ts'
import { inNight, instant } from '../../src/shared/time.ts'
import type { Entry, TapAction } from '../../src/shared/types.ts'

const N = '2027-01-05'
const t = (hhmm: string) => inNight(N, hhmm)
let n = 0
function run(presses: [TapAction, string][], start: Entry[] = []) {
  let entries = start
  const messages: string[] = []
  for (const [action, time] of presses) {
    const r = applyTap(entries, action, t(time), `op${++n}`, 'A')
    entries = applyChanges(entries, r.changes, t(time))
    messages.push(r.message)
  }
  return { entries, messages, night: buildNight(N, entries, [{ date: N, night: 'complete', naps: null }]) }
}

describe('one shortcut for the whole night', () => {
  test('bedtime, two wakings, up', () => {
    const { night, messages } = run([['toggle', '19:40'], ['toggle', '00:40'], ['toggle', '00:55'], ['toggle', '03:12'], ['toggle', '03:40'], ['up', '06:50']])
    expect(messages[1]).toBe('Noté 00:40, réveillé')
    expect(night.asleepAt).toBe(t('19:40'))
    expect(night.upAt).toBe(t('06:50'))
    expect(night.wakings.map((w) => [w.start, w.end])).toEqual([[t('00:40'), t('00:55')], [t('03:12'), t('03:40')]])
  })

  test('both parents press for the same waking', () => {
    const { night, messages } = run([['toggle', '19:40'], ['toggle', '02:00'], ['toggle', '02:01'], ['awake', '02:05']])
    expect(messages.slice(2)).toEqual(['Déjà noté, réveillé', 'Noté 02:05, réveillé'])
    expect(night.wakings).toHaveLength(1)
  })

  test('the last waking becomes the end of the night', () => {
    const { night } = run([['toggle', '19:40'], ['toggle', '06:20'], ['up', '06:45']])
    expect(night.upAt).toBe(t('06:20'))
    expect(night.wakings).toHaveLength(0)
  })
})

test('a missed waking is kept without inventing its time', () => {
  const { night } = run([['toggle', '19:40'], ['asleep', '03:30'], ['up', '06:30']])
  expect(night.wakings).toMatchObject([{ startKnown: false, end: t('03:30') }])
  expect(night.awakeMs).toBeNull()
  expect(night.longest).toEqual({ ms: 3 * 3600_000, atLeast: true })
})

test('a waking never closed goes stale and the next press opens a new one', () => {
  const { night } = run([['toggle', '19:40'], ['toggle', '22:00'], ['toggle', '02:30']])
  expect(night.wakings.map((w) => w.end)).toEqual([null, null])
})

test('a nap opens and closes in the day', () => {
  const at = (h: string) => instant('2027-01-05', h)
  const a = applyTap([], 'toggle', at('14:00'), 'x', 'A')
  const one = applyChanges([], a.changes, at('14:00'))
  expect(one).toMatchObject([{ kind: 'sleep', data: { type: 'sieste' } }])
  const b = applyTap(one, 'toggle', at('15:10'), 'y', 'A')
  expect(applyChanges(one, b.changes, at('15:10'))).toMatchObject([{ id: 'x', end: at('15:10') }])
})

test('which sleep it is comes from the parent when they said it, and from the hour otherwise', () => {
  const type = (h: string, as?: 'nuit' | 'sieste') => (applyTap([], 'down', instant(N, h), 'x', 'A', as).changes[0] as { entry: Entry }).entry.data
  expect([type('17:30'), type('17:30', 'nuit'), type('19:00'), type('19:00', 'sieste')]).toMatchObject([{ type: 'sieste' }, { type: 'nuit' }, { type: 'nuit' }, { type: 'sieste' }])
})

test('forgotten bedtime: a press at 3 am is a waking, not a bedtime', () => {
  const { night } = run([['toggle', '03:00'], ['toggle', '03:20']])
  expect(night.asleepAt).toBeNull()
  expect(night.wakings).toMatchObject([{ start: t('03:00'), end: t('03:20') }])
})
