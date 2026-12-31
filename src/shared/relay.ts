import type { Entry, FoodEntry, NoteEntry, SleepEntry } from './types.ts'
import { HOUR, dateOf, local, nightOf } from './time.ts'

/** What whoever takes over in the evening would otherwise have to ask. */
export interface Relay { nap?: SleepEntry; meal?: FoodEntry; milk?: FoodEntry; said: NoteEntry[] }

/** From the end of the afternoon until he is in bed, and only with something to pass on. */
export function relayAt(entries: Entry[], now: number): Relay | null {
  const { date, minutes } = local(now)
  if (minutes < 16 * 60 || minutes >= 22 * 60) return null
  if (entries.some((e) => e.kind === 'sleep' && e.data.type === 'nuit' && e.start > now - 24 * HOUR && nightOf(e.start) === date)) return null
  const today = entries.filter((e) => e.start <= now && dateOf(e.start) === date).sort((a, b) => a.start - b.start)
  const food = today.filter((e): e is FoodEntry => e.kind === 'food')
  const relay: Relay = {
    nap: today.findLast((e): e is SleepEntry => e.kind === 'sleep' && e.data.type === 'sieste'),
    meal: food.findLast((e) => e.data.meal !== 'lait'),
    milk: food.findLast((e) => e.data.meal === 'lait'),
    said: today.filter((e): e is NoteEntry => e.kind === 'note' && e.data.place === 'creche' && Boolean(e.data.text)),
  }
  return relay.nap || relay.meal || relay.milk || relay.said.length ? relay : null
}
