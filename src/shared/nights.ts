import type { Amount, Coverage, DayStatus, Entry, Followed, FoodEntry, Meal, Mood, NoteEntry, Plan, Settle, SleepEntry, Tag } from './types.ts'
import { HOUR, addDays, dateOf, local, nightOf } from './time.ts'
import { readWakings, type Aided, type Waking } from './wakings.ts'

export interface Night {
  /** Date of the bedtime. */
  date: string
  coverage: Coverage | null
  asleepAt: number | null
  upAt: number | null
  how: Settle[]
  /** When he got up. */
  mood?: Mood
  wakings: Waking[]
  /** Only on a night confirmed complete. `atLeast` when an unknown time could hide a longer stretch. */
  longest: { ms: number; atLeast: boolean } | null
  awakeMs: number | null
  nightMilks: FoodEntry[]
  /** Naps of the calendar day before this night. */
  naps: SleepEntry[]
  napsCoverage: Coverage | null
  napMs: number | null
  /** From the end of the last nap to falling asleep for the night. */
  lastWindow: number | null
  meals: Partial<Record<Exclude<Meal, 'lait'>, Amount | null>>
  food: FoodEntry[]
  notes: NoteEntry[]
  tags: Tag[]
  /** Whether what was planned could be done. */
  followed: Followed | null
  /** Safe to count: the parents confirmed it and both ends are known. */
  usable: boolean
}

const byStart = (a: Entry, b: Entry) => a.start - b.start
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

function longestStretch(from: number, to: number, wakings: Waking[]): Night['longest'] {
  let since: number | null = from
  let best = 0
  let atLeast = false
  const close = (until: number | null) => {
    if (since === null || until === null) atLeast = true
    else best = Math.max(best, until - since)
  }
  for (const w of wakings) {
    close(w.startKnown ? w.start : null)
    since = w.end
  }
  close(to)
  return best > 0 ? { ms: best, atLeast } : null
}

/** Milk given during a noted night, or at an hour that can only be the night. The bottle he fell asleep with is the evening's. */
export function isNightMilk(e: Entry, all: Entry[]): boolean {
  if (e.kind !== 'food' || e.data.meal !== 'lait') return false
  const h = local(e.start).minutes / 60
  return h >= 22 || h < 5 || all.some((s) => s.kind === 'sleep' && s.data.type === 'nuit' && s.start < e.start && e.start < (s.end ?? s.start + 16 * HOUR))
}

export function buildNight(date: string, all: Entry[], days: DayStatus[]): Night {
  const status = days.find((d) => d.date === date)
  const sorted = [...all].sort(byStart)
  const night = sorted.filter((e) => nightOf(e.start) === date)
  const day = sorted.filter((e) => dateOf(e.start) === date)

  const sleeps = night.filter((e): e is SleepEntry => e.kind === 'sleep' && e.data.type === 'nuit')
  const first = sleeps[0]
  const last = sleeps.at(-1)
  const asleepAt = first?.start ?? null
  const upAt = last?.end ?? null
  const wakings = readWakings(night).filter((w) =>
    (asleepAt === null || w.start >= asleepAt) && (upAt === null || w.start < upAt))
  // A night noted in two pieces: the gap is a waking nobody described.
  for (let i = 1; i < sleeps.length; i++) {
    const end = sleeps[i - 1]!.end
    if (end !== null && end < sleeps[i]!.start)
      wakings.push({ ids: [], start: end, startKnown: true, end: sleeps[i]!.start, how: [], aided: null })
  }
  wakings.sort((a, b) => a.start - b.start)

  const naps = day.filter((e): e is SleepEntry => e.kind === 'sleep' && e.data.type === 'sieste')
  const napsCoverage = status?.naps ?? null
  const napsKnown = napsCoverage === 'complete' && naps.every((n) => n.end !== null)
  const food = day.filter((e): e is FoodEntry => e.kind === 'food' && !isNightMilk(e, all))
  const nightMilks = night.filter((e): e is FoodEntry => isNightMilk(e, all))
  const notes = day.filter((e): e is NoteEntry => e.kind === 'note' && Boolean(e.data.text || e.data.tags?.length || e.data.temp))
  const meals: Night['meals'] = {}
  for (const f of food) if (f.data.meal !== 'lait') meals[f.data.meal] = f.data.amount ?? null
  const coverage = status?.night ?? null
  const lastNap = naps.at(-1)
  const usable = coverage === 'complete' && asleepAt !== null && upAt !== null

  return {
    date, coverage, asleepAt, upAt,
    how: first?.data.how ?? [],
    mood: upAt === null ? undefined : last?.data.mood,
    wakings,
    longest: usable ? longestStretch(asleepAt, upAt, wakings) : null,
    awakeMs: wakings.every((w) => w.startKnown && w.end !== null) ? sum(wakings.map((w) => w.end! - w.start)) : null,
    nightMilks, naps, napsCoverage,
    napMs: napsKnown ? sum(naps.map((n) => n.end! - n.start)) : null,
    lastWindow: napsKnown && lastNap && asleepAt !== null ? asleepAt - lastNap.end! : null,
    meals, food, notes,
    tags: [...new Set(notes.flatMap((n) => n.data.tags ?? []))],
    followed: status?.followed ?? null,
    usable,
  }
}

export function buildNights(from: string, to: string, entries: Entry[], days: DayStatus[]): Night[] {
  const out: Night[] = []
  // Sorted by day once, so a night only reads the days around it and not the whole history.
  const byDay = new Map<string, Entry[]>()
  for (const e of entries) {
    const d = dateOf(e.start)
    const list = byDay.get(d)
    if (list) list.push(e)
    else byDay.set(d, [e])
  }
  for (let d = from; d <= to; d = addDays(d, 1))
    out.push(buildNight(d, [-1, 0, 1].flatMap((n) => byDay.get(addDays(d, n)) ?? []), days))
  return out
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

export type Metric = (n: Night) => number | null
const count = (n: Night, want: Aided) => n.wakings.filter((w) => w.aided === want).length

/** Each metric answers null rather than guess, night by night. */
export const METRICS = {
  wakings: (n) => (n.usable ? n.wakings.length : null),
  // One waking without a noted ending makes the split unknown for that night.
  aided: (n) => (n.usable && !count(n, null) ? count(n, true) : null),
  alone: (n) => (n.usable && !count(n, null) ? count(n, false) : null),
  awake: (n) => (n.usable ? n.awakeMs : null),
  longest: (n) => (n.usable && n.longest && !n.longest.atLeast ? n.longest.ms : null),
  naps: (n) => n.napMs,
  lastWindow: (n) => n.lastWindow,
  nightMilks: (n) => (n.usable ? n.nightMilks.length : null),
} satisfies Record<string, Metric>
export type MetricName = keyof typeof METRICS

export interface Summary { value: number | null; nights: number }
const MIN_NIGHTS = 3

export function summarize(nights: Night[], metric: Metric): Summary {
  const xs = nights.map(metric).filter((x): x is number => x !== null)
  return { value: xs.length >= MIN_NIGHTS ? median(xs) : null, nights: xs.length }
}

/** Median of the seven nights ending at each night, null below four usable nights. */
export function rolling(nights: Night[], metric: Metric): (number | null)[] {
  return nights.map((_, i) => {
    const xs = nights.slice(Math.max(0, i - 6), i + 1).map(metric).filter((x): x is number => x !== null)
    return xs.length >= 4 ? median(xs) : null
  })
}

export interface Comparison { before: Night[]; after: Night[]; tagsBefore: number; tagsAfter: number }

/** The plans that change something from a night on: a question does not. */
export const changes = <T extends { asks?: boolean }>(plans: T[]): T[] => plans.filter((p) => !p.asks)
/** The ones that still hold. Only these are compared: with everything ever tried, no plan would have three nights to itself. */
export const underWay = <T extends { asks?: boolean; done?: object }>(plans: T[]): T[] => changes(plans).filter((p) => !p.done)
/** How many wakings were noted without how they ended. */
export const unclear = (nights: Night[]) => nights.reduce((n, { wakings }) => n + wakings.filter((w) => w.aided === null).length, 0)

/** Last seven confirmed nights before a plan, against the latest seven since, up to the next plan. */
export function aroundPlan(plan: Pick<Plan, 'from'>, plans: Pick<Plan, 'from'>[], nights: Night[]): Comparison {
  const next = plans.filter((p) => p.from > plan.from).map((p) => p.from).sort()[0]
  const usable = nights.filter((n) => n.usable)
  const before = usable.filter((n) => n.date < plan.from).slice(-7)
  const after = usable.filter((n) => n.date >= plan.from && (!next || n.date < next)).slice(-7)
  const tagged = (ns: Night[]) => ns.filter((n) => n.tags.length).length
  return { before, after, tagsBefore: tagged(before), tagsAfter: tagged(after) }
}
