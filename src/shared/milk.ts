import type { Entry, FoodEntry } from './types.ts'
import { HOUR } from './time.ts'
import { SAME } from './wakings.ts'

/** A quantity written by hand before there was a field for it: « 120 ml », « 90ml (fin du biberon) », or just « 70 ». */
const WRITTEN = /(?:^|[^\d,.])(\d{2,3})\s*(?:ml|cc)\b/i
const ONLY = /^\s*(\d{2,3})\s*(?:ml|cc)?\s*\.?\s*$/i
export const onlyQuantity = (text: string | undefined) => ONLY.test(text ?? '')

/** How much milk was drunk, or null when nobody said. */
export function mlOf(f: FoodEntry): number | null {
  if (f.data.meal !== 'lait') return null
  const said = f.data.ml ?? Number((f.data.text?.match(ONLY) ?? f.data.text?.match(WRITTEN))?.[1])
  return said ? said : null
}

/** The quantity and the words to show beside it, never the same number twice. */
export function milkWords(f: FoodEntry): { ml: number | null; text?: string } {
  const ml = mlOf(f), text = f.data.text
  if (ml === null || !text) return { ml, text }
  if (onlyQuantity(text)) return { ml }
  return { ml: Number(text.match(WRITTEN)?.[1]) === ml ? null : ml, text }
}

/** `missing`: bottles without a quantity, so the total is only a minimum. */
export interface Milk { ml: number; missing: number; bottles: number }
export function milkOf(foods: FoodEntry[]): Milk {
  const given = foods.filter((f) => f.data.meal === 'lait')
  const known = given.map(mlOf).filter((x) => x !== null)
  return { ml: known.reduce((a, b) => a + b, 0), missing: given.length - known.length, bottles: given.length }
}

/** A quantity told with a sleep or a waking is a bottle of its own, so it counts with the others. Its name says what it goes with. */
export const bottleOf = (id: string) => `lait-${id}`
export const isTold = (m: Entry) => m.id.startsWith(bottleOf(''))

/** The bottle he fell asleep with at `asleep`: the one told there, or else one noted by itself shortly before. `woke`: when the waking began. */
export function bottleWith(entries: Entry[], ids: string[], asleep: number, woke?: number): FoodEntry | undefined {
  const milks = entries.filter((e): e is FoodEntry => e.kind === 'food' && e.data.meal === 'lait')
  const from = woke === undefined ? asleep - HOUR : woke - SAME
  return milks.find((m) => ids.some((id) => m.id === bottleOf(id)))
    ?? milks.filter((m) => !isTold(m) && m.start >= from && m.start <= asleep + SAME).sort((a, b) => b.start - a.start)[0]
}
