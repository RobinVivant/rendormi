import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Page } from 'playwright'
import { addDays, dateOf } from '../../src/shared/time.ts'
import { startServer } from '../server.ts'
import { demoOps } from '../../src/shared/demo.ts'
import { closeBrowser, phone, shot } from '../phone.ts'

let demo: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => {
  demo = await startServer({ Papa: 'parent', Coach: 'coach' })
  await fetch(`${demo.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${demo.tokens.Papa}` }, body: JSON.stringify({ ops: demoOps(dateOf(Date.now())) }) })
}, 60_000)
afterAll(async () => { await closeBrowser(); await demo.stop() })
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

for (const [name, opts] of [['clair', {}], ['sombre', { colorScheme: 'dark' }], ['ordinateur', { viewport: { width: 1100, height: 900 }, isMobile: false }]] as const) {
  test(`the consultant's view, ${name}`, async () => {
    const { context, page, errors } = await phone(opts)
    await page.goto(`${demo.url}/#k=${demo.tokens.Coach}`)
    // A computer shows everything at once; a phone opens one tile at a time.
    const wide = name === 'ordinateur'
    const open = async (tile: string) => { if (!wide) await page.getByRole('button', { name: `Ouvrir ${tile}` }).click() }
    const close = async () => { if (!wide) { await page.getByRole('button', { name: 'Fermer' }).click(); await page.getByRole('dialog').waitFor({ state: 'detached' }) } }
    await page.getByRole('heading', { name: 'La nuit dernière' }).waitFor()
    for (const only of ['Il s’endort', 'Remarque', 'Crèche', 'Ouvrir À relire']) expect(await page.getByRole('button', { name: only, exact: true }).count()).toBe(0)
    expect(await noSideScroll(page)).toBe(true)
    await shot(page, `5-${name}-tableau`)
    await open('Jours et nuits')
    for (const mode of ['Nuits', 'Siestes', 'Repas']) {
      await page.getByRole('button', { name: mode, exact: true }).click()
      expect(await noSideScroll(page)).toBe(true)
      await shot(page, `5-${name}-${mode.toLowerCase().replace(' ', '-')}`)
    }
    await page.getByRole('button', { name: 'Nuits', exact: true }).click()
    await page.locator('.trend svg').waitFor()
    await page.locator('.night-row').nth(4).click()
    await page.locator('.detail').getByText('Nez bouché depuis le matin.').waitFor()
    await page.locator('.detail').getByText('Sieste de 14:05 : Réveillé par le bruit.').waitFor()
    await close()
    await open('Consigne')
    await page.getByRole('heading', { name: 'Avant et depuis la dernière consigne' }).waitFor()
    await page.locator('.in').getByRole('button', { name: 'Ajouter une consigne' }).waitFor()
    await close()
    await open('Le fil')
    await page.locator('.in .thread').first().waitFor()
    expect(await page.locator('.in .thread button').count()).toBe(0)
    expect(errors).toEqual([])
    await context.close()
  }, 30_000)
}

test('a programme that starts on one night takes one line among the nights', async () => {
  const from = addDays(dateOf(Date.now()), -7)
  const plan = (id: string, text: string) => ({ id: `${id}-op`, at: Date.now(), type: 'plan.put', plan: { id, from, text } })
  await fetch(`${demo.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${demo.tokens.Papa}` }, body: JSON.stringify({ ops: [plan('b', 'Deux siestes dans le noir'), plan('c', 'Premier biberon après 6 h 30')] }) })
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  await page.goto(`${demo.url}/#k=${demo.tokens.Coach}`)
  await page.getByRole('button', { name: 'Ouvrir Jours et nuits' }).click()
  await page.getByRole('button', { name: 'Nuits', exact: true }).click()
  await page.locator('.night-row').first().waitFor()
  expect(await page.locator('.plan-line').allInnerTexts()).toEqual(['3 consignes'])
  await page.getByRole('button', { name: 'Fermer' }).click()
  await page.getByRole('button', { name: 'Ouvrir Consigne' }).click()
  await page.getByRole('heading', { name: 'Avant et depuis les dernières consignes' }).waitFor()
  // Each one stays readable in full.
  expect(await page.locator('.plans li').count()).toBe(3)
  await page.locator('.plans').getByText('Deux siestes dans le noir').waitFor()
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('the consultant adds a plan without looking for the button, even under a long programme', async () => {
  const from = addDays(dateOf(Date.now()), -1)
  const text = 'Le poser éveillé après le rituel, puis rester à côté du lit sans le prendre dans les bras. '.repeat(3).trim()
  await fetch(`${demo.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${demo.tokens.Papa}` }, body: JSON.stringify({ ops: Array.from({ length: 7 }, (_, i) => ({ id: `long-${i}-op`, at: Date.now(), type: 'plan.put', plan: { id: `long-${i}`, from, text } })) }) })
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  await page.goto(`${demo.url}/#k=${demo.tokens.Coach}`)
  const form = page.getByRole('dialog', { name: 'Nouvelle consigne' })
  const grown = page.getByRole('dialog', { name: 'Consignes', exact: true })
  const inSight = async (where: string) => {
    const box = (await page.locator(where).getByRole('button', { name: 'Ajouter une consigne' }).boundingBox())!
    expect(box.y).toBeGreaterThan(0)
    expect(box.y + box.height).toBeLessThan(page.viewportSize()!.height)
  }
  const write = async (words: string) => {
    await form.getByLabel('Ce qui change').fill(words)
    await form.getByRole('button', { name: 'Envoyer la consigne' }).click()
    await form.waitFor({ state: 'detached' })
  }

  // As soon as the app opens, and writing in the form does not open the page behind it.
  await page.locator('.t-consigne .plan-text').waitFor()
  await inSight('.t-consigne')
  await shot(page, '5-consigne-tableau')
  await page.locator('.t-consigne').getByRole('button', { name: 'Ajouter une consigne' }).click()
  await form.getByText('Ce qui change').click()
  await write('Rituel à 18 h 45')
  expect(await grown.count()).toBe(0)

  // And at the top of the page that lists them all.
  await page.getByRole('button', { name: 'Ouvrir Consigne' }).click()
  await grown.locator('.plans').getByText('Rituel à 18 h 45').waitFor()
  await page.waitForTimeout(400)
  await inSight('.grown')
  await shot(page, '5-consigne-ouverte')
  await grown.getByRole('button', { name: 'Ajouter une consigne' }).click()
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/ops') && r.ok())
  await write('Dernière sieste finie à 16 h')
  await grown.locator('.plans').getByText('Dernière sieste finie à 16 h').waitFor()
  await saved
  expect(demo.read("SELECT author, text FROM plan_log WHERE author = 'Coach' ORDER BY at")).toEqual([{ author: 'Coach', text: 'Rituel à 18 h 45' }, { author: 'Coach', text: 'Dernière sieste finie à 16 h' }])
  expect(errors).toEqual([])
  await context.close()
}, 30_000)
