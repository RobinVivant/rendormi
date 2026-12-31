/**
 * An access: a passkey made on rendormi.com, opened by a face, a finger or the device's own code. Its secret never leaves her devices.
 * Her app keeps the public half, which only checks. So the site leads her to her app, and could not open it in her place.
 */
export interface Pass { id: string; alg: number; key: string }
const bytes = (x: string) => Uint8Array.fromBase64(x, { alphabet: 'base64url' })
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])
/** Elliptic curves nearly everywhere, RSA on some Windows computers. */
const KINDS: Record<number, { how: object; check: object }> = {
  [-7]: { how: { name: 'ECDSA', namedCurve: 'P-256' }, check: { name: 'ECDSA', hash: 'SHA-256' } },
  [-257]: { how: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, check: { name: 'RSASSA-PKCS1-v1_5' } },
}
const keyOf = ({ alg, key }: Pass) => crypto.subtle.importKey('spki', bytes(key), KINDS[alg]!.how as never, false, ['verify'])

/** `id.alg.key`, as the page that made it says it. A key that could never check anything is refused now, not on the day she needs it. */
export async function readPass(said: unknown): Promise<Pass | null> {
  const [, id, alg, key] = (typeof said === 'string' && said.match(/^([\w-]{16,1400})\.(-7|-257)\.([\w-]{80,800})$/)) || []
  if (!id) return null
  const pass = { id, alg: Number(alg), key: key! }
  return await keyOf(pass).then(() => pass, () => null)
}

/** Two numbers one after the other, where a passkey wraps each with its length. */
function flat(der: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(64)
  let at = 2
  for (const end of [32, 64]) {
    const size = der[at + 1]!, n = der.subarray(at + 2, at + 2 + size), short = n.subarray(Math.max(0, n.length - 32))
    out.set(short, end - short.length)
    at += 2 + size
  }
  return out
}

/** How far the hour told by the page may be from ours. After that, the same proof is worth nothing. */
export const FRESH = 5 * 60_000
/** `id.auth.client.sign`: what her device answered on the site. Gives what must not be accepted twice, or nothing if it is not hers. */
export async function proven(said: unknown, site: string, known: (id: string) => Pass | undefined): Promise<string | null> {
  const [, id, auth, client, sign] = (typeof said === 'string' && said.length < 6000 && said.match(/^([\w-]+)\.([\w-]+)\.([\w-]+)\.([\w-]+)$/)) || []
  const pass = id && known(id)
  if (!pass) return null
  try {
    const seen = bytes(auth!), told = bytes(client!), { type, origin, challenge, crossOrigin } = JSON.parse(new TextDecoder().decode(told)) as Record<string, unknown>
    const at = Number(new TextDecoder().decode(bytes(String(challenge))).split('.')[0]), { origin: ours, hostname } = new URL(site)
    // Asked by our own page and no other, and she was really there: present, and recognised.
    if (type !== 'webauthn.get' || origin !== ours || crossOrigin === true || !(Math.abs(Date.now() - at) < FRESH) || (seen[32]! & 5) !== 5) return null
    if (!same(seen.subarray(0, 32), new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(hostname))))) return null
    const all = new Uint8Array([...seen, ...new Uint8Array(await crypto.subtle.digest('SHA-256', told))]), mark = bytes(sign!)
    return await crypto.subtle.verify(KINDS[pass.alg]!.check as never, await keyOf(pass), pass.alg === -7 ? flat(mark) : mark, all) ? String(challenge) : null
  } catch { return null }
}
