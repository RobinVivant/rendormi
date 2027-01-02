import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import type { Page } from 'playwright'
import { demoOps } from '../../src/shared/demo.ts'
import { dateOf } from '../../src/shared/time.ts'
import { byDay, closeBrowser, phone, sayYes, shot } from '../phone.ts'
import { startBox, startServer } from '../server.ts'

/** Out of one account and into another, with what she sees on the way. */
let from: Awaited<ReturnType<typeof startServer>>, to: Awaited<ReturnType<typeof startBox>>, file: { name: string; mimeType: string; buffer: Buffer }
beforeAll(async () => {
  [from, to] = await Promise.all([startServer({ Papa: 'parent' }, { PRACTICE: 'Camille' }), startBox({ PRACTICE: 'Camille' })])
  const cookie = `rendormi=${from.tokens.Papa}`, mp4 = new Uint8Array(3000); mp4.set([0, 0, 0, 24, ...new TextEncoder().encode('ftypM4A ')])
  await fetch(`${from.url}/api/ops`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ ops: demoOps(dateOf(Date.now())) }) })
  for (const q of ['name=Photo du lit', 'seconds=5']) await fetch(`${from.url}/api/files/${crypto.randomUUID()}?${q}`, { method: 'PUT', headers: { cookie }, body: q.startsWith('name') ? new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) : mp4 })
}, 60_000)
afterAll(async () => { await closeBrowser(); await Promise.all([from.stop(), to.stop()]) })
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
const pick = (page: Page, f = file) => page.getByLabel('Fichier .rendormi').setInputFiles(f)

test('she exports the whole family from its card', async () => {
  const { page, context, errors } = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  await page.addInitScript(() => { Object.assign(navigator, { canShare: undefined }) })
  await context.addCookies([{ name: from.coach.split('=')[0]!, value: from.coach.split('=')[1]!, url: from.origin }])
  await page.goto(from.origin)
  await page.locator('.family summary').click()
  await context.route('**/api/files/*', (r) => r.abort())
  await page.getByRole('button', { name: 'Exporter la famille' }).click()
  await page.getByText('n’est pas sortie en entier').waitFor()
  await context.unroute('**/api/files/*')
  const [got] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exporter la famille' }).click()])
  file = { name: got.suggestedFilename(), mimeType: 'application/octet-stream', buffer: readFileSync(await got.path()) }
  expect(file.name).toMatch(/^Lou, \d+(er)? \S+ 20\d\d\.rendormi$/)
  expect(await fits(page)).toBe(0)
  await shot(page, 'famille-export')
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('in the other account she sees what it holds, then a parent finds everything', async () => {
  const { page, context, errors } = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  await page.goto(`${to.origin}/#c=${to.code}`)
  await page.getByText('Ajoute ta première famille').waitFor()
  await shot(page, 'famille-accueil')
  await pick(page, { ...file, buffer: Buffer.from('bonjour') })
  await page.getByText('Ce n’est pas un fichier .rendormi').waitFor()
  await pick(page, { ...file, buffer: file.buffer.subarray(0, -5) })
  await page.getByText('abîmé ou incomplet').waitFor()
  await pick(page)
  const sheet = page.getByRole('dialog', { name: 'Importer Lou' })
  await sheet.getByText('2 fichiers').waitFor()
  // Even from the same consultant: a yes written in a file proves nothing.
  await sheet.getByText('son accord à nouveau').waitFor()
  expect(await fits(page)).toBe(0)
  await shot(page, 'famille-import')
  // The network drops half-way: nothing stays.
  await context.route('**/restore/files/*', (r) => r.abort())
  await sheet.getByRole('button', { name: 'Importer la famille' }).click()
  await sheet.getByText('rien n’a été gardé').waitFor()
  expect(await page.evaluate(async () => { const x = await (await fetch('/api/practice')).json() as { families: []; coming: [] }; return [x.families.length, x.coming.length] })).toEqual([0, 0])
  // And when even that cannot be said, it shows, and can be erased.
  await context.route('**/api/families/*', (r) => r.request().method() === 'DELETE' ? r.abort() : r.continue())
  await sheet.getByRole('button', { name: 'Importer la famille' }).click()
  await page.locator('.coming').waitFor({ state: 'attached' })
  await context.unroute('**/restore/files/*'); await context.unroute('**/api/families/*')
  await sheet.getByRole('button', { name: 'Fermer' }).click()
  await shot(page, 'famille-interrompue')
  await page.getByRole('button', { name: 'Effacer cet import' }).click()
  await page.locator('.coming').waitFor({ state: 'detached' })
  await pick(page)
  // Her list comes back late: what she opens next must not vanish when it does.
  await context.route('**/api/practice?*', async (r) => { await Bun.sleep(1_500); await r.continue() })
  await sheet.getByRole('button', { name: 'Importer la famille' }).click()
  await page.getByRole('heading', { name: 'Lou : le lien à envoyer' }).waitFor()
  const link = await page.locator('.link-of code').innerText()
  await page.getByRole('button', { name: 'C’est envoyé' }).click()
  await pick(page)
  await sheet.getByText('Lou est déjà dans ta liste').waitFor()
  await sheet.getByRole('button', { name: 'Fermer' }).click()

  const papa = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  await byDay(papa.page)
  await papa.page.goto(link)
  // In this test he had never answered: he does now.
  await sayYes(papa.page)
  await papa.page.locator('.t-documents').getByText('Photo du lit').waitFor()
  await papa.page.getByText('Posé éveillé au coucher').first().waitFor()
  expect([...errors, ...papa.errors]).toEqual([])
  await context.close(); await papa.context.close()
}, 60_000)
