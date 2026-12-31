export const TZ = 'Europe/Paris'
export const MIN = 60_000
export const HOUR = 60 * MIN

const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

const DAY = 24 * HOUR
const kept = <T,>(f: (k: number) => T) => {
  const seen = new Map<number, T>()
  return (k: number): T => {
    let v = seen.get(k)
    if (v === undefined) seen.set(k, (v = f(k)))
    return v
  }
}

/** Paris minus UTC, from the system calendar. It only changes on a whole UTC hour. */
const hourOffset = kept((hour) => {
  const p: Record<string, string> = {}
  for (const { type, value } of parts.formatToParts(hour * HOUR)) p[type] = value
  return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - hour * HOUR
})
/** The calendar is slow to ask, so one answer serves the day, except the two days clocks change. */
const dayOffset = kept((day) => (hourOffset(day * 24) === hourOffset(day * 24 + 24) ? hourOffset(day * 24) : null))
const offset = (ts: number) => dayOffset(Math.floor(ts / DAY)) ?? hourOffset(Math.floor(ts / HOUR))
const isoDay = kept((day) => new Date(day * DAY).toISOString().slice(0, 10))

/** Wall clock in Paris: calendar date and minutes since midnight. */
export function local(ts: number): { date: string; minutes: number } {
  const wall = ts + offset(ts)
  const day = Math.floor(wall / DAY)
  return { date: isoDay(day), minutes: Math.floor((wall - day * DAY) / MIN) }
}

export const dateOf = (ts: number) => local(ts).date

export function addDays(date: string, n: number): string {
  return isoDay(Date.parse(date) / DAY + n)
}

/** Instant of a Paris wall-clock time. Two passes settle the hour around a DST change. */
export function instant(date: string, hhmm: string): number {
  const wall = Date.parse(`${date}T${hhmm}:00Z`)
  return wall - offset(wall - offset(wall))
}

/** 02:30 does not exist on the night clocks go forward. */
export const exists = (ts: number, hhmm: string) => hm(ts) === hhmm

/** A night belongs to the date of its bedtime: noon to noon. */
export function nightOf(ts: number): string {
  const { date, minutes } = local(ts)
  return minutes < 720 ? addDays(date, -1) : date
}

/** Instant of a time inside a night: 23:10 is on its date, 03:10 on the next one. */
export const inNight = (night: string, hhmm: string) =>
  instant(hhmm < '12:00' ? addDays(night, 1) : night, hhmm)

export const nightWindow = (night: string): [number, number] =>
  [instant(night, '12:00'), instant(addDays(night, 1), '12:00')]

/** Position on a 24-hour strip, 0 to 1, by wall clock. Noon to noon unless another first hour is given. */
export function onStrip(day: string, ts: number, firstHour = 12): number {
  const { date, minutes } = local(ts)
  const days = (Date.parse(date) - Date.parse(day)) / (24 * HOUR)
  return Math.min(1, Math.max(0, (minutes + days * 1440 - firstHour * 60) / 1440))
}

export function hm(ts: number): string {
  const { minutes } = local(ts)
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

export function duration(ms: number): string {
  const m = Math.round(ms / MIN)
  if (m < 60) return `${m} min`
  return m % 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m / 60} h`
}

const at = (date: string) => Date.parse(`${date}T12:00:00Z`)
const day = (o: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', ...o })
  return (date: string) => f.format(at(date))
}
export const longDate = day({ weekday: 'long', day: 'numeric', month: 'long' })
export const weekday = day({ weekday: 'long' })
export const shortDate = day({ weekday: 'short', day: 'numeric' })
export const dayMonth = day({ day: 'numeric', month: 'short' })
export const nightName = (night: string) => `Nuit de ${weekday(night)} à ${weekday(addDays(night, 1))}`
