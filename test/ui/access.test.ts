import { afterAll, beforeAll, expect, test } from 'bun:test'
import readSquare from 'jsqr'
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright'
import { version } from '../../package.json'
import { startBox, startSite } from '../server.ts'
import { standIn } from '../site/stand-in.ts'
import { PATIENCE, shot } from '../phone.ts'

/** Her access, from one end to the other, with a finger the browser pretends to read. Chrome only: Safari's engine has no such finger to lend. */
const world = standIn(), { cf } = world
let site: Awaited<ReturnType<typeof startSite>>, box: Awaited<ReturnType<typeof startBox>>, chrome: Browser
beforeAll(async () => {
  [site, chrome] = await Promise.all([startSite(world.at, { OPEN: 'oui', OAUTH_ID: 'nous', OAUTH_SCOPES: 'x', BOOK: 'cahier' }), chromium.launch({ channel: 'chrome' })])
  box = await startBox({ INSTALLER: site.origin })
}, 60_000)
afterAll(async () => { await chrome.close(); await Promise.all([box.stop(), site.stop()]); await world.stop() })

/** A device and its finger. What the finger opens can be carried to another device, as Apple and Google do. */
async function device(opts: BrowserContextOptions = {}) {
  const context = await chrome.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-FR', timezoneId: 'Europe/Paris', ...opts }), page = await context.newPage(), errors: string[] = []
  context.setDefaultTimeout(PATIENCE)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load/.test(m.text())) errors.push(m.text()) })
  page.on('dialog', (d) => void d.accept())
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
  return {
    page, errors, close: () => context.close(),
    keys: async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials,
    carry: async (keys: Awaited<ReturnType<typeof cdp.send<'WebAuthn.getCredentials'>>>['credentials']) => { for (const credential of keys) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential }) },
    /** The finger is not hers, or she gives up. */
    known: (yes: boolean) => cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: yes }),
  }
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
const book = async (body?: object) => (await fetch(`${site.origin}/registre`, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer cahier' }, body: body && JSON.stringify(body) })).json()

test('she makes her key from her app, and rendormi.com opens it on another device', async () => {
  const one = await device()
  await one.page.goto(`${box.origin}/#c=${box.code}`)
  await one.page.getByRole('heading', { name: 'Crée ta clé' }).waitFor()
  await shot(one.page, 'cle-a-creer')
  await one.page.getByRole('button', { name: 'Créer ma clé' }).click()
  await one.page.getByRole('heading', { name: 'Créer votre clé.' }).waitFor()
  // The link that brings her back is not left in the address.
  expect(one.page.url()).not.toContain('#')
  // The wrong finger: nothing is made, nothing is lost.
  await one.known(false)
  await one.page.getByRole('button', { name: 'Créer ma clé' }).click()
  await one.page.getByText('Rien n’a été créé').waitFor()
  await shot(one.page, 'acces-creer')
  await one.known(true)
  await one.page.getByRole('button', { name: 'Créer ma clé' }).click()
  await one.page.getByRole('heading', { name: 'Le cabinet' }).waitFor()
  expect(one.page.url()).toBe(`${box.origin}/`)
  // She is told it worked, and how to use it. Then it is one quiet line.
  await one.page.getByRole('heading', { name: 'Ta clé est prête' }).waitFor()
  await shot(one.page, 'cle-prete')
  await one.page.getByRole('button', { name: 'J’ai compris' }).click()
  await one.page.locator('.key li', { hasText: /^Visage, empreinte ou codeCréée aujourd’hui sur (Mac|Ordinateur Linux|PC Windows)$/ }).waitFor()

  // Another computer, that never saw her app. It has her access, as two devices of the same account do.
  const two = await device()
  await two.page.goto(site.origin)
  await two.page.getByRole('link', { name: 'Se connecter' }).click()
  await two.page.getByRole('button', { name: 'Se connecter' }).click()
  await two.page.getByText('Cet appareil n’a pas trouvé votre clé').waitFor()
  await shot(two.page, 'acces-connexion')
  await two.carry(await one.keys())
  let proof = ''
  two.page.on('request', (r) => { if (r.url() === `${box.origin}/api/claim`) proof = r.postData()! })
  await two.page.getByRole('button', { name: 'Se connecter' }).click()
  await two.page.getByRole('heading', { name: 'Le cabinet' }).waitFor()
  expect(two.page.url()).toBe(`${box.origin}/`)
  // What opened it once opens nothing more, here or anywhere.
  const again = (body: string) => fetch(`${box.origin}/api/claim`, { method: 'POST', body }).then((r) => r.status)
  expect(JSON.parse(proof).proof).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+\.[\w-]+$/)
  expect(await again(proof)).toBe(401)
  // This browser knows the way from now on.
  await two.page.goto(site.origin)
  expect(await two.page.getByRole('link', { name: 'Mon app', exact: true }).getAttribute('href')).toBe(box.origin)
  await two.page.goto(`${site.origin}/connexion`)
  await two.page.getByRole('link', { name: 'Ouvrir mon app' }).click()
  await two.page.getByRole('heading', { name: 'Le cabinet' }).waitFor()

  // The other one is lost, and someone knows its code: it is closed, and the key with it. The page says so, and she makes another.
  await two.page.locator('.devices:not(.key) li button').nth(1).click()
  const lost = two.page.getByRole('dialog')
  await lost.getByText('Et ta clé ?').waitFor()
  await lost.getByLabel('Supprimer aussi ma clé').isChecked().then((on) => expect(on).toBe(true))
  await shot(two.page, 'appareil-perdu')
  await lost.getByRole('button', { name: 'Déconnecter cet appareil' }).click()
  await two.page.getByRole('heading', { name: 'Crée ta clé' }).waitFor()
  expect(await two.page.locator('.devices:not(.key) li').count()).toBe(1)
  await one.page.reload()
  await one.page.getByRole('link', { name: 'Se connecter' }).click()
  await one.page.getByRole('button', { name: 'Se connecter' }).click()
  await one.page.getByText('Cette clé n’ouvre plus ce cabinet').waitFor()
  await one.page.getByRole('button', { name: 'J’ai un lien' }).waitFor()
  // She makes another, then wants none: the devices already open stay so.
  await two.page.getByRole('button', { name: 'Créer ma clé' }).click()
  await two.page.getByRole('heading', { name: 'Créer votre clé.' }).waitFor()
  await two.page.getByRole('button', { name: 'Créer ma clé' }).click()
  await two.page.getByRole('button', { name: 'J’ai compris' }).click()
  await two.page.locator('.key li button').click()
  await two.page.getByRole('button', { name: 'Supprimer cette clé' }).click()
  await two.page.getByRole('heading', { name: 'Crée ta clé' }).waitFor()
  await two.page.reload()
  await two.page.getByRole('heading', { name: 'Crée ta clé' }).waitFor()
  expect([...one.errors, ...two.errors]).toEqual([])
  await one.close(); await two.close()
}, 60_000)

test('the page that makes a key only ever leads to one of our apps', async () => {
  const { page, close } = await device()
  for (const app of ['https://ailleurs.example', 'https://rendormi.x.workers.dev.ailleurs.example', 'javascript:alert(1)']) {
    await page.goto(`${site.origin}/connexion?app=${encodeURIComponent(app)}#c=${'x'.repeat(43)}`)
    await page.getByRole('heading', { name: 'Retrouver votre app.' }).waitFor()
    expect(await page.getByRole('button', { name: 'Créer ma clé' }).isVisible()).toBe(false)
  }
  // An app of ours can still be someone else's: where the key leads is written, and a browser that knows another app says so.
  const mine = 'https://rendormi.camille.workers.dev', theirs = 'https://rendormi.piege.workers.dev', door = (app: string) => page.goto(`${site.origin}/connexion?app=${encodeURIComponent(app)}#c=${'x'.repeat(43)}`)
  const warned = page.getByText('Ce navigateur connaît déjà une autre app')
  await door(mine)
  await page.getByText('Elle ouvrira l’app à cette adresse : rendormi.camille.workers.dev').waitFor()
  expect(await warned.isVisible()).toBe(false)
  await page.evaluate((app) => localStorage.setItem('rendormi.adresse', app), mine)
  await door(theirs)
  await warned.waitFor()
  expect(await warned.textContent()).toContain('rendormi.camille.workers.dev')
  await shot(page, 'acces-autre-app')
  await door(mine)
  await page.getByText('Elle ouvrira l’app à cette adresse').waitFor()
  expect(await warned.isVisible()).toBe(false)
  await close()
}, 20_000)

test('the desk: a link opens it once, then a finger. Installations are there, and what we do with them', async () => {
  const her = await device({ viewport: { width: 390, height: 844 } })
  const back = (to: string) => ({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(to)})</script>` })
  let token = 'jeton'
  const agrees = (one: typeof her) => one.page.route('https://dash.cloudflare.com/**', (r) => { const { searchParams: q } = new URL(r.request().url()); cf.codes.set('oui', { challenge: q.get('code_challenge')!, token }); return r.fulfill(back(`${q.get('redirect_uri')}?code=oui&state=${q.get('state')}`)) })
  await agrees(her)
  await her.page.goto(site.origin)
  expect(await fits(her.page)).toBe(0)
  await her.page.getByLabel('Votre nom, comme les parents le liront').fill('Le cabinet de Camille')
  await her.page.getByLabel(/Votre e-mail/).fill('camille@exemple.fr')
  await her.page.getByRole('button', { name: 'Installer sur mon compte' }).click()
  await her.page.getByRole('button', { name: 'Créer ma clé et ouvrir' }).waitFor({ timeout: 15_000 })
  await shot(her.page, 'acces-installee')
  // Her app gets the link and the public half of her access, both at once.
  let led = ''
  await her.page.route('https://rendormi.*.workers.dev/**', (r) => r.fulfill({ contentType: 'text/html', body: 'son app' }))
  await her.page.getByRole('button', { name: 'Créer ma clé et ouvrir' }).click()
  await her.page.getByText('son app').waitFor()
  led = her.page.url()
  expect(led).toMatch(/^https:\/\/rendormi\.[\w-]+\.workers\.dev\/#c=[\w-]{43}&p=[\w-]+\.-7\.[\w-]+$/)
  await her.close()
  // Another, who calls herself something nasty.
  cf.open('autre', 'jeton-a'); cf.state.granted = ['autre']; token = 'jeton-a'
  const other = await device()
  await agrees(other)
  await other.page.goto(site.origin)
  await other.page.getByLabel('Votre nom, comme les parents le liront').fill('<img src=x onerror=alert(1)>')
  await other.page.getByLabel(/Votre e-mail/).fill('autre@exemple.fr')
  await other.page.getByRole('button', { name: 'Installer sur mon compte' }).click()
  await other.page.getByRole('button', { name: 'Créer ma clé et ouvrir' }).waitFor({ timeout: 15_000 })
  await other.close()

  const me = await device()
  await me.page.goto(`${site.origin}/admin`)
  await me.page.getByRole('button', { name: 'Se connecter' }).waitFor()
  expect(await me.page.locator('#fiches li').count()).toBe(0)
  const { code } = await book({ door: true }) as { code: string }
  await me.page.goto('about:blank'); await me.page.goto(`${site.origin}/admin#c=${code}`)
  await me.page.getByRole('button', { name: 'Créer ma clé' }).click()
  await me.page.getByText('Le cabinet de Camille').click()
  expect(me.page.url()).toBe(`${site.origin}/admin`)
  await me.page.getByRole('link', { name: 'camille@exemple.fr' }).waitFor()
  await me.page.locator('#fiches [open]').getByText(`${version}, à jour`).waitFor()
  // Typed by someone else, shown as words.
  await me.page.getByText('<img src=x onerror=alert(1)>').first().waitFor()
  const figures = () => me.page.locator('.chiffres dd').allInnerTexts()
  expect(await figures()).toEqual(['2', 'toutes à jour', '2', '2 demandes, mises à jour comprises', '0', '0'])
  await shot(me.page, 'admin')
  // One who abuses is blocked, then let go.
  const nasty = me.page.locator('#fiches > li').filter({ hasText: 'autre@exemple.fr' })
  await nasty.locator('summary').click()
  await nasty.getByRole('button', { name: 'Bloquer' }).click()
  await nasty.locator('.puce', { hasText: 'Bloquée' }).waitFor()
  expect((await figures())[1]).toBe('toutes à jour, 1 bloquée')
  await nasty.locator('summary').click()
  expect(await nasty.getByRole('button', { name: 'Effacer sa fiche' }).count()).toBe(0)
  await shot(me.page, 'admin-bloquee')
  await nasty.getByRole('button', { name: 'Débloquer' }).click()
  await nasty.locator('.puce', { hasText: 'Installée' }).waitFor()
  await me.page.getByLabel('Chercher une conseillère').fill('camille@')
  expect(await me.page.locator('#fiches > li').count()).toBe(1)
  await me.page.getByText('Le cabinet de Camille').click()
  await me.page.getByRole('button', { name: 'Effacer sa fiche' }).click()
  await me.page.getByText('Personne ne correspond').waitFor()
  for (const width of [320, 390, 768, 1440]) { await me.page.setViewportSize({ width, height: 800 }); expect([width, await fits(me.page)]).toEqual([width, 0]) }

  // Out, then in again with the finger, from the page everyone uses.
  await me.page.getByRole('button', { name: 'Se déconnecter' }).click()
  expect((await me.page.evaluate(() => fetch('/registre').then((r) => r.status)))).toBe(404)
  await me.page.goto(`${site.origin}/connexion`)
  await me.page.getByRole('button', { name: 'Se connecter' }).click()
  await me.page.getByRole('heading', { name: 'Conseillères' }).waitFor()
  expect(me.errors).toEqual([])

  // The link is spent, and an access made for an app is not one for the desk.
  const late = await device()
  await late.page.goto(`${site.origin}/admin#c=${code}`)
  await late.page.getByRole('button', { name: 'Créer ma clé' }).click()
  await late.page.getByText('Cette clé n’ouvre pas cette page').waitFor()
  await late.close(); await me.close()
}, 90_000)

test('one more phone: she points it at the square, and is told when it is in. Then each device closes alone', async () => {
  const own = await startBox({ INSTALLER: site.origin }), one = await device(), two = await device({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1' })
  try {
    await one.page.goto(`${own.origin}/#c=${own.code}`)
    await one.page.getByRole('button', { name: 'Ajouter un appareil' }).click()
    const square = one.page.getByRole('img', { name: 'Carré à viser avec l’appareil photo' })
    await square.waitFor()
    await shot(one.page, 'appareil-ajouter')
    // Read as a phone's camera does, from the picture and nothing else.
    const seen = (await square.screenshot()).toString('base64')
    const { pixels, width, height } = await one.page.evaluate(async (png) => {
      const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))])), { width, height } = picture, pen = new OffscreenCanvas(width, height).getContext('2d')!
      pen.drawImage(picture, 0, 0)
      return { pixels: [...pen.getImageData(0, 0, width, height).data], width, height }
    }, seen)
    const link = readSquare(Uint8ClampedArray.from(pixels), width, height)?.data
    expect(link).toMatch(new RegExp(`^${own.origin}/#c=[\\w-]{43}$`))
    await two.page.goto(link!)
    await two.page.getByRole('heading', { name: 'Le cabinet' }).waitFor()
    await one.page.getByRole('heading', { name: 'C’est fait' }).waitFor()
    await one.page.getByText('iPhone est ouvert sur ton cabinet').waitFor()
    await one.page.getByRole('button', { name: 'Terminé' }).click()
    const list = one.page.locator('.devices:not(.key) li')
    await list.filter({ hasText: /^iPhoneSafari, aujourd’hui à/ }).waitFor()
    expect(await list.count()).toBe(2)
    await shot(one.page, 'appareils')
    await list.filter({ hasText: 'iPhone' }).click()
    // Without a key, nothing is said about one.
    expect(await one.page.getByText('Et ta clé ?').count()).toBe(0)
    await one.page.getByRole('button', { name: 'Déconnecter cet appareil' }).click()
    await one.page.waitForFunction(() => document.querySelectorAll('.devices:not(.key) li').length === 1)
    await two.page.reload()
    await two.page.getByRole('button', { name: 'J’ai un lien' }).waitFor()
    // Two more, then all of them at once. Escape changes nothing.
    const cookie = (await one.page.context().cookies(own.origin)).map((k) => `${k.name}=${k.value}`).join('; '), more: string[] = []
    for (const _ of [1, 2]) more.push((await own.claim(((await (await fetch(`${own.origin}/api/device`, { method: 'POST', headers: { cookie } })).json()) as { url: string }).url.split('#c=')[1]!)).cookie)
    await one.page.reload()
    const all = one.page.getByRole('button', { name: 'Déconnecter tous les autres' })
    await all.click()
    await one.page.getByRole('heading', { name: 'Tes 2 autres appareils' }).waitFor()
    await one.page.keyboard.press('Escape')
    expect(await list.count()).toBe(3)
    await all.click()
    await one.page.getByRole('button', { name: 'Les déconnecter tous' }).click()
    await one.page.waitForFunction(() => document.querySelectorAll('.devices:not(.key) li').length === 1)
    expect(await Promise.all(more.map((c) => fetch(`${own.origin}/api/practice`, { headers: { cookie: c } }).then((r) => r.status)))).toEqual([401, 401])
    for (const width of [320, 390, 768, 1440]) { await one.page.setViewportSize({ width, height: 800 }); expect([width, await fits(one.page)]).toEqual([width, 0]) }
    expect([...one.errors, ...two.errors]).toEqual([])
  } finally { await one.close(); await two.close(); await own.stop() }
}, 40_000)
