import { expect, test } from 'bun:test'
import { buildDays, milkTotal } from '../../src/shared/days.ts'
import { buildNights, type Night } from '../../src/shared/nights.ts'
import { milkWords, mlOf, onlyQuantity } from '../../src/shared/milk.ts'
import { HOUR, MIN, addDays, inNight, instant } from '../../src/shared/time.ts'
import { describe as say, entryPoints, noteWords } from '../../src/shared/timeline.ts'
import { dailyText, wakingLine } from '../../src/shared/summary.ts'
import { editWaking, readWakings } from '../../src/shared/wakings.ts'
import type { DayStatus, Entry, FoodEntry, Mood, NoteEntry, WakeEntry } from '../../src/shared/types.ts'

const D = '2027-01-05', Y = addDays(D, -1), T = addDays(D, 1)
let k = 0
const base = () => ({ id: `d${++k}`, author: 'A', updatedAt: 0 })
const night = (n: string, a: string, b: string | null): Entry => ({ ...base(), kind: 'sleep', start: inNight(n, a), end: b ? inNight(n, b) : null, data: { type: 'nuit' } })
const nap = (d: string, a: string, b: string | null): Entry => ({ ...base(), kind: 'sleep', start: instant(d, a), end: b ? instant(d, b) : null, data: { type: 'sieste' } })
const milk = (d: string, a: string, data: Partial<FoodEntry['data']> = {}): FoodEntry => ({ ...base(), kind: 'food', start: instant(d, a), end: null, data: { meal: 'lait', ...data } })
const days = (entries: Entry[], now: number, status: DayStatus[] = []) => buildDays(D, D, buildNights(Y, D, entries, status), entries, now)[0]!
const later = instant(T, '12:00')

test('a day goes from getting up to getting up, with every time awake between two sleeps', () => {
  const d = days([night(Y, '19:30', '07:00'), nap(D, '10:10', '11:30'), nap(D, '15:00', '15:45'), night(D, '19:15', '06:40'),
    { ...base(), kind: 'wake', start: inNight(D, '03:00'), end: inNight(D, '03:20'), data: {} }], later, [{ date: D, night: 'complete', naps: 'complete' }])
  expect(d.upAt).toBe(instant(D, '07:00'))
  expect(d.awake.map((s) => s.ms! / MIN)).toEqual([190, 210, 210])
  expect(d.asleepAt).toBe(instant(D, '19:15'))
  expect(d.wakings).toBe(1)
  expect(d.sure).toBe(true)
})

test('an hour nobody noted leaves a question, never a wrong length', () => {
  const open = days([nap(D, '10:10', null), night(D, '19:15', null)], later)
  expect(open.awake).toEqual([{ ms: null }, { ms: null }])
  expect(open.wakings).toBeNull()
  // No nap at all: one long time awake, not confirmed.
  const none = days([night(Y, '19:30', '07:00'), night(D, '18:45', null)], later)
  expect(none.awake.map((s) => s.ms! / HOUR)).toEqual([11.75])
  expect(none.sure).toBe(false)
})

test('today counts up to now, and says when he is asleep', () => {
  const up = night(Y, '19:30', '07:00'), first = nap(D, '10:00', '11:00')
  expect(days([up, first], instant(D, '13:30')).awake).toEqual([{ ms: 3 * HOUR }, { ms: 2.5 * HOUR, running: true }])
  const asleep = days([up, first, nap(D, '14:00', null)], instant(D, '14:40'))
  expect(asleep.naps[1]!.running).toBe(true)
  expect(asleep.awake).toEqual([{ ms: 3 * HOUR }, { ms: 3 * HOUR }, { ms: null }])
})

test('milk is added up over 24 hours, the bottles of the night with the day before them', () => {
  const entries = [night(Y, '19:30', '07:00'), milk(D, '03:00', { ml: 999 }), milk(D, '07:25', { text: '70' }), milk(D, '08:17', { text: '110 ml (fin de son bib)' }),
    milk(D, '19:00', { ml: 120 }), night(D, '19:15', '06:40'), milk(T, '03:10', { ml: 150 }), milk(T, '06:50', { ml: 888 })]
  const d = days(entries, later)
  expect(d.milk).toEqual({ ml: 450, missing: 0, bottles: 4 })
  expect(d.nightMilk).toEqual({ ml: 150, missing: 0, bottles: 1 })
  expect(milkTotal(d, later)).toBe(450)
  // One bottle without a quantity: the total is a minimum, and stays out of the usual figure.
  const some = days([...entries, milk(D, '16:00')], later)
  expect(some.milk).toEqual({ ml: 450, missing: 1, bottles: 5 })
  expect(milkTotal(some, later)).toBeNull()
  expect(milkTotal(d, instant(D, '20:00'))).toBeNull()
})

test('quantities written before there was a field are read, and nothing else is taken for one', () => {
  const read = (text: string) => mlOf(milk(D, '10:00', { text }))
  expect(['120 ml', '90ml', '70', '110 ml (fin de son bib)', 'environ 150 ML', '200 ml dans le lit'].map(read)).toEqual([120, 90, 70, 110, 150, 200])
  expect(['', 'tout bu', 'à 10h30', 'bu en 20 min', '1,150 ml', '3 fois'].map(read)).toEqual([null, null, null, null, null, null])
  expect(mlOf({ ...milk(D, '10:00', { text: '120' }), data: { meal: 'diner', text: '120' } })).toBeNull()
  expect([onlyQuantity('120 ml'), onlyQuantity('120 ml au lit')]).toEqual([true, false])
  // Said once, whether it was typed in the field or in the text.
  expect(say(milk(D, '10:00', { text: '120 ml' })).detail).toBe('120 ml')
  expect(say(milk(D, '10:00', { ml: 110, text: 'fin de son bib' })).detail).toBe('110 ml · fin de son bib')
})

test('a waking tells how he was and how it went, whoever wrote it', () => {
  const wake = (a: string, b: string | null, data: WakeEntry['data'], author = 'A'): WakeEntry => ({ ...base(), author, kind: 'wake', start: inNight(D, a), end: b ? inNight(D, b) : null, data })
  const both = [wake('21:00', null, { mood: 'fort' }), wake('21:04', '21:20', { how: ['caresses'], text: 'Sur le matelas à côté.' }, 'B')]
  const [w] = readWakings(both)
  expect(w).toMatchObject({ mood: 'fort', text: 'Sur le matelas à côté.', how: ['caresses'], aided: true })
  expect(wakingLine(w!)).toBe('21:00, 20 min, caresses, pleurs forts : Sur le matelas à côté.')
  // Corrected as one waking, it reads as one.
  const after = both.map((e) => ({ ...e, data: { ...e.data, ...Object.assign({}, ...editWaking(w!, both, { text: 'Dans les bras.', mood: null }).filter((x) => x.entry.id === e.id).map((x) => x.set.data)) } }))
  expect(readWakings(after)[0]).toMatchObject({ text: 'Dans les bras.' })
  expect(readWakings(after)[0]!.mood).toBeFalsy()
})

test('how he woke up from a night or a nap is told once in the thread, and to the consultant', () => {
  const woke = (e: Entry, mood: Mood): Entry => ({ ...e, data: { ...e.data, mood } }) as Entry
  // A night noted in two pieces: only its last end is getting up.
  const all = [woke(night(Y, '19:30', '02:00'), 'fort'), woke(night(Y, '02:30', '07:00'), 'calme'), woke(nap(D, '10:10', '11:00'), 'pleurs'), night(D, '19:15', null)]
  const [before, n] = buildNights(Y, D, all, []) as [Night, Night]
  expect(before.mood).toBe('calme')
  expect(n.mood).toBeUndefined()
  expect(dailyText(before)).toContain('levé 07:00 (réveil calme)')
  expect(dailyText(n)).toContain('10:10-11:00 (50 min, réveil en pleurs)')
  expect(days(all, later)).toMatchObject({ upMood: 'calme', naps: [{ mood: 'pleurs' }] })
  const told = entryPoints(all.slice(2, 3)).map((p) => p.detail)
  expect(told).toEqual(['jusqu’à 11:00 (50 min)', 'après 50 min, pleurs'])
})

test('the temperature of the room can be all there is to say', () => {
  const note: NoteEntry = { ...base(), kind: 'note', start: instant(D, '19:00'), end: null, data: { text: '', temp: 18.5 } }
  expect(noteWords(note)).toBe('18,5 °C')
  const [n] = buildNights(D, D, [note, milk(T, '03:00', { ml: 150 })], [])
  expect(dailyText(n!)).toContain('- 18,5 °C')
  expect(dailyText(n!)).toContain('Lait la nuit : 03:00 (150 ml)')
})

test('a quantity written in the words is not repeated beside them', () => {
  const words = (data: object) => milkWords(milk(D, '10:00', data))
  expect(words({ text: '120 ml' })).toEqual({ ml: 120 })
  expect(words({ text: '110 ml (fin de son bib)' })).toEqual({ ml: null, text: '110 ml (fin de son bib)' })
  expect(words({ ml: 110, text: '110 ml (fin de son bib)' })).toEqual({ ml: null, text: '110 ml (fin de son bib)' })
  expect(words({ ml: 90, text: 'Bu lentement' })).toEqual({ ml: 90, text: 'Bu lentement' })
  expect(words({ ml: 90, text: '110 ml préparés' })).toEqual({ ml: 90, text: '110 ml préparés' })
})
