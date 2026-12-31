import { describe, expect, test } from 'bun:test'
import { buildDays } from '../../src/shared/days.ts'
import { buildNights, underWay } from '../../src/shared/nights.ts'
import { project } from '../../src/shared/project.ts'
import { relayAt } from '../../src/shared/relay.ts'
import { HOUR, MIN, addDays, inNight, instant } from '../../src/shared/time.ts'
import type { Entry, Plan, Snapshot } from '../../src/shared/types.ts'
import { newsSince, visited } from '../../src/shared/visit.ts'
import { bedTime, mondayOf, weeksOf } from '../../src/shared/weeks.ts'
import { demoOps } from '../../src/shared/demo.ts'

const TODAY = '2027-01-15'
const none: Snapshot = { me: { person: 'Papa', role: 'parent' }, entries: [], days: [], plans: [], docs: [], voices: [], cues: [], needs: [] }
const demo = project(none, demoOps(TODAY))
const nights = buildNights(addDays(TODAY, -14), addDays(TODAY, -1), demo.entries, demo.days)

test('one line a week, from Monday, and no figure under three confirmed nights', () => {
  expect(['2027-01-11', '2027-01-17', '2027-01-18'].map(mondayOf)).toEqual(['2027-01-11', '2027-01-11', '2027-01-18'])
  const weeks = weeksOf(nights, demo.plans, TODAY)
  expect(weeks.map((w) => [w.from, w.to, w.nights, w.confirmed])).toEqual([['2027-01-01', '2027-01-03', 3, 3], ['2027-01-04', '2027-01-10', 7, 7], ['2027-01-11', '2027-01-14', 4, 2]])
  expect(weeks.map((w) => w.plans.map((p) => p.text))).toEqual([[], ['Posé éveillé au coucher'], []])
  expect(weeks[2]!.figures.aided.value).toBeNull()
  expect(bedTime(weeks[0]!.figures.bed.value!)).toBe('19:45')
  // Every plan is there, even from before the first night or in a week without a night yet. One for later is not.
  const more = (['2026-12-20', '2027-01-18', '2027-01-25'] as const).map((from) => ({ ...demo.plans[0]!, id: from, from, text: from }))
  const all = weeksOf(nights, [...demo.plans, ...more], '2027-01-18')
  expect(all.map((w) => [w.from, w.to, w.nights, w.plans.map((p) => p.text).join()])).toEqual([['2027-01-01', '2027-01-03', 3, '2026-12-20'], ['2027-01-04', '2027-01-10', 7, 'Posé éveillé au coucher'], ['2027-01-11', '2027-01-14', 4, ''], ['2027-01-18', '2027-01-18', 0, '2027-01-18']])
  expect([bedTime(0), bedTime(12 * 60 + 5)]).toEqual(['12:00', '00:05'])
})

test('the consultant reads how he fell asleep and how long he was awake, or that nobody noted it', () => {
  const at = (h: string) => inNight(TODAY, h)
  const base = { author: 'A', updatedAt: 0 }
  const entries: Entry[] = [{ ...base, id: 'n', kind: 'sleep', start: at('19:45'), end: at('06:45'), data: { type: 'nuit', how: ['presence'] } }, { ...base, id: 'w', kind: 'wake', start: at('01:00'), end: at('01:35'), data: {} }]
  const day = (list: Entry[], night: 'complete' | null = 'complete') => {
    const days = [{ date: TODAY, night, naps: null, followed: 'autrement' as const }]
    return buildDays(TODAY, TODAY, buildNights(TODAY, TODAY, list, days), list, at('12:00') + 24 * HOUR)[0]!
  }
  expect(day(entries)).toMatchObject({ how: ['presence'], wakings: 1, awakeMs: 35 * MIN, followed: 'autrement' })
  const open = entries.map((e) => e.id === 'w' ? { ...e, end: null } : e) as Entry[]
  expect(day(open)).toMatchObject({ wakings: 1, awakeMs: null })
  // Not confirmed: another waking may be missing.
  expect(day(entries, null)).toMatchObject({ wakings: null, awakeMs: null })
})

test('a plan that is over is out of what is compared', () => {
  const p = (id: string, more: object = {}) => ({ id, ...more }) as Plan
  expect(underWay([p('a'), p('b', { done: { at: 1, author: 'C' } }), p('c', { asks: true })]).map((x) => x.id)).toEqual(['a'])
})

describe('taking over in the evening', () => {
  const at = (h: string) => instant(TODAY, h)
  const base = { author: 'A', updatedAt: 0 }
  const entries: Entry[] = [
    { ...base, id: 's0', kind: 'sleep', start: at('09:30'), end: at('10:30'), data: { type: 'sieste' } }, { ...base, id: 's1', kind: 'sleep', start: at('14:05'), end: at('15:20'), data: { type: 'sieste' } },
    { ...base, id: 'm', kind: 'food', start: at('07:10'), end: null, data: { meal: 'lait', ml: 180 } }, { ...base, id: 'g', kind: 'food', start: at('16:00'), end: null, data: { meal: 'gouter' } },
    { ...base, id: 'c', kind: 'note', start: at('17:00'), end: null, data: { text: 'Grognon', place: 'creche' } }, { ...base, id: 'd', kind: 'food', start: at('18:45'), end: null, data: { meal: 'diner' } },
  ]
  test('says the last nap, meal and milk of the day, and what the nursery said', () => {
    expect(relayAt(entries, at('18:00'))).toMatchObject({ nap: { id: 's1' }, meal: { id: 'g' }, milk: { id: 'm' }, said: [{ id: 'c' }] })
  })
  test('only in the evening, before bed, and with something to say', () => {
    const night: Entry = { ...base, id: 'n', kind: 'sleep', start: at('19:30'), end: null, data: { type: 'nuit' } }
    const before: Entry = { ...night, id: 'b', start: at('19:30') - 24 * HOUR, end: at('06:30') }
    const shows = (list: Entry[], h: string) => relayAt(list, at(h)) !== null
    expect([shows(entries, '15:59'), shows(entries, '21:59'), shows(entries, '22:00'), shows([], '18:00')]).toEqual([false, true, false, false])
    expect([shows([before, ...entries], '20:00'), shows([before, ...entries, night], '20:00')]).toEqual([true, false])
  })
})

describe('since the last visit', () => {
  const now = instant(TODAY, '09:00'), before = instant(addDays(TODAY, -1), '09:00')
  const confirmed = (...dates: string[]) => dates.map((date) => ({ date, night: 'complete' as const, naps: null, nightAt: instant(addDays(date, 1), '08:00') }))
  const nap = (id: string, at: number, author = 'Papa'): Entry => ({ id, author, updatedAt: at, kind: 'sleep', start: at - HOUR, end: at, data: { type: 'sieste' } })
  const [D2, D1] = [addDays(TODAY, -2), addDays(TODAY, -1)]
  const data: Snapshot = { ...none, me: { person: 'Coach', role: 'coach' }, days: confirmed(D2), entries: [nap('hier', before - HOUR)] }
  test('a visit ends after half an hour away', () => {
    expect(visited(null, now, data)).toMatchObject({ last: now, before: null })
    const kept = visited({ last: now - 10 * MIN, before: 5, seenBefore: ['x'] }, now, data)
    expect(kept).toMatchObject({ last: now, before: 5, seenBefore: ['x'] })
    expect(visited({ ...kept, last: now - 31 * MIN }, now, data)).toMatchObject({ last: now, before: now - 31 * MIN, seenBefore: kept.seen })
  })
  test('the nights confirmed since, the latest first, and what the others noted', () => {
    const visit = visited(visited(null, before, data), now, data)
    expect(newsSince(data, nights, visit)).toEqual({ nights: [], said: [], others: [] })
    const later = { ...data, days: confirmed(D2, D1), entries: [...data.entries, nap('a', now - HOUR), nap('b', now - 2 * HOUR), nap('c', now - HOUR, 'Coach')] }
    const { nights: fresh, others } = newsSince(later, buildNights(addDays(TODAY, -3), D1, later.entries, later.days), visit)
    // Her own words are no news.
    expect([fresh.map((n) => n.date), others]).toEqual([[D1], ['2 siestes']])
  })
  test('a phone without network that sends later what it noted before her visit is news too', () => {
    const visit = visited(visited(null, before, data), now, data)
    const D3 = addDays(TODAY, -3), late = { ...data, days: confirmed(D3, D2), entries: [...data.entries, nap('tard', before - 2 * HOUR)] }
    const { nights: fresh, others } = newsSince(late, buildNights(D3, D1, late.entries, late.days), visit)
    expect([fresh.map((n) => n.date), others]).toEqual([[D3], ['1 sieste']])
    // An app that has just been updated remembers no list: nothing is made up.
    expect(newsSince(late, nights, { before })).toEqual({ nights: [], said: [], others: [] })
  })
})
