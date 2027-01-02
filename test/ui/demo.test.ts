import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { chromium, devices, webkit, type Browser, type BrowserContextOptions } from 'playwright'
import { PATIENCE, shot } from '../phone.ts'
import { serve } from '../server.ts'

/** The demo as a visitor meets it: files only, so whatever answers is in their own browser. */
let files: Awaited<ReturnType<typeof serve>>, safari: Browser, chrome: Browser
beforeAll(async () => { [files, safari, chrome] = await Promise.all([serve('demo/wrangler.jsonc', '/'), webkit.launch(), chromium.launch({ channel: 'chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })]) }, 60_000)
afterAll(async () => { await Promise.all([safari.close(), chrome.close(), files.stop()]) }, 30_000)
const { defaultBrowserType: _, ...iphone } = devices['iPhone 14']!

async function visit(browser: Browser, options: BrowserContextOptions, hour = 11) {
  const context = await browser.newContext({ ...options, locale: 'fr-FR', timezoneId: 'Europe/Paris', reducedMotion: 'reduce' }), page = await context.newPage()
  page.setDefaultTimeout(Math.max(8_000, PATIENCE))
  const errors: string[] = [], asked = new Set<string>()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('stylesheet')) errors.push(m.text()) })
  page.on('dialog', (d) => void d.accept())
  context.on('request', (r) => asked.add(`${r.method()} ${new URL(r.url()).pathname.replace(/^\/f\/[\w-]{16}\//, '/f/…/')}`))
  // By day unless said otherwise, so that both sides open on the day. The tests count in UTC, an hour or two behind the page.
  const time = new Date(); time.setHours(hour, 0, 0, 0)
  await page.clock.install({ time })
  await page.goto(files.origin)
  await page.locator('body[data-state=ready]').waitFor()
  return { page, errors, asked, coach: page.frameLocator('iframe[name=cabinet]'), papa: page.frameLocator('iframe[name=parent]'), close: () => context.close() }
}

test('two screens side by side: what the parent notes is on hers, and nothing leaves the browser', async () => {
  const { page, errors, asked, coach, papa, close } = await visit(chrome, { viewport: { width: 1440, height: 900 } })
  await papa.getByRole('button', { name: /s’endort/ }).first().waitFor()
  await coach.getByText('Posé éveillé au coucher').first().waitFor()
  // Nothing of the app is written twice: the demo carries its very files, but for the style sheet that follows its button.
  const app = [...new Bun.Glob('a/*').scanSync('build/app')].filter((f) => !f.endsWith('.css'))
  expect(app.length).toBeGreaterThan(0)
  for (const f of app) expect([f, Buffer.from(await (await fetch(`${files.origin}/${f}`)).arrayBuffer()).equals(readFileSync(`build/app/${f}`))]).toEqual([f, true])
  await shot(page, 'demo-large')
  await papa.locator('.adds').getByRole('button', { name: 'Remarque' }).click()
  const form = papa.getByRole('dialog', { name: 'Remarque' })
  await form.getByLabel('Remarque', { exact: true }).fill('Il a ri aux éclats.')
  await form.getByRole('button', { name: 'Enregistrer' }).click()
  await coach.getByText('Il a ri aux éclats.').first().waitFor({ timeout: 2_000 })
  // And back: her words reach the parent.
  await coach.getByRole('button', { name: 'Ajouter une consigne' }).click()
  const plan = coach.getByRole('dialog', { name: 'Nouvelle consigne' })
  await plan.locator('textarea').fill('Chanson, puis lumière éteinte')
  await plan.getByRole('button', { name: 'Envoyer la consigne' }).click()
  await papa.getByText('Chanson, puis lumière éteinte').first().waitFor({ timeout: 2_000 })
  await shot(page, 'demo-echange')
  // Nothing leaves it, so it does not offer to write to us either.
  await papa.getByRole('button', { name: 'Réglages' }).click()
  await papa.getByRole('heading', { name: 'Cet appareil' }).waitFor()
  expect(await papa.getByText(/problème/i).count()).toBe(0)
  // The journal still becomes a file, made in the page like the rest.
  const [file] = await Promise.all([page.waitForEvent('download'), papa.getByRole('button', { name: 'Exporter' }).click()])
  expect(file.suggestedFilename()).toMatch(/, journal du .*\.xlsx$/)
  await papa.getByRole('button', { name: 'Fermer' }).click()
  // Only files were asked for, and never the address of a server.
  expect([...asked].filter((a) => !a.startsWith('GET ') || a.includes('/api/'))).toEqual([])
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, ''])
  expect(errors).toEqual([])
  await close()
}, 40_000)

test('on a laptop, her side is a whole computer drawn smaller, not a narrow one', async () => {
  const { page, coach, errors, close } = await visit(chrome, { viewport: { width: 1280, height: 800 } })
  await coach.locator('.board.for-coach').waitFor()
  const seen = await page.locator('iframe[name=cabinet]').evaluate((f: HTMLIFrameElement) => ({ inside: f.contentWindow!.innerWidth, drawn: f.getBoundingClientRect().width }))
  // The border of the frame takes two pixels of the 1040.
  expect(seen.inside).toBe(1038)
  expect(seen.drawn).toBeLessThan(1040)
  // Nothing of it lies under the phone or out of the page.
  const [her, his] = await page.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => { const { left, right, bottom } = f.getBoundingClientRect(); return { left, right, bottom } }))
  expect(her!.right).toBeLessThan(his!.left)
  expect(her!.bottom).toBeLessThanOrEqual(800)
  await shot(page, 'demo-portable')
  expect(errors).toEqual([])
  await close()
}, 20_000)

test('on a Mac, in Safari too, the journal becomes a file and comes back', async () => {
  const { page, coach, errors, close } = await visit(safari, { viewport: { width: 1280, height: 800 } })
  await coach.getByRole('button', { name: 'Réglages' }).click()
  const [file] = await Promise.all([page.waitForEvent('download'), coach.getByRole('button', { name: 'Exporter' }).click()])
  await coach.getByLabel('Fichier à importer').setInputFiles({ name: 'journal.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: readFileSync(await file.path()) })
  await coach.getByText('le journal dit déjà la même chose').waitFor()
  expect(errors).toEqual([])
  await close()
}, 40_000)

test('on a tall window, a phone and a computer keep their real size', async () => {
  const { page, errors, close } = await visit(chrome, { viewport: { width: 2560, height: 1300 } })
  const sizes = () => page.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => { const { width, height, top, bottom } = f.getBoundingClientRect(); return { width, height, top, bottom } }))
  const beside = await sizes()
  expect(beside).toMatchObject([{ width: 1408, height: 860 }, { width: 406, height: 860 }])
  expect(beside[0]!.top).toBe(beside[1]!.top)
  await shot(page, 'demo-haute')
  // A screen stood on its side: one above the other, all of it in sight.
  await page.setViewportSize({ width: 1080, height: 1800 })
  const [coach, papa] = await sizes()
  expect([coach!.width / coach!.height, papa!.height]).toEqual([expect.closeTo(1.6, 1), 860])
  expect(papa!.top).toBeGreaterThan(coach!.bottom)
  expect(await page.evaluate(() => [document.documentElement.scrollHeight - innerHeight, document.documentElement.scrollWidth - innerWidth])).toEqual([0, 0])
  await shot(page, 'demo-debout')
  expect(errors).toEqual([])
  await close()
}, 20_000)

test('a voice note is recorded, sent and played without a server', async () => {
  const { page, errors, coach, papa, close } = await visit(chrome, { viewport: { width: 1440, height: 900 }, permissions: ['microphone'] })
  await papa.getByRole('button', { name: 'Enregistrer une note vocale' }).click()
  await papa.getByRole('button', { name: 'Commencer' }).click()
  await page.clock.runFor(100)
  await papa.getByRole('timer').getByText('0:02').waitFor()
  await papa.getByRole('button', { name: 'Arrêter' }).click()
  await papa.getByRole('button', { name: 'Envoyer' }).click()
  await coach.locator('.t-voix').getByText('Papa').waitFor()
  const audio = coach.locator('.t-voix audio').first()
  await audio.evaluate(async (a: HTMLAudioElement) => { for (let i = 0; i < 50 && !a.src.startsWith('blob:'); i++) await new Promise((r) => setTimeout(r, 50)); a.preload = 'auto'; a.load(); await new Promise((done, no) => { a.onloadeddata = done; a.onerror = () => no(new Error('unreadable')) }) })
  expect(errors).toEqual([])
  await close()
}, 40_000)

test('on a phone, one side at a time, and starting again forgets everything', async () => {
  const { page, errors, coach, papa, close } = await visit(safari, iphone)
  await coach.getByText('Posé éveillé au coucher').first().waitFor()
  await shot(page, 'demo-telephone')
  expect(await page.locator('iframe[name=parent]').isVisible()).toBe(false)
  // The smallest phone still holds the name and both buttons on one line.
  await page.setViewportSize({ width: 320, height: 568 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
  await page.setViewportSize(iphone.viewport)
  await page.getByRole('button', { name: 'Côté parent' }).click()
  await papa.getByRole('button', { name: /s’endort/ }).first().waitFor()
  expect(await page.locator('iframe[name=cabinet]').isVisible()).toBe(false)
  // Only a real iPhone shows it: with its figure hidden too, her side came back blank.
  expect(await page.locator('figure').evaluateAll((all) => all.map((f) => getComputedStyle(f).visibility))).toEqual(['visible', 'visible'])
  await shot(page, 'demo-telephone-parent')
  // Her other families, and back into this one.
  await page.getByRole('button', { name: 'Votre écran' }).click()
  await coach.getByRole('link', { name: 'Toutes les familles' }).click()
  await coach.getByRole('link', { name: /Exemple/ }).waitFor()
  await coach.getByRole('button', { name: /Ajouter une famille/ }).click()
  await shot(page, 'demo-cabinet')
  await coach.getByRole('link', { name: /Exemple/ }).click()
  await coach.getByText('Posé éveillé au coucher').first().waitFor()
  await page.getByRole('button', { name: 'Recommencer' }).click()
  await page.locator('body[data-state=ready]').waitFor()
  await coach.getByText('Posé éveillé au coucher').first().waitFor()
  expect(errors).toEqual([])
  await close()
}, 40_000)

test('a parent’s link opened elsewhere leads to the demo, not to a dead page', async () => {
  const page = await safari.newPage()
  await page.goto(`${files.origin}/f/abcdefghijklmnop/#k=quelque-chose`)
  await page.waitForURL(`${files.origin}/`)
  await page.locator('body[data-state=ready]').waitFor()
  await page.close()
}, 20_000)

test('light or dark: one button for the page and both screens, kept nowhere but in the address', async () => {
  const { page, errors, coach, papa, close } = await visit(chrome, { viewport: { width: 1440, height: 900 }, colorScheme: 'light' })
  const look = () => Promise.all([page.locator('html'), coach.locator('html'), papa.locator('html')].map((x) => x.evaluate((e) => `${getComputedStyle(e).colorScheme} ${getComputedStyle(e).backgroundColor}`)))
  const LIGHT = ['light rgb(255, 245, 230)', 'light rgb(233, 236, 240)', 'light rgb(233, 236, 240)'], DARK = ['dark rgb(12, 14, 27)', 'dark rgb(10, 12, 16)', 'dark rgb(10, 12, 16)']
  await coach.getByText('Posé éveillé au coucher').first().waitFor()
  expect(await look()).toEqual(LIGHT)
  await shot(page, 'demo-clair')
  await page.getByRole('button', { name: 'Passer en sombre' }).click()
  expect(await look()).toEqual(DARK)
  await shot(page, 'demo-sombre')
  // Another page of the app, then everything anew: both come up as chosen.
  await coach.getByRole('link', { name: 'Toutes les familles' }).click()
  await coach.getByRole('link', { name: /Exemple/ }).waitFor()
  expect(await look()).toEqual(DARK)
  await page.getByRole('button', { name: 'Recommencer' }).click()
  await page.locator('body[data-state=ready]').waitFor()
  await coach.getByText('Posé éveillé au coucher').first().waitFor()
  expect(await look()).toEqual(DARK)
  expect(await page.getByRole('link', { name: 'Avoir la mienne' }).getAttribute('href')).toBe('https://rendormi.com/#sombre')
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie, location.hash])).toEqual([0, 0, '', '#sombre'])
  // On paper, always black on white.
  await page.emulateMedia({ media: 'print' })
  expect(await coach.locator('html').evaluate((e) => getComputedStyle(e).getPropertyValue('--ink').trim())).toMatch(/^#0{3}$/)
  await page.emulateMedia({ media: 'screen' })
  await page.getByRole('button', { name: 'Passer en clair' }).click()
  expect(await look()).toEqual(LIGHT)
  expect(await page.evaluate(() => location.hash)).toBe('')
  expect(errors).toEqual([])
  await close()
}, 40_000)

test('by night the parent’s phone stays black, even with everything else light', async () => {
  const { page, errors, coach, papa, close } = await visit(safari, { viewport: { width: 1440, height: 900 }, colorScheme: 'light' }, 21)
  await papa.locator('.night').waitFor()
  const look = (x: typeof coach) => x.locator('html').evaluate((e) => `${getComputedStyle(e).colorScheme} ${getComputedStyle(e).backgroundColor}`)
  expect([await look(coach), await look(papa)]).toEqual(['light rgb(233, 236, 240)', 'dark rgb(0, 0, 0)'])
  await shot(page, 'demo-clair-nuit')
  expect(errors).toEqual([])
  await close()
}, 20_000)
