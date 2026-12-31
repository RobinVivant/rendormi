import { beforeEach, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { Stopped, install, slug, type Wish } from '../../src/installer/cloudflare.ts'
import type { Release } from '../../src/installer/release.ts'
import { installer } from '../../src/installer/server.ts'
import { solve } from '../../src/installer/temporary.ts'
import { fakeCloudflare } from './fake.ts'

const bytes = (s: string) => new TextEncoder().encode(s) as Uint8Array<ArrayBuffer>
const release = (version: string, ...more: string[]): Release => ({
  version, server: bytes(`VERSION=${version} `), headers: '/*\n  X-Test: 1\n',
  // Each version has its own page, which loads its own program.
  files: ['/index.html', `/app-${version}.js`, '/b.js', '/c.css', '/icon-192.png', ...more].map((path) => {
    const inside = path === '/index.html' ? `<link href="/c.css"><script src="/app-${version}.js"></script>` : path
    return { path, type: 'text/plain', bytes: bytes(inside), hash: createHash('sha256').update(inside).digest('hex').slice(0, 32) }
  }),
})
const patience = { first: 300, next: 150, every: 5, steady: 30 }
const code = 'c'.repeat(43), claim = createHash('sha256').update(code).digest('hex')
const wish = (version: string, more: Partial<Wish> = {}): Wish => ({ release: release(version), code, claim, patience, ...more })
const mine = { id: 'mine', token: 'jeton' }
const why = (p: Promise<unknown>) => p.then(() => 'installée', (e: Stopped) => { if (!(e instanceof Stopped)) throw e; return e.code })

let cf: ReturnType<typeof fakeCloudflare>
beforeEach(() => { cf = fakeCloudflare(); cf.open('mine', 'jeton') })

test('a new account gets the app, an address one can read, and nothing it did not need', async () => {
  const steps: string[] = []
  cf.state.slow = 3
  const done = await install(cf.net, mine, wish('1.0', { practice: 'Le cabinet d’Été', onStep: (s) => steps.push(s) }))
  expect(done).toEqual({ origin: 'https://rendormi.le-cabinet-d-ete.workers.dev', updated: false })
  expect(steps).toEqual(['espace', 'envoi', 'app', 'adresse', 'verification'])
  const { metadata } = cf.accounts.get('mine')!.scripts.get('rendormi')!
  expect(metadata.migrations).toEqual({ new_tag: 'v1', steps: [{ new_sqlite_classes: ['Family', 'Practice'] }] })
  expect(metadata.observability).toEqual({ enabled: false })
  expect(metadata.assets.config._headers).toContain('X-Test')
  expect(metadata.bindings.map((b) => b.name)).toEqual(['ASSETS', 'FAMILY', 'PRACTICES', 'CLAIM', 'PRACTICE'])
  // The app only knows the fingerprint of the link, and is never told it may keep journals elsewhere.
  expect(JSON.stringify(metadata)).not.toContain(code)
  expect(JSON.stringify(metadata)).not.toContain('ANYWHERE')
})

test('an update keeps the address and her name, and sends only what changed', async () => {
  const first = await install(cf.net, mine, wish('1.0', { practice: 'Camille' }))
  const before = cf.calls.length
  const done = await install(cf.net, mine, wish('1.1', { release: release('1.1', '/new.js') }))
  expect(done).toEqual({ origin: first.origin, updated: true })
  const { metadata } = cf.accounts.get('mine')!.scripts.get('rendormi')!
  expect(metadata.migrations).toBeUndefined()
  expect(metadata.bindings.find((b) => b.name === 'PRACTICE')?.text).toBe('Camille')
  expect(cf.calls.slice(before).filter((c) => c.includes('assets/upload')).length).toBe(1)
  // Again, as after a page closed too early.
  expect((await install(cf.net, mine, wish('1.1'))).origin).toBe(first.origin)
})

test('a version that does not start gives its place back to the one before', async () => {
  await install(cf.net, mine, wish('1.0', { practice: 'Camille' }))
  cf.state.broken = true
  expect(await why(install(cf.net, mine, wish('1.1')))).toBe('retour')
  expect(cf.accounts.get('mine')!.scripts.get('rendormi')!.version).toBe('1.0')
})

test('it is not ready while some servers still answer as before', async () => {
  await install(cf.net, mine, wish('1.0', { practice: 'Camille' }))
  cf.state.mixed = 40
  expect((await install(cf.net, mine, wish('1.1', { patience: { ...patience, next: 2000 } }))).updated).toBe(true)
  // The old answers were all behind it. The first good one was not enough.
  expect(cf.state.mixed).toBe(0)
})

test('an address that never opens is said so, and trying again finishes the work', async () => {
  cf.state.slow = 1e6
  expect(await why(install(cf.net, mine, wish('1.0', { practice: 'Camille' })))).toBe('lent')
  cf.state.slow = 0
  expect((await install(cf.net, mine, wish('1.0'))).updated).toBe(true)
})

test('someone’s own program with the same name is left alone', async () => {
  const own = { metadata: { bindings: [], assets: { jwt: '', config: {} }, observability: { enabled: true } }, code: '', version: 'x', live: true, pages: {} }
  cf.accounts.get('mine')!.scripts.set('rendormi', own)
  expect(await why(install(cf.net, mine, wish('1.0')))).toBe('occupé')
  expect(cf.accounts.get('mine')!.scripts.get('rendormi')).toBe(own)
  expect(cf.calls.every((c) => c.startsWith('GET'))).toBe(true)
})

test('what Cloudflare refuses is told in plain words, without any token', async () => {
  cf.state.errors = [{ on: 'assets-upload-session', status: 403, code: 10034 }]
  const e = await install(cf.net, mine, wish('1.0', { practice: 'Camille' })).catch((x: Stopped) => x) as Stopped
  expect(e.message).toContain('confirmiez votre adresse e-mail')
  expect(e.code).toMatch(/^403-10034-/)
  expect(await why(install(cf.net, { id: 'mine', token: 'faux' }, wish('1.0')))).toMatch(/^403-10000-/)
  expect(await why(install(() => Promise.reject(new TypeError('x')), mine, wish('1.0')))).toBe('réseau')
  expect(await why(install(cf.net, mine, wish('1.0')).then(() => { cf.state.errors = [{ on: 'PUT /client/v4/accounts/mine/workers/scripts', status: 500, code: 0 }]; return install(cf.net, mine, wish('1.1')) }))).not.toContain('jeton')
})

test('an address already taken gets another one', async () => {
  cf.open('autre', 'x').scripts.clear()
  cf.accounts.get('autre')!.subdomain = 'camille'
  expect((await install(cf.net, mine, wish('1.0', { practice: 'Camille' }))).origin).toMatch(/^https:\/\/rendormi\.camille-\d{4}\.workers\.dev$/)
})

test('names become addresses', () => {
  expect(['Le cabinet d’Été', '  Éloïse & Co ', '***', 'a'.repeat(60)].map(slug)).toEqual(['le-cabinet-d-ete', 'eloise-co', '', 'a'.repeat(40)])
})

test('the sum Cloudflare asks for is the one they describe', () => {
  const seed = Buffer.alloc(32, 1).toString('base64url')
  const h = (b: Uint8Array) => createHash('sha256').update(b).digest()
  const start = h(Buffer.alloc(32, 1))
  expect(solve({ seed, k: 1, g: 2 })).toBe(Buffer.concat([start, h(h(start))]).toString('base64'))
  expect(() => solve({ seed, k: 1e6, g: 1e6 })).toThrow()
  expect(() => solve({ seed: 'AA', k: 1, g: 1 })).toThrow()
})

const ORIGIN = 'https://install.example'
const client = { id: 'nous', scopes: ['workers.write'] }
const page = (more = {}) => installer({ release: release('1.0'), net: cf.net, origin: ORIGIN, patience, ...more })
const start = (at: ReturnType<typeof page>, body: object, headers = {}) => at(new Request(`${ORIGIN}/commence`, { method: 'POST', headers, body: JSON.stringify(body) }))
async function end(at: ReturnType<typeof page>, job: string) {
  for (let i = 0; i < 100; i++) {
    const s = await (await at(new Request(`${ORIGIN}/suivi/${job}`))).json() as { link?: string; keep?: string; until?: number; updated?: boolean; stopped?: { code: string } }
    if (s.link || s.stopped) return s
    await Bun.sleep(10)
  }
  throw new Error('never ended')
}

test('the trial asks for her agreement first, and says until when it lasts', async () => {
  const at = page()
  expect((await start(at, { how: 'essai', practice: 'Camille' })).status).toBe(400)
  expect((await start(at, { how: 'essai', agreed: true })).status).toBe(400)
  expect((await start(at, { how: 'essai', practice: 'Camille', agreed: true }, { origin: 'https://evil.example' })).status).toBe(403)
  expect(cf.calls).toEqual([])
  const { job } = await (await start(at, { how: 'essai', practice: 'Camille', agreed: true })).json() as { job: string }
  const s = await end(at, job)
  expect(s.link).toMatch(/^https:\/\/rendormi\.pret-du-jour\.workers\.dev\/#c=[\w-]{43}$/)
  expect([s.keep?.startsWith('https://dash.cloudflare.com/'), s.until! > Date.now()]).toEqual([true, true])
  expect((await at(new Request(`${ORIGIN}/suivi/${'x'.repeat(32)}`))).status).toBe(404)
  // The app will look here for what comes next.
  expect(cf.accounts.get('lent')!.scripts.get('rendormi')!.metadata.bindings.find((b) => b.name === 'INSTALLER')?.text).toBe(ORIGIN)
})

/** Goes to Cloudflare, presses « Authorize », and comes back. */
async function authorize(at: ReturnType<typeof page>, { practice, cookie }: { practice?: string; cookie?: string } = {}) {
  const r = await start(at, { how: 'compte', practice })
  const go = new URL(((await r.json()) as { go: string }).go), voyage = r.headers.get('set-cookie')!.split(';')[0]!
  expect([go.origin + go.pathname, go.searchParams.get('client_id'), go.searchParams.get('redirect_uri'), go.searchParams.get('code_challenge_method')]).toEqual(['https://dash.cloudflare.com/oauth2/auth', 'nous', `${ORIGIN}/retour`, 'S256'])
  cf.codes.set('un-code', { challenge: go.searchParams.get('code_challenge')!, token: 'jeton' })
  const back = () => at(new Request(`${ORIGIN}/retour?code=un-code&state=${go.searchParams.get('state')}`, { headers: { cookie: cookie ?? voyage } }))
  return { back, first: await back() }
}

test('on her own account: she authorizes, the app is there, and the authorization is given back', async () => {
  const at = page({ client })
  const { first, back } = await authorize(at, { practice: 'Camille' })
  expect(first.headers.get('location')).toMatch(/^\/#[\w-]{32}$/)
  expect((await end(at, first.headers.get('location')!.slice(2))).link).toStartWith('https://rendormi.camille.workers.dev/#c=')
  expect(cf.revoked).toEqual(['jeton'])
  // The same way back does nothing twice.
  expect((await back()).headers.get('location')).toBe('/?refus=1')
  // Later, an update: the same path, and nothing to type.
  const later = page({ client, release: release('1.1') }), { first: second } = await authorize(later)
  expect((await end(later, second.headers.get('location')!.slice(2))).updated).toBe(true)
  expect(cf.revoked).toEqual(['jeton', 'jeton'])
})

test('a way back that is not hers, or a refusal, installs nothing', async () => {
  const at = page({ client })
  expect((await authorize(at, { practice: 'Camille', cookie: 'voyage=autre' })).first.headers.get('location')).toBe('/?refus=1')
  expect((await at(new Request(`${ORIGIN}/retour?error=access_denied`))).headers.get('location')).toBe('/?refus=1')
  expect(cf.calls).toEqual([])
  expect((await start(page(), { how: 'compte', practice: 'Camille' })).status).toBe(503)
})

test('two accounts authorized at once: nothing is guessed, and the authorization is given back', async () => {
  cf.state.granted = ['mine', 'autre']
  const at = page({ client }), { first } = await authorize(at, { practice: 'Camille' })
  expect((await end(at, first.headers.get('location')!.slice(2))).stopped?.code).toBe('comptes-2')
  expect(cf.revoked).toEqual(['jeton'])
  expect(cf.accounts.get('mine')!.scripts.size).toBe(0)
})
