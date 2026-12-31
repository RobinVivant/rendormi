import { afterAll, expect, test } from 'bun:test'
import { installer } from '../../src/installer/server.ts'
import { readRelease } from '../../src/installer/release.ts'
import { fakeCloudflare } from '../installer/fake.ts'
import { closeBrowser, phone, shot } from '../phone.ts'

/** The real page and the real files of the app, with a stand-in for Cloudflare that takes its time. */
const release = await readRelease('build')
const served: ReturnType<typeof Bun.serve>[] = []
async function open(own: boolean) {
  const cf = fakeCloudflare()
  cf.open('mine', 'jeton')
  let answer: (r: Request) => Promise<Response> = async () => new Response(null, { status: 503 })
  const server = Bun.serve({ port: 0, fetch: (r) => answer(r) })
  served.push(server)
  const origin = `http://localhost:${server.port}`
  answer = installer({ release: { ...release, server: new TextEncoder().encode(`VERSION=${release.version} `) as Uint8Array<ArrayBuffer> }, origin, patience: { first: 5000, next: 1000, every: 100, steady: 300 },
    net: async (url, init) => { await Bun.sleep(url.includes('/scripts') ? 250 : 20); return cf.net(url, init) }, client: own ? { id: 'nous', scopes: ['x'] } : undefined })
  return { cf, origin }
}
afterAll(async () => { await closeBrowser(); for (const s of served) await s.stop(true) })

test('a trial: one name, one box to tick, and the app is there', async () => {
  const { cf, origin } = await open(false)
  cf.state.slow = 80
  const { page, errors, context } = await phone()
  await page.goto(origin)
  await page.getByText('Pas encore ouvert').waitFor()
  expect(await page.getByRole('button', { name: 'Installer sur mon compte' }).isDisabled()).toBe(true)
  await shot(page, 'installe-accueil')
  await page.getByLabel('Votre nom, comme les parents le liront').fill('Le cabinet de Camille')
  await page.getByRole('button', { name: 'Essayer une heure' }).click()
  await page.getByText('Cochez d’abord la case').waitFor()
  expect(cf.calls).toEqual([])
  await page.getByRole('checkbox').check()
  // What was asked is done: the reproach goes.
  expect(await page.locator('#error').textContent()).toBe('')
  await shot(page, 'installe-coche')
  await page.getByRole('button', { name: 'Essayer une heure' }).click()
  await page.locator('#steps .now', { hasText: 'Les dernières vérifications' }).waitFor()
  await shot(page, 'installe-en-cours')
  await page.getByRole('heading', { name: 'C’est prêt.' }).waitFor()
  expect(await page.getByRole('link', { name: 'Ouvrir mon app' }).getAttribute('href')).toMatch(/^https:\/\/rendormi\.pret-du-jour\.workers\.dev\/#c=/)
  expect(await page.getByRole('link', { name: 'Garder mon app' }).getAttribute('href')).toContain('claim-preview')
  await shot(page, 'installe-prete')
  // Closed too early and opened again: she finds her app, not an empty form.
  await page.reload()
  await page.getByRole('link', { name: 'Ouvrir mon app' }).waitFor()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('an update asks nothing, and a failure is told in plain words', async () => {
  const { cf, origin } = await open(true)
  const { page, errors, context } = await phone({ viewport: { width: 1280, height: 860 }, isMobile: false, hasTouch: false })
  await page.goto(`${origin}/?maj=https%3A%2F%2Frendormi.camille.workers.dev`)
  await page.getByRole('heading', { name: 'Une nouvelle version' }).waitFor()
  expect(await page.locator('#practice-field').isVisible()).toBe(false)
  await shot(page, 'installe-mise-a-jour')
  await page.goto(origin)
  await page.getByRole('button', { name: 'Installer sur mon compte' }).waitFor()
  await shot(page, 'installe-ordinateur')
  await page.goto(`${origin}/?refus=1`)
  await page.getByText('Rien n’a été installé').waitFor()
  await page.getByRole('button', { name: 'Réessayer' }).click()
  cf.state.errors = [{ on: '/provisioning/previews', status: 429, code: 1013 }]
  await page.getByLabel('Votre nom, comme les parents le liront').fill('Camille')
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Essayer une heure' }).click()
  await page.getByText('limite le nombre d’essais').waitFor()
  await shot(page, 'installe-arret')
  expect(errors).toEqual([])
  await context.close()
}, 30_000)
