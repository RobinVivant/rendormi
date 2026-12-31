import type { Entry, Patch } from './types.ts'

/** When each field was last set. Data fields are listed by name next to `start` and `end`. */
export type Stamps = Record<string, number>

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export function stampsOf(e: Pick<Entry, 'data'>, at: number): Stamps {
  return Object.fromEntries(['start', 'end', ...Object.keys(e.data)].map((k) => [k, at]))
}

/** Applies a change field by field. A field set later by someone else keeps its value. */
export function merge<E extends Entry>(entry: E, set: Patch, at: number, stamps: Stamps = {}): { entry: E; stamps: Stamps } {
  const next = { ...entry, data: { ...entry.data } as Record<string, unknown> }
  const seen = { ...stamps }
  const wins = (field: string) => {
    if (at < (seen[field] ?? 0)) return false
    seen[field] = at
    return true
  }
  if (set.start !== undefined && wins('start')) next.start = set.start
  if (set.end !== undefined && wins('end')) next.end = set.end
  for (const [k, v] of Object.entries(set.data ?? {})) {
    if (!wins(k)) continue
    if (v === null || v === undefined) delete next.data[k]
    else next.data[k] = v
  }
  // With no known beginning, the entry sits at the time he fell back asleep.
  if (next.data.unknownStart && next.end !== null) next.start = next.end
  next.updatedAt = Math.max(entry.updatedAt, at)
  return { entry: next as unknown as E, stamps: seen }
}

/** The fields that differ, or null when nothing changed. */
export function diff(entry: Entry, next: { start: number; end: number | null; data: object }): Patch | null {
  const set: Patch = {}
  if (next.start !== entry.start) set.start = next.start
  if (next.end !== entry.end) set.end = next.end
  const old = entry.data as unknown as Record<string, unknown>
  const now = next.data as Record<string, unknown>
  const data: Record<string, unknown> = {}
  for (const k of new Set([...Object.keys(old), ...Object.keys(now)])) if (!same(old[k], now[k])) data[k] = now[k] ?? null
  if (Object.keys(data).length) set.data = data
  return Object.keys(set).length ? set : null
}
