import { DurableObject } from 'cloudflare:workers'
import { encode } from 'uqr'
import { b64 } from './push.ts'
import { YEAR, body, cookieOf, error, json, secret, setCookie } from './http.ts'
import { european, type Objects } from './europe.ts'
import { FRESH, proven, readPass, type Pass } from './pass.ts'
import { FIRST_STEP } from './move.ts'
import { sha256, shaped } from './store.ts'
import type { Family } from './family.ts'
import { STEPS, type Here } from './storage.ts'
import { passOn, type LetterEnv } from './letter.ts'

/** The consultant's own session, on the whole address. A family's session never reaches this. */
export const COACH = 'rendormi_cabinet'
const HOUR = 3600_000, DAY = 24 * HOUR

/** `CLAIM`: the fingerprint of the link this installation or update gives. `CLAIM_UNTIL`: when that link is worth nothing any more. `INSTALLER`: where the next versions come from.
 * `ANYWHERE`: tests on this computer only, which has no countries. Never set by the installer, so a real one fails rather than keep a journal elsewhere. */
export interface PracticeEnv extends LetterEnv { FAMILY: Objects<Family>; CLAIM?: string; CLAIM_UNTIL?: string; PRACTICE?: string; ANYWHERE?: string }

/** A version, and what it brings in one line. */
interface Latest { version: string; title: string }
/** The site's list, the newest first. */
function readLatest(list: unknown): Latest | null {
  const { version, title } = (Array.isArray(list) ? list[0] : null) as Partial<Latest> | null ?? {}
  return typeof version === 'string' && /^[\w.-]{1,40}$/.test(version) && typeof title === 'string' ? { version, title: title.slice(0, 120) } : null
}

/** `girl`: 1 for « elle », 0 for « il », null until she has chosen. */
/** `coming`: 1 while it is brought from a file. Left at 1, that was never finished. */
interface Row { id: string; child: string; parents: string; at: number; girl: number | null; coming: number | null }
const name = (x: unknown, most = 40) => typeof x === 'string' && x.trim() && x.trim().length <= most ? x.trim() : null

/** Who the consultant is, and which families she follows. What the families write is never here. */
export class Practice extends DurableObject<PracticeEnv> {
  #sql = this.ctx.storage.sql
  constructor(ctx: Here, env: PracticeEnv) {
    super(ctx, env)
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS about (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS devices (hash TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS codes (hash TEXT PRIMARY KEY, until INTEGER NOT NULL, used INTEGER);
      CREATE TABLE IF NOT EXISTS passes (id TEXT PRIMARY KEY, alg INTEGER NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS families (id TEXT PRIMARY KEY, child TEXT NOT NULL, parents TEXT NOT NULL, at INTEGER NOT NULL);`)
    // What tells one device from another, and « elle » from « il », came later than the first practices.
    for (const [table, column, type] of [['devices', 'name', 'TEXT'], ['devices', 'seen', 'INTEGER'], ['passes', 'name', 'TEXT'], ['families', 'girl', 'INTEGER'], ['families', 'coming', 'INTEGER']])
      if (!this.#sql.exec(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = '${column}'`).toArray().length) this.#sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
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
    const hash = await sha256(token!), now = Date.now()
    const known = this.#sql.exec<{ seen: number | null }>('SELECT seen FROM devices WHERE hash = ? AND at > ?', hash, now - YEAR * 1000).toArray()[0]
    if (!known) return null
    // Told to her to the hour, so not written at each request.
    if (now - (known.seen ?? 0) > 10 * 60_000) this.#sql.exec('UPDATE devices SET seen = ? WHERE hash = ?', now, hash)
    return { person: this.#name(), device: hash }
  }
  /** Her devices, this one first, then the last ones used. `id`: enough of the fingerprint to point at one. */
  #devices(here: string) {
    return this.#sql.exec<{ hash: string; name: string | null; at: number; seen: number | null }>('SELECT hash, name, at, seen FROM devices WHERE at > ? ORDER BY hash = ? DESC, ifnull(seen, at) DESC', Date.now() - YEAR * 1000, here)
      .toArray().map(({ hash, ...d }) => ({ id: hash.slice(0, 16), ...d, here: hash === here }))
  }

  /** One more device of hers. */
  async #device(): Promise<string> {
    const token = secret()
    this.#sql.exec('INSERT INTO devices (hash, at) VALUES (?, ?)', await sha256(token), Date.now())
    return token
  }
  /** A link opens one device, once. The installer gives the first one, and another at each update: that is also the way back in.
   * `pass`: the access she made on the way, on the site. `here`: this device is hers already, so nothing more is opened. */
  async #claim(code: unknown, pass: unknown, on: unknown, here: boolean): Promise<string | true | null> {
    if (typeof code !== 'string' || !shaped(code)) return null
    const hash = await sha256(code), now = Date.now(), access = await readPass(pass)
    const known = this.#sql.exec<{ until: number; used: number | null }>('SELECT until, used FROM codes WHERE hash = ?', hash).toArray()[0]
    if (known ? known.used !== null || known.until < now : hash !== this.env.CLAIM || now > Number(this.env.CLAIM_UNTIL ?? Infinity)) return null
    this.#sql.exec('INSERT OR REPLACE INTO codes (hash, until, used) VALUES (?, ?, ?)', hash, now, now)
    if (access) {
      this.#sql.exec('INSERT OR IGNORE INTO passes (id, alg, key, at, name) VALUES (?, ?, ?, ?, ?)', access.id, access.alg, access.key, now, name(on, 60))
      this.#sql.exec('DELETE FROM passes WHERE id NOT IN (SELECT id FROM passes ORDER BY at DESC LIMIT 20)')
    }
    if (!this.#about('name') && this.env.PRACTICE) this.#keep('name', this.env.PRACTICE)
    return here || this.#device()
  }
  /** She comes from the site, where her face or her finger answered for her. The same answer never opens twice. */
  async #recognised(proof: unknown): Promise<string | null> {
    const once = this.env.INSTALLER && await proven(proof, this.env.INSTALLER, (id) => this.#sql.exec<Pass & Record<string, string | number>>('SELECT id, alg, key FROM passes WHERE id = ?', id).toArray()[0])
    if (!once) return null
    const mark = `vu ${await sha256(once)}`, now = Date.now()
    this.#sql.exec("DELETE FROM codes WHERE hash LIKE 'vu %' AND until < ?", now)
    if (this.#sql.exec('SELECT 1 FROM codes WHERE hash = ?', mark).toArray().length) return null
    this.#sql.exec('INSERT INTO codes (hash, until, used) VALUES (?, ?, ?)', mark, now + 2 * FRESH, now)
    return this.#device()
  }

  /** The installer asks, right after an update, whether everything opens: each family brings its own tables up to date. */
  async check(code: unknown): Promise<boolean> {
    if (typeof code !== 'string' || !this.env.CLAIM || await sha256(code) !== this.env.CLAIM) return false
    await this.#key()
    const rows = this.#sql.exec<Row>('SELECT * FROM families WHERE coming IS NULL').toArray()
    await Promise.all(rows.map((f) => european(this.env.FAMILY, f.id, this.env).glance()))
    return true
  }

  /** What the installer hands out today, and the best it brings. Asked once an hour at most, and never told who asks. */
  async #latest(): Promise<Latest | null> {
    if (!this.env.INSTALLER) return null
    const { at, last } = JSON.parse(this.#about('news') ?? '{"at":0,"last":null}') as { at: number; last: Latest | null }
    if (Date.now() - at < HOUR) return last
    const seen = await fetch(`${this.env.INSTALLER}/nouveautes.json`, { signal: AbortSignal.timeout(3_000) }).then(async (r) => r.ok ? readLatest(await r.json()) : null).catch(() => null) ?? last
    this.#keep('news', JSON.stringify({ at: Date.now(), last: seen }))
    return seen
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
      const asked = await body(r), proof = asked?.proof
      const token = proof === undefined ? await this.#claim(asked?.code, asked?.pass, asked?.on, await this.owner(cookieOf(r, COACH)) !== null) : await this.#recognised(proof)
      if (!token) return error(401, proof === undefined ? 'Lien déjà utilisé, ou trop ancien' : 'Accès inconnu')
      return json({}, 200, token === true ? {} : { 'set-cookie': setCookie(r, COACH, token, YEAR, '/') })
    }
    const me = await this.owner(cookieOf(r, COACH))
    if (!me) return error(401, 'session')

    if (route === 'POST /api/letter') return passOn(r, this.env, 'coach')
    if (route === 'GET /api/devices') return json({ devices: this.#devices(me.device) })
    if (route === 'GET /api/practice') {
      // The page says what it runs on. A device opened before we asked gets its name the next time it comes.
      const on = name(new URL(r.url).searchParams.get('on'), 60)
      if (on) this.#sql.exec('UPDATE devices SET name = ? WHERE hash = ? AND name IS NOT ?', on, me.device, on)
      const all = this.#sql.exec<Row>('SELECT * FROM families ORDER BY at').toArray(), rows = all.filter((f) => !f.coming)
      const [said, families] = await Promise.all([this.#latest(), Promise.all(rows.map(async (f) => ({
        id: f.id, child: f.child, girl: f.girl === null ? null : f.girl === 1, parents: JSON.parse(f.parents) as string[], at: f.at, ...await european(this.env.FAMILY, f.id, this.env).glance(),
      })))])
      // The site was asked up to an hour ago: just after an update, its answer is older than the app, and nothing is to be offered.
      const latest = said && said.version.localeCompare(VERSION, 'en', { numeric: true }) > 0 ? said : null
      return json({ name: this.#name(), version: VERSION, latest, installer: this.env.INSTALLER ?? null, keys: this.#sql.exec('SELECT id, at, name FROM passes ORDER BY at DESC').toArray(), devices: this.#devices(me.device), families, coming: all.filter((f) => f.coming).map(({ id, child, at }) => ({ id, child, at })) })
    }
    if (route === 'POST /api/device') {
      const code = secret()
      this.#sql.exec('DELETE FROM codes WHERE used IS NULL AND until < ?', Date.now())
      this.#sql.exec('INSERT INTO codes (hash, until) VALUES (?, ?)', await sha256(code), Date.now() + DAY)
      // The same link as a square to point a camera at. Drawn here: it opens everything, and a parent's phone has no use for what draws it.
      const url = `${origin}/#c=${code}`, { size, data } = encode(url, { border: 3 })
      return json({ url, size, square: data.flatMap((row, y) => row.flatMap((dark, x) => dark ? `M${x} ${y}h1v1h-1z` : [])).join('') })
    }
    if (route === 'DELETE /api/device') {
      // One of the others, all the others, or this one. `keys`: whoever had one of the others may know its code, or have made a key of their own there. They go too, unless she says otherwise.
      const asked = await body(r), others = asked?.others === true, id = asked?.id
      const away = others ? null : id === undefined ? me.device : this.#sql.exec<{ hash: string }>('SELECT hash FROM devices WHERE substr(hash, 1, 16) = ?', String(id)).toArray()[0]?.hash
      if (away === undefined) return error(404, 'introuvable')
      if (others || away !== me.device) {
        if (others) this.#sql.exec('DELETE FROM devices WHERE hash <> ?', me.device); else this.#sql.exec('DELETE FROM devices WHERE hash = ?', away)
        // The links it could have made go with it.
        this.#sql.exec('DELETE FROM codes WHERE used IS NULL')
        if (this.env.CLAIM) this.#sql.exec('INSERT OR IGNORE INTO codes (hash, until, used) VALUES (?1, ?2, ?2)', this.env.CLAIM, Date.now())
        if (asked?.keys !== false) this.#sql.exec('DELETE FROM passes')
      }
      await Promise.all(this.#sql.exec<Row>('SELECT * FROM families').toArray().map((f) => european(this.env.FAMILY, f.id, this.env).leave(away ?? me.device, others)))
      if (away !== me.device) return json({})
      this.#sql.exec('DELETE FROM devices WHERE hash = ?', me.device)
      return json({}, 200, { 'set-cookie': setCookie(r, COACH, '', 0, '/') })
    }
    if (route === 'DELETE /api/key') {
      this.#sql.exec('DELETE FROM passes WHERE id = ?', String((await body(r))?.id))
      return json({})
    }
    if (route === 'POST /api/families') {
      const asked = await body(r)
      const example = asked?.example === true
      const child = example ? 'Exemple' : name(asked?.child), said = example ? ['Papa', 'Maman'] : Array.isArray(asked?.parents) ? asked.parents : []
      const parents = said.map((p) => name(p)).filter((p) => p !== null)
      // Two people under one name would share their links and their notes.
      if (!child || !parents.length || parents.length !== said.length || parents.length > 4 || new Set([...parents, this.#name()].map((p) => p.toLowerCase())).size !== parents.length + 1) return error(400, 'Il faut un prénom d’enfant et des parents aux noms différents')
      const id = b64(crypto.getRandomValues(new Uint8Array(12))), family = european(this.env.FAMILY, id, this.env)
      await family.begin({ home: `/f/${id}/`, child, key: await this.#key(), practice: this.#name() })
      const girl = example ? false : typeof asked?.girl === 'boolean' ? asked.girl : null
      if (girl !== null) await family.speak(girl)
      if (example) await family.pretend('Papa', parents)
      const row = { id, child, parents: JSON.stringify(parents), at: Date.now(), girl: girl === null ? null : Number(girl), coming: null }
      this.#sql.exec('INSERT INTO families (id, child, parents, at, girl) VALUES (?, ?, ?, ?, ?)', row.id, row.child, row.parents, row.at, row.girl)
      return json({ id, links: await this.#links(row, origin, parents) })
    }
    if (route === 'POST /api/families/import') {
      const asked = await body(r), child = name(asked?.child), said = Array.isArray(asked?.parents) ? asked.parents : [], parents = said.map((p) => name(p)).filter((p) => p !== null), step = Number(asked?.step)
      if (!Number.isInteger(step) || step < FIRST_STEP) return error(400, 'Ce fichier ne se lit pas')
      if (step > STEPS.length) return error(409, 'Ce fichier vient d’une version plus récente. Mets d’abord ton app à jour')
      if (!child || !parents.length || parents.length !== said.length || parents.length > 4 || new Set(parents.map((p) => p.toLowerCase())).size !== parents.length) return error(400, 'Ce fichier ne se lit pas')
      if (parents.some((p) => p.toLowerCase() === this.#name().toLowerCase())) return error(400, 'Un parent porte le même nom que ton cabinet')
      const id = b64(crypto.getRandomValues(new Uint8Array(12))), girl = typeof asked?.girl === 'boolean' ? asked.girl : null
      // Listed first: whatever happens next, it can be erased.
      this.#sql.exec('INSERT INTO families (id, child, parents, at, girl, coming) VALUES (?, ?, ?, ?, ?, 1)', id, child, JSON.stringify(parents), Date.now(), girl === null ? null : Number(girl))
      const family = european(this.env.FAMILY, id, this.env)
      await family.expect({ home: `/f/${id}/`, child, key: await this.#key(), practice: this.#name() }, step)
      if (girl !== null) await family.speak(girl)
      return json({ id })
    }
    const [, id, more] = pathname.match(/^\/api\/families\/([\w-]{16})(\/link|\/ready)?$/) ?? [], link = more === '/link'
    const row = id && this.#family(id)
    if (!row) return error(404, 'introuvable')
    if (more === '/ready' && r.method === 'POST') {
      const counts = (await body(r))?.counts
      if (!row.coming || !counts || typeof counts !== 'object' || !await european(this.env.FAMILY, row.id, this.env).ready(counts as Record<string, unknown>)) return error(400, 'incomplet')
      this.#sql.exec('UPDATE families SET coming = NULL WHERE id = ?', row.id)
      return json({ links: await this.#links(row, origin, JSON.parse(row.parents) as string[]) })
    }
    if (more === '/ready' || (row.coming && r.method !== 'DELETE')) return error(404, 'introuvable')
    if (link && r.method === 'POST') {
      const person = (await body(r))?.person
      if (!(JSON.parse(row.parents) as string[]).includes(person as string)) return error(400, 'parent')
      return json({ links: await this.#links(row, origin, [person as string]) })
    }
    if (!link && r.method === 'POST') {
      const girl = (await body(r))?.girl
      if (typeof girl !== 'boolean') return error(400, 'elle ou il')
      await european(this.env.FAMILY, row.id, this.env).speak(girl)
      this.#sql.exec('UPDATE families SET girl = ? WHERE id = ?', Number(girl), row.id)
      return json({})
    }
    if (!more && r.method === 'DELETE') {
      // Erased first: a family still listed can be erased again, a forgotten one could not.
      await european(this.env.FAMILY, row.id, this.env).erase()
      this.#sql.exec('DELETE FROM families WHERE id = ?', row.id)
      return json({})
    }
    return error(404, 'introuvable')
  }
}
