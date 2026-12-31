import type { Plan } from './types.ts'
import { changes, METRICS, summarize, type Metric, type Night, type Summary } from './nights.ts'
import { addDays, local } from './time.ts'

/** The Monday of that week. */
export const mondayOf = (date: string) => addDays(date, -((Date.parse(date) / 86_400_000 + 3) % 7))

/** Minutes between noon and falling asleep, so a median never jumps at midnight. */
const bed: Metric = (n) => (n.usable && n.asleepAt !== null ? (local(n.asleepAt).minutes + 720) % 1440 : null)
export const bedTime = (sinceNoon: number) => {
  const m = Math.round(sinceNoon + 720) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

export interface Week { from: string; to: string; nights: number; confirmed: number; figures: Record<'aided' | 'wakings' | 'awake' | 'longest' | 'bed' | 'naps', Summary>; plans: Plan[] }
/**
 * One line per calendar week, with the plans that started in it. Under three confirmed nights a figure stays unknown, as everywhere else.
 * No plan is left out: the first line also has those from before the first night, and a week with only a plan so far has its own.
 */
export function weeksOf(nights: Night[], plans: Plan[], today: string): Week[] {
  const by = new Map<string, Night[]>()
  for (const n of nights) by.set(mondayOf(n.date), [...(by.get(mondayOf(n.date)) ?? []), n])
  const tried = changes(plans).filter((p) => p.from <= today).sort((a, b) => a.from.localeCompare(b.from)), first = mondayOf(nights[0]?.date ?? today)
  for (const p of tried) if (p.from > first && !by.has(mondayOf(p.from))) by.set(mondayOf(p.from), [])
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([from, ns]) => {
    const to = addDays(from, 6), last = ns.at(-1)?.date ?? today
    return {
      from: ns[0]?.date ?? from, to: ns.length && to > last ? last : to > today ? today : to, nights: ns.length, confirmed: ns.filter((n) => n.usable).length,
      figures: { aided: summarize(ns, METRICS.aided), wakings: summarize(ns, METRICS.wakings), awake: summarize(ns, METRICS.awake), longest: summarize(ns, METRICS.longest), bed: summarize(ns, bed), naps: summarize(ns, METRICS.naps) },
      plans: tried.filter((p) => (p.from >= from || from === first) && p.from <= to),
    }
  })
}
