import type { Entry, FoodEntry, Patch, SleepEntry, TapAction, WakeEntry } from './types.ts'
import { HE } from './child.ts'
import { HOUR, MIN, hm, local } from './time.ts'
import { sleepsOf } from './once.ts'
import { SAME, wakingAt } from './wakings.ts'

/** The same person pressing twice. */
const TWICE = 2 * MIN
/** The night screen opens under the finger that noted the bedtime, with « Réveillé » in the same place. */
const SLIP = 10_000
/** Both parents pressing the shortcut for the same waking. */
const SAME_TOGGLE = 90_000

export type Change = { type: 'create'; entry: Entry } | { type: 'patch'; entry: Entry; set: Patch }
/** `target`: the entry this press joined, when it created none of its own. */
export interface TapResult { changes: Change[]; message: string; target?: string }

const clock = (ts: number) => local(ts).minutes / 60
export const isBedtime = (ts: number) => clock(ts) >= 18.5 || clock(ts) < 5
const isDeepNight = (ts: number) => clock(ts) >= 22 || clock(ts) < 6

/** Past this, a sleep nobody ended was forgotten. A nap never runs into bedtime. */
const longest = (s: SleepEntry, at: number) =>
  s.data.type === 'nuit' ? 16 * HOUR : isBedtime(at) ? 1.5 * HOUR : 4 * HOUR

const latest = <E extends Entry>(xs: E[], at: number) =>
  xs.filter((x) => x.start <= at).sort((a, b) => b.start - a.start)[0]

/** The sleep under way at that moment, including one that was closed since. */
export function sleepAt(entries: Entry[], at: number): SleepEntry | undefined {
  const s = sleepsOf(entries).find((e) => e.start <= at)
  return s && (s.end === null ? at - s.start <= longest(s, at) : s.end > at) ? s : undefined
}
/** The bottle given around that moment. Two this close are one, whoever noted it. */
export const milkAt = (entries: Entry[], at: number) =>
  entries.filter((e): e is FoodEntry => e.kind === 'food' && e.data.meal === 'lait' && Math.abs(e.start - at) <= SAME)
    .sort((a, b) => Math.abs(a.start - at) - Math.abs(b.start - at))[0]
/** The same, when it is only a press: details written by hand complete it instead of adding a second bottle. */
export const bareMilk = (entries: Entry[], at: number) => milkAt(entries.filter((e) => Object.keys(e.data).length === 1), at)
/** The night already ended, so the early hours belong to the day. */
export const nightOver = (entries: Entry[], at: number) =>
  entries.some((e) => e.kind === 'sleep' && e.data.type === 'nuit' && e.end !== null && e.end <= at && at - e.end < 6 * HOUR)

/**
 * Turns one press into changes. Pure: the phone runs it for an instant answer
 * and the server runs it again on the real state. A press can arrive hours late,
 * so it is read against its own moment, and it always leaves a trace.
 */
export function applyTap(entries: Entry[], action: TapAction, at: number, id: string, author: string, as?: SleepEntry['data']['type'], { fem } = HE): TapResult {
  const base = { id, start: at, author, updatedAt: at }
  const wakes = entries.filter((e): e is WakeEntry => e.kind === 'wake')
  const sleeps = entries.filter((e): e is SleepEntry => e.kind === 'sleep')
  const sleep = sleepAt(entries, at)
  const waking = wakingAt(entries, at)

  const create = (entry: Entry, what: string): TapResult => ({ changes: [{ type: 'create', entry }], message: `Noté ${hm(at)}, ${what}` })
  const close = (entry: SleepEntry, end: number, what: string): TapResult =>
    ({ changes: [{ type: 'patch', entry, set: { end } }], message: `Noté ${hm(end)}, ${what}`, target: entry.id })
  const already = (what: string, target?: string): TapResult => ({ changes: [], message: `Déjà noté, ${what}`, target })
  /** Nothing to attach the press to: keep it as a remark rather than drop it. */
  const mark = (what: string) => create(
    { ...base, kind: 'note', end: null, data: { text: `Repère « ${what} », sans sommeil noté à ce moment` } }, `${what}, à préciser`)
  const near = (ts: number | null | undefined, within = SAME) => typeof ts === 'number' && Math.abs(ts - at) <= within

  if (action === 'milk') {
    const given = milkAt(entries, at)
    if (given) return already(`lait à ${hm(given.start)}`, given.id)
    return create({ ...base, kind: 'food', end: null, data: { meal: 'lait' } }, 'lait')
  }

  if (action === 'toggle') {
    const last = Math.max(0, ...[...sleeps, ...wakes].flatMap((e) => [e.start, e.end ?? 0]).filter((t) => t <= at))
    if (at - last < SAME_TOGGLE) return already(waking || !sleep ? `réveillé${fem}` : `endormi${fem}`)
    action = waking ? 'asleep' : sleep || (isDeepNight(at) && !nightOver(entries, at)) ? 'awake' : 'down'
  }

  /** Something opposite was noted in between, so this press is a new event. */
  const since = (ts: number, ends: boolean) => wakes.some((w) => Boolean(w.data.unknownStart) === ends && w.start > ts && w.start <= at)

  if (action === 'awake') {
    const twice = wakes.find((w) => w.author === author && !w.data.unknownStart && near(w.start, TWICE) && !since(w.start, true))
    if (twice) return already(`réveillé${fem} à ${hm(twice.start)}`, twice.id)
    if (sleep?.data.type === 'sieste') {
      if (sleep.end === null) return close(sleep, at, 'fin de sieste')
      return near(sleep.end) ? already(`fin de sieste à ${hm(sleep.end)}`, sleep.id) : mark(`réveillé${fem}`)
    }
    if (sleep?.author === author && at - sleep.start < SLIP) return already(`endormi${fem} à ${hm(sleep.start)}`, sleep.id)
    if (!sleep) {
      const over = latest(sleeps, at)
      if (near(over?.end)) return already(`réveillé${fem} à ${hm(over!.end!)}`, over!.id)
      if (!isBedtime(at)) return mark(`réveillé${fem}`)
    }
    return create({ ...base, kind: 'wake', end: null, data: {} }, `réveillé${fem}`)
  }

  if (action === 'asleep') {
    const twice = wakes.find((w) => w.author === author && near(w.end, TWICE) && !since(w.end!, false))
    if (twice) return already(`rendormi${fem} à ${hm(twice.end!)}`, twice.id)
    if (sleep && (sleep.data.type === 'sieste' || near(sleep.start, TWICE))) return already(`endormi${fem} à ${hm(sleep.start)}`, sleep.id)
    if (sleep || waking || isDeepNight(at))
      return create({ ...base, kind: 'wake', end: at, data: { unknownStart: true } }, `rendormi${fem}${waking ? '' : ', heure du réveil à compléter'}`)
    action = 'down'
  }

  if (action === 'down') {
    const same = sleep ?? sleeps.find((s) => s.start > at && near(s.start))
    if (same) return already(`endormi${fem} à ${hm(same.start)}`, same.id)
    return create({ ...base, kind: 'sleep', end: null, data: { type: as ?? (isBedtime(at) ? 'nuit' : 'sieste') } }, `endormi${fem}`)
  }

  const night = latest(sleeps.filter((s) => s.data.type === 'nuit'), at)
  if (!night || at - night.start > 16 * HOUR) return mark(`levé${fem}`)
  if (night.end !== null) return already(`levé${fem} à ${hm(night.end)}`, night.id)
  // He never went back to sleep: the night ended when he woke up, not when the parent pressed.
  return close(night, waking?.end === null && at - waking.start <= HOUR ? waking.start : at, `levé${fem}`)
}
