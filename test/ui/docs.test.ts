import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Page } from 'playwright'
import { makePdf } from '../pdf.ts'
import { startServer } from '../server.ts'
import { closeBrowser, phone, shot } from '../phone.ts'

let live: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { live = await startServer({ Papa: 'parent', Coach: 'coach' }) }, 60_000)
afterAll(async () => { await closeBrowser(); await live.stop() })

const soon = { timeout: 8_000 }
const noon = new Date().setHours(12, 0, 0, 0)
/** `serviceWorkers: 'block'`: requests must reach the test's own cuts. */
async function open(who: string) {
  const p = await phone({ serviceWorkers: 'block' })
  await p.page.clock.setFixedTime(noon)
  await p.page.goto(`${live.url}/#k=${live.tokens[who]}`)
  await p.page.getByRole('button', { name: 'Ouvrir Documents' }).waitFor()
  return p
}
const pick = (page: Page, ...files: { name: string; mimeType: string; buffer: Buffer }[]) => page.locator('input[type=file]').setInputFiles(files)
const pdfFile = (name: string, lines: string[]) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(makePdf(lines)) })
/** Pages really drawn: with ink on them, not only a white sheet. */
const drawn = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLCanvasElement>('canvas.leaf')].map((c) => {
  if (!c.width) return false
  const d = c.getContext('2d')!.getImageData(Math.round(c.width * .2), Math.round(c.height * .13), 1, 1).data
  return d[2]! > 150 && d[0]! < 130
}))
async function until(what: () => Promise<boolean>) {
  for (let i = 0; i < 80; i++) { if (await what().catch(() => false)) return; await Bun.sleep(100) }
  throw new Error('never happened')
}

test('a PDF sent by one is read by the other, page after page', async () => {
  const [papa, coach] = await Promise.all([open('Papa'), open('Coach')])
  await papa.page.getByText('Un PDF ou une photo se retrouve ici.').waitFor()
  await shot(papa.page, '10-vide')
  await papa.page.getByRole('button', { name: 'Ouvrir Documents' }).click()
  await pick(papa.page, pdfFile('Plan_de_nuit.pdf', Array.from({ length: 30 }, (_, i) => `Page numero ${i + 1}`)))
  const section = papa.page.getByRole('dialog', { name: 'Documents' })
  await section.getByRole('button', { name: /Plan de nuit/ }).waitFor(soon)
  await papa.page.waitForTimeout(400)
  await shot(papa.page, '10-documents')

  // It shows by itself on the other screen, one press away. The reader itself is not fetched before.
  const asked: string[] = []
  coach.page.on('request', (r) => asked.push(new URL(r.url()).pathname))
  const row = coach.page.locator('.t-documents').getByRole('button', { name: /Plan de nuit/ })
  await row.waitFor(soon)
  expect(asked.some((p) => p.includes('/a/pdf-'))).toBe(false)
  await row.click()
  const reader = coach.page.getByRole('dialog', { name: 'Plan de nuit' })
  await reader.getByRole('img', { name: 'Page 1 sur 30. Page numero 1' }).waitFor(soon)
  expect((await drawn(coach.page)).slice(0, 1)).toEqual([true])
  await shot(coach.page, '10-pdf')
  // Only what is near the screen takes memory, wherever one reads.
  expect((await drawn(coach.page)).filter(Boolean).length).toBeLessThan(8)
  await reader.locator('.in').evaluate((e) => { e.scrollTop = e.scrollHeight })
  await reader.getByRole('img', { name: 'Page 30 sur 30. Page numero 30' }).waitFor(soon)
  await until(async () => { const d = await drawn(coach.page); return d[29]! && !d[0] })
  // Hers to read, not to change.
  expect(await reader.getByRole('button', { name: 'Modifier' }).count()).toBe(0)
  await reader.getByRole('button', { name: 'Fermer' }).click()
  await reader.waitFor({ state: 'detached' })

  // It is also a moment of the day, on the board and in the whole thread, where a press opens it.
  await coach.page.locator('.t-fil .m-read').getByText('Plan de nuit').waitFor()
  await coach.page.getByRole('button', { name: 'Ouvrir Le fil' }).click()
  const thread = coach.page.getByRole('dialog', { name: 'Le fil' })
  await coach.page.waitForTimeout(400)
  await shot(coach.page, '10-fil')
  await thread.getByRole('button', { name: /Document\s*Plan de nuit/ }).click()
  await reader.getByRole('img', { name: 'Page 1 sur 30. Page numero 1' }).waitFor(soon)
  await reader.getByRole('button', { name: 'Fermer' }).click()
  await reader.waitFor({ state: 'detached' })
  await thread.getByRole('button', { name: 'Fermer' }).click()
  await thread.waitFor({ state: 'detached' })

  // Renamed, then deleted: a double press never deletes.
  await section.getByRole('button', { name: /Plan de nuit/ }).click()
  await papa.page.getByRole('dialog', { name: 'Plan de nuit' }).getByRole('button', { name: 'Modifier' }).click()
  const form = papa.page.getByRole('dialog', { name: 'Document', exact: true })
  await form.getByLabel('Nom').fill('Plan de janvier')
  await form.getByRole('button', { name: 'Enregistrer' }).click()
  await coach.page.locator('.t-documents').getByText('Plan de janvier').waitFor(soon)
  await coach.page.locator('.t-fil .m-read').getByText('Plan de janvier').waitFor()
  await papa.page.getByRole('dialog', { name: 'Plan de janvier' }).getByRole('button', { name: 'Modifier' }).click()
  const box = (await form.getByRole('button', { name: 'Supprimer' }).boundingBox())!
  await papa.page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
  await form.getByRole('button', { name: 'Enregistrer' }).waitFor()
  await form.getByRole('button', { name: 'Supprimer' }).click()
  await shot(papa.page, '10-supprimer')
  await form.getByRole('button', { name: 'Oui, supprimer' }).click()
  await section.getByText('Aucun document.').waitFor(soon)
  await coach.page.locator('.t-documents').getByText('Aucun pour l’instant.').waitFor(soon)
  await coach.page.locator('.t-fil .m-read').waitFor({ state: 'detached' })
  expect([...papa.errors, ...coach.errors]).toEqual([])
  await papa.context.close(); await coach.context.close()
}, 60_000)

test('a picture is made lighter, and what does not leave says why', async () => {
  const { page, context, errors } = await open('Papa')
  await page.getByRole('button', { name: 'Ouvrir Documents' }).click()
  const section = page.getByRole('dialog', { name: 'Documents' })
  // As big as a phone's camera makes them.
  const big = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 4032; c.height = 3024
    const x = c.getContext('2d')!; for (let i = 0; i < 400; i++) { x.fillStyle = `hsl(${i * 7} 70% 50%)`; x.fillRect((i % 20) * 202, Math.floor(i / 20) * 152, 200, 150) }
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png')); return [...new Uint8Array(await b!.arrayBuffer())]
  })
  await page.route('**/api/files/**', (r) => r.abort())
  await pick(page, { name: 'IMG_4021.png', mimeType: 'image/png', buffer: Buffer.from(big) }, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('bonjour') })
  await section.getByText('Pas envoyé. Pas de réseau.').waitFor(soon)
  await section.getByText('Pas envoyé. Ce fichier n’est ni une image lisible ici, ni un PDF.').waitFor(soon)
  // Only what can still leave offers to try again.
  expect(await section.getByRole('button', { name: 'Réessayer' }).count()).toBe(1)
  await page.waitForTimeout(300)
  await shot(page, '10-echec')
  await page.unroute('**/api/files/**')
  await section.getByRole('button', { name: 'Abandonner' }).nth(1).click()
  await section.getByRole('button', { name: 'Réessayer' }).click()
  // Its camera number says nothing, so it is named after the day.
  await section.getByRole('button', { name: /^Photo du / }).click()
  const reader = page.getByRole('dialog', { name: /^Photo du / })
  await until(() => reader.locator('img').evaluate((i) => (i as HTMLImageElement).naturalWidth > 0))
  const size = await reader.locator('img').evaluate((i) => [(i as HTMLImageElement).naturalWidth, (i as HTMLImageElement).naturalHeight])
  expect(size).toEqual([2582, 1936])
  await page.waitForTimeout(300)
  await shot(page, '10-photo')
  expect(errors).toEqual([])
  await context.close()
}, 60_000)

test('a PDF with far too many pages opens like any other, and the rest waits to be asked for', async () => {
  const papa = await open('Papa'), { page } = papa
  await page.getByRole('button', { name: 'Ouvrir Documents' }).click()
  await pick(page, pdfFile('Piege.pdf', Array.from({ length: 450 }, () => 'x')))
  await page.getByRole('dialog', { name: 'Documents' }).getByRole('button', { name: /Piege/ }).click()
  const reader = page.getByRole('dialog', { name: 'Piege' })
  await reader.getByRole('img', { name: /^Page 1 sur/ }).waitFor(soon)
  const more = reader.getByRole('button', { name: /^Voir la suite/ })
  expect([await reader.locator('canvas').count(), await more.count()]).toEqual([200, 1])
  await more.click()
  expect(await reader.locator('canvas').count()).toBe(400)
  await more.click()
  expect([await reader.locator('canvas').count(), await more.count()]).toEqual([450, 0])
  await papa.context.close()
}, 30_000)
