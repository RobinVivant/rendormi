import { afterAll, beforeAll, expect, test } from 'bun:test'
import { dateOf } from '../../src/shared/time.ts'
import { closeBrowser, phone, shot } from '../phone.ts'
import { startServer } from '../server.ts'

let live: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { live = await startServer({ Papa: 'parent', Coach: 'coach' }) }, 60_000)
afterAll(async () => { await closeBrowser(); await live.stop() })

const today = dateOf(Date.now())
const put = (who: string, at: number, text: string, from = today) => fetch(`${live.url}/api/ops`, {
  method: 'POST', headers: { cookie: `rendormi=${live.tokens[who]}` },
  body: JSON.stringify({ ops: [{ id: crypto.randomUUID(), at, type: 'plan.put', plan: { id: 'plan-du-soir', from, text } }] }),
})

test('a plan and its changes are moments of the thread, with everything it said before', async () => {
  const now = Date.now()
  await put('Coach', now - 7200_000, 'Le poser éveillé après le rituel, puis rester à côté du lit. Pas de biberon avant 4 h, de l’eau ou un câlin à la place.')
  await put('Papa', now - 3600_000, 'Le poser éveillé après le rituel, puis rester à côté du lit. Pas de biberon avant 5 h, un câlin à la place.')
  // By day, whatever the hour: at night a parent sees the night screen.
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  await page.goto(`${live.url}/#k=${live.tokens.Coach}`)
  const board = page.locator('.t-fil')
  await board.getByText('Consigne modifiée').waitFor()
  expect(await board.locator('b', { hasText: /^Consigne/ }).allInnerTexts()).toEqual(['Consigne modifiée', 'Consigne'])
  await page.getByRole('button', { name: 'Ouvrir Le fil' }).click()
  const thread = page.getByRole('dialog', { name: 'Le fil' })
  const event = thread.getByRole('button', { name: /Consigne modifiée/ })
  await event.waitFor()
  // Only what changed, with a few words to say where.
  expect(await event.locator('del').allInnerTexts()).toEqual(['4', 'de l’eau ou'])
  expect(await event.locator('ins').allInnerTexts()).toEqual(['5'])
  expect(await event.innerText()).not.toContain('après le rituel')
  await page.waitForTimeout(400)
  await shot(page, '11-fil')

  await event.click()
  const sheet = page.getByRole('dialog', { name: 'Consigne', exact: true })
  const versions = sheet.locator('.log-plan li')
  expect((await versions.locator('b').allInnerTexts())).toEqual(['Modifiée par Papa', 'Ajoutée par Coach'])
  expect(await versions.first().innerText()).toContain('après le rituel')
  await page.waitForTimeout(400)
  await shot(page, '11-historique')

  // Changed from here, the sheet and the thread follow at once. Saved as it was, nothing is added.
  await sheet.getByRole('button', { name: 'Modifier' }).click()
  const form = page.getByRole('dialog', { name: 'Modifier la consigne' })
  await form.getByRole('button', { name: 'Enregistrer' }).click()
  await form.waitFor({ state: 'detached' })
  expect(await versions.count()).toBe(2)
  await sheet.getByRole('button', { name: 'Modifier' }).click()
  await form.getByLabel('Ce qui change').fill('Le poser éveillé.')
  await form.getByRole('button', { name: 'Enregistrer' }).click()
  await versions.nth(2).waitFor()
  expect(await versions.first().locator('b').innerText()).toBe('Modifiée par Coach')
  expect(await thread.locator('.m-read').count()).toBe(3)

  // A double press never deletes a plan and its history.
  await sheet.getByRole('button', { name: 'Modifier' }).click()
  const box = (await form.getByRole('button', { name: 'Supprimer' }).boundingBox())!
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
  await form.getByRole('button', { name: 'Enregistrer' }).waitFor()
  await form.getByRole('button', { name: 'Supprimer' }).click()
  await form.getByRole('button', { name: 'Oui, supprimer' }).click()
  await sheet.waitFor({ state: 'detached' })
  await thread.locator('.m-read').first().waitFor({ state: 'detached' })
  expect(errors).toEqual([])
  await context.close()
}, 40_000)
