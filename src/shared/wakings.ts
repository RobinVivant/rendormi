import type { Entry, Mood, Patch, Settle, WakeEntry } from './types.ts'
import { once, sleepsOf } from './once.ts'
import { HOUR, MIN } from './time.ts'

/** true: someone helped. false: alone. null: not noted, which is not "alone". */
export type Aided = boolean | null
export interface Waking { ids: string[]; start: number; startKnown: boolean; end: number | null; how: Settle[]; aided: Aided; mood?: Mood; /** How it went, in the parents' words. */ text?: string }

/** Two marks this close, with nothing in between, describe the same moment. */
export const SAME = 10 * MIN
/** Past this, a waking without an end was forgotten, not endless. */
export const LONGEST_WAKING = 3 * HOUR

export const aided = (how: Settle[] | undefined): Aided =>
  !how?.length ? null : how.some((h) => h !== 'seul')

interface Draft extends Waking { ended: Set<string>; fixed: boolean; longest: number }

function joins(w: Draft, e: WakeEntry): boolean {
  if (w.end !== null && e.start < w.end) return true
  if (e.data.unknownStart) {
    if (w.end === null) return e.start - w.start <= w.longest
    return e.start === w.end || (e.start - w.end <= SAME && !w.ended.has(e.author))
  }
  return w.end === null && e.start - w.start <= SAME
}

/**
 * Rebuilds wakings from what was noted. A press at night is stored as it is: "awake"
 * has no end, "asleep" has no beginning. They are paired here, by time and never by
 * order of arrival, so a phone that syncs hours late changes nothing to the result.
 * One waking noted by both parents counts once.
 */
export const readWakings = (entries: Entry[]): Waking[] => pair(entries).map(({ ended, fixed, longest, ...w }) => w)

/** `step` hears what is known after each note, in the order of the night. */
function pair(entries: Entry[], step?: (note: WakeEntry, last: Draft) => void): Draft[] {
  const wakes = entries.filter((e): e is WakeEntry => e.kind === 'wake')
    .sort((a, b) => a.start - b.start || Number(a.data.unknownStart ?? false) - Number(b.data.unknownStart ?? false) || a.id.localeCompare(b.id))
  const out: Draft[] = []
  for (const e of wakes) {
    let w = out.at(-1)
    if (!w || !joins(w, e)) {
      w = { ids: [], start: e.start, startKnown: !e.data.unknownStart, end: null, how: [], aided: null, ended: new Set(), fixed: false, longest: LONGEST_WAKING }
      out.push(w)
    }
    w.ids.push(e.id)
    if (e.end !== null) {
      // An end corrected by hand is not moved by a press that arrives later.
      if (e.data.fixedEnd && !w.fixed) w.end = e.end
      else if (!w.fixed) w.end = Math.max(w.end ?? 0, e.end)
      w.fixed ||= Boolean(e.data.fixedEnd)
      w.ended.add(e.author)
    }
    // A beginning set by hand is trusted, even for a very long waking.
    if (e.data.fixedStart) w.longest = 8 * HOUR
    w.how = [...new Set([...w.how, ...(e.data.how ?? [])])]
    w.aided = aided(w.how)
    w.mood = e.data.mood ?? w.mood
    // Each parent can tell it. Said the same twice, it is read once.
    if (e.data.text && !w.text?.includes(e.data.text)) w.text = [w.text, e.data.text].filter(Boolean).join(' / ')
    step?.(e, w)
  }
  return out
}

/** A change to make to one of the entries behind a waking. */
export interface WakingEdit { entry: WakeEntry; set: Patch }

/**
 * Corrects a waking as the reader sees it, whatever notes it was built from.
 * Only the corrected field is written, so an outdated screen cannot undo the rest.
 */
export function editWaking(w: Waking, entries: Entry[], change: { start?: number; end?: number; how?: Settle[]; mood?: Mood | null; text?: string }): WakingEdit[] {
  const parts = entries.filter((e): e is WakeEntry => e.kind === 'wake' && w.ids.includes(e.id)).sort((a, b) => a.start - b.start)
  const starts = parts.filter((e) => !e.data.unknownStart)
  const out: WakingEdit[] = []
  if (change.start !== undefined) {
    const start = change.start
    if (!starts.length && parts[0]) out.push({ entry: parts[0], set: { start, data: { unknownStart: null } } })
    for (const entry of starts) out.push({ entry, set: { start, data: { fixedStart: true } } })
  }
  if (change.end !== undefined) {
    const end = change.end
    for (const entry of parts) {
      const late = !entry.data.unknownStart && entry.start >= end
      out.push({ entry, set: { end, ...(late && { start: w.start }), data: { fixedEnd: true } } })
    }
  }
  if (change.how) for (const entry of parts) out.push({ entry, set: { data: { how: change.how } } })
  if (change.mood !== undefined) for (const entry of parts) out.push({ entry, set: { data: { mood: change.mood } } })
  if (change.text !== undefined) for (const entry of parts) out.push({ entry, set: { data: { text: change.text || null } } })
  return out
}

/** The last waking as it was known after each note. The thread asks at every line, so the notes are paired once. */
const known = once((entries) => {
  const out: { from: number; start: number; end: number | null }[] = []
  pair(entries, (note, { start, end }) => out.push({ from: note.start, start, end }))
  return out
})

/** The waking under way at that moment, as far as was known by then. */
export function wakingAt(entries: Entry[], at: number): Pick<Waking, 'start' | 'end'> | undefined {
  const w = known(entries).findLast((k) => k.from <= at)
  if (!w || w.end !== null) return w && w.end! > at ? w : undefined
  // Getting up ends a waking even when nobody noted how it ended.
  const upSince = sleepsOf(entries).some((e) => e.end !== null && e.end >= w.start && e.end <= at)
  return at - w.start <= LONGEST_WAKING && !upSince ? w : undefined
}
