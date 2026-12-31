import { DurableObject } from 'cloudflare:workers'
import { b64 } from './push.ts'
import { YEAR, body, cookieOf, error, json, secret, setCookie } from './http.ts'
import { sha256, shaped } from './store.ts'
import type { Family } from './family.ts'
import type { Here } from './storage.ts'

/** The consultant's own session, on the whole address. A family's session never reaches this. */
export const COACH = 'rendormi_cabinet'
const DAY = 24 * 3600_000

type Remote<T> = { [K in keyof T]: T[K] }
export interface Objects<T> { jurisdiction(place: 'eu'): Objects<T>; idFromName(name: string): unknown; get(id: unknown): Remote<T> }
/** `CLAIM`: the fingerprint of the link this installation or update gives. `INSTALLER`: where the next versions come from.
 * `ANYWHERE`: tests on this computer only, which has no countries. Never set by the installer, so a real one fails rather than keep a journal elsewhere. */
export interface PracticeEnv { FAMILY: Objects<Family>; CLAIM?: string; PRACTICE?: string; INSTALLER?: string; ANYWHERE?: string }

/** Everything stays in the European Union: where it runs, and where it is kept. */
export const european = <T,>(all: Objects<T>, name: string, env: PracticeEnv): Remote<T> => { const here = env.ANYWHERE ? all : all.jurisdiction('eu'); return here.get(here.idFromName(name)) }

interface Row { id: string; child: string; parents: string; at: number }
const name = (x: unknown, most = 40) => typeof x === 'string' && x.trim() && x.trim().length <= most ? x.trim() : null

/** Who the consultant is, and which families she follows. What the families write is never here. */
export class Practice extends DurableObject<PracticeEnv> {
  #sql = this.ctx.storage.sql
  constructor(ctx: Here, env: PracticeEnv) {
    super(ctx, env)
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS about (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS devices (hash TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS codes (hash TEXT PRIMARY KEY, until INTEGER NOT NULL, used INTEGER);
      CREATE TABLE IF NOT EXISTS families (id TEXT PRIMARY KEY, child TEXT NOT NULL, parents TEXT NOT NULL, at INTEGER NOT NULL);`)
  }
  #about(k: string): string | undefined { return this.#sql.exec<{ v: string }>('SELECT v FROM about WHERE k = ?', k).toArray()[0]?.v }
  #keep(k: string, v: string) { this.#sql.exec('INSERT OR REPLACE INTO about (k, v) VALUES (?, ?)', k, v); return v }
  #name() { return this.#about('name') ?? this.env.PRACTICE ?? 'Ta conseillère' }
  #family(id: string): Row | undefined { return this.#sql.exec<Row>('SELECT * FROM families WHERE id = ?', id).toArray()[0] }

  /** One key signs the notifications of all the families: a phone accepts a single sender for this address. */
  async #key(): Promise<string> {
    const known = this.#about('key')
    if (known) return known
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
    const { x, y, d } = await crypto.subtle.exportKey('jwk', pair.privateKey)
    return this.#about('key') ?? this.#keep('key', [x, y, d].join('.'))
  }

  /** Her name, and which device this is, if it is one of hers. A family asks before letting her in. */
  async owner(token: string | undefined): Promise<{ person: string; device: string } | null> {
    if (!shaped(token)) return null
    const hash = await sha256(token!)
    return this.#sql.exec('SELECT 1 FROM devices WHERE hash = ? AND at > ?', hash, Date.now() - YEAR * 1000).toArray().length ? { person: this.#name(), device: hash } : null
  }

  /** A link opens one device, once. The installer gives the first one, and another at each update: that is also the way back in. */
  async #claim(code: unknown): Promise<string | null> {
    if (typeof code !== 'string' || !shaped(code)) return null
    const hash = await sha256(code), now = Date.now(), token = secret(), own = await sha256(token)
    const known = this.#sql.exec<{ until: number; used: number | null }>('SELECT until, used FROM codes WHERE hash = ?', hash).toArray()[0]
    if (known ? known.used !== null || known.until < now : hash !== this.env.CLAIM) return null
    this.#sql.exec('INSERT OR REPLACE INTO codes (hash, until, used) VALUES (?, ?, ?)', hash, now, now)
    this.#sql.exec('INSERT INTO devices (hash, at) VALUES (?, ?)', own, now)
    if (!this.#about('name') && this.env.PRACTICE) this.#keep('name', this.env.PRACTICE)
    return token
  }

  /** The installer asks, right after an update, whether everything opens: each family brings its own tables up to date. */
  async check(code: unknown): Promise<boolean> {
    if (typeof code !== 'string' || !this.env.CLAIM || await sha256(code) !== this.env.CLAIM) return false
    await this.#key()
    const rows = this.#sql.exec<Row>('SELECT * FROM families').toArray()
    await Promise.all(rows.map((f) => european(this.env.FAMILY, f.id, this.env).glance()))
    return true
  }

  /** What the installer hands out today. Asked twice a day at most, and never told who asks. */
  async #latest(): Promise<string | null> {
    if (!this.env.INSTALLER) return null
    const [version, at] = (this.#about('latest') ?? ' 0').split(' ')
    if (Date.now() - Number(at) < DAY / 2) return version || null
    const answer = await fetch(`${this.env.INSTALLER}/version`, { signal: AbortSignal.timeout(3_000) }).then((r) => r.ok ? r.text() : '', () => '')
    const seen = /^[\w.-]{1,40}$/.test(answer.trim()) ? answer.trim() : version!
    this.#keep('latest', `${seen} ${Date.now()}`)
    return seen || null
  }

  async #links(row: Row, origin: string, who: string[]) {
    const family = european(this.env.FAMILY, row.id, this.env)
    return Promise.all(who.map(async (person) => ({ person, url: `${origin}/f/${row.id}/#k=${await family.link(person)}` })))
  }

  async fetch(r: Request): Promise<Response> {
    try { return await this.#answer(r) } catch (e) {
      console.error('practice', e instanceof Error ? e.name : 'unknown')
      return error(500, 'erreur')
    }
  }
  async #answer(r: Request): Promise<Response> {
    const { pathname, origin } = new URL(r.url), route = `${r.method} ${pathname}`
    const from = r.headers.get('origin')
    if (r.method !== 'GET' && from && from !== origin) return error(403, 'origin')
    if (route === 'POST /api/claim') {
      const token = await this.#claim((await body(r))?.code)
      return token ? json({}, 200, { 'set-cookie': setCookie(r, COACH, token, YEAR, '/') }) : error(401, 'Lien déjà utilisé, ou trop ancien')
    }
    const me = await this.owner(cookieOf(r, COACH))
    if (!me) return error(401, 'session')

    if (route === 'GET /api/practice') {
      const rows = this.#sql.exec<Row>('SELECT * FROM families ORDER BY at').toArray()
      const [latest, families] = await Promise.all([this.#latest(), Promise.all(rows.map(async (f) => ({
        id: f.id, child: f.child, parents: JSON.parse(f.parents) as string[], at: f.at, ...await european(this.env.FAMILY, f.id, this.env).glance(),
      })))])
      return json({ name: this.#name(), version: VERSION, latest, installer: this.env.INSTALLER ?? null, families })
    }
    if (route === 'POST /api/device') {
      const code = secret()
      this.#sql.exec('INSERT INTO codes (hash, until) VALUES (?, ?)', await sha256(code), Date.now() + DAY)
      return json({ url: `${origin}/#c=${code}` })
    }
    if (route === 'DELETE /api/device') {
      // `others`: a phone was lost. The links it could have made go with it.
      const others = (await body(r))?.others === true
      if (others) { this.#sql.exec('DELETE FROM devices WHERE hash <> ?', me.device); this.#sql.exec('DELETE FROM codes WHERE used IS NULL') }
      await Promise.all(this.#sql.exec<Row>('SELECT * FROM families').toArray().map((f) => european(this.env.FAMILY, f.id, this.env).leave(me.device, others)))
      if (others) return json({})
      this.#sql.exec('DELETE FROM devices WHERE hash = ?', me.device)
      return json({}, 200, { 'set-cookie': setCookie(r, COACH, '', 0, '/') })
    }
    if (route === 'POST /api/families') {
      const asked = await body(r)
      const example = asked?.example === true
      const child = example ? 'Exemple' : name(asked?.child), said = example ? ['Papa', 'Maman'] : Array.isArray(asked?.parents) ? asked.parents : []
      const parents = said.map((p) => name(p)).filter((p) => p !== null)
      // Two people under one name would share their links and their notes.
      if (!child || !parents.length || parents.length !== said.length || parents.length > 4 || new Set([...parents, this.#name()].map((p) => p.toLowerCase())).size !== parents.length + 1) return error(400, 'Il faut un prénom d’enfant et des parents aux noms différents')
      const id = b64(crypto.getRandomValues(new Uint8Array(12))), family = european(this.env.FAMILY, id, this.env)
      await family.begin({ home: `/f/${id}/`, child, key: await this.#key() })
      if (example) await family.pretend('Papa')
      const row = { id, child, parents: JSON.stringify(parents), at: Date.now() }
      this.#sql.exec('INSERT INTO families (id, child, parents, at) VALUES (?, ?, ?, ?)', row.id, row.child, row.parents, row.at)
      return json({ id, links: await this.#links(row, origin, parents) })
    }
    const [, id, link] = pathname.match(/^\/api\/families\/([\w-]{16})(\/link)?$/) ?? []
    const row = id && this.#family(id)
    if (!row) return error(404, 'introuvable')
    if (link && r.method === 'POST') {
      const person = (await body(r))?.person
      if (!(JSON.parse(row.parents) as string[]).includes(person as string)) return error(400, 'parent')
      return json({ links: await this.#links(row, origin, [person as string]) })
    }
    if (!link && r.method === 'DELETE') {
      // Erased first: a family still listed can be erased again, a forgotten one could not.
      await european(this.env.FAMILY, row.id, this.env).erase()
      this.#sql.exec('DELETE FROM families WHERE id = ?', row.id)
      return json({})
    }
    return error(404, 'introuvable')
  }
}
