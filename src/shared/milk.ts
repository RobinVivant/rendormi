import type { FoodEntry } from './types.ts'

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
