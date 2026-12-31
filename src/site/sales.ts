import { randomBytes } from 'node:crypto'
import { DurableObject } from 'cloudflare:workers'
import type { Here } from '../worker/storage.ts'
import { netOf, type Env } from './env.ts'
import { newLicence, print } from './licence.ts'
import { Unsure, paypal, type Paid } from './paypal.ts'

interface Order { id: string; number: string; licence: string; price: string; at: number; paid: number | null; capture: string | null }
interface Licence { hash: string; number: string; at: number; account: string | null; ended: number | null }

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
 * Who bought what: an order number, fingerprints and dates. No name, no e-mail: PayPal has them, and the invoice number leads there.
 * One licence opens one Cloudflare account, for good, updates included.
 */
export class Sales extends DurableObject<Env> {
  #sql = this.ctx.storage.sql
  #till = this.env.PAYPAL_ID && this.env.PAYPAL_SECRET ? paypal(netOf(this.env), { id: this.env.PAYPAL_ID, secret: this.env.PAYPAL_SECRET, test: this.env.SALE !== 'ouverte' }) : null
  constructor(ctx: Here, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, licence TEXT NOT NULL UNIQUE, price TEXT NOT NULL, at INTEGER NOT NULL, paid INTEGER, capture TEXT);
      CREATE TABLE IF NOT EXISTS licences (hash TEXT PRIMARY KEY, number TEXT NOT NULL, at INTEGER NOT NULL, account TEXT UNIQUE, ended INTEGER);`)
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
      this.#sql.exec('UPDATE orders SET paid = ?, capture = ? WHERE id = ? AND paid IS NULL', Date.now(), paid.capture, order.id)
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
      this.#sql.exec('DELETE FROM licences WHERE hash = ?', old.hash)
      this.#sql.exec('INSERT INTO licences (hash, number, at, account) VALUES (?, ?, ?, ?)', print(licence), old.number, old.at, free ? null : old.account)
      // Else the lost one would come back to life the next time PayPal is asked.
      this.#sql.exec('UPDATE orders SET licence = ? WHERE number = ?', print(licence), old.number)
    })
    return licence
  }
  async list(): Promise<{ number: string; at: number; installed: boolean; ended: boolean }[]> {
    return this.#sql.exec<Licence>('SELECT * FROM licences ORDER BY at').toArray().map((l) => ({ number: l.number, at: l.at, installed: l.account !== null, ended: l.ended !== null }))
  }
}
