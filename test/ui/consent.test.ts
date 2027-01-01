import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import type { Page } from 'playwright'
import { demoOps } from '../../src/shared/demo.ts'
import { dateOf, inNight } from '../../src/shared/time.ts'
import { readXlsx } from '../../src/shared/xlsx.ts'
import { byDay, closeBrowser, phone, sayYes, shot } from '../phone.ts'
import { startServer } from '../server.ts'

/** A parent's yes and no, and what a copy gives back. */
let s: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { s = await startServer({ Papa: 'parent', Maman: 'parent', Coach: 'coach' }) }, 60_000)
afterAll(async () => { await closeBrowser(); await s.stop() })
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
const ops = (who: string, list: object[]) => fetch(`${s.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${s.tokens[who]}` }, body: JSON.stringify({ ops: list }) })
const count = (sql: string) => Number(s.read(sql)[0]!.n)
const until = async (sql: string, n: number) => { for (let i = 0; i < 60 && count(sql) !== n; i++) await Bun.sleep(50); expect(count(sql)).toBe(n) }

test('at 3 am without network, one touch is enough, and nothing noted after it is lost', async () => {
  s.sql("DELETE FROM consents WHERE person = 'Papa'")
  const { page, context, errors } = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  const night = inNight(dateOf(Date.now()), '03:00') - 24 * 3600_000
  await page.clock.setFixedTime(night)
  await page.goto(`${s.url}/#k=${s.tokens.Papa}`)
  await page.getByRole('heading', { name: 'Avant de commencer' }).waitFor()
  await page.getByText('Lou dorme mieux').waitFor()
  // Nothing of the journal is behind it.
  expect(await page.locator('.board, .night').count()).toBe(0)
  expect(await fits(page)).toBe(0)
  await context.setOffline(true)
  await sayYes(page)
  await page.getByRole('button', { name: /^(Réveillé|Il s’endort|Endormi)/ }).first().click()
  expect(count("SELECT count(*) AS n FROM consents WHERE person = 'Papa'")).toBe(0)
  await context.setOffline(false)
  await until("SELECT count(*) AS n FROM consents WHERE person = 'Papa' AND yes = 1", 1)
  await until('SELECT count(*) AS n FROM entries', 1)
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('a parent takes the yes back from the settings, and the consultant is told', async () => {
  const { page, errors } = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  await byDay(page)
  await page.goto(`${s.url}/#k=${s.tokens.Papa}`)
  await page.getByRole('button', { name: 'Réglages' }).click()
  await page.getByText('Ce que tu as accepté').click()
  await page.getByText('Combien de temps.').waitFor()
  await shot(page, 'accord-reglages')
  await page.getByRole('button', { name: 'Retirer mon accord' }).click()
  await page.getByRole('button', { name: 'Garder' }).click()
  await page.getByRole('button', { name: 'Retirer mon accord' }).click()
  await page.getByRole('button', { name: 'Oui, retirer mon accord' }).click()
  await page.getByRole('heading', { name: 'Tu as retiré ton accord' }).waitFor()
  await shot(page, 'accord-retire')
  await until("SELECT count(*) AS n FROM consents WHERE person = 'Papa' AND yes = 0", 1)
  await page.reload()
  await page.getByRole('heading', { name: 'Tu as retiré ton accord' }).waitFor()
  await sayYes(page)
  await page.locator('.board').waitFor()
  expect(errors).toEqual([])
}, 30_000)

test('she sees who has not answered, who said yes and who said no', async () => {
  const made = await (await fetch(`${s.origin}/api/families`, { method: 'POST', headers: { cookie: s.coach }, body: JSON.stringify({ child: 'Zoé', girl: true, parents: ['Léo', 'Inès'] }) })).json() as { id: string; links: { url: string }[] }
  const answer = async (i: number, yes: boolean) => { const [at, token] = made.links[i]!.url.split('#k='); await fetch(`${at}api/ops`, { method: 'POST', headers: { cookie: `rendormi=${token}` }, body: JSON.stringify({ ops: [{ id: crypto.randomUUID(), at: Date.now(), type: 'consent.put', yes, said: 1 }] }) }) }
  const { page, context, errors } = await phone({ serviceWorkers: 'block' })
  await context.addCookies([{ name: s.coach.split('=')[0]!, value: s.coach.split('=')[1]!, url: s.origin }])
  await page.goto(s.origin)
  const card = page.locator('.family', { hasText: 'Zoé' })
  await card.getByText('Accord attendu : Léo et Inès.').waitFor()
  await answer(0, true); await answer(1, true); await answer(1, false)
  await page.reload()
  await card.getByText('Inès a retiré son accord').first().waitFor()
  await card.locator('summary').click()
  await card.getByText(/a accepté le .* à \d\d:\d\d/).waitFor()
  await card.getByText('vois avec la famille').waitFor()
  expect(await fits(page)).toBe(0)
  await shot(page, 'accord-conseillere')
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('she opens the copy of the day, and what was deleted by mistake is back', async () => {
  await ops('Maman', demoOps(dateOf(Date.now())))
  s.sql('DELETE FROM copies'); s.sql('DELETE FROM files')
  const night = s.read("SELECT id FROM entries WHERE kind = 'sleep' AND deleted_at IS NULL AND id LIKE '%-night' ORDER BY start_at DESC LIMIT 1")[0]!.id
  const fixed = s.read("SELECT id FROM entries WHERE kind = 'note' AND deleted_at IS NULL LIMIT 1")[0]!.id
  await ops('Maman', [{ id: crypto.randomUUID(), at: Date.now(), type: 'entry.delete', entryId: night }, { id: crypto.randomUUID(), at: Date.now(), type: 'entry.patch', entryId: fixed, kind: 'note', set: { data: { text: 'Corrigé depuis' } } }])
  await until('SELECT count(*) AS n FROM copies', 1)
  const nights = "SELECT count(*) AS n FROM entries WHERE deleted_at IS NULL AND kind = 'sleep' AND data LIKE '%nuit%'", before = count(nights)
  const { page, errors } = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  page.on('dialog', (d) => void d.accept())
  await byDay(page)
  await page.goto(`${s.url}/#k=${s.tokens.Coach}`)
  await page.getByRole('button', { name: 'Réglages' }).click()
  await page.getByRole('button', { name: 'Voir les copies' }).click()
  await shot(page, 'copies')
  await page.locator('.copies .doing button').first().click()
  const sheet = page.getByRole('dialog', { name: /^Copie du/ })
  expect(await sheet.getByLabel('Remettre une ligne effacée').isChecked()).toBe(true)
  // A correction made since is not undone unless she says so.
  expect(await sheet.getByLabel('Reprendre aussi une ligne').isChecked()).toBe(false)
  expect(await fits(page)).toBe(0)
  await shot(page, 'copie-ouverte')
  await sheet.getByRole('button', { name: 'Remettre 1 ligne' }).click()
  await page.getByText('1 ligne est dans le journal').waitFor()
  await page.getByRole('button', { name: 'Terminé' }).click()
  expect(count(nights)).toBe(before + 1)
  expect(count("SELECT count(*) AS n FROM entries WHERE data LIKE '%Corrigé depuis%'")).toBe(1)
  // Opened again, it has nothing more to give back but the correction.
  await page.locator('.copies .doing button').first().click()
  await sheet.getByLabel('Reprendre aussi une ligne').waitFor()
  expect(await sheet.getByLabel('Remettre').count()).toBe(0)
  await sheet.getByRole('button', { name: 'Fermer' }).first().click()
  await page.getByRole('button', { name: 'Effacer les copies' }).click()
  await page.getByText('Les copies sont effacées').waitFor()
  expect(count('SELECT count(*) AS n FROM copies')).toBe(0)
  expect(errors).toEqual([])
}, 40_000)

test('all her families leave in one file, or none does', async () => {
  const { page, context, errors } = await phone({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false, serviceWorkers: 'block' })
  await page.addInitScript(() => { Object.assign(navigator, { canShare: undefined }) })
  await context.addCookies([{ name: s.coach.split('=')[0]!, value: s.coach.split('=')[1]!, url: s.origin }])
  await page.goto(s.origin)
  await page.getByText('Garder une copie ailleurs').click()
  await context.route('**/f/*/api/export', (r) => r.request().url().includes(s.id) ? r.continue() : r.abort())
  await page.getByRole('button', { name: 'Tout télécharger' }).click()
  await page.getByText('Un journal n’a pas répondu').waitFor()
  await context.unroute('**/f/*/api/export')
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Tout télécharger' }).click()])
  const all = unzipSync(new Uint8Array(readFileSync(await file.path())))
  expect(Object.keys(all).map((n) => n.split(',')[0]).sort()).toEqual(['Lou', 'Zoé'])
  expect(readXlsx(Object.entries(all).find(([n]) => n.startsWith('Lou'))![1]).find((g) => g.name === 'Nuits')!.rows.length).toBeGreaterThan(10)
  await page.getByText('La dernière depuis cet appareil : aujourd’hui').waitFor()
  await shot(page, 'copie-tout')
  expect(errors).toEqual([])
  await context.close()
}, 30_000)
