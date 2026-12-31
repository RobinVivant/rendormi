import type { Net } from '../installer/cloudflare.ts'
import type { Client } from '../installer/oauth.ts'
import type { Objects } from '../worker/europe.ts'
import type { Install } from './install.ts'
import type { Sales } from './sales.ts'

export interface Env {
  ASSETS: { fetch(r: Request | string): Promise<Response> }
  INSTALLS: Objects<Install>
  SALES: Objects<Sales>
  /** Counts what one visitor asks in a minute. */
  LIMIT: { limit(what: { key: string }): Promise<{ success: boolean }> }
  /** `fermée`: nobody can buy. `essai`: PayPal's rehearsal world. `ouverte`: real money, and only with a seller to name. */
  SALE: 'fermée' | 'essai' | 'ouverte'
  PRICE: string
  /** Who sells: name, status, address, SIRET. The law wants it on the page before the first sale. */
  SELLER?: string
  PAYPAL_ID?: string
  PAYPAL_SECRET?: string
  OAUTH_ID?: string
  OAUTH_SECRET?: string
  OAUTH_SCOPES?: string
  /** Set where the site may ask Cloudflare for one-hour accounts: not from Cloudflare's own servers, which refuse it to each other. */
  TRIAL?: string
  /** Where she writes to us. */
  CONTACT?: string
  /** Opens the licence book to `scripts/licence.ts`. */
  BOOK?: string
  /** Tests on this computer only: no countries here, and someone standing for Cloudflare and PayPal at this address. */
  ANYWHERE?: string
  STAND_IN?: string
}

export const netOf = (env: Env): Net => (url, init) => fetch(env.STAND_IN ? `${env.STAND_IN}/${url.replace('://', '/')}` : url, init)
export const clientOf = (env: Env): Client | null => env.OAUTH_ID ? { id: env.OAUTH_ID, secret: env.OAUTH_SECRET, scopes: (env.OAUTH_SCOPES ?? '').split(' ').filter(Boolean) } : null
/** What the page may offer. Open without a name to show, or without PayPal, is closed. */
export const saleOf = (env: Env): Env['SALE'] => env.PAYPAL_ID && env.PAYPAL_SECRET && (env.SALE === 'essai' || (env.SALE === 'ouverte' && env.SELLER)) ? env.SALE : 'fermée'
