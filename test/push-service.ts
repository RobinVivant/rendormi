import { b64 } from '../src/worker/push.ts'

/** A throwaway signing key, in the form the Worker keeps it. */
export async function pushKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
  const { x, y, d } = await crypto.subtle.exportKey('jwk', pair.privateKey)
  return [x, y, d].join('.')
}

const P256 = { name: 'ECDH', namedCurve: 'P-256' }
const hkdf = async (secret: BufferSource, salt: BufferSource, info: BufferSource, size: number) => crypto.subtle.deriveBits(
  { name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']), size * 8)
const utf8 = (s: string) => new TextEncoder().encode(s)

/** Stands for Apple's service and for the phones behind it: each phone opens its own messages with its private key. */
export function pushService() {
  const phones = new Map<string, { pair: CryptoKeyPair; auth: Uint8Array<ArrayBuffer>; gone: boolean }>()
  const received: { phone: string; message: { title: string; body: string; to: string }; topic: string | null }[] = []
  const server = Bun.serve({
    port: 0,
    async fetch(r) {
      const name = new URL(r.url).pathname.slice(1)
      const p = phones.get(name)
      if (!p || p.gone) return new Response(null, { status: 410 })
      if (!r.headers.get('ttl') || r.headers.get('content-encoding') !== 'aes128gcm' || !r.headers.get('authorization')?.startsWith('vapid t=')) return new Response(null, { status: 400 })
      const sealed = new Uint8Array(await r.arrayBuffer())
      const salt = sealed.slice(0, 16), theirs = sealed.slice(21, 86)
      const mine = new Uint8Array(await crypto.subtle.exportKey('raw', p.pair.publicKey))
      const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, P256, false, []) }, p.pair.privateKey, 256)
      const secret = await hkdf(shared, p.auth, Uint8Array.from([...utf8('WebPush: info\0'), ...mine, ...theirs]), 32)
      const key = await crypto.subtle.importKey('raw', await hkdf(secret, salt, utf8('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt'])
      const open = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: await hkdf(secret, salt, utf8('Content-Encoding: nonce\0'), 12) }, key, sealed.slice(86)))
      received.push({ phone: name, message: JSON.parse(new TextDecoder().decode(open.slice(0, open.lastIndexOf(2)))), topic: r.headers.get('topic') })
      return new Response(null, { status: 201 })
    },
  })
  const origin = `http://localhost:${server.port}`
  return {
    origin, received, stop: () => server.stop(true),
    async phone(name: string) {
      const pair = await crypto.subtle.generateKey(P256, true, ['deriveBits']) as CryptoKeyPair
      const auth = crypto.getRandomValues(new Uint8Array(16))
      phones.set(name, { pair, auth, gone: false })
      return { endpoint: `${origin}/${name}`, keys: { p256dh: b64(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), auth: b64(auth) } }
    },
    remove(name: string) { phones.get(name)!.gone = true },
  }
}
