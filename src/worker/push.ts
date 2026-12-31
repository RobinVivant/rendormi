import type { Ring } from '../shared/types.ts'
import { dateOf, dayMonth, hm, local } from '../shared/time.ts'
import { CUE, NEED, OVER, READ, isBare, type Point } from '../shared/timeline.ts'
import type { Database } from './store.ts'

/** Where a phone receives its messages, and the two keys that let only this phone read them. */
export interface Device { endpoint: string; p256dh: string; auth: string }
/** `to`: what opens when the notification is pressed. */
export interface Message { title: string; body: string; to: string }
export interface PushEnv { DB: Database; /** x.y.d of a P-256 key, made by the practice on its first day. */ PUSH_KEY?: string; /** Where this family lives, and what the consultant calls it. */ HOME: string; CHILD?: string; /** Tests only: a push service on this computer. */ PUSH_TEST_ORIGIN?: string }

type Bytes = Uint8Array<ArrayBuffer>
const utf8 = (s: string): Bytes => new TextEncoder().encode(s)
const join = (...parts: ArrayLike<number>[]): Bytes => Uint8Array.from(parts.flatMap((p) => Array.from(p)))
export const b64 = (x: ArrayLike<number>) => btoa(String.fromCharCode(...Array.from(x))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
export const unb64 = (s: string): Bytes => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))

const P256 = { name: 'ECDH', namedCurve: 'P-256' }
async function hkdf(secret: BufferSource, salt: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8))
}

/** RFC 8291: the push service carries the message without being able to read it. */
export async function encrypt(to: Device, message: string, salt: Bytes = crypto.getRandomValues(new Uint8Array(16)), own?: CryptoKeyPair): Promise<Bytes> {
  const pair = own ?? await crypto.subtle.generateKey(P256, true, ['deriveBits']) as CryptoKeyPair
  const theirs = unb64(to.p256dh)
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, P256, false, []) }, pair.privateKey, 256)
  const secret = await hkdf(shared, unb64(to.auth), join(utf8('WebPush: info\0'), theirs, ours), 32)
  const key = await crypto.subtle.importKey('raw', await hkdf(secret, salt, utf8('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt'])
  const iv = await hkdf(secret, salt, utf8('Content-Encoding: nonce\0'), 12)
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(utf8(message), [2])))
  return join(salt, [0, 0, 16, 0, ours.length], ours, sealed)
}

/** What a phone must be given to accept messages from this server only. */
export function publicKey(key: string): string {
  const [x, y] = key.split('.')
  return b64(join([4], unb64(x!), unb64(y!)))
}

const HOUR = 3600
const passes = new Map<string, { pass: string; until: number }>()
/** RFC 8292: proves to a push service who is sending. Kept for a while, as Apple asks. */
export async function signature(key: string, service: string, contact: string, now: number): Promise<string> {
  const seconds = Math.floor(now / 1000)
  const known = passes.get(service + key)
  if (known && known.until > seconds + HOUR) return known.pass
  const [x, y, d] = key.split('.')
  const until = seconds + 12 * HOUR
  const claim = [{ typ: 'JWT', alg: 'ES256' }, { aud: service, exp: until, sub: contact }].map((o) => b64(utf8(JSON.stringify(o)))).join('.')
  const signer = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: x!, y: y!, d: d! }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const sign = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer, utf8(claim))
  const pass = `vapid t=${claim}.${b64(new Uint8Array(sign))}, k=${publicKey(key)}`
  passes.set(service + key, { pass, until })
  return pass
}

const SERVICES = ['push.apple.com', 'fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com']
/** Only the push services of the browsers: this server must not be made to call any other address. */
export function readDevice(x: Record<string, unknown> | null, test?: string): Device | null {
  const { endpoint, keys } = (x ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
  const { p256dh, auth } = keys ?? {}
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || !URL.canParse(endpoint)) return null
  const url = new URL(endpoint)
  const real = url.protocol === 'https:' && !url.port && !url.username && SERVICES.some((s) => url.hostname === s || url.hostname.endsWith(`.${s}`))
  if (!real && url.origin !== test) return null
  // A P-256 point is 65 bytes and the shared secret 16.
  if (typeof p256dh !== 'string' || !/^[\w-]{87}$/.test(p256dh) || typeof auth !== 'string' || !/^[\w-]{22}$/.test(auth)) return null
  return { endpoint, p256dh, auth }
}

/** Sends to one phone. Never throws: a message that cannot leave must not undo what was saved. */
export async function send(env: PushEnv, to: Device, message: Message, contact: string, topic?: string): Promise<boolean> {
  if (!env.PUSH_KEY) return false
  try {
    const r = await fetch(to.endpoint, {
      method: 'POST', signal: AbortSignal.timeout(10_000), redirect: 'manual',
      headers: {
        authorization: await signature(env.PUSH_KEY, new URL(to.endpoint).origin, contact, Date.now()),
        'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(24 * HOUR), urgency: 'high', ...(topic && { topic }),
      },
      body: await encrypt(to, JSON.stringify(message)),
    })
    // The app was removed from this phone, or its notifications were turned off.
    if (r.status === 404 || r.status === 410) await env.DB.batch([env.DB.prepare('DELETE FROM devices WHERE endpoint = ?').bind(to.endpoint)])
    // Status only: the address is what allows writing to this phone.
    if (!r.ok) console.error('push', r.status)
    return r.ok
  } catch (e) {
    console.error('push', e instanceof Error ? e.name : 'unknown')
    return false
  }
}

const short = (s: string, max = 140) => (s.length > max ? `${s.slice(0, max).trimEnd()}…` : s)

type Section = 'consigne' | 'documents' | 'voix' | 'nuits' | 'fil'
const sectionOf = (p: Point): Section => p.what === READ ? 'nuits' : p.what === NEED ? 'consigne' : !p.opens ? 'fil' : p.what === 'Document' ? 'documents' : p.what === 'Note vocale' ? 'voix' : 'consigne'

/** What was done in one go makes one message. */
export function messageOf(points: Point[], section: Section, author: string, now: number): Message {
  const [one] = points as [Point], n = points.length
  const to = `#${section}`
  const hour = (p: Point) => p.timeless ? '' : dateOf(p.at) === dateOf(now) ? hm(p.at) : `${dayMonth(dateOf(p.at))} à ${hm(p.at)}`
  if (section === 'fil') {
    if (n > 1) return { title: `${n} nouveautés dans le fil`, body: `${author} : ${short(points.map((p) => [p.what, hour(p)].filter(Boolean).join(' ')).join(', '))}`, to }
    return { title: one.what, body: [[author, hour(one)].filter(Boolean).join(', '), !isBare(one.detail) && short(one.detail)].filter(Boolean).join(' : '), to }
  }
  if (section === 'nuits') return { title: n > 1 ? `${n} nuits relues` : READ, body: `${author} : ${short(points.map((p) => p.detail).join('. '))}`, to }
  const added = points.every((p) => !p.parts)
  const replies = points.filter((p) => p.what === 'Réponse')
  // These already say who.
  if (section === 'voix') return { title: n > 1 ? `${n} notes vocales` : 'Note vocale', body: one.detail, to }
  const asked = points.filter((p) => p.asks).length, thing = asked === n ? 'question' : 'consigne', both = asked > 0 && asked < n
  if (section === 'consigne' && replies.length === n) return { title: n > 1 ? `${n} réponses${both ? '' : ` à une ${thing}`}` : `Réponse à une ${thing}`, body: short(one.detail), to }
  const own = points.filter((p) => p.what === OVER || p.what === CUE || p.what === NEED)
  if (own.length) return { title: n === 1 ? one.what : points.every((p) => p.what === OVER) ? `${n} consignes terminées` : `${n} nouveautés dans les consignes`, body: `${author} : ${short(one.detail)}`, to }
  const title = section === 'documents' ? 'Nouveau document'
    : both ? `${n} nouveautés dans les consignes`
      : n > 1 ? (added ? `${n} nouvelles ${thing}s` : `${n} ${thing}s ajoutées ou modifiées`) : added ? `Nouvelle ${thing}` : one.what
  return { title, body: `${author} : ${short(one.detail)}`, to }
}

/** By the clock of the parents, when the phone would ring and not when the thing happened. */
export const ringOf = (section: Section, now: number): Ring => {
  const hour = local(now).minutes / 60
  return section === 'nuits' ? 'relue' : section !== 'fil' ? 'suivi' : hour >= 22 || hour < 7 ? 'nuit' : 'jour'
}

/** Tells everyone else who asked for it. `points`: what is new in the thread. */
export async function tell(env: PushEnv, points: Point[], author: string, contact: string, now: number): Promise<void> {
  if (!points.length || !env.PUSH_KEY) return
  const [found] = await env.DB.batch([env.DB.prepare(
    "SELECT endpoint, p256dh, auth, mutes, role FROM devices JOIN access ON access.token_hash = devices.token_hash WHERE role <> 'tap' AND person <> ?").bind(author)])
  const devices = found!.results as (Device & { mutes: string; role: string })[]
  await Promise.all([...new Set(points.map(sectionOf))].flatMap((section) => {
    const plain = messageOf(points.filter((p) => sectionOf(p) === section), section, author, now)
    const message = { ...plain, to: env.HOME + plain.to }
    // She follows several families: hers say which one.
    const named = { ...message, title: `${env.CHILD} : ${plain.title}` }
    const ring = ringOf(section, now)
    // Whoever reads the night again knows it already, and so does the other parent.
    return devices.filter((d) => !d.mutes.split(',').includes(ring) && (section !== 'nuits' || d.role === 'coach')).map((d) => send(env, d, d.role === 'coach' && env.CHILD ? named : message, contact, section))
  }))
}
