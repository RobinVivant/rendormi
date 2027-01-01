import { createHash, randomBytes } from 'node:crypto'
import { DurableObject } from 'cloudflare:workers'
import { secret } from '../worker/http.ts'
import { FRESH, proven, readPass, type Pass } from '../worker/pass.ts'
import type { Here } from '../worker/storage.ts'
import type { Env } from './env.ts'
import type { Told } from '../shared/letter.ts'

/** A practice, as we know it: enough to help her and to warn her. `updated`: the app was already there. */
export interface Practice { name: string; email?: string; origin: string; version: string; letterKey: string; updated: boolean }
interface Kept { account: string; name: string; email: string | null; origin: string; version: string; first: number; last: number; blocked: number | null }
/** What someone wrote to us, from an app. */
interface Received extends Told { at: number; done: number | null; name: string | null; hers: string | null }
const DAY = 24 * 3600_000
/** What one app may send in a day, and how long it is kept. Both are told on the page about privacy. */
const MANY = 40, KEPT = 365 * DAY
/** Starts in a day: from one visitor, from a whole neighbourhood of addresses that one person can rent, then from everyone. Then what goes further, trials and
 * authorized accounts, from everyone and on one Cloudflare account. Nobody honest comes near them. They bound what a robot can cost us. A start costs next to
 * nothing and asks for nothing, so its own limit is far: reached with a few addresses, it would close the door to everyone until midnight. */
export const MOST = { visitor: 20, near: 60, starts: 4000, everyone: 500, account: 10 }

/** What she reads when it is no. */
export const REFUSED = {
  visitor: 'Vous avez déjà essayé beaucoup de fois aujourd’hui. Réessayez demain, ou écrivez-nous.',
  everyone: 'Trop d’installations ont été demandées aujourd’hui. Réessayez demain.',
  account: 'Ce compte Cloudflare a déjà servi à beaucoup d’installations aujourd’hui. Réessayez demain.',
  blocked: 'Ce compte Cloudflare ne peut plus installer ni mettre à jour Rendormi. Écrivez-nous si c’est une erreur.',
}
export type Refused = keyof typeof REFUSED
const print = (x: string) => createHash('sha256').update(x).digest('hex')
/** Changes at midnight, universal time. */
const today = () => Math.floor(Date.now() / DAY)

/**
 * Which practice runs where, how many were installed, and who asks too much. Of a family, only what someone wrote to us themselves.
 * The tables `orders` and `licences`, from when the app was to be sold, may still be there: nothing reads them any more.
 */
export class Book extends DurableObject<Env> {
  #sql = this.ctx.storage.sql
  constructor(ctx: Here, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS practices (account TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT, origin TEXT NOT NULL, version TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS letters (id TEXT PRIMARY KEY, account TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, by TEXT NOT NULL, text TEXT NOT NULL, email TEXT, version TEXT NOT NULL, device TEXT NOT NULL, agent TEXT NOT NULL, trail TEXT NOT NULL, done INTEGER);
      CREATE TABLE IF NOT EXISTS keys (id TEXT PRIMARY KEY, alg INTEGER NOT NULL, key TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS doors (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, until INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS counts (day INTEGER NOT NULL, what TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, what));
      CREATE TABLE IF NOT EXISTS uses (day INTEGER NOT NULL, who TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, who));
      CREATE TABLE IF NOT EXISTS salts (day INTEGER PRIMARY KEY, salt TEXT NOT NULL);`)
    for (const [table, column, type] of [['practices', 'letter_key', 'TEXT'], ['practices', 'blocked', 'INTEGER']])
      if (!this.#sql.exec(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = '${column}'`).toArray().length) this.#sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
  }

  /** How many of each thing a day, without saying who. */
  #tally(what: string) {
    this.#sql.exec('INSERT INTO counts (day, what, n) VALUES (?, ?, 1) ON CONFLICT (day, what) DO UPDATE SET n = n + 1', today(), what.slice(0, 120))
    this.#sql.exec('DELETE FROM counts WHERE day < ?', today() - KEPT / DAY)
  }
  #used(who: string) { return this.#sql.exec<{ n: number }>('SELECT n FROM uses WHERE day = ? AND who = ?', today(), who).toArray()[0]?.n ?? 0 }
  #use(who: string) { this.#sql.exec('INSERT INTO uses (day, who, n) VALUES (?, ?, 1) ON CONFLICT (day, who) DO UPDATE SET n = n + 1', today(), who) }
  /** An address on the internet is never written down: only a print of it, with a salt. Both are thrown away at midnight. */
  async #visitor(address: string) {
    const salt = () => this.#sql.exec<{ salt: string }>('SELECT salt FROM salts WHERE day = ?', today()).toArray()[0]?.salt
    if (!salt()) {
      await this.ctx.storage.setAlarm((today() + 1) * DAY)
      this.#sql.exec('INSERT OR IGNORE INTO salts (day, salt) VALUES (?, ?)', today(), randomBytes(32).toString('hex'))
    }
    return print(salt()! + address)
  }
  async alarm(): Promise<void> { for (const table of ['salts', 'uses']) this.#sql.exec(`DELETE FROM ${table} WHERE day < ?`, today()) }

  /** Before anything is made for her. A refusal writes nothing: that is what makes it cheap. `address`: nothing when she cannot be told from others. */
  async start(address: string | null, trial: boolean): Promise<Refused | null> {
    // An IPv6 address, as `visitor` shortens it: without its last two signs, all those a single rented network holds.
    const who = address && await this.#visitor(address), near = address && /^[0-9a-f]{14}$/.test(address) ? await this.#visitor(address.slice(0, 12)) : null
    if (this.#used('départs') >= MOST.starts || (trial && this.#used('*') >= MOST.everyone)) return 'everyone'
    if ((who && this.#used(who) >= MOST.visitor) || (near && this.#used(near) >= MOST.near)) return 'visitor'
    for (const x of [who, near, 'départs', trial && '*']) if (x) this.#use(x)
    this.#tally('commencée')
    return null
  }
  /** May the app be put, or brought up to date, on this account? Asked once she has authorized, before anything is sent there. */
  async open(account: string): Promise<Refused | null> {
    const who = print(account)
    if (this.#sql.exec('SELECT 1 FROM practices WHERE account = ? AND blocked IS NOT NULL', who).toArray().length) return 'blocked'
    if (this.#used(who) >= MOST.account) return 'account'
    if (this.#used('*') >= MOST.everyone) return 'everyone'
    for (const x of [who, '*']) this.#use(x)
    return null
  }
  /** An app was put on an account, or brought to this version. What an update does not say stays as it was. */
  async installed(id: string, { name, email, origin, version, letterKey, updated }: Practice): Promise<void> {
    const now = Date.now()
    this.#tally(updated ? 'mise à jour' : 'installée')
    this.#sql.exec(`INSERT INTO practices (account, name, email, origin, version, first, last, letter_key) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7)
      ON CONFLICT (account) DO UPDATE SET name = ifnull(nullif(excluded.name, ''), name), email = ifnull(excluded.email, email), origin = excluded.origin, version = excluded.version, last = excluded.last, letter_key = excluded.letter_key`, print(id), name, email ?? null, origin, version, now, print(letterKey))
  }
  /** One that did not reach its end, and the code she was shown. */
  async stopped(code: string): Promise<void> { this.#tally(`arrêt ${code}`) }

  /** Passed on by an app that shows its key. Answers what to say back: `unknown` for an app that is not in our book. */
  async letter(key: string, told: Told): Promise<'kept' | 'unknown' | 'many'> {
    const from = this.#sql.exec<{ account: string }>('SELECT account FROM practices WHERE letter_key = ? AND blocked IS NULL', print(key)).toArray()[0], now = Date.now()
    if (!from) return 'unknown'
    this.#sql.exec('DELETE FROM letters WHERE at < ?', now - KEPT)
    if (this.#sql.exec<{ n: number }>('SELECT count(*) AS n FROM letters WHERE account = ? AND at > ? AND id <> ?', from.account, now - DAY, told.id).toArray()[0]!.n >= MANY) return 'many'
    this.#sql.exec('INSERT OR IGNORE INTO letters (id, account, at, kind, by, text, email, version, device, agent, trail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', told.id, from.account, now, told.kind, told.by, told.text, told.email, told.version, told.device, told.agent, told.trail)
    return 'kept'
  }
  /** Dealt with, to be looked at again, or gone. */
  async sort(id: string, what: 'done' | 'open' | 'erase'): Promise<boolean> {
    return (what === 'erase' ? this.#sql.exec('DELETE FROM letters WHERE id = ? RETURNING id', id) : this.#sql.exec('UPDATE letters SET done = ? WHERE id = ? RETURNING id', what === 'done' ? Date.now() : null, id)).toArray().length > 0
  }
  /** Everything we know, for the one who runs this. */
  async desk() {
    this.#sql.exec('DELETE FROM letters WHERE at < ?', Date.now() - KEPT)
    const counts = this.#sql.exec<{ what: string; n: number }>('SELECT what, sum(n) AS n FROM counts WHERE day > ? GROUP BY what ORDER BY n DESC, what', today() - 30).toArray(), of = (what: string) => counts.find((c) => c.what === what)?.n ?? 0
    return {
      version: VERSION,
      practices: this.#sql.exec<Kept & Record<string, string | number | null>>('SELECT account, name, email, origin, version, first, last, blocked FROM practices ORDER BY first DESC').toArray().map(({ account, ...p }) => ({ id: account, ...p })),
      /** The last thirty days. */
      month: { started: of('commencée'), installed: of('installée'), updated: of('mise à jour'), stopped: counts.filter((c) => c.what.startsWith('arrêt ')).map((c) => ({ code: c.what.slice(6), n: c.n })) },
      full: this.#used('*') >= MOST.everyone || this.#used('départs') >= MOST.starts,
      letters: this.#sql.exec<Received & Record<string, string | number | null>>(`SELECT r.id, r.at, r.kind, r.by, r.text, r.email, r.version, r.device, r.agent, r.trail, r.done, p.name, p.email AS hers
        FROM letters r LEFT JOIN practices p ON p.account = r.account ORDER BY r.at DESC LIMIT 500`).toArray(),
    }
  }
  /** No more installations, updates or messages from this account. The app already there goes on: it is hers. */
  async block(id: string, yes: boolean): Promise<boolean> { return this.#sql.exec('UPDATE practices SET blocked = ? WHERE account = ? RETURNING account', yes ? Date.now() : null, id).toArray().length > 0 }
  /** She asks us to forget her, and what came from her app. Someone blocked is let go first, or the block would go with the rest unnoticed. */
  async forget(id: string): Promise<boolean> {
    if (!this.#sql.exec('DELETE FROM practices WHERE account = ? AND blocked IS NULL RETURNING account', id).toArray().length) return false
    this.#sql.exec('DELETE FROM letters WHERE account = ?', id)
    return true
  }

  #open(kind: 'lien' | 'bureau' | 'vu', value: string, last: number) {
    this.#sql.exec('DELETE FROM doors WHERE until < ?', Date.now())
    this.#sql.exec('INSERT INTO doors (hash, kind, until) VALUES (?, ?, ?)', print(value), kind, Date.now() + last)
    return value
  }
  #opens(kind: 'lien' | 'bureau' | 'vu', value: unknown) { return typeof value === 'string' && this.#sql.exec('SELECT 1 FROM doors WHERE hash = ? AND kind = ? AND until > ?', print(value), kind, Date.now()).toArray().length > 0 }
  /** From our own computer only: a link that lets one device make its access to the desk, once. */
  async door(): Promise<string> { return this.#open('lien', secret(), DAY) }
  /** Into the desk: with that link the first time, then with a face or a finger. */
  async enter(site: string, { code, pass, proof }: Record<string, unknown>): Promise<string | null> {
    if (proof !== undefined) {
      const once = await proven(proof, site, (id) => this.#sql.exec<Pass>('SELECT * FROM keys WHERE id = ?', id).toArray()[0])
      if (!once || this.#opens('vu', once)) return null
      this.#open('vu', once, 2 * FRESH)
    } else {
      const key = await readPass(pass)
      if (!key || !this.#opens('lien', code)) return null
      this.#sql.exec('DELETE FROM doors WHERE hash = ?', print(code as string))
      this.#sql.exec('INSERT OR REPLACE INTO keys (id, alg, key) VALUES (?, ?, ?)', key.id, key.alg, key.key)
    }
    return this.#open('bureau', secret(), 30 * DAY)
  }
  async inside(token: string | undefined): Promise<boolean> { return this.#opens('bureau', token) }
  async leave(token: string): Promise<void> { this.#sql.exec('DELETE FROM doors WHERE hash = ?', print(token)) }
}
