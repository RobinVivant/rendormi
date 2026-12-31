import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright'
import { version } from '../../package.json'
import { startBox, startSite } from '../server.ts'
import { standIn } from '../site/stand-in.ts'
import { shot } from '../phone.ts'

/** Her access, from one end to the other, with a finger the browser pretends to read. Chrome only: Safari's engine has no such finger to lend. */
const world = standIn(), { cf, pp } = world
let site: Awaited<ReturnType<typeof startSite>>, box: Awaited<ReturnType<typeof startBox>>, chrome: Browser
beforeAll(async () => {
  [site, chrome] = await Promise.all([startSite(world.at, { SALE: 'essai', PAYPAL_ID: 'marchand', PAYPAL_SECRET: 'secret', OAUTH_ID: 'nous', OAUTH_SCOPES: 'x', BOOK: 'cahier' }), chromium.launch({ channel: 'chrome' })])
  box = await startBox({ INSTALLER: site.origin })
}, 60_000)
afterAll(async () => { await chrome.close(); await Promise.all([box.stop(), site.stop()]); await world.stop() })

/** A device and its finger. What the finger opens can be carried to another device, as Apple and Google do. */
async function device(opts: BrowserContextOptions = {}) {
  const context = await chrome.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-FR', timezoneId: 'Europe/Paris', ...opts }), page = await context.newPage(), errors: string[] = []
  context.setDefaultTimeout(6_000)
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

test('she makes her access from her app, and rendormi.com opens it on another device', async () => {
  const one = await device()
  await one.page.goto(`${box.origin}/#c=${box.code}`)
  await one.page.getByRole('status').getByRole('button', { name: 'Créer mon accès' }).click()
  await one.page.getByRole('heading', { name: 'Créer votre accès.' }).waitFor()
  // The link that brings her back is not left in the address.
  expect(one.page.url()).not.toContain('#')
  // The wrong finger: nothing is made, nothing is lost.
  await one.known(false)
  await one.page.getByRole('button', { name: 'Créer mon accès' }).click()
  await one.page.getByText('Rien n’a été créé').waitFor()
  await shot(one.page, 'acces-creer')
  await one.known(true)
  await one.page.getByRole('button', { name: 'Créer mon accès' }).click()
  await one.page.getByRole('heading', { name: 'Le cabinet' }).waitFor()
  expect(one.page.url()).toBe(`${box.origin}/`)
  expect(await one.page.getByRole('status').count()).toBe(0)

  // Another computer, that never saw her app. It has her access, as two devices of the same account do.
  const two = await device()
  await two.page.goto(site.origin)
  await two.page.getByRole('link', { name: 'Se connecter' }).click()
  await two.page.getByRole('button', { name: 'Se connecter' }).click()
  await two.page.getByText('Aucun accès n’a répondu ici').waitFor()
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

  // A lost phone: the others are closed, and the access with them. The page says so, and she makes another.
  await two.page.getByText('Mon app', { exact: true }).click()
  await two.page.getByRole('button', { name: 'Déconnecter les autres' }).click()
  await two.page.getByRole('status').getByRole('button', { name: 'Créer mon accès' }).waitFor()
  await one.page.reload()
  await one.page.getByRole('link', { name: 'Se connecter' }).click()
  await one.page.getByRole('button', { name: 'Se connecter' }).click()
  await one.page.getByText('Cet accès n’ouvre plus ce cabinet').waitFor()
  await one.page.getByRole('button', { name: 'J’ai un lien d’ouverture' }).waitFor()
  expect([...one.errors, ...two.errors]).toEqual([])
  await one.close(); await two.close()
}, 60_000)

test('the page that makes an access only ever leads to one of our apps', async () => {
  const { page, close } = await device()
  for (const app of ['https://ailleurs.example', 'https://rendormi.x.workers.dev.ailleurs.example', 'javascript:alert(1)']) {
    await page.goto(`${site.origin}/connexion?app=${encodeURIComponent(app)}#c=${'x'.repeat(43)}`)
    await page.getByRole('heading', { name: 'Retrouver votre app.' }).waitFor()
    expect(await page.getByRole('button', { name: 'Créer mon accès' }).isVisible()).toBe(false)
  }
  await close()
}, 20_000)

test('the desk: a link opens it once, then a finger. Practices and sales are there, and what we do with them', async () => {
  // Two licences given, one of them installed, and one sold.
  const { licence } = await book({ note: 'Pilote' }) as { licence: string }
  await book({ note: '<img src=x onerror=alert(1)>' })
  const her = await device({ viewport: { width: 390, height: 844 } })
  const back = (to: string) => ({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(to)})</script>` })
  await her.page.route('https://dash.cloudflare.com/**', (r) => { const { searchParams: q } = new URL(r.request().url()); cf.codes.set('oui', { challenge: q.get('code_challenge')!, token: 'jeton' }); return r.fulfill(back(`${q.get('redirect_uri')}?code=oui&state=${q.get('state')}`)) })
  await her.page.route('https://www.sandbox.paypal.com/**', (r) => r.fulfill(back(pp.approve(new URL(r.request().url()).searchParams.get('token')!))))
  await her.page.goto(site.origin)
  expect(await fits(her.page)).toBe(0)
  await her.page.getByRole('button', { name: 'J’ai déjà une licence' }).click()
  await her.page.getByRole('textbox', { name: 'Votre licence' }).fill(licence)
  await her.page.getByLabel('Votre nom, comme les parents le liront').fill('Le cabinet de Camille')
  await her.page.getByLabel(/Votre e-mail/).fill('camille@exemple.fr')
  await her.page.getByRole('button', { name: 'Installer sur mon compte' }).click()
  await her.page.getByRole('button', { name: 'Créer mon accès et ouvrir' }).waitFor({ timeout: 15_000 })
  await shot(her.page, 'acces-installee')
  // Her app gets the link and the public half of her access, both at once.
  let led = ''
  await her.page.route('https://rendormi.*.workers.dev/**', (r) => r.fulfill({ contentType: 'text/html', body: 'son app' }))
  await her.page.getByRole('button', { name: 'Créer mon accès et ouvrir' }).click()
  await her.page.getByText('son app').waitFor()
  led = her.page.url()
  expect(led).toMatch(/^https:\/\/rendormi\.[\w-]+\.workers\.dev\/#c=[\w-]{43}&p=[\w-]+\.-7\.[\w-]+$/)
  await her.close()
  const buyer = await device()
  await buyer.page.route('https://www.sandbox.paypal.com/**', (r) => r.fulfill(back(pp.approve(new URL(r.request().url()).searchParams.get('token')!))))
  await buyer.page.goto(site.origin)
  await buyer.page.getByRole('button', { name: 'Acheter avec PayPal' }).click()
  await buyer.page.getByText('Merci. Voici votre licence').waitFor()
  await buyer.close()

  const me = await device()
  await me.page.goto(`${site.origin}/admin`)
  await me.page.getByRole('button', { name: 'Se connecter' }).waitFor()
  expect(await me.page.locator('#fiches li').count()).toBe(0)
  const { code } = await book({ door: true }) as { code: string }
  await me.page.goto('about:blank'); await me.page.goto(`${site.origin}/admin#c=${code}`)
  await me.page.getByRole('button', { name: 'Créer mon accès' }).click()
  await me.page.getByText('Le cabinet de Camille').click()
  expect(me.page.url()).toBe(`${site.origin}/admin`)
  await me.page.getByRole('link', { name: 'camille@exemple.fr' }).waitFor()
  await me.page.getByText(`${version}, à jour`).waitFor()
  // Typed by someone else, shown as words.
  await me.page.getByText('<img src=x onerror=alert(1)>').first().waitFor()
  expect(await me.page.locator('.chiffres dd').allInnerTexts()).toEqual(['1', 'toutes à jour', '1', '2', expect.stringMatching(/^144,86\s€$/), expect.stringMatching(/^sur 149,00\s€, frais PayPal ôtés$/)])
  const row = me.page.locator('#paiements tbody tr')
  expect(await row.locator('td').allInnerTexts()).toEqual([expect.any(String), expect.stringMatching(/^RDM-/), 'acheteuse@exemple.fr', 'Payé', expect.stringMatching(/^149,00/), expect.stringMatching(/^144,86/)])
  await shot(me.page, 'admin')
  // One given from here, one lost, one paid back.
  await me.page.getByLabel('Pour qui').fill('Une école')
  await me.page.getByRole('button', { name: 'Créer la licence' }).click()
  expect(await me.page.getByRole('dialog').locator('code').innerText()).toMatch(/^RDM-/)
  await me.page.getByRole('button', { name: 'Fermer' }).click()
  await me.page.getByText('Une école', { exact: true }).waitFor()
  pp.refund()
  await me.page.getByRole('button', { name: 'Vérifier les remboursements' }).click()
  await row.getByText('Remboursé le').waitFor()
  await me.page.locator('.puce', { hasText: 'Remboursée' }).waitFor()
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
  const other = await device()
  await other.page.goto(`${site.origin}/admin#c=${code}`)
  await other.page.getByRole('button', { name: 'Créer mon accès' }).click()
  await other.page.getByText('Cet accès n’ouvre pas cette page').waitFor()
  await other.close(); await me.close()
}, 90_000)
