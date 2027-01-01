import { RINGS, type Consent, type Me, type Op } from '../shared/types.ts'
import { DurableObject } from 'cloudflare:workers'
import { SAID } from '../shared/consent.ts'
import { demoOps } from '../shared/demo.ts'
import { dateOf } from '../shared/time.ts'
import { clear, copyFirst, expire, listCopies, readCopy } from './copies.ts'
import { keepFile, keepVoice, readFile, type Files } from './files.ts'
import { COOKIE, YEAR, body, cookieOf, error, json, say, secret, setCookie } from './http.ts'
import { publicKey, readDevice, send, tell, type PushEnv } from './push.ts'
import { STEPS, database, files, migrate, type Here } from './storage.ts'
import { complete, takeIn, tell as tellAll } from './move.ts'
import { passOn, type LetterEnv } from './letter.ts'
import { apply, dropDevice, keepDevice, room, sha256, snapshot, wholeJournal, whoIs, withdrew, type Asked } from './store.ts'
import { isInvalid, parseId, parseName, parseOp, parsePerson, parseTap } from './validate.ts'

/** `COACH`: what the consultant is called, for the parents to know who reads. `wake`: sets the alarm of this family. */
interface Env extends PushEnv, LetterEnv { FILES: Files; COACH?: string; wake(at: number): Promise<void> }
/** Work that goes on once the answer has left. */
interface Context { waitUntil(p: Promise<unknown>): void }

const MAX_OPS = 200
/** What a change weighs in the database before its words. */
const EACH = 500
/** Typed by hand on a phone: with or without "Bearer", whatever the spaces. */
const bearer = (r: Request) => r.headers.get('authorization')?.trim().split(/\s+/).at(-1)
const cookieToken = (r: Request) => cookieOf(r, COOKIE)

/** The consultant writes plans, answers in them, chooses their words for the night, says what she needs, and changes the documents and the spoken notes she added. */
const allowed = (me: Me, op: Op) => me.role === 'parent' || (me.role === 'coach' && /^(plan|reply|doc|voice|cue|needs)\./.test(op.type))

/** What a file can bring back, by her alone: it adds and corrects, and takes nothing away. */
const carried = (me: Me, op: Op) => me.role === 'coach' && /^(entry\.(put|patch)|day\.put|plan\.(put|mark)|reply\.put)$/.test(op.type)

/** Bad input is refused on its own, so the rest of the queue still goes through. */
function orRefused(id: string, read: () => Asked): Asked {
  try { return read() } catch (e) {
    if (!isInvalid(e)) throw e
    return { id, refused: `Saisie refusée (${e.message})` }
  }
}

async function api(r: Request, env: Env, ctx: Context): Promise<Response> {
  const { origin, searchParams, pathname: whole } = new URL(r.url)
  const pathname = whole.slice(env.HOME.length - 1)
  const now = Date.now()
  const route = `${r.method} ${pathname}`
  // Browsers send Origin on every write. The iPhone shortcut sends none and has no cookie.
  const from = r.headers.get('origin')
  if (r.method !== 'GET' && from && from !== origin) return error(403, 'origin')

  if (route === 'POST /api/session') {
    const token = (await body(r))?.token
    const me = await whoIs(env.DB, typeof token === 'string' ? token : undefined)
    if (!me || me.role === 'tap') return error(401, 'Lien inconnu ou révoqué')
    return json(me, 200, { 'set-cookie': setCookie(r, COOKIE, token as string, YEAR, `${env.HOME}api`) })
  }
  if (route === 'DELETE /api/session') return json({}, 200, { 'set-cookie': setCookie(r, COOKIE, '', 0, `${env.HOME}api`) })

  if (route === 'POST /api/tap') {
    const id = crypto.randomUUID()
    const raw = (await body(r))?.action
    const press = orRefused(id, () => ({ id, at: now, type: 'tap', action: parseTap(raw) }))
    const who = await whoIs(env.DB, bearer(r))
    if (who && !await room(env.DB, who.person, EACH, now)) return say('Trop de saisies aujourd’hui', 429)
    await copyFirst(env, bearer(r), now)
    const done = await apply(env.DB, bearer(r), [press], (me) => me.role !== 'coach', now, 'results')
    if (!done || done.me.role === 'coach') return say('Code du raccourci non reconnu', 401)
    ctx.waitUntil(tell(env, done.news, done.me.person, origin, now))
    const { ok, message, hint } = done.results[0]!
    return ok ? say([message ?? 'Noté', hint].filter(Boolean).join('\n')) : error(400, 'invalide')
  }
  if (route === 'GET /api/state') {
    const state = await snapshot(env.DB, cookieToken(r), searchParams.get('v'), now)
    if (!state) return error(401, 'session')
    // She is reading this on one of her devices: her others stop calling it new. Kept to the minute, and told to nobody.
    if (searchParams.has('vu') && (state === 'same' ? searchParams.get('v')!.endsWith('.coach') : state.me.role === 'coach'))
      await env.DB.batch([env.DB.prepare("INSERT INTO about (k, v) VALUES ('seen', ?1) ON CONFLICT (k) DO UPDATE SET v = ?1 WHERE ?1 - CAST(v AS INTEGER) > 60000").bind(String(now))])
    return state === 'same' ? new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } }) : json({ ...state, child: env.CHILD, coach: env.COACH })
  }
  if (route === 'POST /api/ops') {
    const list = (await body(r))?.ops
    if (!Array.isArray(list) || list.length > MAX_OPS) {
      const me = await whoIs(env.DB, cookieToken(r))
      return me && me.role !== 'tap' ? error(400, 'ops') : error(401, 'session')
    }
    const who = list.length ? await whoIs(env.DB, cookieToken(r)) : null
    if (who?.role === 'parent' && !await room(env.DB, who.person, JSON.stringify(list).length + list.length * EACH, now)) return error(429, 'trop')
    const ops = list.map((raw) => orRefused(String((raw as { id?: unknown } | null)?.id ?? ''), () => {
      const op = parseOp(raw)
      // A phone with a fast clock must not write into the future.
      return { ...op, at: Math.min(op.at, now) }
    }))
    if (ops.length) await copyFirst(env, cookieToken(r), now)
    const done = await apply(env.DB, cookieToken(r), ops, allowed, now, 'journal')
    // The shortcut code is not a session: `allowed` refused all it asked, and it reads nothing.
    if (!done || done.me.role === 'tap') return error(401, 'session')
    ctx.waitUntil(tell(env, done.news, done.me.person, origin, now))
    return json({ results: done.results, state: { ...done.state, child: env.CHILD, coach: env.COACH } })
  }
  if (route === 'GET /api/export') {
    const all = await wholeJournal(env.DB, cookieToken(r))
    return all ? json({ ...all, child: env.CHILD }) : error(401, 'session')
  }
  if (route === 'POST /api/import') {
    const me = await whoIs(env.DB, cookieToken(r))
    if (me?.role !== 'coach') return me && me.role !== 'tap' ? error(403, 'conseillère') : error(401, 'session')
    const list = (await body(r))?.ops
    if (!Array.isArray(list) || list.length > MAX_OPS) return error(400, 'ops')
    const ops = list.map((raw) => orRefused(String((raw as { id?: unknown } | null)?.id ?? ''), () => {
      const op = parseOp(raw)
      return { ...op, at: Math.min(op.at, now), by: parsePerson((raw as { by?: unknown }).by) }
    }))
    // Nobody is told: a file brings back what happened before, sometimes months of it.
    await copyFirst(env, cookieToken(r), now)
    const done = await apply(env.DB, cookieToken(r), ops, carried, now, 'results')
    return done ? json({ results: done.results }) : error(401, 'session')
  }
  if (route === 'GET /api/family') {
    // To move it elsewhere: hers alone, as it is hers to follow.
    const me = await whoIs(env.DB, cookieToken(r))
    return me?.role === 'coach' ? json(await tellAll(env.DB, env.COACH)) : error(me && me.role !== 'tap' ? 403 : 401, 'conseillère')
  }
  const [copies, day] = pathname.match(/^\/api\/copies(?:\/(\d{4}-\d\d-\d\d))?$/) ?? []
  if (copies) {
    // Hers alone: what a parent deleted is still in there for some days.
    const me = await whoIs(env.DB, cookieToken(r))
    if (me?.role !== 'coach') return me && me.role !== 'tap' ? error(403, 'conseillère') : error(401, 'session')
    if (!day && r.method === 'GET') return json({ days: await listCopies(env) })
    if (!day && r.method === 'DELETE') { await clear(env); return json({}) }
    const all = day && r.method === 'GET' ? await readCopy(env, day) : null
    return all ? json({ ...all, child: env.CHILD }) : error(404, 'introuvable')
  }
  const file = pathname.match(/^\/api\/files\/([\w-]{16,64})$/)?.[1]
  if (file && r.method === 'GET') return await readFile(env, cookieToken(r), file, r.headers.get('range'), r.headers.get('if-none-match')) ?? error(404, 'introuvable')
  if (file && r.method === 'PUT') {
    const me = await whoIs(env.DB, cookieToken(r))
    if (!me || me.role === 'tap') return error(401, 'session')
    if (await withdrew(env.DB, me)) return error(403, 'accord')
    await copyFirst(env, cookieToken(r), now)
    const seconds = searchParams.get('seconds'), about = searchParams.get('about')
    const { refused, news } = seconds === null ? await keepFile(env, me, file, parseName(searchParams.get('name')), r, now) : await keepVoice(env, me, file, Number(seconds), about && parseId(about), r, now)
    ctx.waitUntil(tell(env, news, me.person, origin, now))
    return refused ? error(refused.status, refused.message) : json({})
  }
  if (route === 'POST /api/shortcut') {
    const me = await whoIs(env.DB, cookieToken(r))
    if (me?.role !== 'parent') return error(me ? 403 : 401, 'session')
    if (await withdrew(env.DB, me)) return error(403, 'accord')
    const code = secret()
    // One per parent: a new code silences the old one.
    await env.DB.batch([env.DB.prepare("DELETE FROM access WHERE person = ? AND role = 'tap'").bind(me.person),
      env.DB.prepare("INSERT INTO access (token_hash, person, role, created_at) VALUES (?, ?, 'tap', ?)").bind(await sha256(code), me.person, now)])
    return json({ code })
  }
  if (route === 'POST /api/letter') {
    const me = await whoIs(env.DB, cookieToken(r))
    return me && me.role !== 'tap' ? passOn(r, env, me.role) : error(401, 'session')
  }
  if (pathname === '/api/push') {
    const token = cookieToken(r)
    const me = await whoIs(env.DB, token)
    if (!me || me.role === 'tap') return error(401, 'session')
    if (r.method === 'DELETE') {
      const endpoint = (await body(r))?.endpoint
      if (typeof endpoint === 'string') await dropDevice(env.DB, me, endpoint)
      return json({})
    }
    if (!env.PUSH_KEY) return error(503, 'notifications')
    if (r.method === 'GET') return json({ key: publicKey(env.PUSH_KEY) })
    if (r.method === 'POST') {
      const asked = await body(r)
      const device = readDevice(asked, env.PUSH_TEST_ORIGIN)
      if (!device) return error(400, 'appareil')
      if (await withdrew(env.DB, me)) return error(403, 'accord')
      const mutes = Array.isArray(asked?.mutes) ? Object.keys(RINGS).filter((k) => (asked.mutes as unknown[]).includes(k)) : []
      await keepDevice(env.DB, token!, device, mutes, now)
      // Sent when they are turned on: one sees at once that they do arrive.
      const sent = asked?.hello === true && await send(env, device, { title: 'Notifications activées', body: 'Ce que les autres notent s’affichera ici.', to: env.HOME }, origin)
      return json({ sent })
    }
  }
  return error(404, 'introuvable')
}

/** `seen`: when she last read it, on any of her devices. `asks`: the parents' questions she has not answered. `said`: the last thing a parent told her. */
export interface Glance { last: number | null; night: boolean; seen: number; asks: number; asker: string | null; said: { author: string; at: number; kind: 'reply' | 'voice' } | null; /** What each parent answered last. */ consents: Consent[] }

/** One family: its own database, kept in the European Union, that no other family's request can reach. */
export class Family extends DurableObject<{ PUSH_TEST_ORIGIN?: string } & LetterEnv> {
  #db = database(this.ctx.storage)
  #open: boolean
  constructor(ctx: Here, env: { PUSH_TEST_ORIGIN?: string } & LetterEnv) {
    super(ctx, env)
    this.#open = migrate(ctx.storage, this.#steps(), false)
  }
  #about(): Record<string, string> {
    return Object.fromEntries(this.ctx.storage.sql.exec<{ k: string; v: string }>('SELECT k, v FROM about').toArray().map(({ k, v }) => [k, v]))
  }

  /** While a family comes from another account, its tables wait as they were there: the next steps then change what it brought, like any other. */
  #steps(): string[] {
    const { sql } = this.ctx.storage
    if (!sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'about'").toArray().length) return STEPS
    const coming = sql.exec<{ v: string }>("SELECT v FROM about WHERE k = 'restoring'").toArray()[0]
    return coming ? STEPS.slice(0, Number(coming.v)) : STEPS
  }
  /** The same as `begin`, for a family that comes from a file. */
  async expect(about: { home: string; child: string; key: string; practice: string }, step: number): Promise<void> {
    this.#open = migrate(this.ctx.storage, STEPS.slice(0, step), true)
    for (const [k, v] of Object.entries({ ...about, restoring: String(step) })) this.#keep(k, v)
  }
  /** All of it has come. The parents are asked again: anyone can write a yes in a file. */
  async ready(counts: Record<string, unknown>): Promise<boolean> {
    if (!this.#open || !this.#about().restoring || !await complete(this.#db, counts)) return false
    this.ctx.storage.sql.exec('UPDATE consents SET said = 0')
    this.ctx.storage.sql.exec("DELETE FROM about WHERE k = 'restoring'")
    return this.#open = migrate(this.ctx.storage, STEPS, true)
  }

  /** Called once, by the practice it belongs to. */
  async begin(about: { home: string; child: string; key: string; practice: string }): Promise<void> {
    this.#open = migrate(this.ctx.storage, STEPS, true)
    for (const [k, v] of Object.entries(about)) this.#keep(k, v)
  }
  #keep(k: string, v: string) { this.ctx.storage.sql.exec('INSERT OR REPLACE INTO about (k, v) VALUES (?, ?)', k, v) }
  /** « Elle » or « il », on every screen of this family. The ones open now change within seconds. */
  async speak(girl: boolean): Promise<void> { if (this.#open) this.#keep('girl', girl ? '1' : '0') }
  /** A parent's link. A new one closes the old one, on every phone it opened. */
  async link(person: string): Promise<string> {
    const token = secret()
    const hash = await sha256(token)
    await this.#db.batch([this.#db.prepare("DELETE FROM access WHERE person = ? AND role = 'parent'").bind(person),
      this.#db.prepare("INSERT INTO access (token_hash, person, role, created_at) VALUES (?, ?, 'parent', ?)").bind(hash, person, Date.now())])
    return token
  }
  /** The consultant comes in with the session of her practice, one key for each of her devices. */
  async enter(person: string, device: string): Promise<string | null> {
    if (!this.#open) return null
    const token = secret(), now = Date.now()
    this.#keep('practice', person)
    const hash = await sha256(token)
    await this.#db.batch([this.#db.prepare("DELETE FROM access WHERE role = 'coach' AND (person <> ? OR created_at < ?)").bind(person, now - YEAR * 1000),
      this.#db.prepare("INSERT INTO access (token_hash, person, role, created_at, device) VALUES (?, ?, 'coach', ?, ?)").bind(hash, person, now, device)])
    return token
  }
  /** One of her devices is closed, or all but this one: what it opened here closes too, notifications included. */
  async leave(device: string, others: boolean): Promise<void> {
    if (this.#open) await this.#db.batch([this.#db.prepare(`DELETE FROM access WHERE role = 'coach' AND device ${others ? '<>' : '='} ?`).bind(device)])
  }
  /** What her first page says of it: when someone last wrote, whether last night was read again, and what waits for her. */
  async glance(): Promise<Glance> {
    if (!this.#open) return { last: null, night: false, seen: 0, asks: 0, asker: null, said: null, consents: [] }
    const parents = "(SELECT person FROM access WHERE role = 'parent')"
    const rows = await this.#db.batch([
      this.#db.prepare('SELECT max(ops.applied_at) AS at FROM ops'),
      this.#db.prepare('SELECT 1 AS n FROM days WHERE date = ? AND night IS NOT NULL').bind(dateOf(Date.now() - 24 * 3600_000)),
      this.#db.prepare("SELECT v FROM about WHERE k = 'seen'"),
      this.#db.prepare(`SELECT count(*) AS n, min(author) AS asker FROM plans WHERE asks = 1 AND deleted_at IS NULL AND done_at IS NULL AND author IN ${parents}
        AND NOT EXISTS (SELECT 1 FROM replies WHERE plan_id = plans.id AND deleted_at IS NULL AND replies.author NOT IN ${parents})`),
      this.#db.prepare(`SELECT author, at, 'reply' AS kind FROM replies WHERE deleted_at IS NULL AND author IN ${parents}
        UNION ALL SELECT author, added_at, 'voice' FROM voices WHERE deleted_at IS NULL AND about IS NULL AND author IN ${parents} ORDER BY at DESC LIMIT 1`),
      this.#db.prepare('SELECT person, max(at) AS at, yes, said FROM consents GROUP BY person')])
    const consents = (rows.pop()!.results as (Omit<Consent, 'yes'> & { yes: number })[]).map((c) => ({ ...c, yes: c.yes === 1 }))
    const [last, night, seen, asked, said] = rows.map((r) => r.results[0]) as [{ at: number | null }, object | undefined, { v: string } | undefined, { n: number; asker: string | null }, Glance['said'] | undefined]
    return { last: last.at, night: Boolean(night), seen: Number(seen?.v ?? 0), asks: asked.n, asker: asked.asker, said: said ?? null, consents }
  }
  /** An invented fortnight, to show the app without showing anyone's child. */
  async pretend(person: string, parents: string[]): Promise<void> {
    const token = secret(), hash = await sha256(token)
    await this.#db.batch([this.#db.prepare("INSERT INTO access (token_hash, person, role, created_at) VALUES (?, ?, 'parent', 0)").bind(hash, person)])
    await apply(this.#db, token, demoOps(dateOf(Date.now())), () => true, Date.now(), 'results')
    await this.#db.batch([this.#db.prepare('DELETE FROM access WHERE token_hash = ?').bind(hash),
      // They do not exist, so nobody is asked.
      ...parents.map((p) => this.#db.prepare('INSERT INTO consents (id, person, at, yes, said) VALUES (?, ?, ?, 1, ?)').bind(`exemple-${p}`, p, Date.now(), SAID))])
  }
  /** For good: the journal, the recordings, the documents and every link. */
  async erase(): Promise<void> {
    this.#open = false
    await this.ctx.storage.deleteAll()
  }

  #stores() { return { DB: this.#db, FILES: files(this.ctx.storage), wake: (at: number) => this.ctx.storage.setAlarm(at) } }
  /** A copy of the journal has reached its end. */
  async alarm(): Promise<void> { if (this.#open) await expire(this.#stores(), Date.now()) }

  async fetch(r: Request): Promise<Response> {
    if (!this.#open) return error(401, 'famille')
    const { home, child, key, practice, restoring } = this.#about()
    try {
      if (restoring) {
        const { origin, pathname } = new URL(r.url), from = r.headers.get('origin')
        if (from && from !== origin) return error(403, 'origin')
        return (await whoIs(this.#db, cookieToken(r)))?.role === 'coach' ? await takeIn(r, pathname.slice(home!.length - 1), this.#stores()) : error(401, 'session')
      }
      return await api(r, { ...this.#stores(), COACH: practice, PUSH_KEY: key, PUSH_TEST_ORIGIN: this.env.PUSH_TEST_ORIGIN, INSTALLER: this.env.INSTALLER, LETTER_KEY: this.env.LETTER_KEY, HOME: home!, CHILD: child }, this.ctx)
    } catch (e) {
      if (isInvalid(e)) return error(400, 'invalide')
      // Name only: a database error can quote the values it was given.
      console.error('api', e instanceof Error ? e.name : 'unknown')
      return error(500, 'erreur')
    }
  }
}
