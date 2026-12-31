import type { Plan, Reply, Snapshot } from './types.ts'
import { HOUR, MIN } from './time.ts'
import type { Night } from './nights.ts'
import { isEmptyNote } from './timeline.ts'

/**
 * `last`: when this device last showed the app. `before`: the end of the visit before this one.
 * `seen`: what was there lately, now and at the end of that visit, since a phone without network sends hours later what was noted before it.
 */
export interface Visits { last: number; before: number | null; seen?: string[]; seenBefore?: string[] }
/** Putting the phone down for a coffee is still the same visit. */
const PAUSE = 30 * MIN
/** Nobody stays offline longer than this. */
const LATE = 72 * HOUR
export function visited(kept: Visits | null, now: number, data: Snapshot): Visits {
  const last = Math.max(now, kept?.last ?? 0), seen = itemsOf(data).filter((i) => i.at > now - LATE).map((i) => i.key)
  if (!kept) return { last, before: null, seen }
  return now - kept.last > PAUSE ? { last, before: kept.last, seen, seenBefore: kept.seen } : { ...kept, last, seen }
}

const NAMES = {
  nap: ['sieste', 'siestes'], meal: ['repas', 'repas'], milk: ['lait', 'laits'], note: ['remarque', 'remarques'], question: ['question', 'questions'], reply: ['réponse', 'réponses'],
  plan: ['consigne ajoutée ou modifiée', 'consignes ajoutées ou modifiées'], voice: ['note vocale', 'notes vocales'], doc: ['document', 'documents'],
} as const
type Kind = keyof typeof NAMES
export interface Said { plan: Plan; /** Without one, the question itself. */ reply?: Reply }
interface Item { key: string; at: number; kind: Kind | 'night'; /** Of a night. */ date?: string; /** Said to her. */ said?: Said }

/** All that the others did, and when they did it. A night and a waking are told by the nights. */
function itemsOf(data: Snapshot): Item[] {
  const me = data.me.person
  const item = (kind: Item['kind'], id: string, at: number, author = '', date?: string, said?: Said): Item[] => author === me ? [] : [{ key: `${id.slice(0, 16)}@${at.toString(36)}`, at, kind, date, said }]
  return [
    ...data.days.flatMap((d) => d.night && d.nightAt ? item('night', d.date, d.nightAt, undefined, d.date) : []),
    ...data.entries.flatMap((e) => e.kind === 'wake' || (e.kind === 'sleep' && e.data.type === 'nuit') || isEmptyNote(e) ? []
      : item(e.kind === 'sleep' ? 'nap' : e.kind === 'note' ? 'note' : e.data.meal === 'lait' ? 'milk' : 'meal', e.id, e.updatedAt, e.author)),
    ...data.plans.flatMap((p) => [...(p.asks ? p.log.slice(0, 1) : p.log).flatMap((v) => item(p.asks ? 'question' : 'plan', p.id, v.at, v.author, undefined, p.asks ? { plan: p } : undefined)), ...p.replies.flatMap((r) => item('reply', r.id, r.at, r.author, undefined, { plan: p, reply: r }))]),
    ...data.voices.flatMap((v) => item('voice', v.id, v.addedAt, v.author)),
    ...data.docs.flatMap((d) => item('doc', d.id, d.addedAt, d.author)),
  ]
}

export interface News { nights: Night[]; said: Said[]; others: string[] }
/** More than this many answers and questions are counted, not quoted. */
const QUOTED = 4
/** What the others did since the last visit: the nights they confirmed, what they said to her, then how much of everything else. */
export function newsSince(data: Snapshot, nights: Night[], { before, seenBefore }: Pick<Visits, 'before' | 'seenBefore'>): News {
  if (before === null) return { nights: [], said: [], others: [] }
  const fresh = itemsOf(data).filter((i) => i.at > before || (seenBefore && i.at > before - LATE && !seenBefore.includes(i.key)))
  const dates = new Set(fresh.map((i) => i.date))
  const quoted = fresh.filter((i) => i.said).sort((a, b) => b.at - a.at).slice(0, QUOTED)
  return {
    nights: nights.filter((n) => n.coverage !== null && dates.has(n.date)).reverse(),
    said: quoted.map((i) => i.said!),
    others: (Object.keys(NAMES) as Kind[]).flatMap((kind) => {
      const n = fresh.filter((i) => i.kind === kind && !quoted.includes(i)).length
      return n ? [`${n} ${NAMES[kind][n > 1 ? 1 : 0]}`] : []
    }),
  }
}
