import type { Entry, Followed, FoodEntry, Mood, Settle, SleepEntry } from './types.ts'
import { addDays, dateOf, instant } from './time.ts'
import type { Night } from './nights.ts'
import { milkOf, type Milk } from './milk.ts'
import { sleepAt } from './tap.ts'

/** Time awake. `ms` is null when one end was not noted. `running`: it is not over. */
export interface Stretch { ms: number | null; running?: boolean }
/** `mood`: when he woke up. */
export interface DayNap { start: number; end: number | null; running: boolean; mood?: Mood }
/**
 * A day as a consultant reads it: from getting up to breakfast the next morning,
 * never cut at midnight, which means nothing for a child's sleep.
 */
export interface Day {
  date: string
  upAt: number | null
  upMood?: Mood
  naps: DayNap[]
  /** Before each nap, then before the night: always one more than the naps. */
  awake: Stretch[]
  asleepAt: number | null
  /** How he fell asleep for the night. */
  how: Settle[]
  wakings: number | null
  /** Time awake during that night. null when one end of a waking was not noted, or the night not confirmed. */
  awakeMs: number | null
  followed: Followed | null
  /** From getting up to getting up: the bottle of the next morning counts with the next day only. */
  milk: Milk
  nightMilk: Milk
  /** The morning it ends with. `meal`: breakfast, or else the first milk. `waiting`: that morning has not come yet. */
  next: { upAt: number | null; meal: FoodEntry | null; waiting: boolean }
  /** The parents said every nap is there. Until then the times awake can hide one. */
  sure: boolean
}

/** When nobody noted getting up. */
const MORNING = '06:00'
/** A first milk after that is no breakfast. */
const LATE = '10:00'

/** `nights` holds the night before and the night after each day. The current day has no night yet. */
export function buildDays(from: string, to: string, nights: Night[], entries: Entry[], now: number): Day[] {
  const by = new Map(nights.map((n) => [n.date, n]))
  const today = dateOf(now)
  const foods = entries.filter((e): e is FoodEntry => e.kind === 'food' && e.data.meal === 'lait')
  const under = sleepAt(entries, now)
  const fed = entries.filter((e): e is FoodEntry => e.kind === 'food').sort((a, b) => a.start - b.start)
  const out: Day[] = []
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const night = by.get(date)
    const before = by.get(addDays(date, -1))
    const upAt = before?.upAt ?? null
    const asleepAt = night?.asleepAt ?? null
    const naps = (night?.naps ?? entries.filter((e): e is SleepEntry => e.kind === 'sleep' && e.data.type === 'sieste' && dateOf(e.start) === date))
      .toSorted((a, b) => a.start - b.start)
      .map((n) => ({ start: n.start, end: n.end, running: n.end === null && under?.id === n.id, mood: n.data.mood }))
    const live = date === today
    const awake: Stretch[] = []
    let since = upAt
    for (const n of naps) {
      awake.push({ ms: since === null ? null : Math.max(0, n.start - since) })
      since = n.end
    }
    if (asleepAt !== null) awake.push({ ms: since === null ? null : Math.max(0, asleepAt - since) })
    // Today, up to now, unless he sleeps.
    else awake.push(live && since !== null && !under ? { ms: Math.max(0, now - since), running: true } : { ms: null })
    const start = upAt ?? instant(date, MORNING)
    const end = night?.upAt ?? instant(addDays(date, 1), MORNING)
    const given = foods.filter((f) => f.start >= start && f.start < end)
    const after = addDays(date, 1), morning = fed.filter((f) => dateOf(f.start) === after)
    const meal = morning.find((f) => f.data.meal === 'petit-dejeuner') ?? morning.find((f) => f.data.meal === 'lait' && f.start >= end && f.start < instant(after, LATE)) ?? null
    out.push({
      date, upAt, upMood: before?.mood, naps, awake, asleepAt, how: night?.how ?? [],
      wakings: night?.usable ? night.wakings.length : null,
      awakeMs: night?.usable ? night.awakeMs : null,
      followed: night?.followed ?? null,
      milk: milkOf(given),
      nightMilk: milkOf(asleepAt === null ? [] : given.filter((f) => f.start > asleepAt)),
      next: { upAt: night?.upAt ?? null, meal, waiting: live || (after === today && under?.data.type === 'nuit') },
      sure: night?.napsCoverage === 'complete',
    })
  }
  return out
}

/** Safe to count in a summary: every bottle has its quantity, and the day is over. */
export const milkTotal = (d: Day, now: number) =>
  d.milk.bottles && !d.milk.missing && now > instant(addDays(d.date, 1), '09:00') ? d.milk.ml : null
