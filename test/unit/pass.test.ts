import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { expect, test } from 'bun:test'
import { FRESH, proven, readPass, type Pass } from '../../src/worker/pass.ts'

const SITE = 'https://rendormi.com', ID = 'une-cle-de-camille'
const b64 = (x: Uint8Array | string) => Buffer.from(x).toString('base64url'), sha = (x: Uint8Array | string) => createHash('sha256').update(x).digest()
const pair = { ec: generateKeyPairSync('ec', { namedCurve: 'P-256' }), rsa: generateKeyPairSync('rsa', { modulusLength: 2048 }) }
const spki = (k: KeyObject) => b64(k.export({ type: 'spki', format: 'der' }))
const passes: Record<'ec' | 'rsa', Pass> = { ec: { id: ID, alg: -7, key: spki(pair.ec.publicKey) }, rsa: { id: ID, alg: -257, key: spki(pair.rsa.publicKey) } }

/** What a device answers. Each test spoils one thing. */
function answer(kind: 'ec' | 'rsa' = 'ec', { origin = SITE, host = 'rendormi.com', type = 'webauthn.get', at = Date.now(), flags = 5, by = pair[kind].privateKey, more = {} } = {}) {
  const challenge = b64(`${at}.${b64(crypto.getRandomValues(new Uint8Array(24)))}`), client = JSON.stringify({ type, challenge, origin, crossOrigin: false, ...more })
  const auth = Buffer.concat([sha(host), Buffer.from([flags, 0, 0, 0, 0])])
  return { challenge, proof: [ID, b64(auth), b64(client), b64(sign('sha256', Buffer.concat([auth, sha(client)]), by))].join('.') }
}
const known = (kind: 'ec' | 'rsa' = 'ec') => (id: string) => id === ID ? passes[kind] : undefined

test('her device answers for her, whichever kind of key it makes', async () => {
  for (const kind of ['ec', 'rsa'] as const) {
    // Numbers beginning with a zero are written shorter: many tries, so that some do.
    for (let i = 0; i < (kind === 'ec' ? 300 : 3); i++) { const { proof, challenge } = answer(kind); expect(await proven(proof, SITE, known(kind))).toBe(challenge) }
  }
})

test('anything else opens nothing', async () => {
  const other = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey, { proof } = answer(), parts = proof.split('.')
  const wrong: Record<string, string> = {
    'asked by another site': answer('ec', { origin: 'https://rendormi.com.ailleurs.example' }).proof,
    'made for another site': answer('ec', { host: 'ailleurs.example' }).proof,
    'inside another page': answer('ec', { more: { crossOrigin: true } }).proof,
    'the making of a key, not its use': answer('ec', { type: 'webauthn.create' }).proof,
    'too old': answer('ec', { at: Date.now() - FRESH - 1000 }).proof,
    'from the future': answer('ec', { at: Date.now() + FRESH + 1000 }).proof,
    'without an hour': answer('ec', { at: Number.NaN }).proof,
    'nobody recognised, only a touch': answer('ec', { flags: 1 }).proof,
    'signed by someone else': answer('ec', { by: other }).proof,
    'another moment slipped in': [parts[0], parts[1], answer().proof.split('.')[2], parts[3]].join('.'),
    'a key nobody knows': `inconnue-${proof}`,
    'half of it': parts.slice(0, 3).join('.'), nothing: '', 'not even words': '....',
  }
  for (const [why, x] of Object.entries(wrong)) expect([why, await proven(x, SITE, known())]).toEqual([why, null])
  for (const x of [null, 12, {}, ['a.b.c.d']]) expect(await proven(x, SITE, known())).toBeNull()
  expect(await proven(proof, SITE, known())).not.toBeNull()
})

test('only a key that can check something is kept', async () => {
  const { ec } = passes
  expect(await readPass(`${ID}.-7.${ec.key}`)).toEqual(ec)
  for (const x of [`${ID}.-7.${'A'.repeat(120)}`, `${ID}.-257.${ec.key}`, `${ID}.-8.${ec.key}`, `court.-7.${ec.key}`, `${ID}.-7`, '', null, 3]) expect(await readPass(x)).toBeNull()
})
