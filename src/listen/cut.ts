import { RATE } from '../shared/engines.ts'

/** Loudness of a short stretch. */
export const level = (x: Float32Array, from: number, to: number) => {
  let sum = 0
  for (let i = from; i < to; i++) sum += x[i]! ** 2
  return Math.sqrt(sum / Math.max(1, to - from))
}

/** Seconds heard at once, whatever the length of the note. Four times as many took the precise engine nearly twice the memory, for the same words. Under that, words get lost. */
export const LONGEST = 7
/** Where to stop after `from`: at most `LONGEST` further, where the speaker breathes, so that no word is split. What is left is never a crumb. */
export function endOf(x: Float32Array, from: number): number {
  const left = x.length - from, step = RATE / 10
  if (left <= LONGEST * RATE) return x.length
  const to = from + Math.floor(Math.min(LONGEST * RATE, left * 2 / 3))
  let best = to, least = Infinity
  for (let i = to - Math.floor(LONGEST * RATE / 3); i + step <= to; i += step / 2) {
    const l = level(x, i, i + step)
    if (l <= least) { least = l; best = i + step / 2 }
  }
  return best
}
