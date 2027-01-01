import type { Net } from '../installer/cloudflare.ts'
import type { Client } from '../installer/oauth.ts'
import type { Objects } from '../worker/europe.ts'
import type { Book } from './book.ts'
import type { Install } from './install.ts'

interface Limit { limit(what: { key: string }): Promise<{ success: boolean }> }

export interface Env {
  ASSETS: { fetch(r: Request | string): Promise<Response> }
  INSTALLS: Objects<Install>
  /** Its first name, from when the app was sold: the name is how Cloudflare finds what it keeps. */
  SALES: Objects<Book>
  /** Counts what one visitor presses in a minute, and what one visitor reads. Only a first line: each of Cloudflare's places counts alone. The firm limits are in `book.ts`. */
  LIMIT: Limit
  READS: Limit
  /** `oui`: anyone may install. Otherwise only updates go through: a copy of this site whose registration Cloudflare keeps private would only meet its refusal. */
  OPEN?: string
  OAUTH_ID?: string
  OAUTH_SECRET?: string
  OAUTH_SCOPES?: string
  /** Set where the site may ask Cloudflare for one-hour accounts: not from Cloudflare's own servers, which refuse it to each other. */
  TRIAL?: string
  /** Where she writes to us. */
  CONTACT?: string
  /** Opens the book to `scripts/registre.ts`. */
  BOOK?: string
  /** Tests on this computer only: no countries here, and someone standing for Cloudflare at this address. */
  ANYWHERE?: string
  /** Tests only: the limits of a minute count here too. */
  COUNTED?: string
  STAND_IN?: string
}

export const netOf = (env: Env): Net => (url, init) => fetch(env.STAND_IN ? `${env.STAND_IN}/${url.replace('://', '/')}` : url, init)
export const clientOf = (env: Env): Client | null => env.OAUTH_ID ? { id: env.OAUTH_ID, secret: env.OAUTH_SECRET, scopes: (env.OAUTH_SCOPES ?? '').split(' ').filter(Boolean) } : null
