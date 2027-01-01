import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import type { Page } from 'playwright'
import { demoOps } from '../../src/shared/demo.ts'
import { addDays, dateOf } from '../../src/shared/time.ts'
import { readXlsx, writeXlsx, type Grid, type Read } from '../../src/shared/xlsx.ts'
import { byDay, closeBrowser, phone, shot } from '../phone.ts'
import { startServer } from '../server.ts'

/** The journal leaves in an Excel file from both phones, and comes back in from hers. */
let s: Awaited<ReturnType<typeof startServer>>
const today = dateOf(Date.now()), XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
beforeAll(async () => {
  s = await startServer({ Papa: 'parent', Coach: 'coach' })
  await fetch(`${s.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${s.tokens.Papa}` }, body: JSON.stringify({ ops: demoOps(today) }) })
}, 60_000)
afterAll(async () => { await closeBrowser(); await s.stop() })
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
async function settings(who: string, opts: object = {}) {
  const at = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce', ...opts })
  // A computer, or a phone that cannot share a file.
  await at.page.addInitScript(() => { Object.assign(navigator, { canShare: undefined }) })
  await byDay(at.page)
  await at.page.goto(`${s.url}/#k=${s.tokens[who]}`)
  await at.page.getByRole('button', { name: 'Réglages' }).click()
  await at.page.getByRole('heading', { name: 'Le journal dans Excel' }).scrollIntoViewIfNeeded()
  return at
}
const saved = async (page: Page, button: string) => {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()])
  return { name: file.suggestedFilename(), grids: readXlsx(new Uint8Array(readFileSync(await file.path()))) }
}
/** A file as she would hand it back, with what she typed in it. */
const handed = (grids: Grid[], name = 'journal.xlsx') => ({ name, mimeType: XLSX, buffer: Buffer.from(writeXlsx(grids.map(({ name, rows: [top = [], ...rows] }) => {
  const columns = Array.from({ length: Math.max(top.length, 2) }, (_, i) => ({ title: String(top[i] ?? ''), width: 12 }))
  return { name, columns, rows: rows.map((r) => columns.map((_, i) => r[i] ?? null)) }
}), 'x')) })
const type = (grids: Grid[], sheet: string, row: number | 'new', cells: Record<string, Read>) => {
  const { rows } = grids.find((g) => g.name === sheet)!, line = row === 'new' ? rows[rows.push([]) - 1]! : rows[row - 1]!
  for (const [title, x] of Object.entries(cells)) line[rows[0]!.indexOf(title)] = x
}
const pick = (page: Page, file: { name: string; mimeType: string; buffer: Buffer }) => page.getByLabel('Fichier à importer').setInputFiles(file)

test('a parent keeps the journal in a file, and has nothing to import', async () => {
  const { page, context, errors } = await settings('Papa')
  expect(await page.getByText('Importer').count()).toBe(0)
  await shot(page, 'excel-parent')
  const { name, grids } = await saved(page, 'Exporter')
  expect(name).toMatch(/^Lou, journal du \d+(er)? \S+ 20\d\d\.xlsx$/)
  expect(grids.map((g) => g.name)).toEqual(['À lire', 'Nuits', 'Réveils', 'Siestes', 'Repas', 'Remarques', 'Jours relus', 'Consignes', 'Réponses'])
  expect(grids[1]!.rows.length).toBe(15)
  await page.getByText('C’est téléchargé').waitFor()
  await saved(page, 'Télécharger à nouveau')
  await page.reload()
  await context.setOffline(true)
  await page.getByRole('button', { name: 'Exporter' }).click()
  await page.getByText('Le journal ne répond pas').waitFor()
  expect(errors).toEqual([])
})

test('an iPhone shares the file, at the touch that follows', async () => {
  const { page, errors } = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  await byDay(page)
  await page.addInitScript(() => {
    const shared: string[] = []
    Object.assign(window, { shared })
    Object.assign(navigator, { canShare: () => true, share: async ({ files }: { files: File[] }) => { shared.push(`${files[0]!.name} ${files[0]!.type}`); throw new DOMException('closed', 'AbortError') } })
  })
  await page.goto(`${s.url}/#k=${s.tokens.Papa}`)
  await page.getByRole('button', { name: 'Réglages' }).click()
  await page.getByRole('button', { name: 'Exporter' }).click()
  await page.getByText('Le fichier est prêt').waitFor()
  const shared = () => page.evaluate(() => (window as unknown as { shared: string[] }).shared)
  expect(await shared()).toEqual([])
  await page.getByRole('button', { name: 'Enregistrer ou envoyer' }).click()
  expect(await shared()).toEqual([expect.stringMatching(new RegExp(`^Lou, journal du .*\\.xlsx ${XLSX}$`))])
  expect(errors).toEqual([])
})

test('she corrects the file, sees what it would change, and only then it is written', async () => {
  const { page, errors } = await settings('Coach'), dialog = page.getByRole('dialog', { name: 'Importer pour Lou' }), go = dialog.getByRole('button', { name: /^Importer \d/ })
  const { grids } = await saved(page, 'Exporter')
  // As it left.
  await pick(page, handed(grids))
  await dialog.getByText('Rien à importer : le journal dit déjà la même chose.').waitFor()
  await dialog.locator('.foot').getByRole('button', { name: 'Fermer' }).click()

  const day = `${addDays(today, -1).split('-').reverse().join('/')}`
  type(grids, 'Nuits', 3, { Levé: '06:50' })
  type(grids, 'Siestes', 'new', { Jour: day, Endormi: '16:40', Réveillé: '17:05', 'Noté par': 'La nounou' })
  type(grids, 'Repas', 'new', { Jour: day, Heure: '16:10', Repas: 'Festin' })
  type(grids, 'Repas', 'new', { Jour: day, Heure: '16:15', Repas: 'Goûter', Appétit: 'Bien mangé' })
  await pick(page, handed(grids))
  await dialog.getByText('À ajouter').waitFor()
  await dialog.getByText('À changer : 1 ligne').click()
  await dialog.getByText('Nuits, ligne 3').waitFor()
  await dialog.getByText('À corriger dans le fichier : 1 ligne').click()
  await dialog.getByText('« Festin » n’est pas un des choix').waitFor()
  expect(await fits(page)).toBe(0)
  await shot(page, 'excel-import')
  const at = async () => await page.evaluate(async () => (await (await fetch(`${location.pathname}api/export`)).json()) as { entries: { author: string; data: { meal?: string } }[] })
  expect((await at()).entries.some((e) => e.author === 'La nounou')).toBe(false)
  // A copy first, from the same window.
  expect((await saved(page, 'Garder une copie')).grids[1]!.rows.length).toBe(15)
  expect(await go.textContent()).toBe('Importer 3 lignes')
  await go.click()
  await page.getByText('3 lignes sont dans le journal').waitFor()
  await shot(page, 'excel-importe')
  await page.getByRole('button', { name: 'Terminé' }).click()
  expect((await at()).entries.filter((e) => e.author === 'La nounou').length).toBe(1)
  await pick(page, handed(grids))
  await dialog.getByText('Rien à importer pour l’instant.').waitFor()
  await dialog.locator('.foot').getByRole('button', { name: 'Fermer' }).click()
  expect(errors).toEqual([])
})

test('the file of another child stops her, and so does a file that is none of ours', async () => {
  const { page, context, errors } = await settings('Coach'), dialog = page.getByRole('dialog', { name: 'Importer pour Lou' }), go = dialog.getByRole('button', { name: /^Importer \d/ })
  await pick(page, { name: 'photo.xlsx', mimeType: XLSX, buffer: Buffer.from('bonjour') })
  await page.getByText('Ce fichier ne s’ouvre pas').waitFor()
  await pick(page, handed([{ name: 'Budget', rows: [['Mois', 'Euros'], ['Mai', 3]], shift: 0 }]))
  await page.getByText('Ce fichier ne vient pas de l’app').waitFor()
  const { grids } = await saved(page, 'Exporter')
  grids[0]!.rows.find((r) => r[0] === 'Enfant')![1] = 'Zoé'
  type(grids, 'Remarques', 'new', { Jour: addDays(today, -1), Heure: '10:00', Remarque: 'Une journée de Zoé' })
  await pick(page, handed(grids))
  await dialog.getByText('Ce fichier est celui de Zoé.').waitFor()
  await shot(page, 'excel-autre-enfant')
  expect(await go.isDisabled()).toBe(true)
  await dialog.getByLabel('C’est voulu').check()
  // The network goes away: nothing is lost, and the same file starts again where it stopped.
  await context.setOffline(true)
  await go.click()
  await dialog.getByText('Le journal ne répond pas').waitFor()
  await context.setOffline(false)
  await go.click()
  await page.getByText('1 ligne est dans le journal').waitFor()
  expect(errors).toEqual([])
})
