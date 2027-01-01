import { afterAll, beforeAll, expect, test } from 'bun:test'
import { version } from '../../package.json'
import { startSite } from '../server.ts'
import { standIn } from './stand-in.ts'

const world = standIn(), { cf, pp } = world
let site: Awaited<ReturnType<typeof startSite>>, closed: typeof site
beforeAll(async () => {
  [site, closed] = await Promise.all([
    startSite(world.at, { SALE: 'essai', PAYPAL_ID: 'marchand', PAYPAL_SECRET: 'secret', OAUTH_ID: 'nous', OAUTH_SECRET: 'chut', OAUTH_SCOPES: 'workers-scripts.write', BOOK: 'cahier', TRIAL: '1' }),
    // Said to be open, but with nobody to name as the seller.
    startSite(world.at, { SALE: 'ouverte', PAYPAL_ID: 'marchand', PAYPAL_SECRET: 'secret' }),
  ])
}, 60_000)
afterAll(async () => { await Promise.all([site.stop(), closed.stop()]); await world.stop() })

const send = (path: string, body: object, headers: Record<string, string> = {}, at = site) => fetch(at.origin + path, { method: 'POST', headers, body: JSON.stringify(body) })
const go = (path: string, cookie = '') => fetch(path.startsWith('http') ? path : site.origin + path, { headers: { cookie }, redirect: 'manual' })
const cookieIn = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]!
const book = async (body?: object) => (await fetch(`${site.origin}/registre`, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer cahier' }, body: body && JSON.stringify(body) })).json()
type Desk = { licences: { number: string }[] }
type End = { link?: string; keep?: string; until?: number; updated?: boolean; trial?: boolean; stopped?: { message: string; code: string } }
async function end(job: string): Promise<End> {
  for (let i = 0; i < 200; i++) {
    const s = await (await go(`/suivi/${job}`)).json() as End
    if (s.link || s.stopped) return s
    await Bun.sleep(50)
  }
  throw new Error('never ended')
}
/** Presses « Acheter », and says where PayPal is and what her browser keeps. */
async function buy() {
  const r = await send('/achat', {}), { go: page } = await r.json() as { go: string }
  return { order: new URL(page).searchParams.get('token')!, cookie: cookieIn(r), licence: cookieIn(r).slice('achat='.length) }
}
async function bought() { const b = await buy(); expect((await go(pp.approve(b.order), b.cookie)).headers.get('location')).toBe(`/#licence=${b.licence}`); return b }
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
  for (const path of ['/commence', '/achat', '/garde', '/registre']) expect((await send(path, {}, { origin: 'https://evil.example' })).status).toBe(403)
  expect((await fetch(`${site.origin}/registre`, { headers: { authorization: 'Bearer autre' } })).status).toBe(404)
  const page = await go('/')
  expect([page.status, page.headers.get('content-security-policy')?.includes("default-src 'none'"), await (await go('/version')).text()]).toEqual([200, true, version])
  expect(((await Promise.all(['/confidentialite', '/mentions', '/licences.txt', '/icon-512.png'].map((p) => go(p)))).map((r) => r.status))).toEqual([200, 200, 200, 200])
})

test('sales said to be open, without a seller to name, stay closed', async () => {
  expect(await (await fetch(`${closed.origin}/possible`)).json()).toEqual({ account: false, sale: 'fermée', trial: false, price: 149, seller: null, contact: 'contact@rendormi.com' })
  const before = pp.calls.length
  expect((await send('/achat', {}, {}, closed)).status).toBe(503)
  expect((await send('/commence', { how: 'essai', practice: 'Camille', agreed: true }, {}, closed)).status).toBe(503)
  expect(pp.calls.length).toBe(before)
})

test('she pays once, the licence is hers, and coming back again takes nothing more', async () => {
  const b = await buy()
  // Left without paying, or before approving.
  expect((await go(`/achat/retour?token=${b.order}`, b.cookie)).headers.get('location')).toBe('/?paiement=annule')
  const back = pp.approve(b.order)
  // Someone else's browser, or a made-up order.
  expect((await go(back)).headers.get('location')).toBe('/?paiement=perdu')
  expect((await go(back, `achat=RDM-${'AAAAA-'.repeat(4)}AAAAA`)).headers.get('location')).toBe('/?paiement=perdu')
  expect(pp.orders.get(b.order)!.captures).toEqual([])
  expect((await go(back, b.cookie)).headers.get('location')).toBe(`/#licence=${b.licence}`)
  expect((await go(back, b.cookie)).headers.get('location')).toBe(`/#licence=${b.licence}`)
  const { captures, amount } = pp.orders.get(b.order)!
  expect([captures.length, amount]).toEqual([1, { currency_code: 'EUR', value: '149.00' }])
})

test('a card refused sends her back to choose another, and PayPal silent takes nothing for granted', async () => {
  const b = await buy(), back = pp.approve(b.order)
  pp.state.declined = true
  expect((await go(back, b.cookie)).headers.get('location')).toBe(`https://www.sandbox.paypal.com/checkoutnow?token=${b.order}`)
  pp.state.down = true
  expect((await go(back, b.cookie)).headers.get('location')).toBe(`/?paiement=inconnu&achat=${b.order}`)
  expect((await send('/achat', {})).status).toBe(503)
  pp.state.down = false
  // Two tabs at once: what happened is not known yet, and « nothing was taken » would be a lie.
  pp.state.busy = true
  expect((await go(back, b.cookie)).headers.get('location')).toBe(`/?paiement=inconnu&achat=${b.order}`)
  expect((await go(back, b.cookie)).headers.get('location')).toBe(`/#licence=${b.licence}`)
})

test('money only promised opens nothing until it arrives', async () => {
  const b = await buy()
  pp.state.pending = true
  expect((await go(pp.approve(b.order), b.cookie)).headers.get('location')).toBe(`/?paiement=attente#licence=${b.licence}`)
  pp.state.pending = false
  expect((await authorize({ practice: 'Camille', licence: b.licence })).refused).toContain('pas encore reçu')
  pp.orders.get(b.order)!.captures[0]!.status = 'COMPLETED'
  cf.open('ines', 'jeton-i')
  expect((await installs({ practice: 'Inès', licence: b.licence }, 'ines', 'jeton-i')).link).toBeDefined()
})

test('one licence, one account: installed, updated without being asked, and refused elsewhere', async () => {
  const { licence, order } = await bought()
  expect((await authorize({ practice: 'Camille' })).refused).toContain('Il faut une licence')
  expect((await authorize({ practice: 'Camille', licence: `RDM-${'ZZZZZ-'.repeat(4)}ZZZZZ` })).refused).toContain('n’existe pas')
  expect((await authorize({ practice: 'Camille', licence: 'bonjour' })).refused).toContain('n’existe pas')
  // Read over the phone, typed in small letters.
  cf.open('camille', 'jeton-c'); cf.open('voisine', 'jeton-v')
  const first = await installs({ practice: 'Camille', licence: licence.toLowerCase().replaceAll('-', ' ') }, 'camille', 'jeton-c')
  expect(first.link).toMatch(/^https:\/\/rendormi\.camille[\w-]*\.workers\.dev\/#c=[\w-]{43}$/)
  expect(cf.revoked.at(-1)).toBe('jeton-c')
  expect((await installs({ practice: 'Voisine', licence }, 'voisine', 'jeton-v')).stopped?.code).toBe('licence-elsewhere')
  expect(cf.accounts.get('voisine')!.scripts.size).toBe(0)
  expect(cf.revoked.at(-1)).toBe('jeton-v')
  const later = await installs({ update: true }, 'camille', 'jeton-c')
  expect([later.updated, later.trial]).toEqual([true, false])
  expect((await installs({ update: true }, 'voisine', 'jeton-v')).stopped?.code).toBe('licence-none')
  // A gesture is not a refund. A refund ends the updates, and the app stays hers.
  pp.orders.get(order)!.captures[0]!.status = 'PARTIALLY_REFUNDED'
  expect((await installs({ update: true }, 'camille', 'jeton-c')).updated).toBe(true)
  pp.state.down = true
  expect((await installs({ update: true }, 'camille', 'jeton-c')).updated).toBe(true)
  pp.state.down = false
  pp.orders.get(order)!.captures[0]!.status = 'REFUNDED'
  expect((await installs({ update: true }, 'camille', 'jeton-c')).stopped?.code).toBe('licence-ended')
  expect(cf.accounts.get('camille')!.scripts.size).toBe(1)
}, 30_000)

test('the first page is told whether a licence already has its app, and nothing about one that no longer opens', async () => {
  const told = async (licence: string) => (await send('/licence', { licence })).json()
  const { licence } = await book({ note: 'Pilote' }) as { licence: string }, { number } = (await book() as Desk).licences[0]!
  expect([await told('RDM-ABC'), await told('RDM-00000-00000-00000-00000-00000'), await told(licence)]).toEqual([{}, {}, { installed: false }])
  // Tied to an account, but nothing was put there: it is not installed.
  cf.open('demenage', 'jeton-d')
  cf.state.errors = [{ on: '/workers/scripts/', status: 500, code: 10013 }]
  expect((await installs({ practice: 'Camille', licence }, 'demenage', 'jeton-d')).link).toBeUndefined()
  expect(await told(licence)).toEqual({})
  cf.state.errors = []
  await installs({ practice: 'Camille', licence }, 'demenage', 'jeton-d')
  const there = await told(licence)
  expect(there).toEqual({ installed: true, name: 'Camille', origin: expect.stringMatching(/^https:\/\/rendormi\.[a-z0-9-]+\.workers\.dev$/), version, old: false })
  await book({ number, forget: true })
  expect(await told(licence)).toEqual({})
  await installs({ update: true }, 'demenage', 'jeton-d')
  expect(await told(licence)).toMatchObject({ installed: true })
  await book({ number, end: true })
  expect(await told(licence)).toEqual({})
})

test('a way back that is not hers, or used twice, installs nothing', async () => {
  const { licence } = await book({ note: 'Pilote' }) as { licence: string }
  expect((await authorize({ practice: 'Camille', licence }, 'mine', 'jeton', 'voyage=autre')).where).toBe('/?refus=1')
  expect((await go('/retour?error=access_denied')).headers.get('location')).toBe('/?refus=1')
  expect(cf.accounts.get('mine')!.scripts.size).toBe(0)
  const { where, back, voyage } = await authorize({ practice: 'Camille', licence })
  expect((await go(back!, voyage!)).headers.get('location')).toBe('/?refus=1')
  expect((await end(where!.slice(2))).link).toBeDefined()
  expect((await go(`/suivi/${'x'.repeat(32)}`).then((r) => r.json()) as End).stopped).toBeDefined()
}, 20_000)

test('given back before it served, a licence opens nothing', async () => {
  const { licence, order } = await bought()
  pp.orders.get(order)!.captures[0]!.status = 'REFUNDED'
  expect((await authorize({ practice: 'Camille', licence })).refused).toContain('n’est plus valable')
})

test('a sale too old for PayPal to remember is still a sale', async () => {
  const { licence, order } = await bought()
  cf.open('ancienne', 'jeton-a')
  expect((await installs({ practice: 'Camille', licence }, 'ancienne', 'jeton-a')).link).toBeDefined()
  pp.forget(order)
  expect((await installs({ update: true }, 'ancienne', 'jeton-a')).updated).toBe(true)
})

test('stopped by us, a licence neither installs nor updates', async () => {
  const { licence } = await book({ note: 'Essai' }) as { licence: string }, { number } = (await book() as Desk).licences[0]!
  expect(number).toMatch(/^OFFERTE-[0-9A-F]{4} Essai$/)
  expect(await book({ number, end: true })).toEqual({})
  expect((await authorize({ practice: 'Camille', licence })).refused).toContain('n’est plus valable')
  expect(await book({ number, end: true })).toEqual({ message: 'aucune licence à ce numéro' })
})

test('a lost licence is replaced, and the lost one never opens again', async () => {
  const { licence, order } = await bought(), number = pp.orders.get(order)!.invoice_id
  expect((await book() as Desk).licences.map((l) => l.number)).toContain(number)
  cf.open('zoe', 'jeton-z')
  const { licence: other } = await book({ number }) as { licence: string }
  expect((await authorize({ practice: 'Camille', licence })).refused).toContain('n’existe pas')
  expect((await installs({ practice: 'Camille', licence: other }, 'zoe', 'jeton-z')).link).toBeDefined()
  expect(await book({ number: 'RDM-0000-00000000' })).toEqual({ message: 'aucune licence à ce numéro' })
})

test('the trial asks for her agreement first, and only a licence keeps it', async () => {
  const calls = cf.calls.length
  expect((await send('/commence', { how: 'essai', practice: 'Camille' })).status).toBe(400)
  expect((await send('/commence', { how: 'essai', agreed: true })).status).toBe(400)
  expect(cf.calls.length).toBe(calls)
  const { job } = await (await send('/commence', { how: 'essai', practice: 'Camille', agreed: true })).json() as { job: string }
  const s = await end(job)
  expect(s.link).toMatch(/^https:\/\/rendormi\.pret-du-jour\.workers\.dev\/#c=[\w-]{43}$/)
  // Where to claim it is not told before.
  expect([s.trial, s.keep, s.until! > Date.now()]).toEqual([true, undefined, true])
  const keep = async (licence: string) => (await send('/garde', { job, licence })).json() as Promise<{ keep?: string; message?: string }>
  expect((await keep('')).message).toContain('Il faut une licence')
  expect((await keep(`RDM-${'ZZZZZ-'.repeat(4)}ZZZZZ`)).message).toContain('n’existe pas')
  const { licence } = await bought()
  expect((await keep(licence)).keep).toStartWith('https://dash.cloudflare.com/')
  expect((await end(job)).keep).toStartWith('https://dash.cloudflare.com/')
  // Tied to that account now.
  expect((await installs({ practice: 'Voisine', licence }, 'voisine', 'jeton-v')).stopped?.code).toBe('licence-elsewhere')
}, 30_000)

test('two accounts authorized at once: nothing is guessed, and the authorization is given back', async () => {
  const { licence } = await book({ note: 'Pilote' }) as { licence: string }
  const { where } = await authorize({ practice: 'Camille', licence }, ['mine', 'camille'])
  expect((await end(where!.slice(2))).stopped?.code).toBe('comptes-2')
  expect(cf.revoked.at(-1)).toBe('jeton')
})

test('what is written from an app reaches the desk, with the practice it comes from and nothing more', async () => {
  const { licence } = await book({ note: 'Pilote' }) as { licence: string }, number = (await book() as Desk).licences[0]!.number
  cf.open('soucis', 'jeton-s')
  const keyNow = () => cf.accounts.get('soucis')!.scripts.get('rendormi')!.metadata.bindings.find((b) => b.name === 'LETTER_KEY')!.text!
  await installs({ practice: 'Camille', licence }, 'soucis', 'jeton-s')
  const key = keyNow(), id = crypto.randomUUID(), told = { id, kind: 'idee', text: ' Rien ne bouge.\nDeux fois. ', email: 'papa@exemple.fr', by: 'parent', version, device: 'iPhone, écran d’accueil', agent: 'Mozilla/5.0', trail: 'nuits', child: 'Léa' }
  const tell = async (more: object = {}, as = key) => (await send('/message', { ...told, ...more }, { authorization: `Bearer ${as}` })).status
  type Letters = { letters: ({ id: string; done: number | null } & Record<string, unknown>)[] }
  const letters = async () => (await book() as unknown as Letters).letters
  expect([await tell(), await tell()]).toEqual([200, 200])
  // Sent twice because the answer was lost: still one. What was not expected, here a name, is not kept.
  expect(await letters()).toEqual([{ id, at: expect.any(Number), kind: 'idee', by: 'parent', text: 'Rien ne bouge.\nDeux fois.', email: 'papa@exemple.fr', version, device: 'iPhone, écran d’accueil', agent: 'Mozilla/5.0', trail: 'nuits', done: null, number, name: 'Camille', hers: 'camille@exemple.fr' }])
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
  await book({ number, forget: true })
  expect([(await letters()).length, await tell({ id: crypto.randomUUID() }, keyNow())]).toEqual([0, 404])
}, 30_000)
