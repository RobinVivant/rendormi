import { useEffect, useState } from 'preact/hooks'
import { keyOf } from './place.ts'
import type { Plan, Snapshot } from '../shared/types.ts'
import { loose } from '../shared/voices.ts'
import type { Place } from './tiles.tsx'

const seenBy = (person: string) => keyOf(`lues.${person}`)
const load = (person: string): string[] => { try { return JSON.parse(localStorage.getItem(seenBy(person)) ?? '[]') as string[] } catch { return [] } }

/** What someone else said last, about one plan or in one spoken note. `mark` changes when it is news again. */
export interface Fresh { id: string; mark: string; author: string; kind: 'plan' | 'reply' | 'done' | 'voice'; asks?: boolean; changed?: boolean; /** All there is about it: read once, none of it comes back when what was said after is taken back. */ marks: string[]; /** Those not read yet, in the order they were said. */ left: string[] }

interface Told { at: number; mark: string; author: string; kind: 'plan' | 'reply' | 'done' }
export const markOf = (id: string, at: number) => `${id}@${at}`
/** What was said about a plan, the last at the end. */
const saidOf = (p: Plan): Told[] => [
  ...(p.log.length ? p.log : [{ at: 0, author: p.author }]).map((v, i) => ({ at: v.at, mark: i ? markOf(p.id, v.at) : p.id, author: v.author, kind: 'plan' as const })),
  ...p.replies.map((r) => ({ at: r.at, mark: markOf(p.id, r.at), author: r.author, kind: 'reply' as const })),
  ...(p.done ? [{ at: p.done.at, mark: `${p.id}@fin${p.done.at}`, author: p.done.author, kind: 'done' as const }] : []),
].sort((a, b) => a.at - b.at)

/**
 * What is left to read about a plan. Whoever spoke there has read what came before.
 * The consultant follows the thread at her own pace: only what is said to her counts, a question or an answer, not a plan a parent copied.
 */
function freshOf(p: Plan, person: string, parent: boolean, read: string[]): Fresh[] {
  const said = saidOf(p), from = said.findLastIndex((x) => x.author === person || read.includes(x.mark)) + 1
  const left = said.slice(from).filter((x) => parent || p.asks || x.kind === 'reply'), last = left.at(-1)
  return last ? [{ id: p.id, mark: last.mark, author: last.author, kind: last.kind, asks: last.kind === 'done' ? undefined : p.asks, changed: last.kind === 'plan' && p.log.length > 1, marks: said.map((x) => x.mark), left: left.map((x) => x.mark) }] : []
}

/**
 * What someone else wrote or said and this phone has not opened since. On screen now: the `place`, or `one` of them.
 * `fresh` keeps what was new in the plans when they were opened, until they are closed: reading must not hide what there is to read.
 */
export function useNews(data: Snapshot | null, place: Place | null, one: string | null): { news: Fresh[]; fresh: string[]; readPlans: () => void } {
  const person = data?.me.person ?? null
  const [read, setRead] = useState<{ person: string | null; ids: string[] }>({ person: null, ids: [] })
  const [lately, setLately] = useState<string[]>([])
  const ids = read.person === person ? read.ids : person ? load(person) : []
  const news: Fresh[] = data && person ? [...data.plans.flatMap((p) => freshOf(p, person, data.me.role === 'parent', ids)),
    ...loose(data).filter((v) => v.author !== person && !ids.includes(v.id)).map((v) => ({ id: v.id, mark: v.id, marks: [v.id], left: [v.id], author: v.author, kind: 'voice' as const }))] : []
  const keep = (seen: Fresh[]) => {
    if (!data || !person || !seen.length) return
    // Only what still exists is kept, so the list never grows for nothing.
    const there = [...data.plans.flatMap(saidOf).map((x) => x.mark), ...data.voices.map((v) => v.id)], known = new Set([...ids, ...seen.flatMap((f) => f.marks)])
    const next = there.filter((m) => known.has(m))
    try { localStorage.setItem(seenBy(person), JSON.stringify(next)) } catch { /* shown again next time */ }
    setRead({ person, ids: next })
    setLately((was) => [...was, ...seen.flatMap((f) => f.left)])
  }
  useEffect(() => { keep(news.filter((f) => place === (f.kind === 'voice' ? 'voix' : 'consigne') || f.id === one)) })
  useEffect(() => () => { if (place) setLately([]) }, [place])
  return { news, fresh: [...lately, ...news.flatMap((f) => f.left)], readPlans: () => { setLately([]); keep(news.filter((f) => f.kind !== 'voice')) } }
}

/** « Papa a ajouté 2 consignes. » */
export function told(news: Fresh[]): string {
  const who = [...new Set(news.map((f) => f.author))], n = news.length
  const by = `${who.join(' et ')} ${who.length > 1 ? 'ont' : 'a'}`
  if (news.every((f) => f.kind === 'voice')) return `${by} laissé ${n > 1 ? `${n} notes vocales` : 'une note vocale'}.`
  const asked = news.filter((f) => f.asks).length, thing = asked === n ? 'question' : 'consigne', them = n > 1 ? `${n} ${thing}s` : `une ${thing}`
  const replies = news.filter((f) => f.kind === 'reply').length, over = news.filter((f) => f.kind === 'done').length
  if ((asked && asked < n) || (replies && replies < n) || (over && over < n)) return `Du nouveau dans les consignes.`
  if (over) return `${by} terminé ${them}.`
  if (replies) return `${by} répondu à ${them}.`
  const changed = news.filter((f) => f.changed).length
  const add = asked ? 'posé' : 'ajouté', did = !changed ? add : changed === n ? 'modifié' : `${add} ou modifié`
  return `${by} ${did} ${them}.`
}
