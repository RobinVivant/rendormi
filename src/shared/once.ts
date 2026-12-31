import type { Entry, SleepEntry } from './types.ts'

/** Works something out once for each list of entries. A list is never changed in place: a change makes another one. */
export function once<T>(f: (entries: Entry[]) => T): (entries: Entry[]) => T {
  const seen = new WeakMap<Entry[], { of: T }>()
  return (entries) => {
    let known = seen.get(entries)
    if (!known) seen.set(entries, (known = { of: f(entries) }))
    return known.of
  }
}

/** The latest first. */
export const sleepsOf = once((entries) => entries.filter((e): e is SleepEntry => e.kind === 'sleep').sort((a, b) => b.start - a.start))
