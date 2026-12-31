import { describe, expect, test } from 'bun:test'
import { METRICS, aroundPlan, buildNight, buildNights, rolling, summarize } from '../../src/shared/nights.ts'
import { dailyText } from '../../src/shared/summary.ts'
import { HOUR, addDays, duration, hm, inNight, instant, local, nightOf, nightWindow, onStrip } from '../../src/shared/time.ts'
import type { DayStatus, Entry, Settle } from '../../src/shared/types.ts'

const N = '2027-01-05'
let k = 0
const base = () => ({ id: `e${++k}`, author: 'A', updatedAt: 0 })
const sleep = (n: string, a: string, b: string | null, how: Settle[] = []): Entry =>
  ({ ...base(), kind: 'sleep', start: inNight(n, a), end: b ? inNight(n, b) : null, data: { type: 'nuit', how } })
const wake = (n: string, a: string, b: string | null, how: Settle[] = []): Entry =>
  ({ ...base(), kind: 'wake', start: inNight(n, a), end: b ? inNight(n, b) : null, data: { how } })
const nap = (d: string, a: string, b: string): Entry =>
  ({ ...base(), kind: 'sleep', start: instant(d, a), end: instant(d, b), data: { type: 'sieste' } })
const ok = (date: string): DayStatus => ({ date, night: 'complete', naps: 'complete' })

describe('time', () => {
  test('a night keeps the date of its bedtime', () => {
    expect(nightOf(instant('2027-01-06', '03:12'))).toBe(N)
    expect(nightOf(instant(N, '19:40'))).toBe(N)
    expect(nightOf(instant(N, '11:59'))).toBe('2027-01-04')
  })
  test('daylight saving: the night of 27 March 2027 is one hour short', () => {
    const [a, b] = nightWindow('2027-03-27')
    expect((b - a) / HOUR).toBe(23)
    expect(hm(inNight('2027-03-27', '03:30'))).toBe('03:30')
    expect(duration(inNight('2027-03-27', '06:00') - inNight('2027-03-27', '20:00'))).toBe('9 h')
    expect(onStrip('2027-03-27', inNight('2027-03-27', '06:00'))).toBe(0.75)
    expect(onStrip('2027-03-28', instant('2027-03-28', '12:00'), 6)).toBe(0.25)
    expect(onStrip('2027-03-28', instant('2027-03-28', '02:00'), 6)).toBe(0)
  })
  test('the wall clock agrees with the system calendar, every 7 minutes over both changes', () => {
    const f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })
    for (const from of ['2027-03-27', '2027-10-30', '2026-12-31'])
      for (let ts = Date.parse(`${from}T12:00:00Z`), n = 0; n < 300; n++, ts += 7 * 60_000)
        expect(`${local(ts).date} ${hm(ts)}`).toBe(f.format(ts))
  })
  test('daylight saving: 31 October 2027 is one hour long', () => {
    expect(duration(inNight('2027-10-30', '06:00') - inNight('2027-10-30', '20:00'))).toBe('11 h')
  })
})

describe('night', () => {
  test('metrics of a plain night', () => {
    const n = buildNight(N, [
      nap(N, '09:30', '10:35'), nap(N, '14:00', '15:20'),
      sleep(N, '19:40', '06:50', ['bras']), wake(N, '00:40', '00:55', ['bras']), wake(N, '03:12', '03:20', ['seul']),
    ], [ok(N)])
    expect(METRICS.wakings(n)).toBe(2)
    expect(METRICS.aided(n)).toBe(1)
    expect(METRICS.alone(n)).toBe(1)
    expect(duration(METRICS.longest(n)!)).toBe('5 h')
    expect(duration(n.awakeMs!)).toBe('23 min')
    expect(duration(METRICS.naps(n)!)).toBe('2 h 25')
    expect(duration(METRICS.lastWindow(n)!)).toBe('4 h 20')
  })
  test('nothing noted is not a night without waking', () => {
    const n = buildNight(N, [sleep(N, '19:40', '06:50')], [])
    expect(METRICS.wakings(n)).toBeNull()
    expect(METRICS.wakings(buildNight(N, [sleep(N, '19:40', '06:50')], [ok(N)]))).toBe(0)
  })
  test('a waking without its ending leaves the split unknown but still counts', () => {
    const n = buildNight(N, [sleep(N, '19:40', '06:50'), wake(N, '01:00', '01:10')], [ok(N)])
    expect(METRICS.wakings(n)).toBe(1)
    expect(METRICS.aided(n)).toBeNull()
  })
  test('both parents noted the same waking', () => {
    const n = buildNight(N, [sleep(N, '19:40', '06:50'), wake(N, '01:00', '01:20', ['bras']), wake(N, '01:05', '01:25', ['lait'])], [ok(N)])
    expect(n.wakings).toHaveLength(1)
    expect(n.wakings[0]).toMatchObject({ how: ['bras', 'lait'], end: inNight(N, '01:25') })
  })
  test('unknown duration: longest stretch is a lower bound and stays out of medians', () => {
    const n = buildNight(N, [sleep(N, '19:40', '06:50'), wake(N, '00:40', null, ['bras'])], [ok(N)])
    expect(n.longest).toEqual({ ms: 5 * HOUR, atLeast: true })
    expect(METRICS.longest(n)).toBeNull()
  })
  test('a missing nap confirmation hides the nap total', () => {
    expect(buildNight(N, [nap(N, '14:00', '15:00')], [{ date: N, night: 'complete', naps: null }]).napMs).toBeNull()
  })
})

describe('trends', () => {
  const dates = Array.from({ length: 14 }, (_, i) => addDays('2027-01-04', i))
  const entries = dates.flatMap((d, i) => [
    sleep(d, '20:00', '06:00'),
    ...Array.from({ length: i < 7 ? 4 : 2 }, (_, j) => wake(d, `0${j + 1}:00`, `0${j + 1}:10`, [i < 7 ? 'bras' : 'seul'])),
  ])
  const nights = buildNights(dates[0]!, dates[13]!, entries, dates.filter((d) => d !== '2027-01-08').map(ok))
  test('before and after a plan, confirmed nights only', () => {
    const plan = { id: 'p', from: '2027-01-11', text: 'Posé éveillé', author: 'C' }
    const c = aroundPlan(plan, [plan], nights)
    expect(summarize(c.before, METRICS.wakings)).toEqual({ value: 4, nights: 6 })
    expect(summarize(c.after, METRICS.aided)).toEqual({ value: 0, nights: 7 })
  })
  test('a later plan ends the comparison window', () => {
    const p = { id: 'p', from: '2027-01-11', text: '', author: 'C' }
    const q = { ...p, id: 'q', from: '2027-01-13' }
    expect(aroundPlan(p, [p, q], nights).after).toHaveLength(2)
    expect(summarize(aroundPlan(p, [p, q], nights).after, METRICS.wakings).value).toBeNull()
  })
  test('rolling median waits for four nights', () => {
    expect(rolling(nights, METRICS.wakings).slice(0, 5)).toEqual([null, null, null, 4, 4])
  })
})

test('daily message states what is unknown', () => {
  const entries: Entry[] = [
    sleep(N, '19:40', '06:50', ['bras']), wake(N, '00:40', '00:55', ['bras']), wake(N, '03:12', null, ['presence']),
    { ...nap(N, '14:00', '15:20'), data: { type: 'sieste', place: 'creche' } } as Entry,
    { ...base(), kind: 'food', start: instant(N, '19:00'), end: null, data: { meal: 'diner', amount: 'peu', text: 'purée' } },
    { ...base(), kind: 'note', start: instant(N, '18:00'), end: null, data: { text: 'Une dent qui perce ?', tags: ['dents'] } },
  ]
  expect(dailyText(buildNight(N, entries, [{ date: N, night: 'complete', naps: null }]), 'https://x')).toBe(`*Nuit de mardi à mercredi*
Endormi 19:40 (bras), levé 06:50
2 réveils :
- 00:40, 15 min, bras
- 03:12, durée inconnue, présence
Plus long bloc : au moins 5 h

*Journée du mardi 5 janvier*
Siestes : 14:00-15:20 (1 h 20, crèche)
(il manque peut-être des siestes)
Repas :
- 19:00 Dîner, peu : purée
Contexte : dents
Remarques :
- Une dent qui perce ?

Détail : https://x`)
})

test('naps are listed one by one in the message as soon as one carries a note', () => {
  const entries: Entry[] = [
    nap(N, '09:30', '10:15'),
    { ...nap(N, '14:00', '15:20'), data: { type: 'sieste', place: 'creche', how: ['bras'], text: 'Réveillé par le bruit.' } } as Entry,
  ]
  expect(dailyText(buildNight(N, entries, [{ date: N, night: null, naps: 'complete' }]))).toContain(`Siestes :
- 09:30-10:15 (45 min)
- 14:00-15:20 (1 h 20, crèche, bras) : Réveillé par le bruit.`)
})
