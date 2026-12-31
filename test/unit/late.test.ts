import { describe, expect, test } from 'bun:test'
import { diff, merge } from '../../src/shared/entry.ts'
import { METRICS, buildNight, buildNights } from '../../src/shared/nights.ts'
import { applyChanges } from '../../src/shared/project.ts'
import { dailyText } from '../../src/shared/summary.ts'
import { editWaking } from '../../src/shared/wakings.ts'
import { applyTap, bareMilk } from '../../src/shared/tap.ts'
import { exists, inNight, instant } from '../../src/shared/time.ts'
import type { Entry, TapAction, WakeEntry } from '../../src/shared/types.ts'

const N = '2027-01-05'
const t = (h: string) => inNight(N, h)
let k = 0
function press(entries: Entry[], ...list: [TapAction, number, string?][]) {
  let message = ''
  for (const [action, at, who = 'A'] of list) {
    const r = applyTap(entries, action, at, `p${++k}`, who)
    entries = applyChanges(entries, r.changes, at)
    message = r.message
  }
  return { entries, message, night: buildNight(N, entries, [{ date: N, night: 'complete', naps: null }]) }
}
const night = (from = '19:40') => press([], ['down', t(from)]).entries

describe('a press that arrives late', () => {
  test('after the other parent ended the night', () => {
    const { night: n } = press(night(), ['up', t('07:00')], ['awake', t('06:10')])
    expect(n.wakings).toMatchObject([{ start: t('06:10'), end: null }])
    expect(n.upAt).toBe(t('07:00'))
  })
  test('while the other parent has the same waking open: one waking, earliest start', () => {
    const { night: n } = press(night(), ['awake', t('02:01'), 'B'], ['awake', t('02:00')])
    expect(n.wakings).toMatchObject([{ start: t('02:00'), end: null }])
  })
  test('before a later, different waking that is still open', () => {
    const { night: n } = press(night(), ['awake', t('04:00')], ['awake', t('02:00')])
    expect(n.wakings.map((w) => w.start)).toEqual([t('02:00'), t('04:00')])
  })
  test('gives its start to a waking that only had an end', () => {
    const { night: n } = press(night(), ['asleep', t('03:30')], ['awake', t('03:12')])
    expect(n.wakings).toMatchObject([{ start: t('03:12'), end: t('03:30'), startKnown: true }])
  })
  test('with nothing to attach to: kept as a remark', () => {
    const { entries, message } = press([], ['awake', instant(N, '15:00')])
    expect(entries).toMatchObject([{ kind: 'note', data: { text: 'Repère « réveillé », sans sommeil noté à ce moment' } }])
    expect(message).toBe('Noté 15:00, réveillé, à préciser')
  })
})

describe('correcting a waking built from several notes', () => {
  const fix = (entries: Entry[], c: Parameters<typeof editWaking>[2]) => {
    const w = buildNight(N, entries, []).wakings[0]!
    for (const { entry, set } of editWaking(w, entries, c)) entries = entries.map((e) => (e.id === entry.id ? merge(e, set, 1e15).entry : e))
    return entries
  }
  const read = (entries: Entry[]) => buildNight(N, entries, []).wakings.map((w) => [w.start, w.end, w.startKnown, w.how])
  const pair = press(night(), ['awake', t('02:00')], ['asleep', t('02:20')]).entries
  test('each correction shows up as typed', () => {
    expect(read(fix(pair, { end: t('02:45') }))).toEqual([[t('02:00'), t('02:45'), true, []]])
    expect(read(fix(pair, { start: t('01:40') }))).toEqual([[t('01:40'), t('02:20'), true, []]])
    expect(read(fix(fix(pair, { start: t('02:10') }), { how: ['bras'] }))).toEqual([[t('02:10'), t('02:20'), true, ['bras']]])
    expect(read(fix(fix(pair, { how: ['bras', 'lait'] }), { how: ['seul'] }))).toEqual([[t('02:00'), t('02:20'), true, ['seul']]])
  })
  test('one parent gives the start, the other corrects the end from an old screen', () => {
    const only = press(night(), ['asleep', t('03:30')]).entries
    const old = editWaking(buildNight(N, only, []).wakings[0]!, only, { end: t('03:35') })
    let entries = fix(only, { start: t('03:10') })
    for (const { entry, set } of old) entries = entries.map((e) => (e.id === entry.id ? merge(e, set, 1e15).entry : e))
    expect(read(entries)).toEqual([[t('03:10'), t('03:35'), true, []]])
  })
})

test('awake at 4:45, up at 6, first nap at 7:15: the nap is a nap', () => {
  const { entries } = press(night(), ['awake', t('04:45')], ['up', t('06:00')], ['toggle', t('07:15')])
  expect(entries.at(-1)).toMatchObject({ kind: 'sleep', start: t('07:15'), data: { type: 'sieste' } })
})

test('an end corrected by hand is not moved by a press that arrives later', () => {
  let entries = press(night(), ['awake', t('02:00')]).entries
  for (const { entry, set } of editWaking(buildNight(N, entries, []).wakings[0]!, entries, { end: t('02:15') })) entries = entries.map((e) => (e.id === entry.id ? merge(e, set, 1e15).entry : e))
  expect(press(entries, ['asleep', t('02:20'), 'B']).night.wakings).toMatchObject([{ start: t('02:00'), end: t('02:15') }])
})

test('two very short wakings in a row are both kept', () => {
  const { night: n } = press(night(), ['awake', t('02:00')], ['asleep', t('02:01')], ['awake', t('02:02')], ['asleep', t('02:03')])
  expect(n.wakings.map((w) => [w.start, w.end])).toEqual([[t('02:00'), t('02:01')], [t('02:02'), t('02:03')]])
})

describe('one bottle, however many presses', () => {
  const milks = (es: Entry[]) => es.filter((e) => e.kind === 'food').map((e) => e.start)
  test('pressed again, by the same parent or the other', () => {
    const r = press(night(), ['milk', t('20:46')], ['milk', t('20:46') + 2000], ['milk', t('20:50'), 'B'])
    expect(milks(r.entries)).toEqual([t('20:46')])
    expect(r.message).toBe('Déjà noté, lait à 20:46')
  })
  test('already written by hand, or a press that arrives late', () => {
    const hand: Entry = { id: 'h', kind: 'food', start: t('20:46'), end: null, data: { meal: 'lait', text: '90 ml' }, author: 'A', updatedAt: 0 }
    expect(milks(press([...night(), hand], ['milk', t('20:49')]).entries)).toEqual([t('20:46')])
    expect(milks(press([...night(), hand], ['milk', t('20:41'), 'B']).entries)).toEqual([t('20:46')])
  })
  test('another bottle, or another meal just before, stays apart', () => {
    expect(milks(press(night(), ['milk', t('20:46')], ['milk', t('20:57')]).entries)).toEqual([t('20:46'), t('20:57')])
    const dinner: Entry = { id: 'd', kind: 'food', start: t('19:00'), end: null, data: { meal: 'diner' }, author: 'A', updatedAt: 0 }
    expect(milks(press([dinner], ['milk', t('19:05')]).entries)).toEqual([t('19:00'), t('19:05')])
  })
  test('the details written by hand complete the press, and never replace what was written', () => {
    const [bare] = press([], ['milk', t('20:46')]).entries
    expect(bareMilk([bare!], t('20:47'))?.id).toBe(bare!.id)
    expect(bareMilk([bare!], t('21:00'))).toBeUndefined()
    expect(bareMilk([{ ...bare!, data: { meal: 'lait', text: '120 ml' } } as Entry], t('20:47'))).toBeUndefined()
  })
})

test('milk alone still reaches the daily message', () => {
  const { entries } = press([], ['milk', t('03:00')])
  expect(dailyText(buildNight(N, entries, []))).toContain('Lait la nuit : 03:00')
})

describe('forgotten closings', () => {
  test('a nap left open does not swallow bedtime', () => {
    const { entries } = press([], ['toggle', instant(N, '13:00')], ['toggle', t('19:40')])
    expect(entries.map((e) => [e.kind === 'sleep' && e.data.type, e.end])).toEqual([['sieste', null], ['nuit', null]])
  })
  test('bedtime noted late in the evening is a bedtime', () => {
    expect(press([], ['down', t('22:15')]).night.asleepAt).toBe(t('22:15'))
  })
  test('awake at 4, never noted asleep, up at 7: the night ends at 7', () => {
    const { night: n } = press(night(), ['awake', t('04:00')], ['up', t('06:50')])
    expect(n.upAt).toBe(t('06:50'))
    expect(n.wakings).toMatchObject([{ start: t('04:00'), end: null }])
  })
})

describe('what is not established is not shown', () => {
  test('no longest stretch on a night known to be partial', () => {
    const e = press(night('20:00'), ['up', t('07:00')]).entries
    const n = buildNight(N, e, [{ date: N, night: 'partial', naps: null }])
    expect(n.longest).toBeNull()
    expect(dailyText(n)).not.toContain('Plus long bloc')
  })
  test('milk at 3 am belongs to one night only', () => {
    const e = press(night(), ['milk', t('03:00')], ['up', t('06:50')], ['down', inNight('2027-01-06', '19:40')]).entries
    const [a, b] = buildNights(N, '2027-01-06', e, [])
    expect([a!.nightMilks.length, a!.food.length, b!.nightMilks.length, b!.food.length]).toEqual([1, 0, 0, 0])
  })
  test('02:30 does not exist when clocks go forward', () => {
    expect(exists(inNight('2027-03-27', '02:30'), '02:30')).toBe(false)
    expect(exists(inNight('2027-03-27', '03:30'), '03:30')).toBe(true)
  })
})

describe('two people editing the same waking', () => {
  const w: WakeEntry = { id: 'w', kind: 'wake', start: t('03:00'), end: null, author: 'A', updatedAt: 1, data: {} }
  test('different fields: both stay', () => {
    const a = merge(w, diff(w, { ...w, end: t('03:20') })!, 10, { start: 1 })
    const b = merge(a.entry, diff(w, { ...w, data: { how: ['bras'] } })!, 11, a.stamps)
    expect(b.entry).toMatchObject({ end: t('03:20'), data: { how: ['bras'] } })
  })
  test('same field: the later gesture wins whatever the order of arrival', () => {
    const a = merge(w, { end: t('03:20') }, 20, {})
    expect(merge(a.entry, { end: t('03:10') }, 10, a.stamps).entry.end).toBe(t('03:20'))
  })
  test('editing how he settled does not turn an unknown start into zero minutes', () => {
    const u: WakeEntry = { ...w, end: w.start, data: { unknownStart: true } }
    const n = merge(u, diff(u, { ...u, data: { ...u.data, how: ['bras'] } })!, 5).entry
    expect(n.data.unknownStart).toBe(true)
    expect(METRICS.longest(buildNight(N, [...press(night(), ['up', t('06:50')]).entries, n], [{ date: N, night: 'complete', naps: null }]))).toBeNull()
  })
})
