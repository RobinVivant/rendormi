/**
 * Her access: a passkey, opened by her face, her finger or her device's own code. The secret stays in her devices, and her app alone can check it.
 * What it carries in clear is where her app is, so she never has to know the address, and we have nothing to look up.
 */
const plain = new TextEncoder(), said = new TextDecoder()
const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
export const able = Boolean(window.PublicKeyCredential && navigator.credentials)

/** Our own hour: a device whose clock is wrong gets in all the same. Asked early, because the press itself must not wait. */
let late = 0
if (able) void fetch('/version').then((r) => { const at = Date.parse(r.headers.get('date') ?? ''); if (at) late = at - Date.now() }, () => undefined)
const asked = () => plain.encode(`${Date.now() + late}.${b64(crypto.getRandomValues(new Uint8Array(24)))}`)

/** Only an app of ours can be told, whatever the address of this page says. On this computer, the tests' own. */
const HERE = location.hostname === 'localhost' ? /^http:\/\/localhost:\d+$/ : /^$/
export const placeOf = (origin) => origin.match(/^https:\/\/rendormi\.([a-z0-9-]{1,63})\.workers\.dev$/)?.[1] ?? (HERE.test(origin) ? origin : null)
export const originOf = (place) => /^[a-z0-9-]{1,63}$/.test(place) ? `https://rendormi.${place}.workers.dev` : HERE.test(place) ? place : null
/** The one that opens our own desk. No address looks like this. */
export const DESK = '@admin'

const LIMIT = 120_000
export async function make(place, name) {
  const made = await navigator.credentials.create({ publicKey: {
    rp: { id: location.hostname, name: 'Rendormi' }, user: { id: plain.encode(place), name, displayName: name }, challenge: asked(), timeout: LIMIT,
    pubKeyCredParams: [-7, -257].map((alg) => ({ type: 'public-key', alg })),
    authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
  } })
  return [made.id, made.response.getPublicKeyAlgorithm(), b64(made.response.getPublicKey())].join('.')
}
export async function use() {
  const { id, response } = await navigator.credentials.get({ publicKey: { rpId: location.hostname, challenge: asked(), userVerification: 'required', timeout: LIMIT } })
  return { place: said.decode(response.userHandle ?? new Uint8Array()), proof: [id, ...[response.authenticatorData, response.clientDataJSON, response.signature].map(b64)].join('.') }
}

/** On this device only. */
export const kept = {
  get: (k) => { try { return localStorage.getItem(`rendormi.${k}`) } catch { return null } },
  set: (k, v) => { try { if (v) localStorage.setItem(`rendormi.${k}`, v); else localStorage.removeItem(`rendormi.${k}`) } catch { /* only asked again */ } },
}
export const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())
export const OFFLINE = 'Pas de réseau, réessayez dans un instant.'
