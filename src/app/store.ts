import { useLayoutEffect, useState } from 'preact/hooks'
import type { Entry, EntryInput, Me, Op, OpResult, Snapshot } from '../shared/types.ts'
import { wordsFor } from '../shared/child.ts'
import { diff } from '../shared/entry.ts'
import { project } from '../shared/project.ts'
import { AS_HER, HOME, api, keyOf } from './place.ts'

type OpInput = Op extends infer O ? (O extends Op ? Omit<O, 'id' | 'at'> & { at?: number } : never) : never
export type Link = 'starting' | 'online' | 'offline' | 'signed-out'

/** `kept` is false when the phone refuses to store what is waiting: closing the app would lose it. */
interface State { link: Link; data: Snapshot | null; waiting: number; kept: boolean; problem: string | null }

const BASE = keyOf('base')
/** One queue per person, so signing in as someone else never drops or misattributes what is waiting. */
const queueOf = (person: string) => keyOf(`queue.${person}`)
const load = <T,>(k: string): T | null => {
  try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T } catch { return null }
}
const save = (k: string, v: unknown) => {
  try { localStorage.setItem(k, JSON.stringify(v)); return true } catch { return false }
}

type Said = Snapshot & { v?: string }
/** Said by an older version of the app or of the server. Without its version, the whole journal is asked again. */
const whole = (x: Said): Said => x.docs && x.voices && x.cues && x.needs && x.plans.every((p) => p.log && p.replies) ? x
  : { ...x, docs: x.docs ?? [], voices: x.voices ?? [], cues: x.cues ?? [], needs: x.needs ?? [], plans: x.plans.map((p) => ({ ...p, log: p.log ?? [], replies: p.replies ?? [] })), v: undefined }
/** What the server last said, and its version, so an unchanged journal is neither sent nor drawn again. */
const stored = load<Said>(BASE)
let base = stored && whole(stored)
let owner = base?.me.person ?? null
let queue: Op[] = (owner && load<Op[]>(queueOf(owner))) || []
let kept = true
let link: Link = 'starting'
let problem: string | null = null
let sending = false
/** How often an app on screen asks for what others noted. An unchanged journal comes back empty. */
const EVERY = 3_000
/** Quick at first: a phone just unlocked often has no network for a second. */
const RETRY = [1_000, 2_000, 4_000, 8_000, 15_000]
let misses = 0
let timer: ReturnType<typeof setTimeout> | undefined
let request: AbortController | undefined
let reading = false
let again = false
/** Someone is there: a window left open on a desk does not read. */
let touched = Date.now()
const HERE = 2 * 60_000
/** Told once the request that answers them is over. */
let asked: ((answered: boolean) => void)[] = []
let state: State
const listeners = new Set<() => void>()

function emit() {
  state = { link, data: base && project(base, queue), waiting: queue.length, kept, problem }
  for (const l of listeners) l()
}
emit()

export function useStore(): State {
  const [seen, see] = useState(state)
  useLayoutEffect(() => {
    const l = () => see(state)
    listeners.add(l)
    // The answer can arrive between the first drawing and this subscription.
    l()
    return () => { listeners.delete(l) }
  }, [])
  return seen
}

/** How the screens of this family speak of the child. Read at each drawing. */
export const words = () => wordsFor(state.data?.girl)

/** What is waiting is only in the memory of this page. */
export const unkept = () => !kept

const keep = () => { if (owner) kept = save(queueOf(owner), queue) || !queue.length }

/** Picks up what this person left waiting on this phone, even if the last visit was cut short. */
function belongTo(person: string) {
  if (owner === person) return
  owner = person
  queue = load<Op[]>(queueOf(person)) ?? []
}

/** The same link now carries another name, so what is waiting goes along. Signing in as someone else never comes here. */
function follow(person: string) {
  if (!owner || owner === person) return belongTo(person)
  const old = queueOf(owner)
  owner = person
  queue = [...(load<Op[]>(queueOf(person)) ?? []), ...queue]
  keep()
  try { if (kept) localStorage.removeItem(old) } catch { /* nothing stored */ }
}

/** Answers the name of each: what a press creates carries it. */
export function send(...ops: OpInput[]): string[] {
  const named = ops.map((o) => ({ ...o, id: crypto.randomUUID(), at: o.at ?? Date.now() }) as Op)
  queue = [...queue, ...named]
  keep()
  emit()
  hurry(false)
  return named.map((o) => o.id)
}

/** Creates an entry, or sends only the fields that changed so nobody else's edit is overwritten. */
export function write(next: EntryInput, from?: Entry): void {
  if (!from) return void send({ type: 'entry.put', entry: next })
  const set = diff(from, next)
  if (set) send({ type: 'entry.patch', entryId: from.id, kind: from.kind, set })
}

export function dismiss() { problem = null; emit() }

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(path, {
    signal: AbortSignal.timeout(15_000), ...init, credentials: 'same-origin',
    headers: init.body ? { 'content-type': 'application/json' } : {},
  })
}

function next() {
  clearTimeout(timer)
  // Out of sight, only what is waiting is worth the network.
  timer = setTimeout(() => { if (queue.length || document.visibilityState === 'visible') void flush(); else next() },
    misses ? RETRY[Math.min(misses, RETRY.length) - 1] : EVERY)
}

/**
 * Asks now instead of waiting for a request already on its way. A press only overtakes a read.
 * A phone waking up overtakes anything: iOS may have frozen it, and an operation sent twice counts once.
 */
function hurry(woken: boolean) {
  if (request && (woken || reading)) { again = true; request.abort() } else void flush()
}

/** Someone wants the latest now. Answers whether the server gave it. */
export function refresh(): Promise<boolean> {
  if (link === 'signed-out') return Promise.resolve(false)
  return new Promise((done) => { asked.push(done); hurry(true) })
}

let entered = false
const enter = () => call(api('enter'), { method: 'POST' }).then(async (r) => { if (r.ok) become((await r.json() as Me).person); return r.ok })
/** Someone else is here from now on: what the one before was reading is not theirs. */
function become(person: string) {
  if (owner === person) return
  base = null
  save(BASE, null)
  belongTo(person)
}
/** The consultant takes her own place back, where a parent's link was tried in this browser. */
export async function asHer(): Promise<void> {
  const was = owner
  if (await enter().catch(() => false) && owner !== was) { link = 'starting'; emit() }
  hurry(true)
}

/** Sends what is waiting, or just refreshes. The queue only shrinks once the server answered. */
export async function flush(): Promise<void> {
  if (sending || link === 'signed-out') return
  sending = true
  clearTimeout(timer)
  const before = link
  let changed = false
  let limit: ReturnType<typeof setTimeout> | undefined
  try {
    do {
      const batch = queue.slice(0, 100)
      const mine = request = new AbortController()
      reading = !batch.length
      clearTimeout(limit)
      limit = setTimeout(() => mine.abort(), reading && base ? 6_000 : 15_000)
      const sent = new Set(batch.map((o) => o.id))
      const r = batch.length
        ? await call(api('ops'), { method: 'POST', body: JSON.stringify({ ops: batch }), signal: mine.signal })
        : await call(api(`state?${new URLSearchParams({ ...(base?.v && { v: base.v }), ...(base?.me.role === 'coach' && Date.now() - touched < HERE && { vu: '1' }) })}`), { signal: mine.signal })
      if (r.status === 401) {
        // The consultant opens a family with the session of her practice, on her first visit or after a year.
        if (!entered && await enter()) { entered = again = true; return }
        link = 'signed-out'
        return
      }
      if (!r.ok) throw new Error(String(r.status))
      link = 'online'
      misses = 0
      if (r.status === 204) continue
      const answer = await r.json()
      // Signed out, or asked again, while the answer was on its way.
      mine.signal.throwIfAborted()
      changed = true
      const results = (answer.results ?? []) as OpResult[]
      base = whole(batch.length ? answer.state : answer)
      queue = queue.filter((o) => !sent.has(o.id))
      follow(base.me.person)
      const refused = results.filter((x) => !x.ok)
      if (refused.length) problem = `${refused.length} saisie(s) non enregistrée(s) : ${refused.map((x) => x.message).join(', ')}`
      save(BASE, base)
      keep()
    } while (queue.length)
  } catch {
    if (!again && link !== 'signed-out') {
      misses++
      // One read that fails says little. A press that did not leave, or nothing to show, is told at once.
      if (misses > 1 || queue.length || !base) link = 'offline'
    }
  } finally {
    clearTimeout(limit)
    request = undefined
    sending = false
    if (changed || link !== before) emit()
    if (again) { again = false; void flush() } else {
      for (const done of asked.splice(0)) done(link === 'online' && !misses)
      if (link !== 'signed-out') next()
    }
  }
}

export async function signIn(input: string): Promise<string | null> {
  const token = input.trim().split('#').at(-1)!.replace(/^k=/, '')
  try {
    const r = await call(api('session'), { method: 'POST', body: JSON.stringify({ token }) })
    if (r.status === 401) return 'Ce lien ne marche plus, ou il en manque un morceau. Recopie-le en entier depuis le message. S’il ne s’ouvre toujours pas, demande un nouveau lien à ta conseillère.'
    if (!r.ok) return 'Le serveur ne répond pas, réessaie dans un instant.'
    const me = (await r.json()) as Me
    become(me.person)
    link = 'starting'
    await flush()
    return null
  } catch { return 'Pas de réseau, réessaie dans un instant.' }
}

export async function signOut(): Promise<void> {
  await call(api('session'), { method: 'DELETE' }).catch(() => undefined)
  try {
    localStorage.removeItem(BASE)
    if (owner) localStorage.removeItem(queueOf(owner))
  } catch { /* nothing stored */ }
  base = null
  owner = null
  queue = []
  link = 'signed-out'
  request?.abort()
  emit()
}

export function start() {
  const hash = location.hash.match(/^#k=(\S+)$/)?.[1]
  const her = location.hash === AS_HER
  // The secret leaves the address bar and the history at once.
  if (hash || her) history.replaceState(null, '', HOME)
  // Asked before the link is recognised, the server would answer that nobody is signed in.
  let opening = Boolean(hash) || her
  const wake = () => { if (document.visibilityState === 'visible') touched = Date.now(); if (!opening && document.visibilityState === 'visible') hurry(true) }
  for (const sign of ['pointerdown', 'keydown', 'wheel']) addEventListener(sign, () => { touched = Date.now() }, { passive: true, capture: true })
  document.addEventListener('visibilitychange', wake)
  addEventListener('online', wake)
  // A link pasted in a tab already on this family changes nothing but the end of the address, and nobody would read it.
  addEventListener('hashchange', () => { if (/^#k=/.test(location.hash) || location.hash === AS_HER) location.reload() })
  if (hash) void signIn(hash).then((e) => { opening = false; if (e) { link = base ? 'offline' : 'signed-out'; problem = e; emit() } })
  else if (her && base?.me.role !== 'coach') void asHer().then(() => { opening = false })
  else { opening = false; void flush() }
}
