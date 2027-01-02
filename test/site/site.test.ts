import { afterAll, beforeAll, expect, test } from 'bun:test'
import { version } from '../../package.json'
import { startSite } from '../server.ts'
import { standIn } from './stand-in.ts'

/** As in `src/site/book.ts`, which only Cloudflare's own server can load. */
const LIMITS = { account: 10 }

const world = standIn(), { cf } = world
let site: Awaited<ReturnType<typeof startSite>>, closed: typeof site, counted: typeof site
beforeAll(async () => {
  [site, closed, counted] = await Promise.all([
    startSite(world.at, { OPEN: 'oui', OAUTH_ID: 'nous', OAUTH_SECRET: 'chut', OAUTH_SCOPES: 'workers-scripts.write', BOOK: 'cahier', TRIAL: '1' }),
    // Registered with Cloudflare, which still refuses every account but ours.
    startSite(world.at, { OPEN: 'non', OAUTH_ID: 'nous' }),
    startSite(world.at, { OPEN: 'oui', OAUTH_ID: 'nous', BOOK: 'cahier', COUNTED: '1' }),
  ])
}, 60_000)
afterAll(async () => { await Promise.all([site.stop(), closed.stop(), counted.stop()]); await world.stop() })

/** What this browser keeps of the installations it began. */
const began = new Map<string, string>()
const send = async (path: string, body: object, headers: Record<string, string> = {}, at = site) => {
  const r = await fetch(at.origin + path, { method: 'POST', headers, body: JSON.stringify(body) }), [pair, job] = r.headers.get('set-cookie')?.match(/^voyage_([\w-]{32})=[\w-]{32}/) ?? []
  if (pair) began.set(job!, pair)
  return r
}
const go = (path: string, cookie = '') => fetch(path.startsWith('http') ? path : site.origin + path, { headers: { cookie }, redirect: 'manual' })
const cookieIn = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]!
const book = async (body?: object) => (await fetch(`${site.origin}/registre`, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer cahier' }, body: body && JSON.stringify(body) })).json()
type Practice = { id: string; name: string; email: string | null; origin: string; version: string; first: number; last: number; blocked: number | null }
type Desk = { practices: Practice[]; month: { started: number; installed: number; updated: number; stopped: { code: string; n: number }[] }; full: boolean; letters: ({ id: string; done: number | null } & Record<string, unknown>)[] }
const desk = () => book() as Promise<Desk>
/** The practice of this name, as the desk shows it. */
const known = async (name: string) => (await desk()).practices.find((p) => p.name === name)
type End = { link?: string; keep?: string; until?: number; updated?: boolean; trial?: boolean; stopped?: { message: string; code: string } }
async function end(job: string): Promise<End> {
  for (let i = 0; i < 200; i++) {
    const s = await (await go(`/suivi/${job}`, began.get(job))).json() as End
    if (s.link || s.stopped) return s
    await Bun.sleep(50)
  }
  throw new Error('never ended')
}
/** Goes to Cloudflare, presses « Authorize » for this account, and comes back. */
async function authorize(body: object, account: string | string[] = 'mine', token = 'jeton', cookie?: string) {
  const r = await send('/commence', { how: 'compte', email: 'camille@exemple.fr', ...body })
  if (!r.ok) return { refused: ((await r.json()) as { message: string }).message }
  const url = new URL(((await r.json()) as { go: string }).go), voyage = cookieIn(r)
  expect([url.origin + url.pathname, url.searchParams.get('client_id'), url.searchParams.get('redirect_uri'), url.searchParams.get('code_challenge_method')]).toEqual(['https://dash.cloudflare.com/oauth2/auth', 'nous', `${site.origin}/retour`, 'S256'])
  cf.state.granted = [account].flat()
  cf.codes.set('un-code', { challenge: url.searchParams.get('code_challenge')!, token })
  const back = `/retour?code=un-code&state=${url.searchParams.get('state')}`, there = await go(back, cookie ?? voyage)
  return { where: there.headers.get('location')!, back, voyage }
}
const installs = async (body: object, account?: string, token?: string) => { const { where } = await authorize(body, account, token); expect(where).toMatch(/^\/#[\w-]{32}$/); return end(where!.slice(2)) }

test('the app it carries is not for the taking, and another site cannot press its buttons', async () => {
  for (const path of ['/paquet/app.bin', '/paquet/liste.json', '/paquet', '/registre']) expect((await go(path)).status).toBe(404)
  for (const path of ['/commence', '/garde', '/registre']) expect((await send(path, {}, { origin: 'https://evil.example' })).status).toBe(403)
  expect((await fetch(`${site.origin}/registre`, { headers: { authorization: 'Bearer autre' } })).status).toBe(404)
  const page = await go('/')
  expect([page.status, page.headers.get('content-security-policy')?.includes("default-src 'none'"), await (await go('/version')).text()]).toEqual([200, true, version])
  for (const path of ['/', '/version', '/admin', '/suivi/x']) expect([path, (await go(path)).headers.get('strict-transport-security')]).toEqual([path, 'max-age=31536000'])
  expect(((await Promise.all(['/confidentialite', '/mentions', '/licences.txt', '/icon-512.png'].map((p) => go(p)))).map((r) => r.status))).toEqual([200, 200, 200, 200])
  // Search engines find the site, and neither the desk nor the way in.
  const text = async (path: string) => (await go(path)).text(), kept = async (path: string) => { const r = await go(path); return [path, r.status, /noindex/.test(r.headers.get('x-robots-tag') ?? '') || /name="robots" content="noindex"/.test(await r.text())] }
  const listed = [...(await text('/sitemap.xml')).matchAll(/<loc>https:\/\/rendormi\.com(.*?)<\/loc>/g)].map((m) => m[1]!)
  expect([listed, /Disallow/.test(await text('/robots.txt')), (await text('/robots.txt')).includes('https://rendormi.com/sitemap.xml')]).toEqual([['/', '/confidentialite', '/mentions'], false, true])
  expect(await Promise.all([...listed, '/admin', '/connexion'].map(kept))).toEqual([...listed.map((p) => [p, 200, false]), ['/admin', 200, true], ['/connexion', 200, true]])
  for (const p of listed) expect(await text(p)).toContain(`<link rel="canonical" href="https://rendormi.com${p}">`)
  // The picture shown with a link that is passed on.
  const picture = (await text('/')).match(/og:image" content="https:\/\/rendormi\.com(.*?)"/)![1]!, shown = await go(picture)
  expect([shown.status, shown.headers.get('content-type')]).toEqual([200, 'image/jpeg'])
  // Whoever doubts finds the code from any page.
  for (const path of ['/', '/confidentialite', '/mentions', '/connexion', '/licences.txt']) expect([path, (await (await go(path)).text()).includes('https://github.com/RobinVivant/rendormi')]).toEqual([path, true])
})

test('nothing is left of the shop', async () => {
  for (const path of ['/achat', '/licence']) expect((await send(path, {})).status).toBe(404)
  expect((await go('/achat/retour?token=COMMANDE0AAAAA')).status).toBe(404)
  // The gift is a plain link: nothing of PayPal's is loaded, and the page's own policy would refuse it.
  const page = await go('/'), html = await page.text()
  expect(html.match(/(?<=")[^"<>]*paypal[^"<>]*(?=")/gi)).toEqual(['https://www.paypal.com/donate/?hosted_button_id=N2Q6T56MFVV38'])
  expect(page.headers.get('content-security-policy')).not.toContain('paypal')
})

test('until Cloudflare lets everyone in, nobody is sent there but to update', async () => {
  const ask = (body: object) => send('/commence', { how: 'compte', practice: 'Camille', email: 'camille@exemple.fr', ...body }, {}, closed)
  expect(await (await fetch(`${closed.origin}/possible`)).json()).toEqual({ account: true, open: false, trial: false, contact: 'contact@rendormi.com' })
  expect([(await ask({})).status, (await ask({ how: 'essai', agreed: true })).status, (await ask({ update: true })).status]).toEqual([503, 503, 200])
})

test('free for all: installed, updated, and told at the desk', async () => {
  const before = (await desk()).month
  expect([(await authorize({ email: '' })).refused, (await authorize({ practice: 'Zoé', email: 'zoe' })).refused, (await authorize({ practice: ' ' })).refused]).toEqual([expect.stringContaining('adresse e-mail'), expect.stringContaining('adresse e-mail'), expect.stringContaining('votre nom')])
  cf.open('zoe', 'jeton-z')
  const first = await installs({ practice: 'Zoé', email: 'zoe@exemple.fr' }, 'zoe', 'jeton-z')
  expect(first.link).toMatch(/^https:\/\/rendormi\.zoe[\w-]*\.workers\.dev\/#c=[\w-]{43}$/)
  expect(cf.revoked.at(-1)).toBe('jeton-z')
  const line = (await known('Zoé'))!
  expect(line).toEqual({ id: expect.stringMatching(/^[0-9a-f]{64}$/), name: 'Zoé', email: 'zoe@exemple.fr', origin: new URL(first.link!).origin, version, first: expect.any(Number), last: line.first, blocked: null })
  // An update says neither her name nor her e-mail: both stay.
  const later = await installs({ update: true, email: undefined }, 'zoe', 'jeton-z')
  expect([later.updated, later.trial]).toEqual([true, false])
  expect(await known('Zoé')).toEqual({ ...line, last: expect.any(Number) })
  // One that stops on the way is counted with its code, and is no practice.
  cf.open('panne', 'jeton-p')
  cf.state.errors = [{ on: '/workers/scripts/', status: 500, code: 10013 }]
  const { stopped } = await installs({ practice: 'Panne' }, 'panne', 'jeton-p')
  cf.state.errors = []
  expect(await known('Panne')).toBeUndefined()
  const { month } = await desk()
  expect([month.started - before.started, month.installed - before.installed, month.updated - before.updated]).toEqual([3, 1, 1])
  expect(month.stopped).toContainEqual({ code: stopped!.code, n: 1 })
}, 20_000)

test('blocked, an account installs, updates and writes nothing more, and its line stays until it is let go', async () => {
  cf.open('abus', 'jeton-b')
  await installs({ practice: 'Abus' }, 'abus', 'jeton-b')
  const { id } = (await known('Abus'))!, to = (what: string, as = 'cahier') => send('/registre', { practice: id, to: what }, { authorization: `Bearer ${as}` }).then((r) => r.status)
  expect([await to('block', 'autre'), await to('ailleurs'), await to('block')]).toEqual([404, 400, 200])
  const key = cf.accounts.get('abus')!.scripts.get('rendormi')!.metadata.bindings.find((b) => b.name === 'LETTER_KEY')!.text!
  expect((await send('/message', { id: crypto.randomUUID(), kind: 'avis', text: 'Bonjour', by: 'coach', version }, { authorization: `Bearer ${key}` })).status).toBe(404)
  expect((await installs({ update: true }, 'abus', 'jeton-b')).stopped?.code).toBe('limite-blocked')
  expect(cf.revoked.at(-1)).toBe('jeton-b')
  expect([await to('forget'), (await known('Abus'))!.blocked]).toEqual([404, expect.any(Number)])
  expect(await to('free')).toBe(200)
  expect((await installs({ update: true }, 'abus', 'jeton-b')).updated).toBe(true)
  expect([await to('forget'), await known('Abus'), await to('forget')]).toEqual([200, undefined, 404])
}, 20_000)

test('one account cannot be installed on without end', async () => {
  cf.open('boucle', 'jeton-l')
  const codes: (string | undefined)[] = []
  for (let i = 0; i <= LIMITS.account; i++) codes.push((await installs({ practice: 'Boucle' }, 'boucle', 'jeton-l')).stopped?.code)
  expect(codes).toEqual([...Array<undefined>(LIMITS.account), 'limite-account'])
}, 40_000)

test('whoever presses or asks too fast is told to wait, and a huge demand is not read', async () => {
  const from = { 'cf-connecting-ip': '203.0.113.7' }, ask = (body: object = {}) => send('/commence', { how: 'compte', practice: 'Robot', email: 'robot@exemple.fr', ...body }, from, counted)
  // The counts start again at each minute of the clock: all of this has to fit in one.
  const left = 60_000 - Date.now() % 60_000
  if (left < 15_000) await Bun.sleep(left + 200)
  const big = await send('/commence', { how: 'compte', practice: 'Robot', email: 'robot@exemple.fr', filler: 'x'.repeat(20_000) }, from, counted)
  expect(big.status).toBe(400)
  const pressed = await Promise.all(Array.from({ length: 14 }, () => ask().then((r) => r.status)))
  expect([pressed.filter((s) => s === 200).length, pressed.filter((s) => s === 429).length]).toEqual([9, 5])
  // Asking again and again where an installation is at, or trying keys at our door.
  const asked: number[] = []
  // Forty at a time: a Mac keeps only 128 connections waiting, and drops the others before the site sees them.
  while (asked.length < 320) asked.push(...await Promise.all(Array.from({ length: 40 }, (_, i) => fetch(`${counted.origin}${i % 2 ? '/registre' : `/suivi/${'x'.repeat(32)}`}`, { headers: from }).then((r) => r.status))))
  expect(asked.filter((s) => s === 429).length).toBeGreaterThanOrEqual(20)
}, 45_000)

test('a way back that is not hers, or used twice, installs nothing', async () => {
  expect((await authorize({ practice: 'Camille' }, 'mine', 'jeton', `voyage_${'x'.repeat(32)}=${'x'.repeat(32)}`)).where).toBe('/?refus=1')
  expect((await go('/retour?error=access_denied')).headers.get('location')).toBe('/?refus=1')
  expect(cf.accounts.get('mine')!.scripts.size).toBe(0)
  const { where, back, voyage } = await authorize({ practice: 'Camille' })
  // Its number shows in the address of the page: seen over a shoulder or in a history, it tells nothing to another browser.
  const job = where!.slice(2)
  for (const other of ['', `voyage_${job}=1`, `voyage_${job}=${job}`]) expect((await go(`/suivi/${job}`, other).then((r) => r.json()) as End)).toEqual({ stopped: { message: expect.stringContaining('trop ancienne'), code: '' } })
  expect(voyage).not.toContain(`=${job}`)
  expect((await go(back!, voyage!)).headers.get('location')).toBe('/?refus=1')
  expect((await end(where!.slice(2))).link).toBeDefined()
  expect((await go(`/suivi/${'x'.repeat(32)}`).then((r) => r.json()) as End).stopped).toBeDefined()
}, 20_000)

test('the trial asks for her agreement first, and is hers once she keeps it', async () => {
  const calls = cf.calls.length
  expect((await send('/commence', { how: 'essai', practice: 'Camille' })).status).toBe(400)
  expect((await send('/commence', { how: 'essai', agreed: true })).status).toBe(400)
  expect(cf.calls.length).toBe(calls)
  const { job } = await (await send('/commence', { how: 'essai', practice: 'Essai d’un soir', agreed: true })).json() as { job: string }
  const s = await end(job)
  expect(s.link).toMatch(/^https:\/\/rendormi\.pret-du-jour\.workers\.dev\/#c=[\w-]{43}$/)
  // Where to claim it is not told before.
  expect([s.trial, s.keep, s.until! > Date.now()]).toEqual([true, undefined, true])
  expect(await known('Essai d’un soir')).toBeUndefined()
  const keep = async (job: string) => (await send('/garde', { job }, { cookie: began.get(job) ?? '' })).json() as Promise<{ keep?: string; message?: string }>
  expect((await keep('x'.repeat(32))).message).toContain('terminé')
  expect((await send('/garde', { job })).status).toBe(400)
  const { keep: there } = await keep(job)
  expect(there).toStartWith('https://dash.cloudflare.com/')
  // Pressed twice: the same, and one line at the desk.
  expect([(await keep(job)).keep, (await end(job)).keep]).toEqual([there, there])
  expect((await desk()).practices.filter((p) => p.name === 'Essai d’un soir').length).toBe(1)
}, 30_000)

test('two accounts authorized at once: nothing is guessed, and the authorization is given back', async () => {
  const { where } = await authorize({ practice: 'Camille' }, ['mine', 'camille'])
  expect((await end(where!.slice(2))).stopped?.code).toBe('comptes-2')
  expect(cf.revoked.at(-1)).toBe('jeton')
})

test('what is written from an app reaches the desk, with the practice it comes from and nothing more', async () => {
  cf.open('soucis', 'jeton-s')
  const keyNow = () => cf.accounts.get('soucis')!.scripts.get('rendormi')!.metadata.bindings.find((b) => b.name === 'LETTER_KEY')!.text!
  await installs({ practice: 'Cabinet des soucis' }, 'soucis', 'jeton-s')
  const key = keyNow(), id = crypto.randomUUID(), told = { id, kind: 'idee', text: ' Rien ne bouge.\nDeux fois. ', email: 'papa@exemple.fr', by: 'parent', version, device: 'iPhone, écran d’accueil', agent: 'Mozilla/5.0', trail: 'nuits', child: 'Léa' }
  const tell = async (more: object = {}, as = key) => (await send('/message', { ...told, ...more }, { authorization: `Bearer ${as}` })).status
  const letters = async () => (await desk()).letters
  expect([await tell(), await tell()]).toEqual([200, 200])
  // Sent twice because the answer was lost: still one. What was not expected, here a name, is not kept.
  expect(await letters()).toEqual([{ id, at: expect.any(Number), kind: 'idee', by: 'parent', text: 'Rien ne bouge.\nDeux fois.', email: 'papa@exemple.fr', version, device: 'iPhone, écran d’accueil', agent: 'Mozilla/5.0', trail: 'nuits', done: null, name: 'Cabinet des soucis', hers: 'camille@exemple.fr' }])
  expect(JSON.stringify(await book())).not.toContain(key)
  for (const wrong of [{ text: ' ' }, { text: 'x'.repeat(2001) }, { email: 'papa' }, { by: 'admin' }, { kind: 'autre' }, { kind: 'toString' }, { kind: undefined }, { id: '1' }]) expect(await tell({ id: crypto.randomUUID(), ...wrong })).toBe(400)
  expect([await tell({}, 'x'.repeat(32)), await tell({}, 'x'), (await send('/message', told)).status]).toEqual([404, 404, 404])
  // Dealt with, looked at again. Nobody but us can.
  const sort = async (to: string, as = 'cahier') => (await send('/registre', { letter: id, to }, { authorization: `Bearer ${as}` })).status
  expect([await sort('done', 'autre'), await sort('ailleurs'), await sort('done')]).toEqual([404, 404, 200])
  expect((await letters())[0]!.done).toEqual(expect.any(Number))
  expect([await sort('open'), (await letters())[0]!.done, await sort('erase'), (await letters()).length]).toEqual([200, null, 200, 0])
  // An update gives another key, and the one before is worth nothing.
  await installs({ update: true }, 'soucis', 'jeton-s')
  expect([keyNow() === key, await tell(), await tell({}, keyNow())]).toEqual([false, 404, 200])
  // One app alone cannot fill the desk.
  const many = await Promise.all(Array.from({ length: 45 }, () => tell({ id: crypto.randomUUID() }, keyNow())))
  expect([many.filter((s) => s === 200).length, many.filter((s) => s === 429).length]).toEqual([39, 6])
  // She asks to be forgotten: what came from her app goes too, and nothing more comes from it.
  await book({ practice: (await known('Cabinet des soucis'))!.id, to: 'forget' })
  expect([(await letters()).length, await tell({ id: crypto.randomUUID() }, keyNow())]).toEqual([0, 404])
}, 30_000)
