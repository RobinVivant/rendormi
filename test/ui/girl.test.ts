import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Page } from 'playwright'
import { SAID } from '../../src/shared/consent.ts'
import { demoOps } from '../../src/shared/demo.ts'
import { addDays, dateOf, inNight, instant } from '../../src/shared/time.ts'
import { closeBrowser, phone, shot } from '../phone.ts'
import { startBox } from '../server.ts'

/** A girl, on every screen there is. Every day here is over: the server lets nothing be written in the future. */
const day = addDays(dateOf(Date.now()), -9)
let box: Awaited<ReturnType<typeof startBox>>, family: { id: string; links: { url: string }[] }, cookie: string
beforeAll(async () => {
  box = await startBox()
  cookie = (await box.claim()).cookie
  family = await (await fetch(`${box.origin}/api/families`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ child: 'Léa', girl: true, parents: ['Papa'] }) })).json() as typeof family
  const [at, token] = family.links[0]!.url.split('#k=')
  // The notes of the example were written about a boy.
  const ops = demoOps(day).map((o) => JSON.parse(JSON.stringify(o).replace('Réveillé par le bruit.', 'Un bruit.').replace('Posé éveillé au coucher', 'Une chanson au coucher')) as object)
  const r = await fetch(`${at}api/ops`, { method: 'POST', headers: { cookie: `rendormi=${token}` }, body: JSON.stringify({ ops: [{ id: 'oui', at: Date.now(), type: 'consent.put', yes: true, said: SAID }, ...ops] }) })
  if (!r.ok) throw new Error(`notes: ${r.status}`)
}, 60_000)
afterAll(async () => { await closeBrowser(); await box.stop() })

/** Whatever is said of a boy, in what is read and in what is only heard: names of buttons, examples in empty fields, headings of small tables. */
const ofABoy = (page: Page) => page.evaluate(() => {
  const words = [document.body.innerText, ...[...document.querySelectorAll('[aria-label], [placeholder], [data-label], [title]')].flatMap((e) => ['aria-label', 'placeholder', 'data-label', 'title'].map((a) => e.getAttribute(a) ?? ''))].join('\n')
  return [...words.matchAll(/.{0,20}(?<!\p{L})(?:(?:réveillé|endormi|rendormi|levé|éveillé|posé|seul)(?!\p{L})|il (?:dort|fait|était|est|se |s’)|t-il(?!\p{L})).{0,20}/giu)].map((m) => m[0])
})
const clean = async (page: Page, where: string) => expect([where, ...await ofABoy(page)]).toEqual([where])
const visit = async (link: string, at: number, opts: object = {}) => {
  const p = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce', ...opts })
  await p.page.clock.setFixedTime(at)
  await p.page.goto(link)
  return { ...p, button: (name: string | RegExp) => p.page.getByRole('button', { name, exact: true }), at: (to: number) => p.page.clock.setFixedTime(to) }
}

test('a parent reads « elle » on the board, in every window and in every form', async () => {
  const { page, button, at, errors, context } = await visit(family.links[0]!.url, instant(day, '09:00'))
  await page.getByText('Éveillée depuis 06:45').waitFor()
  await clean(page, 'board')
  const close = async () => { await page.getByRole('dialog').last().getByRole('button', { name: 'Fermer' }).click(); await page.getByRole('dialog').waitFor({ state: 'detached' }) }
  for (const form of ['Sieste', 'Crèche', 'Repas', 'Remarque']) {
    await button(form).click()
    if (form === 'Sieste') { await page.getByLabel('Réveillée', { exact: true }).fill('08:00'); await page.getByRole('heading', { name: 'Réveillée comment ?' }).waitFor(); await button('Seule').waitFor(); await shot(page, 'elle-sieste') }
    await clean(page, form)
    await close()
  }
  const open = async (place: string) => { await page.evaluate((p) => { location.hash = p }, place); await page.locator(place === 'bilan' ? '.report' : '.grown').waitFor() }
  await open('relire')
  await page.getByRole('heading', { name: 'Endormie comment ?', exact: true }).waitFor()
  await page.locator('.send pre').getByText('levée').waitFor()
  expect(await page.locator('.send pre').innerText()).toMatch(/Endormie 19:45 \(présence\), levée 06:45\n2 réveils :\n- 01:25, 15 min, seule\n/)
  await shot(page, 'elle-relire')
  await clean(page, 'relire')
  await button('Ajouter un réveil').click()
  await page.getByText('Elle était comment ?').last().waitFor()
  await clean(page, 'réveil')
  await page.getByRole('dialog').last().getByRole('button', { name: 'Fermer' }).click()
  await close()
  await open('nuits')
  for (const mode of ['Journées', 'Nuits', 'Siestes', 'Repas']) {
    await page.locator('.grown').getByRole('button', { name: mode, exact: true }).click()
    // Both stay open from one way of looking to the next.
    if (mode === 'Nuits') { await page.locator('.night-row').nth(3).click(); await page.getByText('Toutes les valeurs').click() }
    if (mode !== 'Journées') { await page.locator('.detail').waitFor(); await page.getByRole('columnheader', { name: 'Seule' }).waitFor() }
    await clean(page, mode)
  }
  await close()
  await open('fil')
  await page.getByText('Endormie pour la nuit').first().waitFor()
  await clean(page, 'fil')
  await page.locator('.in .thread button', { hasText: 'Réveil' }).first().click()
  await page.getByRole('heading', { name: 'Rendormie comment ?' }).waitFor()
  await clean(page, 'un réveil du fil')
  await page.getByRole('dialog').last().getByRole('button', { name: 'Fermer' }).click()
  await close()
  await open('consigne')
  for (const form of ['Ajouter une consigne', 'Poser une question']) {
    await page.locator('.grown').getByRole('button', { name: form }).click()
    await clean(page, form)
    await page.getByRole('dialog').last().getByRole('button', { name: 'Fermer' }).click()
  }
  await close()
  await open('reglages')
  await page.getByText('Un appui note « réveillée », le suivant « rendormie »').waitFor()
  await clean(page, 'réglages')
  await close()
  await open('bilan')
  await page.getByRole('columnheader', { name: 'Endormie à' }).waitFor()
  await clean(page, 'bilan')
  await button('Retour').click()

  // A nap, then the evening, when the button names the sleep it starts.
  await at(instant(day, '13:00')); await page.reload()
  await button('Elle s’endort').click()
  await page.getByText('Elle fait la sieste').waitFor()
  await clean(page, 'sieste')
  await at(instant(day, '14:00')); await page.reload()
  await button('Elle se réveille').click()
  await page.getByText('Elle s’est réveillée comment ?').waitFor()
  await clean(page, 'après la sieste')
  await at(instant(day, '17:30')); await page.reload()
  await button('Elle s’endort pour la sieste').waitFor()
  await clean(page, 'fin d’après-midi')
  expect(errors).toEqual([])
  await context.close()
}, 60_000)

test('at night too, even with what is pressed still waiting for the network', async () => {
  const night = (h: string) => inNight(day, h)
  const { page, button, at, errors, context } = await visit(family.links[0]!.url, night('22:10'))
  await button('Endormie').click()
  await page.getByText('Noté 22:10, endormie').waitFor()
  await clean(page, 'coucher')
  await at(night('02:00')); await page.reload()
  await button('Réveillée').waitFor()
  await context.setOffline(true)
  await button('Réveillée').click()
  await page.getByText('Noté 02:00, réveillée').waitFor()
  await page.getByText('gardé sur ce téléphone').waitFor()
  await shot(page, 'elle-nuit')
  await clean(page, 'réveil sans réseau')
  await at(night('02:20'))
  await button('Rendormie').click()
  await button('Annuler « Rendormie »').waitFor()
  await clean(page, 'rendormie sans réseau')
  await context.setOffline(false)
  await page.getByText('gardé sur ce téléphone').waitFor({ state: 'detached', timeout: 20_000 })
  await at(night('06:30')); await page.reload()
  await button('Levée pour la journée').click()
  await page.getByText('Éveillée depuis 06:30').waitFor()
  await clean(page, 'lever')
  expect(errors).toEqual([])
  await context.close()
}, 60_000)

test('the consultant chooses, sees it everywhere, and can change it on a screen that is open', async () => {
  const now = instant(day, '09:00'), computer = { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false }
  const { page, button, errors, context } = await visit(family.links[0]!.url, now, computer)
  await context.addCookies([{ name: cookie.split('=')[0]!, value: cookie.split('=')[1]!, url: box.origin }])
  await page.goto(`${box.origin}/f/${family.id}/#cabinet`)
  await page.locator('.board.for-coach .days').waitFor()
  await clean(page, 'sa vue')
  await button('Nuits').click()
  await page.locator('.night-row').nth(4).click()
  await page.getByRole('button', { name: /^Poser une question sur le réveil/ }).first().click()
  expect(await page.getByLabel('Ta question').getAttribute('placeholder')).toBe('Rendormie comment ?')
  await clean(page, 'sa question')
  await page.goto(box.origin)
  const card = page.locator('.family', { hasText: 'Léa' })
  await card.locator('summary').click()
  const pick = (name: string) => card.getByRole('button', { name, exact: true }), picked = (name: string) => card.locator('[aria-pressed=true]', { hasText: name }).waitFor()
  await picked('Elle s’endort')
  await shot(page, 'elle-fiche')

  const papa = await visit(family.links[0]!.url, now)
  await papa.button('Elle s’endort').waitFor()
  await pick('Il s’endort').click()
  await picked('Il s’endort')
  await papa.button('Il s’endort').waitFor({ timeout: 10_000 })
  await papa.page.getByText('Éveillé depuis 06:45').waitFor()
  // What these tests look for is there to be found.
  expect(await ofABoy(papa.page)).toEqual(expect.arrayContaining([expect.stringContaining('Il s’endort'), expect.stringContaining('Éveillé')]))
  await pick('Elle s’endort').click()
  await papa.button('Elle s’endort').waitFor({ timeout: 10_000 })
  expect([...errors, ...papa.errors]).toEqual([])
  await context.close(); await papa.context.close()
}, 60_000)
