import { randomBytes } from 'node:crypto'
import { DurableObject } from 'cloudflare:workers'
import { secret } from '../worker/http.ts'
import { FRESH, proven, readPass, type Pass } from '../worker/pass.ts'
import type { Here } from '../worker/storage.ts'
import { netOf, type Env } from './env.ts'
import { newLicence, print } from './licence.ts'
import { Unsure, paypal, type Paid } from './paypal.ts'
import type { Told } from '../shared/letter.ts'

interface Order { id: string; number: string; licence: string; price: string; at: number; paid: number | null; capture: string | null; email: string | null; net: string | null; back: number | null }
interface Licence { hash: string; number: string; at: number; account: string | null; ended: number | null }

/** A practice, as we know it: enough to help her and to warn her. `account`: the fingerprint of her Cloudflare account. */
export interface Practice { name: string; email?: string; origin: string; version: string; letterKey: string }
/** What someone wrote to us, from an app. `number`: her licence. */
interface Received extends Told { at: number; done: number | null; number: string | null; name: string | null; hers: string | null }
const DAY = 24 * 3600_000
/** What one app may send in a day, and how long it is kept. Both are told on the page about privacy. */
const MANY = 40, KEPT = 365 * DAY

/** What she reads when a licence does not open the door. */
export const REFUSED = {
  none: 'Il faut une licence pour installer l’app sur votre compte.',
  unknown: 'Cette licence n’existe pas. Vérifiez qu’elle est complète.',
  elsewhere: 'Cette licence sert déjà sur un autre compte Cloudflare. Écrivez-nous pour la déplacer.',
  ended: 'Cette licence n’est plus valable. Écrivez-nous si c’est une erreur.',
  waiting: 'PayPal n’a pas encore reçu votre paiement. Votre licence marchera dès qu’il arrive.',
  unsure: 'PayPal ne répond pas, impossible de vérifier votre paiement. Réessayez dans quelques minutes.',
}
export type Refused = keyof typeof REFUSED

/**
 * Who bought what, and which practice runs where. Her card and her PayPal account stay with PayPal, where the invoice number leads. Of a family, only what someone wrote to us themselves.
 * One licence opens one Cloudflare account, for good, updates included.
 */
export class Sales extends DurableObject<Env> {
  #sql = this.ctx.storage.sql
  #till = this.env.PAYPAL_ID && this.env.PAYPAL_SECRET ? paypal(netOf(this.env), { id: this.env.PAYPAL_ID, secret: this.env.PAYPAL_SECRET, test: this.env.SALE !== 'ouverte' }) : null
  constructor(ctx: Here, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, licence TEXT NOT NULL UNIQUE, price TEXT NOT NULL, at INTEGER NOT NULL, paid INTEGER, capture TEXT);
      CREATE TABLE IF NOT EXISTS licences (hash TEXT PRIMARY KEY, number TEXT NOT NULL, at INTEGER NOT NULL, account TEXT UNIQUE, ended INTEGER);
      CREATE TABLE IF NOT EXISTS practices (account TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT, origin TEXT NOT NULL, version TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS letters (id TEXT PRIMARY KEY, account TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, by TEXT NOT NULL, text TEXT NOT NULL, email TEXT, version TEXT NOT NULL, device TEXT NOT NULL, agent TEXT NOT NULL, trail TEXT NOT NULL, done INTEGER);
      CREATE TABLE IF NOT EXISTS keys (id TEXT PRIMARY KEY, alg INTEGER NOT NULL, key TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS doors (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, until INTEGER NOT NULL);`)
    for (const [table, column, type] of [['orders', 'email', 'TEXT'], ['orders', 'net', 'TEXT'], ['orders', 'back', 'INTEGER'], ['practices', 'letter_key', 'TEXT']])
      if (!this.#sql.exec(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = '${column}'`).toArray().length) this.#sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
  }
  #licence(where: 'hash' | 'account', is: string) { return this.#sql.exec<Licence>(`SELECT * FROM licences WHERE ${where} = ?`, is).toArray()[0] }
  #order(where: 'id' | 'licence' | 'number', is: string) { return this.#sql.exec<Order>(`SELECT * FROM orders WHERE ${where} = ?`, is).toArray()[0] }

  /** A sale begins: where she goes to pay, and the licence that will be hers once the money is there. */
  async buy(origin: string): Promise<{ go: string; licence: string } | null> {
    if (!this.#till) return null
    const licence = newLicence(), number = `RDM-${new Date().getFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`
    const { order, go } = await this.#till.create({ number, price: this.env.PRICE, back: `${origin}/achat/retour`, cancel: `${origin}/achat/annule` })
    this.#sql.exec('INSERT INTO orders (id, number, licence, price, at) VALUES (?, ?, ?, ?, ?)', order, number, print(licence), this.env.PRICE, Date.now())
    // Those who left before paying leave no trace after a month.
    this.#sql.exec('DELETE FROM orders WHERE paid IS NULL AND at < ?', Date.now() - 30 * 24 * 3600_000)
    return { go, licence }
  }

  /** The licence exists from the moment PayPal says the money is there, whoever asked. */
  #settle(order: Order, paid: Paid): Paid {
    if (paid.is === 'paid') this.ctx.storage.transactionSync(() => {
      this.#sql.exec('UPDATE orders SET paid = ?, capture = ?, email = ?, net = ? WHERE id = ? AND paid IS NULL', Date.now(), paid.capture, paid.email ?? null, paid.net ?? null, order.id)
      this.#sql.exec('INSERT OR IGNORE INTO licences (hash, number, at) VALUES (?, ?, ?)', order.licence, order.number, Date.now())
    })
    return paid
  }
  /** She comes back from PayPal, with the licence her browser was keeping. */
  async back(id: string, licence: string): Promise<Exclude<Paid['is'], 'again'> | { again: string } | 'unknown' | 'unsure'> {
    const order = this.#order('id', id)
    if (!order || order.licence !== print(licence) || !this.#till) return 'unknown'
    if (order.paid) return 'paid'
    try {
      const paid = this.#settle(order, await this.#till.capture(order.id, order.number, order.price))
      return paid.is === 'again' ? { again: paid.go } : paid.is
    } catch (e) { if (e instanceof Unsure) { console.error(e.message); return 'unsure' } throw e }
  }

  /** Before she leaves for Cloudflare: a licence that cannot work is told at once. */
  async good(licence: string): Promise<Refused | null> {
    const hash = print(licence)
    if (!this.#licence('hash', hash)) {
      const order = this.#order('licence', hash)
      if (!order || !this.#till) return 'unknown'
      try {
        const { is } = this.#settle(order, await this.#till.read(order.id, order.number, order.price))
        if (is !== 'paid') return is === 'waiting' ? 'waiting' : 'unknown'
      } catch (e) { if (e instanceof Unsure) return 'unsure'; throw e }
    }
    const l = this.#licence('hash', hash)!
    return l.ended || await this.#refunded(l) ? 'ended' : null
  }
  /** Where this licence already lives: whoever holds it is led to her app, not to a second installation.
   * Nothing for one that has ended, nor when we cannot tell: tied to an account, but the installation stopped on the way, or she asked to be forgotten. */
  async home(licence: string): Promise<{ installed: false } | { installed: true; name: string; origin: string; version: string; old: boolean } | null> {
    const l = this.#licence('hash', print(licence))
    if (!l || l.ended) return null
    if (!l.account) return { installed: false }
    const app = this.#sql.exec<{ name: string; origin: string; version: string }>('SELECT name, origin, version FROM practices WHERE account = ?', l.account).toArray()[0]
    return app ? { installed: true, name: app.name, origin: app.origin, version: app.version, old: app.version !== VERSION } : null
  }
  /** May the app be on this account? The first installation ties the licence to it, and nothing is asked again for updates. */
  async open(account: string, licence: string | null): Promise<Refused | null> {
    const here = print(account), known = this.#licence('account', here)
    if (known && !known.ended) return await this.#refunded(known) ? 'ended' : null
    if (!licence) return known ? 'ended' : 'none'
    const no = await this.good(licence)
    if (no) return no
    const mine = this.#licence('hash', print(licence))!
    if (mine.account && mine.account !== here) return 'elsewhere'
    if (known) this.#sql.exec('UPDATE licences SET account = NULL WHERE hash = ?', known.hash)
    this.#sql.exec('UPDATE licences SET account = ? WHERE hash = ? AND account IS NULL', here, mine.hash)
    return null
  }
  /** Money given back ends the licence. When PayPal is silent, someone who paid is not made to wait. */
  async #refunded(l: Licence): Promise<boolean> {
    const order = this.#order('number', l.number)
    if (!order?.capture || !this.#till || !await this.#till.refunded(order.capture).catch(() => false)) return false
    this.#sql.exec('UPDATE orders SET back = ? WHERE id = ?', Date.now(), order.id)
    return this.end(l.number)
  }

  /** From our own computer only, see `scripts/licence.ts`: one given, or another in place of a lost one. */
  async offer(note: string): Promise<string> {
    const licence = newLicence()
    this.#sql.exec('INSERT INTO licences (hash, number, at) VALUES (?, ?, ?)', print(licence), `OFFERTE-${randomBytes(2).toString('hex').toUpperCase()} ${note}`.trim().slice(0, 80), Date.now())
    return licence
  }
  /** No more installations or updates. The app already there goes on. */
  async end(number: string): Promise<boolean> { return this.#sql.exec('UPDATE licences SET ended = ? WHERE number = ? AND ended IS NULL RETURNING hash', Date.now(), number).toArray().length > 0 }
  async replace(number: string, free: boolean): Promise<string | null> {
    const old = this.#sql.exec<Licence>('SELECT * FROM licences WHERE number = ? AND ended IS NULL', number).toArray()[0]
    if (!old) return null
    const licence = newLicence()
    // `free`: she also changes accounts, so the new one is not tied to the old account.
    this.ctx.storage.transactionSync(() => {
      if (free && old.account) this.#sql.exec('DELETE FROM practices WHERE account = ?', old.account)
      this.#sql.exec('DELETE FROM licences WHERE hash = ?', old.hash)
      this.#sql.exec('INSERT INTO licences (hash, number, at, account) VALUES (?, ?, ?, ?)', print(licence), old.number, old.at, free ? null : old.account)
      // Else the lost one would come back to life the next time PayPal is asked.
      this.#sql.exec('UPDATE orders SET licence = ? WHERE number = ?', print(licence), old.number)
    })
    return licence
  }

  /** An app was put on an account, or brought to this version. What an update does not say stays as it was. */
  async installed(id: string, { name, email, origin, version, letterKey }: Practice): Promise<void> {
    const now = Date.now()
    this.#sql.exec(`INSERT INTO practices (account, name, email, origin, version, first, last, letter_key) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7)
      ON CONFLICT (account) DO UPDATE SET name = ifnull(nullif(excluded.name, ''), name), email = ifnull(excluded.email, email), origin = excluded.origin, version = excluded.version, last = excluded.last, letter_key = excluded.letter_key`, print(id), name, email ?? null, origin, version, now, print(letterKey))
  }
  /** Passed on by an app that shows its key. Answers what to say back: `unknown` for an app that is not in our book. */
  async letter(key: string, told: Told): Promise<'kept' | 'unknown' | 'many'> {
    const from = this.#sql.exec<{ account: string }>('SELECT account FROM practices WHERE letter_key = ?', print(key)).toArray()[0], now = Date.now()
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
    const licences = this.#sql.exec<Licence & Partial<Practice> & { first: number | null; last: number | null }>(`SELECT l.number, l.at, l.account, l.ended, p.name, p.email, p.origin, p.version, p.first, p.last
      FROM licences l LEFT JOIN practices p ON p.account = l.account ORDER BY l.at DESC`).toArray()
    return {
      sale: this.env.SALE, version: VERSION,
      licences: licences.map(({ account, ...l }) => ({ ...l, installed: account !== null })),
      orders: this.#sql.exec<Order>('SELECT number, price, net, email, at, paid, capture, back FROM orders ORDER BY at DESC').toArray(),
      letters: this.#sql.exec<Received & Record<string, string | number | null>>(`SELECT r.id, r.at, r.kind, r.by, r.text, r.email, r.version, r.device, r.agent, r.trail, r.done, l.number, p.name, p.email AS hers
        FROM letters r LEFT JOIN practices p ON p.account = r.account LEFT JOIN licences l ON l.account = r.account ORDER BY r.at DESC LIMIT 500`).toArray(),
    }
  }
  /** Asks PayPal which sales were given back since. */
  async checked(): Promise<void> {
    for (const l of this.#sql.exec<Licence>('SELECT l.* FROM licences l JOIN orders o ON o.number = l.number WHERE l.ended IS NULL AND o.capture IS NOT NULL ORDER BY l.at DESC LIMIT 200').toArray()) await this.#refunded(l)
  }
  /** She asks us to forget her, and what came from her app. The sale itself stays: the law wants the accounts kept. */
  async forget(number: string): Promise<boolean> {
    this.#sql.exec('DELETE FROM letters WHERE account = (SELECT account FROM licences WHERE number = ?)', number)
    return this.#sql.exec('DELETE FROM practices WHERE account = (SELECT account FROM licences WHERE number = ?) RETURNING account', number).toArray().length > 0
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
