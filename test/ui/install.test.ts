import { afterAll, beforeAll, expect, test } from 'bun:test'
import { closeBrowser, phone, shot } from '../phone.ts'
import { startSite } from '../server.ts'
import { standIn } from '../site/stand-in.ts'
import news from '../../site/nouveautes.json'

const world = standIn(250), { cf, pp } = world
let shop: Awaited<ReturnType<typeof startSite>>, closed: typeof shop
beforeAll(async () => {
  [shop, closed] = await Promise.all([
    startSite(world.at, { SALE: 'essai', PAYPAL_ID: 'marchand', PAYPAL_SECRET: 'secret', OAUTH_ID: 'nous', OAUTH_SCOPES: 'x', TRIAL: '1', CONTACT: 'bonjour@exemple.fr' }),
    startSite(world.at, { TRIAL: '1' }),
  ])
}, 60_000)
afterAll(async () => { await closeBrowser(); await Promise.all([shop.stop(), closed.stop()]); await world.stop() })
const wide = { viewport: { width: 1280, height: 860 }, isMobile: false, hasTouch: false }
/** What the other site does once she agreed: it sends her browser back. */
const sentBack = (to: string) => ({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(to)})</script>` })
const fits = (page: Awaited<ReturnType<typeof phone>>['page']) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)

test('before sales open: one name, one box to tick, and the app is there', async () => {
  cf.state.slow = 6
  const { page, errors, context } = await phone()
  await page.goto(closed.origin)
  await page.getByText('Les ventes ouvrent bientôt').waitFor()
  expect(await page.getByRole('button', { name: /Acheter/ }).count()).toBe(0)
  expect(await page.getByRole('link', { name: 'Nous écrire' }).getAttribute('href')).toBe('mailto:contact@rendormi.com')
  expect(await page.getByRole('link', { name: 'Voir la démonstration' }).getAttribute('href')).toBe('https://demo.rendormi.com')
  await shot(page, 'site-ferme')
  await page.getByLabel('Votre nom, comme les parents le liront').fill('Le cabinet de Camille')
  await page.getByRole('button', { name: 'Essayer une heure' }).click()
  await page.getByText('Cochez d’abord la case').waitFor()
  expect(cf.calls).toEqual([])
  await page.getByRole('checkbox').check()
  // What was asked is done: the reproach goes.
  expect(await page.locator('#error').textContent()).toBe('')
  await page.getByRole('button', { name: 'Essayer une heure' }).click()
  await page.locator('#steps .now', { hasText: 'Les dernières vérifications' }).waitFor()
  await shot(page, 'site-en-cours')
  await page.getByRole('heading', { name: 'C’est prêt.' }).waitFor({ timeout: 15_000 })
  expect(await page.getByRole('link', { name: 'Ouvrir mon app' }).getAttribute('href')).toMatch(/^https:\/\/rendormi\.pret-du-jour\.workers\.dev\/#c=/)
  await shot(page, 'site-prete')
  // Closed too early and opened again: she finds her app, not an empty form.
  await page.reload()
  await page.getByRole('link', { name: 'Ouvrir mon app' }).waitFor()
  expect([await fits(page), errors]).toEqual([0, []])
  await context.close()
}, 40_000)

test('the home page: the night is there to try, and every picture is the one of the look', async () => {
  for (const colorScheme of ['light', 'dark'] as const) {
    const { page, errors, context } = await phone({ colorScheme })
    const missing: string[] = [], seen = new Set<string>()
    page.on('response', (r) => { const { pathname } = new URL(r.url()); if (!r.ok()) missing.push(pathname); if (pathname.startsWith('/images/')) seen.add(pathname) })
    await page.goto(closed.origin)
    await page.getByRole('heading', { level: 1, name: 'Soyez là à 3 h du matin. Sans vous lever.' }).waitFor()
    // Nothing of what comes later is fetched before one goes there.
    expect(seen.size).toBe(0)
    await shot(page, `accueil-${colorScheme}`)
    /** The parents' window, once it has finished lighting up or going out. */
    const window = (lit: boolean) => page.waitForFunction((lit) => (getComputedStyle(document.querySelector('.veille')!).fill === 'rgb(255, 214, 102)') === lit, lit)
    await window(false)
    const screen = page.getByRole('group', { name: 'L’écran de nuit d’un parent, à essayer' }), told = page.locator('#bulle')
    await screen.getByRole('button', { name: 'Rendormi' }).click()
    await told.getByText('Appuyez d’abord sur « Réveillé »').waitFor()
    await screen.getByRole('button', { name: 'Réveillé' }).click()
    await screen.getByText('Noté 03:10, réveillé').waitFor()
    await window(true)
    await screen.getByRole('button', { name: 'Rendormi' }).click()
    await screen.getByText('Noté 03:24, rendormi').waitFor()
    await window(false)
    await told.getByRole('link').click()
    await page.waitForFunction(() => Math.abs(document.getElementById('nuit')!.getBoundingClientRect().top) < 5)
    for (const image of await page.locator('#story img:visible').all()) { await image.scrollIntoViewIfNeeded(); expect(await image.evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth))).toBeGreaterThan(700) }
    expect([...seen].every((s) => s.endsWith(colorScheme === 'light' ? '-clair.webp' : '-sombre.webp'))).toBe(true)
    await page.getByText('Combien vais-je payer ensuite ?').click()
    await page.getByText('À nous, rien.').waitFor()
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 }); expect([width, await fits(page)]).toEqual([width, 0])
      // Stars, and none of them on a word.
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      expect([width, ...await page.evaluate(() => {
        const words = [...document.querySelectorAll('header a, .ciel h1, .ciel .lead')].flatMap((e) => { const g = document.createRange(); g.selectNodeContents(e); return [...g.getClientRects()] })
        const stars = [...document.querySelectorAll('.luit')].map((e) => e.getBoundingClientRect())
        return [stars.length > 5, stars.filter((s) => words.some((w) => s.right > w.left && s.left < w.right && s.bottom > w.top && s.top < w.bottom)).length]
      })]).toEqual([width, true, 0])
    }
    expect([missing, errors]).toEqual([[], []])
    await context.close()
  }
}, 40_000)

test('whoever comes back to pay, authorize or update never sees the home page go by', async () => {
  const { page, context } = await phone()
  await context.addInitScript(() => { new MutationObserver((_, o) => { if (document.body) { o.disconnect(); sessionStorage.setItem('seul', String('seul' in document.documentElement.dataset)) } }).observe(document, { childList: true, subtree: true }) })
  for (const [to, alone] of [['/', false], ['/#nuit', false], ['/?paiement=annule', true], ['/?refus=1', true], ['/?maj=https%3A%2F%2Frendormi.camille.workers.dev', true], [`/#${'x'.repeat(32)}`, true]] as const) {
    await page.goto('about:blank'); await page.goto(closed.origin + to)
    expect([to, await page.evaluate(() => sessionStorage.getItem('seul')), await page.locator('#story').isVisible()]).toEqual([to, String(alone), !alone])
  }
  await context.close()
}, 20_000)

test('she tries, buys on PayPal, comes back, and keeps the very same app', async () => {
  const { page, errors, context } = await phone()
  // PayPal's page: she agrees, and is sent back.
  await context.route('https://www.sandbox.paypal.com/**', (r) => r.fulfill(sentBack(pp.approve(new URL(r.request().url()).searchParams.get('token')!))))
  await page.goto(shop.origin)
  await page.getByRole('button', { name: 'Acheter avec PayPal, 149 €' }).waitFor()
  await page.getByText('Paiement d’essai').waitFor()
  await shot(page, 'site-vente')
  await page.getByLabel('Votre nom, comme les parents le liront').fill('Camille')
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Essayer une heure' }).click()
  const app = page.getByRole('link', { name: 'Ouvrir mon app' })
  await app.waitFor({ timeout: 15_000 })
  const address = await app.getAttribute('href')
  await page.getByRole('textbox', { name: 'Votre licence' }).fill('RDM-ABC')
  await page.getByRole('button', { name: 'Garder mon app' }).click()
  await page.getByText('Il faut une licence').waitFor()
  await page.getByRole('button', { name: 'Acheter une licence, 149 €' }).click()
  // Back: the same app, and the licence already filled in.
  await page.waitForFunction(() => /^RDM-([0-9A-Z]{5}-){4}[0-9A-Z]{5}$/.test((document.getElementById('keep-licence') as HTMLInputElement | null)?.value ?? ''))
  await app.waitFor()
  expect(await app.getAttribute('href')).toBe(address)
  expect(page.url()).not.toContain('RDM-')
  await shot(page, 'site-garder')
  await page.getByRole('button', { name: 'Garder mon app' }).click()
  expect(await page.getByRole('link', { name: 'La mettre sur mon compte' }).getAttribute('href')).toContain('claim-preview')
  expect([await fits(page), errors]).toEqual([0, []])
  await context.close()
}, 40_000)

test('she buys first: the licence is shown once more each time, and installing is the next thing to press', async () => {
  const { page, errors, context } = await phone(wide)
  await context.route('https://www.sandbox.paypal.com/**', (r) => r.fulfill(sentBack(pp.approve(new URL(r.request().url()).searchParams.get('token')!))))
  await context.route('https://dash.cloudflare.com/**', (r) => { const { searchParams: q } = new URL(r.request().url()); cf.codes.set('oui', { challenge: q.get('code_challenge')!, token: 'jeton' }); return r.fulfill(sentBack(`${q.get('redirect_uri')}?code=oui&state=${q.get('state')}`)) })
  await page.goto(shop.origin)
  await page.getByLabel('Votre nom, comme les parents le liront').fill('Camille')
  await page.getByRole('button', { name: /Acheter avec PayPal/ }).click()
  await page.getByRole('heading', { name: 'Merci. Voici votre licence' }).waitFor()
  expect(await page.locator('#mine-code').innerText()).toMatch(/^RDM-([0-9A-Z]{5}-){4}[0-9A-Z]{5}$/)
  expect(page.url()).toBe(`${shop.origin}/`)
  await shot(page, 'site-licence')
  // Kept as a file too: it is sent nowhere, and this page shows it on this browser only.
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Enregistrer dans un fichier' }).click()])
  expect(await Bun.file(await file.path()).text()).toContain(await page.locator('#mine-code').innerText())
  await page.reload()
  await page.getByRole('heading', { name: 'Votre licence' }).waitFor()
  expect(await page.getByLabel('Votre nom, comme les parents le liront').inputValue()).toBe('Camille')
  await page.getByRole('button', { name: 'Installer sur mon compte' }).click()
  await page.getByText('Écrivez votre adresse e-mail').waitFor()
  await page.getByLabel(/Votre e-mail/).fill('camille@exemple.fr')
  await page.getByRole('button', { name: 'Installer sur mon compte' }).click()
  await page.getByRole('heading', { name: 'C’est prêt.' }).waitFor({ timeout: 15_000 })
  expect(await page.locator('#keep-box').isVisible()).toBe(false)
  // Her app opened beside it with the link that serves once: no key can be made here any more, and the button leads to her app all the same.
  await page.getByRole('button', { name: 'Créer ma clé' }).waitFor()
  await context.route('https://rendormi.*.workers.dev/**', (r) => r.fulfill({ contentType: 'text/html', body: 'Son app' }))
  const later = page.getByRole('link', { name: 'Plus tard, ouvrir mon app' }), once = (await later.getAttribute('href'))!
  const [app] = await Promise.all([context.waitForEvent('page'), later.click()])
  await app.waitForURL(once)
  await app.close()
  await page.getByText('Elle vous proposera de créer votre clé').waitFor()
  expect([await page.locator('#pass-box').isVisible(), await page.getByRole('link', { name: 'Ouvrir mon app' }).getAttribute('href')]).toEqual([false, new URL(once).origin])
  // Back on the first page: she has her app, so nothing offers to install it. Known by this browser, or by the licence alone.
  for (const forgets of [[], ['rendormi.adresse', 'rendormi.nom']]) {
    await page.evaluate((keys) => { for (const k of keys) localStorage.removeItem(k) }, forgets)
    await page.goto('about:blank'); await page.goto(shop.origin)
    await page.getByRole('heading', { name: 'Votre app est déjà installée.' }).waitFor()
    await page.getByText('«\u00a0Camille\u00a0» est sur votre compte').waitFor()
    expect(await page.getByRole('link', { name: 'Ouvrir mon app' }).getAttribute('href')).toMatch(/^https:\/\/rendormi\.[a-z0-9-]+\.workers\.dev$/)
    expect([await page.locator('#form').isVisible(), await page.locator('#mine-code').isVisible(), await page.locator('#chez-maj').isVisible(), await page.getByRole('link', { name: 'Mon app', exact: true }).count()]).toEqual([false, false, false, 1])
  }
  await page.getByText('Ma licence').click()
  await page.locator('#chez-licence code').filter({ hasText: /^RDM-/ }).waitFor()
  await page.locator('#ask').scrollIntoViewIfNeeded()
  await shot(page, 'site-installee')
  await page.getByText('Installer une autre app').click()
  await page.getByRole('button', { name: 'J’ai une autre licence' }).click()
  expect([await page.getByRole('textbox', { name: 'Votre licence' }).inputValue(), await page.locator('#mine').isVisible(), await page.locator('#chez').isVisible()]).toEqual(['', false, false])
  // Later, from her app: nothing to type.
  await page.goto(`${shop.origin}/?maj=https%3A%2F%2Frendormi.camille.workers.dev&de=${news.at(-1)!.version}`)
  await page.getByRole('heading', { name: 'Du nouveau, rien à perdre.' }).waitFor()
  // What she gets, since the version she has: the newest in full, the others one press away. Hers is not news.
  const told = page.getByRole('region', { name: 'Ce qui change' })
  expect((await told.getByRole('heading').innerText()).replaceAll('\u00a0', ' ')).toBe(news[0]!.title)
  const before = page.locator('#avant')
  expect([await told.getByRole('listitem').count(), await before.locator('summary').count()]).toEqual([news[0]!.points.length, news.length - 2])
  await before.getByText('L’app dit').click()
  await before.getByText('Le choix se fait en ajoutant la famille').waitFor()
  await shot(page, 'site-nouveautes')
  expect([await page.locator('#practice-field').isVisible(), await page.locator('#mine').isVisible(), await page.locator('#trial').isVisible()]).toEqual([false, false, false])
  await shot(page, 'site-mise-a-jour')
  await page.getByRole('button', { name: 'Mettre à jour' }).click()
  await page.getByRole('heading', { name: 'À jour.' }).waitFor({ timeout: 15_000 })
  // She has her key since the first day: no other is asked for, and the button opens her app, pressed once or twice.
  await page.getByText('Si vous avez une clé, elle marche toujours').waitFor()
  expect([await page.getByRole('button', { name: /Créer ma clé/ }).count(), await page.locator('#open-note').isVisible()]).toEqual([0, false])
  await shot(page, 'site-a-jour')
  const open = page.getByRole('link', { name: 'Ouvrir mon app' }), link = (await open.getAttribute('href'))!
  expect(link).toMatch(/^https:\/\/rendormi\.[a-z0-9-]+\.workers\.dev\/#c=[\w-]{43}$/)
  const [fresh] = await Promise.all([context.waitForEvent('page'), open.click()])
  await fresh.waitForURL(link)
  await fresh.close()
  await page.waitForFunction((to) => document.querySelector<HTMLAnchorElement>('#open')!.getAttribute('href') === to, new URL(link).origin)
  // Everything is lost, her key too: the same way round gives her a link, and asks for another key.
  await page.goto(`${shop.origin}/connexion`)
  await page.getByText('J’ai tout perdu').click()
  await page.getByRole('button', { name: 'Passer par Cloudflare' }).click()
  await page.getByRole('button', { name: 'Créer ma clé et ouvrir' }).waitFor({ timeout: 15_000 })
  // The next update is like any other. An app from before the list does not say its version: only the newest is told.
  await page.goto(`${shop.origin}/?maj=https%3A%2F%2Frendormi.camille.workers.dev`)
  await told.getByRole('heading').waitFor()
  expect(await before.isVisible()).toBe(false)
  await page.getByRole('button', { name: 'Mettre à jour' }).click()
  await page.getByText('Si vous avez une clé, elle marche toujours').waitFor({ timeout: 15_000 })
  expect(await page.getByRole('button', { name: /Créer ma clé/ }).count()).toBe(0)
  expect(errors).toEqual([])
  await context.close()
}, 80_000)

test('what goes wrong is told in plain words, and leads somewhere', async () => {
  const { page, errors, context } = await phone(wide)
  await page.goto(`${shop.origin}/?refus=1`)
  await page.getByText('Rien n’a été installé').waitFor()
  await page.getByRole('button', { name: 'Réessayer' }).click()
  await page.goto(`${shop.origin}/?paiement=annule`)
  await page.getByText('Rien n’a été pris').waitFor()
  await page.goto(`${shop.origin}/?paiement=inconnu&achat=COMMANDE0AAAAA`)
  expect(await page.getByRole('link', { name: 'Vérifier à nouveau' }).getAttribute('href')).toBe('/achat/retour?token=COMMANDE0AAAAA')
  pp.state.down = true
  await page.getByRole('button', { name: /Acheter avec PayPal/ }).click()
  await page.getByText('PayPal ne répond pas. Rien n’a été payé').waitFor()
  pp.state.down = false
  await page.getByRole('button', { name: 'J’ai déjà une licence' }).click()
  await page.getByLabel('Votre nom, comme les parents le liront').fill('Camille')
  await page.getByRole('textbox', { name: 'Votre licence' }).fill('n’importe quoi')
  await page.getByRole('button', { name: 'Installer sur mon compte' }).click()
  await page.getByText('Cette licence n’existe pas').waitFor()
  await shot(page, 'site-licence-fausse')
  cf.state.errors = [{ on: '/provisioning/previews', status: 429, code: 1013 }]
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Essayer une heure' }).click()
  await page.getByText('limite le nombre d’essais').waitFor()
  await page.goto(`${shop.origin}/confidentialite`)
  await shot(page, 'site-confidentialite')
  await page.goto(`${shop.origin}/mentions`)
  await page.getByText('Les ventes ne sont pas encore ouvertes').waitFor()
  expect(errors).toEqual([])
  await context.close()
}, 40_000)

test('light or dark: the device decides, then the button, on every page and after a reload', async () => {
  for (const [colorScheme, first, second] of [['light', 'clair', 'sombre'], ['dark', 'sombre', 'clair']] as const) {
    const { page, errors, context } = await phone({ colorScheme })
    // What each page looked like the first time anything could be drawn: never the wrong one.
    await context.addInitScript(() => { new MutationObserver((_, o) => { if (document.body) { o.disconnect(); sessionStorage.setItem('vu', `${sessionStorage.getItem('vu') ?? ''}${document.documentElement.dataset.theme} `) } }).observe(document, { childList: true, subtree: true }) })
    const look = () => page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.documentElement).colorScheme, getComputedStyle(document.documentElement).backgroundColor])
    const LOOKS = { clair: ['clair', 'light', 'rgb(255, 245, 230)'], sombre: ['sombre', 'dark', 'rgb(12, 14, 27)'] }
    await page.goto(closed.origin)
    await page.getByText('Les ventes ouvrent bientôt').waitFor()
    expect(await look()).toEqual(LOOKS[first])
    await shot(page, `site-${first}`)
    // The device changes its mind while the page is open: the page follows.
    const becomes = (x: string) => page.waitForFunction((x) => document.documentElement.dataset.theme === x, x)
    await page.emulateMedia({ colorScheme: first === 'clair' ? 'dark' : 'light' })
    await becomes(second)
    await page.emulateMedia({ colorScheme })
    await becomes(first)
    expect(await look()).toEqual(LOOKS[first])
    const demo = page.getByRole('link', { name: 'Voir la démonstration' })
    expect(await demo.getAttribute('href')).toBe('https://demo.rendormi.com')

    await page.getByRole('button', { name: `Passer en ${second}` }).click()
    expect(await look()).toEqual(LOOKS[second])
    expect(await demo.getAttribute('href')).toBe(`https://demo.rendormi.com/#${second}`)
    await page.reload()
    expect(await look()).toEqual(LOOKS[second])
    await page.getByRole('link', { name: 'Mentions' }).click()
    await page.getByRole('heading', { name: 'Mentions' }).waitFor()
    expect(await look()).toEqual(LOOKS[second])
    expect(await page.evaluate(() => sessionStorage.getItem('vu'))).toBe(`${first} ${second} ${second} `)
    await shot(page, `mentions-${second}`)
    // Back to what the device shows: nothing is kept, and the device decides again. Also on the page one returns to.
    await page.getByRole('button', { name: `Passer en ${first}` }).click()
    expect(await page.evaluate(() => localStorage.length)).toBe(0)
    await page.goBack()
    await page.getByText('Les ventes ouvrent bientôt').waitFor()
    expect(await look()).toEqual(LOOKS[first])
    // Coming from the demo with a choice made there.
    await page.goto(`${closed.origin}/confidentialite#${second}`)
    expect(await look()).toEqual(LOOKS[second])
    expect(page.url()).toBe(`${closed.origin}/confidentialite`)
    expect([await fits(page), errors]).toEqual([0, []])
    await context.close()
  }
}, 40_000)
