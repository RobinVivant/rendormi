import type { Entry } from './types.ts'
import { once, sleepsOf } from './once.ts'
import { HOUR } from './time.ts'
import { sleepAt } from './tap.ts'
import { wakingAt } from './wakings.ts'

/** `night`: the night is under way, whether he sleeps or not. `since`: when this state began. */
export interface Moment { state: 'asleep' | 'awake' | 'unknown'; night: boolean; since: number | null }

const wakesOf = once((entries) => entries.filter((e) => e.kind === 'wake'))
const lastEnd = (list: Entry[], at: number) => list.reduce((last, { end }) => (end !== null && end <= at && end > last ? end : last), 0)

/**
 * What the child was doing at a moment, or unknown when nothing noted says so.
 * Every screen asks here, so two of them never say the opposite.
 */
export function momentAt(entries: Entry[], at: number): Moment {
  const sleep = sleepAt(entries, at), waking = wakingAt(entries, at)
  const night = sleep?.data.type === 'nuit'
  if (waking) return { state: 'awake', night, since: waking.start }
  if (sleep) return { state: 'asleep', night, since: Math.max(sleep.start, lastEnd(wakesOf(entries), at)) }
  const woke = lastEnd(sleepsOf(entries), at)
  return woke && at - woke < 14 * HOUR ? { state: 'awake', night, since: woke } : { state: 'unknown', night, since: null }
}
