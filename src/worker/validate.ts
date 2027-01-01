import {
  AMOUNTS, FOLLOWED, MAX_CUE, MEALS, MOODS, NEEDS, SETTLES, TAGS, type EntryInput, type EntryKind, type Op, type Patch, type TapAction,
} from '../shared/types.ts'

class Invalid extends Error {}
type Obj = Record<string, unknown>

const fail = (what: string): never => { throw new Invalid(what) }
const obj = (x: unknown, what: string): Obj =>
  x !== null && typeof x === 'object' && !Array.isArray(x) ? (x as Obj) : fail(what)
const id = (x: unknown) => (typeof x === 'string' && /^[\w-]{1,64}$/.test(x) ? x : fail('id'))
const text = (x: unknown, max = 2000) => (typeof x === 'string' && x.length <= max ? x : fail('text'))
const date = (x: unknown) =>
  typeof x === 'string' && /^20\d\d-\d\d-\d\d$/.test(x) && !Number.isNaN(Date.parse(x)) ? x : fail('date')
const instant = (x: unknown) =>
  typeof x === 'number' && Number.isInteger(x) && x > 1.7e12 && x < 4e12 ? x : fail('time')
const key = <T extends string>(x: unknown, of: Record<T, unknown>): T =>
  typeof x === 'string' && Object.hasOwn(of, x) ? (x as T) : fail('choice')
const keys = <T extends string>(x: unknown, of: Record<T, unknown>): T[] =>
  Array.isArray(x) && x.length <= 10 ? x.map((y) => key(y, of)) : fail('choices')
const within = (min: number, max: number) => (x: unknown) => typeof x === 'number' && x >= min && x <= max ? x : fail('number')
const ml = within(1, 1000), temp = within(5, 40)
const optional = <T>(x: unknown, f: (x: unknown) => T): T | undefined => (x === undefined || x === null ? undefined : f(x))

export const parseId = (x: unknown): string => id(x)
/** One line, whatever the file was called. */
export const parseName = (x: unknown): string => text(x, 400).replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 120) || fail('name')

/** Who had noted something, in a file that comes back. */
export const parsePerson = (x: unknown): string | undefined => optional(x, (p) => text(p, 40).replace(/[\p{Cc}\s]+/gu, ' ').trim() || fail('person'))

const TAPS: Record<TapAction, 1> = { toggle: 1, down: 1, awake: 1, asleep: 1, milk: 1, up: 1 }
const COVERAGE = { complete: 1, partial: 1 } as const
const PLACE = { maison: 1, creche: 1 } as const
const SLEEPS = { nuit: 1, sieste: 1 } as const

/** A shortcut is typed on a phone, which adds capitals and spaces. No action means the usual one. */
export const parseTap = (x: unknown): TapAction => {
  const word = String(x ?? '').trim().toLowerCase()
  return word ? key(word, TAPS) : 'toggle'
}

/** Rebuilds the entry field by field, so nothing unexpected reaches the database. */
function parseEntry(x: unknown): EntryInput {
  const e = obj(x, 'entry')
  const d = obj(e.data, 'data')
  const start = instant(e.start)
  const end = optional(e.end, instant) ?? null
  if (end !== null && (end < start || end - start > 24 * 3600_000)) fail('end')
  const base = { id: id(e.id), start, end }
  const place = optional(d.place, (p) => key(p, PLACE))
  const how = optional(d.how, (h) => keys(h, SETTLES))
  const mood = optional(d.mood, (m) => key(m, MOODS))
  switch (e.kind) {
    case 'sleep': return { ...base, kind: 'sleep', data: { type: key(d.type, SLEEPS), place, how, mood, text: optional(d.text, text) } }
    case 'wake': return { ...base, kind: 'wake', data: { how, mood, text: optional(d.text, text), unknownStart: d.unknownStart === true || undefined } }
    case 'food': return { ...base, kind: 'food', data: { meal: key(d.meal, MEALS), amount: optional(d.amount, (a) => key(a, AMOUNTS)), ml: optional(d.ml, ml), text: optional(d.text, text), place } }
    case 'note': return { ...base, kind: 'note', data: { text: text(d.text), tags: optional(d.tags, (t) => keys(t, TAGS)), temp: optional(d.temp, temp), place } }
    default: return fail('kind')
  }
}

/** What each kind of entry may carry, and how each detail is checked. */
const FIELDS: Record<EntryKind, Record<string, (x: unknown) => unknown>> = {
  sleep: { type: (x) => key(x, SLEEPS), place: (x) => key(x, PLACE), how: (x) => keys(x, SETTLES), mood: (x) => key(x, MOODS), text },
  wake: { how: (x) => keys(x, SETTLES), mood: (x) => key(x, MOODS), text, unknownStart: (x) => x === true || fail('unknownStart'), fixedStart: (x) => x === true || fail('fixedStart'), fixedEnd: (x) => x === true || fail('fixedEnd') },
  food: { meal: (x) => key(x, MEALS), amount: (x) => key(x, AMOUNTS), ml, text, place: (x) => key(x, PLACE) },
  note: { text, tags: (x) => keys(x, TAGS), temp, place: (x) => key(x, PLACE) },
}
const REQUIRED = new Set(['type', 'meal'])

function parsePatch(kind: EntryKind, x: unknown): Patch {
  const p = obj(x, 'set')
  const set: Patch = {}
  if (p.start !== undefined) set.start = instant(p.start)
  if (p.end !== undefined) set.end = p.end === null ? null : instant(p.end)
  if (p.data !== undefined) {
    set.data = {}
    for (const [k, v] of Object.entries(obj(p.data, 'data'))) {
      const check = Object.hasOwn(FIELDS[kind], k) ? FIELDS[kind][k]! : fail('field')
      set.data[k] = v === null && !REQUIRED.has(k) ? null : check(v)
    }
  }
  return set
}

export function parseOp(x: unknown): Op {
  const o = obj(x, 'op')
  const base = { id: id(o.id), at: instant(o.at) }
  switch (o.type) {
    case 'tap': return { ...base, type: 'tap', action: key(o.action, TAPS), as: optional(o.as, (x) => key(x, SLEEPS)) }
    case 'entry.put': return { ...base, type: 'entry.put', entry: parseEntry(o.entry) }
    case 'entry.patch': {
      const kind = key(o.kind, FIELDS)
      return { ...base, type: 'entry.patch', entryId: id(o.entryId), kind, set: parsePatch(kind, o.set) }
    }
    case 'entry.delete': return { ...base, type: 'entry.delete', entryId: id(o.entryId) }
    case 'day.put': return {
      ...base, type: 'day.put', date: date(o.date),
      night: optional(o.night, (c) => key(c, COVERAGE)), naps: optional(o.naps, (c) => key(c, COVERAGE)),
      followed: o.followed === null ? null : optional(o.followed, (f) => key(f, FOLLOWED)),
    }
    case 'plan.put': {
      const p = obj(o.plan, 'plan')
      const t = text(p.text).trim()
      return { ...base, type: 'plan.put', plan: { id: id(p.id), from: date(p.from), text: t || fail('text'), asks: optional(p.asks, (x) => typeof x === 'boolean' ? x : fail('asks')), about: optional(p.about, id) } }
    }
    case 'plan.delete': return { ...base, type: 'plan.delete', planId: id(o.planId) }
    case 'plan.mark': return { ...base, type: 'plan.mark', planId: id(o.planId), done: optional(o.done, (x) => typeof x === 'boolean' ? x : fail('done')), until: o.until === null ? null : optional(o.until, date) }
    case 'cue.put': return { ...base, type: 'cue.put', cueId: id(o.cueId), planId: id(o.planId), text: text(o.text, MAX_CUE).trim() || fail('text') }
    case 'cue.clear': return { ...base, type: 'cue.clear' }
    case 'needs.put': return { ...base, type: 'needs.put', kinds: [...new Set(keys(o.kinds, NEEDS))] }
    case 'reply.put': return { ...base, type: 'reply.put', planId: id(o.planId), replyId: id(o.replyId), text: text(o.text).trim() || fail('text') }
    case 'reply.delete': return { ...base, type: 'reply.delete', planId: id(o.planId), replyId: id(o.replyId) }
    case 'doc.name': return { ...base, type: 'doc.name', docId: id(o.docId), name: parseName(o.name) }
    case 'doc.delete': return { ...base, type: 'doc.delete', docId: id(o.docId) }
    case 'consent.put': return { ...base, type: 'consent.put', yes: typeof o.yes === 'boolean' ? o.yes : fail('yes'), said: Number.isInteger(o.said) ? within(1, 1000)(o.said) : fail('said') }
    case 'voice.delete': return { ...base, type: 'voice.delete', voiceId: id(o.voiceId) }
    // Ten minutes of speech are about 12 000 characters.
    case 'voice.text': return { ...base, type: 'voice.text', voiceId: id(o.voiceId), text: text(o.text, 20_000).trim() || fail('text'), engine: optional(o.engine, (e) => key(e, { nano: 1, fr: 1 })) ?? null }
    default: return fail('type')
  }
}

export const isInvalid = (e: unknown): e is Error => e instanceof Invalid
