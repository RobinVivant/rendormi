import { afterAll, expect, test } from 'bun:test'
import type { Page } from 'playwright'
import { byDay, closeBrowser, drag, phone } from '../phone.ts'

/** Serves the built app as version `now`, and can mix versions like a release still spreading. */
const build = (await Bun.file('build/app/index.html').text()).match(/name="build" content="(\w+)"/)![1]!
/** Where this family lives. */
const AT = '/f/abcdefghijklmnop/'
let pageIs = 'un', workerIs = 'un', down = false, signedIn = false
const server = Bun.serve({
  port: 0,
  async fetch(r) {
    const pathname = new URL(r.url).pathname.replace(AT, '/')
    if (down) return new Response('', { status: 503 })
    // As the server answered before documents and versions of plans: a new app can meet it for a moment.
    if (signedIn && pathname === '/api/state') return Response.json({ me: { person: 'Papa', role: 'parent' }, v: '1', entries: [], days: [], plans: [{ id: 'p', from: '2026-12-29', text: 'Deux siestes', author: 'Coach' }] })
    if (pathname.startsWith('/api/')) return Response.json({ error: 'session' }, { status: 401 })
    const file = Bun.file(`build/app${pathname === '/' ? '/index.html' : pathname}`)
    if (!(await file.exists())) return new Response('', { status: 404 })
    if (pathname !== '/' && pathname !== '/sw.js') return new Response(file)
    return new Response((await file.text()).replaceAll(build, pathname === '/' ? pageIs : workerIs), { headers: { 'content-type': file.type, 'cache-control': 'no-cache' } })
  },
})
afterAll(async () => { await closeBrowser(); server.stop(true) })

const shown = (page: Page) => page.locator('meta[name=build]').getAttribute('content')
const back = (page: Page) => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')) })
const caches = (page: Page) => page.evaluate(async () => (await globalThis.caches.keys()).sort())
async function until(what: () => Promise<boolean>) {
  for (let i = 0; i < 60; i++) { if (await what().catch(() => false)) return; await Bun.sleep(100) }
  throw new Error('never happened')
}

test('the app opens from the phone, and a new version arrives when it comes back on screen', async () => {
  const { context, page, errors } = await phone()
  await page.goto(server.url.origin + AT)
  await page.getByRole('button', { name: 'Ouvrir' }).waitFor()
  // The cache exists before it is filled. In charge means everything is on the phone.
  await until(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
  expect(await caches(page)).toEqual(['rendormi-un'])

  // The server is out of reach: the app opens all the same.
  down = true
  await page.reload()
  await page.getByText('Pas de réseau.').waitFor()
  down = false

  // A release still spreading: the new worker meets the old page and must not keep it.
  workerIs = 'deux'
  await back(page)
  await Bun.sleep(800)
  await page.reload()
  await page.getByRole('button', { name: 'Ouvrir' }).waitFor()
  expect(await shown(page)).toBe('un')

  // Once it is complete, it installs behind the screen, and shows at the next return.
  pageIs = 'deux'
  await back(page)
  await until(async () => (await caches(page)).join() === 'rendormi-deux')
  expect(await shown(page)).toBe('un')
  await Bun.sleep(200)
  await back(page)
  await until(async () => (await shown(page)) === 'deux')
  await page.getByRole('button', { name: 'Ouvrir' }).waitFor()
  expect(errors).toEqual([])
  await context.close()
}, 40_000)

test('pulling down also brings a new version of the app', async () => {
  pageIs = workerIs = 'quatre'
  signedIn = true
  const { context, page, errors } = await phone()
  await byDay(page)
  await page.goto(server.url.origin + AT)
  await page.locator('.t-consigne').getByText('Deux siestes').waitFor()
  await until(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
  await drag(page, '.board', 180)
  await page.locator('.pull').getByText('À jour').waitFor()
  await page.locator('.pull.is-idle').waitFor({ state: 'attached' })
  expect(await shown(page)).toBe('quatre')
  pageIs = workerIs = 'cinq'
  await drag(page, '.board', 180)
  await until(async () => await shown(page) === 'cinq')
  await page.getByRole('button', { name: 'Ouvrir Le fil' }).waitFor()
  signedIn = false
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

/** A phone left on the table: its clock moves forward, nobody touches it. */
async function leftOpen(version: string, time?: string) {
  pageIs = workerIs = version
  signedIn = true
  const p = await phone()
  await p.page.clock.install(time ? { time: new Date(time) } : undefined)
  await p.page.goto(server.url.origin + AT)
  await p.page.locator('.t-consigne, .night').first().waitFor()
  await until(() => p.page.evaluate(() => navigator.serviceWorker.controller !== null))
  return p
}
/** The minute passes, and the new version is on the phone. */
async function release(page: Page, version: string) {
  pageIs = workerIs = version
  await page.clock.fastForward(60_000)
  await until(async () => (await caches(page)).join() === `rendormi-${version}`)
}

test('an app left open updates by itself, and never goes back', async () => {
  const { context, page, errors } = await leftOpen('six', '2026-12-30T10:00:00+01:00')
  await page.setViewportSize({ width: 390, height: 480 })
  // Scrolling counts as a touch, so it is over before the clock moves.
  await page.evaluate(() => new Promise((done) => { addEventListener('scroll', done, { once: true }); scrollTo(0, 200) }))
  await release(page, 'sept')
  await until(async () => await shown(page) === 'sept')
  await until(() => page.evaluate(() => scrollY === 200))
  await page.locator('.t-consigne').getByText('Deux siestes').waitFor()

  // A server that is late hands out the previous version again.
  await release(page, 'six')
  await page.clock.fastForward(30_000)
  await Bun.sleep(800)
  expect(await shown(page)).toBe('sept')
  await release(page, 'huit')
  await until(async () => await shown(page) === 'huit')
  signedIn = false
  expect(errors).toEqual([])
  await context.close()
}, 40_000)

test('a new version waits for whoever is using the app', async () => {
  const { context, page, errors } = await leftOpen('neuf', '2026-12-30T10:00:00+01:00')
  // Words being typed, for as long as it takes.
  await page.locator('.adds').getByRole('button', { name: 'Remarque' }).click()
  const words = page.locator('.sheet textarea')
  await words.fill('Nez bouché depuis ce matin')
  await release(page, 'dix')
  await page.clock.fastForward(120_000)
  await Bun.sleep(800)
  await back(page)
  await Bun.sleep(300)
  expect(await words.inputValue()).toBe('Nez bouché depuis ce matin')
  expect(await shown(page)).toBe('neuf')
  await page.locator('.sheet').getByRole('button', { name: 'Fermer' }).click()
  await page.locator('.sheet').waitFor({ state: 'detached' })
  // Not right under the finger that just closed it either.
  await page.clock.fastForward(5_000)
  await Bun.sleep(300)
  expect(await shown(page)).toBe('neuf')

  // A page left open no longer keeps an old version for ever: it opens again where it was.
  await page.getByRole('button', { name: 'Ouvrir Le fil' }).click()
  await page.getByRole('dialog', { name: 'Le fil' }).waitFor()
  await page.clock.fastForward(60_000)
  await Bun.sleep(300)
  expect(await shown(page)).toBe('neuf')
  await back(page)
  await until(async () => await shown(page) === 'dix')
  await page.getByRole('dialog', { name: 'Le fil' }).waitFor()
  await page.getByRole('button', { name: 'Fermer' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  signedIn = false
  expect(errors).toEqual([])
  await context.close()
}, 40_000)

test('at night, a new version opens on the screen that was chosen', async () => {
  const { context, page, errors } = await leftOpen('onze', '2026-12-30T23:00:00+01:00')
  await page.locator('.night').waitFor()
  await release(page, 'douze')
  await until(async () => await shown(page) === 'douze')
  await page.getByRole('button', { name: 'Voir la journée' }).click()
  await page.locator('.t-fil').waitFor()
  await release(page, 'treize')
  await until(async () => await shown(page) === 'treize')
  await page.locator('.t-fil').waitFor()
  expect(await page.locator('.night').count()).toBe(0)
  // Opening the app again, or picking the phone up, brings the night screen back.
  await page.clock.fastForward(6_000)
  await page.reload()
  await page.locator('.night').waitFor()
  await page.getByRole('button', { name: 'Voir la journée' }).click()
  await page.locator('.t-fil').waitFor()
  await back(page)
  await page.locator('.night').waitFor()
  signedIn = false
  expect(errors).toEqual([])
  await context.close()
}, 40_000)
