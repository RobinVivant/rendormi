import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Page } from 'playwright'
import { addDays, dateOf, hm, inNight, instant } from '../../src/shared/time.ts'
import type { Snapshot } from '../../src/shared/types.ts'
import { startServer } from '../server.ts'
import { closeBrowser, phone, shot } from '../phone.ts'

/** The last one that is over, even when these tests run in the small hours: the server lets nothing be written in the future. */
const lastNight = addDays(dateOf(Date.now() - 8 * 3600e3), -1)
let live: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { live = await startServer({ Papa: 'parent', Maman: 'parent', Provisoire: 'parent' }) }, 60_000)
afterAll(async () => { await closeBrowser(); await live.stop() })

test('a whole night on an iPhone, network loss included', async () => {
  const { context, page, errors } = await phone()
  const at = (hhmm: string) => page.clock.setFixedTime(inNight(lastNight, hhmm))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await at('19:40')
  await page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await button('Il s’endort pour la nuit').waitFor()
  expect(page.url()).toBe(`${live.url}/`)
  await shot(page, '1-soir')
  await button('Il s’endort pour la nuit').click()
  await page.getByText('La nuit est en cours').waitFor()

  await at('00:40'); await button('Réveillé').click()
  await page.getByText('Noté 00:40, réveillé').waitFor()
  await shot(page, '2-nuit')
  await at('00:55'); await button('Rendormi').click()
  await page.getByText('Noté 00:55, rendormi').waitFor()
  await page.waitForLoadState('networkidle')

  await context.setOffline(true)
  await at('03:12'); await button('Réveillé').click()
  await page.getByText('Noté 03:12, réveillé').waitFor()
  await page.getByText('Hors ligne : gardé sur ce téléphone').waitFor()
  await at('03:40'); await button('Rendormi').click()
  await page.getByText('Noté 03:40, rendormi').waitFor()
  // The phone was locked and the app opens again, still without network.
  await page.reload()
  await page.getByText('La nuit est en cours').waitFor()
  await context.setOffline(false)
  await page.reload()

  await at('06:35'); await button('Réveillé').click()
  await at('06:50')
  await page.reload()
  await button('Levé pour la journée').click()
  await page.getByRole('heading', { name: 'La nuit dernière est à relire' }).waitFor()
  await shot(page, '3-tableau')
  await button('Ouvrir À relire').click()
  await page.getByRole('heading', { name: '2 réveils' }).waitFor()
  await expectValues(page, ['19:40', '06:35', '00:40', '00:55', '03:12', '03:40'])

  const how = page.getByRole('group', { name: 'Rendormi comment' })
  await how.nth(0).getByRole('button', { name: 'Bras' }).click()
  await how.nth(1).getByRole('button', { name: 'Seul' }).click()
  await button('Oui, tout y est').click()
  await page.getByRole('group', { name: 'Contexte' }).getByRole('button', { name: 'Dents' }).click()
  await page.getByLabel('Autre chose à dire ?').fill('A peu mangé le soir.')
  await page.getByLabel('Autre chose à dire ?').blur()
  await shot(page, '3-matin')
  const message = await page.locator('pre').innerText()
  expect(message).toContain('Endormi 19:40, levé 06:35\n2 réveils :\n- 00:40, 15 min, bras\n- 03:12, 28 min, seul\nPlus long bloc : 5 h')
  expect(message).toContain('Contexte : dents\nRemarques :\n- A peu mangé le soir.')

  // What the server really holds, from another device.
  await page.waitForLoadState('networkidle')
  const other = await phone()
  await other.page.clock.setFixedTime(inNight(lastNight, '08:00'))
  await other.page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await other.page.getByRole('heading', { name: 'Tout est noté' }).waitFor()
  await other.page.getByRole('button', { name: 'Ouvrir La nuit dernière' }).click()
  await other.page.getByRole('heading', { name: '2 réveils' }).waitFor()
  expect(await other.page.locator('pre').innerText()).toBe(message)
  expect([...errors, ...other.errors]).toEqual([])
  await context.close(); await other.context.close()
}, 60_000)

async function expectValues(page: Page, want: string[]) {
  expect(await page.locator('input[type=time]').evaluateAll((xs) => xs.map((x) => (x as HTMLInputElement).value))).toEqual(want)
}

test('a corrected time and a nursery day', async () => {
  const { context, page, errors } = await phone()
  await page.clock.setFixedTime(instant(lastNight, '18:10'))
  await page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await page.getByRole('button', { name: 'Crèche' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Sieste 1, de').fill('12:45')
  await sheet.getByLabel('à', { exact: true }).nth(0).fill('14:20')
  await sheet.getByRole('group', { name: 'Déjeuner' }).getByRole('button', { name: 'Bien mangé' }).click()
  await shot(page, '4-creche')
  await sheet.getByRole('button', { name: 'Enregistrer' }).click()
  await page.getByText('jusqu’à 14:20 (1 h 35), crèche').waitFor()
  // Anywhere on the tile opens the whole thread, where each line can be corrected.
  await page.getByText('jusqu’à 14:20 (1 h 35), crèche').click()
  const thread = page.getByRole('dialog', { name: 'Le fil' })
  await thread.getByText('jusqu’à 14:20 (1 h 35), crèche').click()
  const nap = page.getByRole('dialog', { name: 'Sieste' })
  await nap.getByLabel('Réveillé', { exact: true }).fill('12:00')
  await nap.getByRole('button', { name: 'Enregistrer' }).click()
  await page.getByText('La fin est avant le début.').waitFor()
  await nap.getByLabel('Réveillé', { exact: true }).fill('14:05')
  await nap.getByRole('button', { name: 'Enregistrer' }).click()
  await thread.getByText('jusqu’à 14:05 (1 h 20), crèche').waitFor()
  // The back gesture closes the open tile and stays in the app.
  await page.goBack()
  await thread.waitFor({ state: 'detached' })
  await page.getByText('jusqu’à 14:05 (1 h 20), crèche').waitFor()
  // By keyboard: Escape closes the small form first, then the tile.
  await page.getByRole('button', { name: 'Ouvrir Le fil' }).press('Enter')
  await thread.getByText('jusqu’à 14:05 (1 h 20), crèche').click()
  await nap.waitFor()
  await page.keyboard.press('Escape')
  await nap.waitFor({ state: 'detached' })
  expect(await thread.count()).toBe(1)
  await page.keyboard.press('Escape')
  await thread.waitFor({ state: 'detached' })
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('a note on the nap under way, while the other parent notes its end', async () => {
  const day = addDays(lastNight, -9)
  const [papa, maman] = await Promise.all([phone(), phone()])
  const page = papa.page
  const start = instant(day, '14:00') + 37_000
  await page.clock.setFixedTime(start)
  await page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await page.getByRole('button', { name: 'Il s’endort' }).click()
  await page.getByText('Il fait la sieste').waitFor()
  await page.waitForLoadState('networkidle')
  await page.clock.setFixedTime(instant(day, '14:50'))
  await page.getByRole('button', { name: 'Ajouter une note à la sieste' }).click()
  const nap = page.getByRole('dialog', { name: 'Sieste' })
  await nap.getByLabel('Note').fill('Dans la poussette, au bout de 10 min.')
  await shot(page, '4-note-sieste')

  await maman.page.clock.setFixedTime(instant(day, '14:52') + 12_000)
  await maman.page.goto(`${live.url}/#k=${live.tokens.Maman}`)
  await maman.page.getByRole('button', { name: 'Il se réveille' }).click()
  await maman.page.getByText('Éveillé').first().waitFor()
  await maman.page.waitForLoadState('networkidle')

  await page.clock.setFixedTime(instant(day, '14:53'))
  await nap.getByRole('button', { name: 'Enregistrer' }).click()
  await page.getByRole('button', { name: 'Modifier la note de la sieste' }).waitFor()
  // The answer brings the end noted meanwhile, and the note changed nothing but itself.
  await page.getByText('Éveillé').first().waitFor()
  await shot(page, '4-note-tableau')
  const state = await (await fetch(`${live.url}/api/state`, { headers: { cookie: `rendormi=${live.tokens.Maman}` } })).json() as Snapshot
  expect(state.entries.find((e) => e.start === start)).toMatchObject({ end: instant(day, '14:52') + 12_000, data: { type: 'sieste', text: 'Dans la poussette, au bout de 10 min.' } })

  // It reads in the thread and in the message of the day, and can be taken back.
  await page.getByRole('button', { name: 'Ouvrir Le fil' }).click()
  const thread = page.getByRole('dialog', { name: 'Le fil' })
  await thread.getByText('jusqu’à 14:52 (52 min) · Dans la poussette, au bout de 10 min.').click()
  await shot(page, '4-note-fil')
  await nap.getByLabel('Note').fill(' ')
  await nap.getByRole('button', { name: 'Enregistrer' }).click()
  await thread.getByText('jusqu’à 14:52 (52 min)', { exact: true }).waitFor()
  expect([...papa.errors, ...maman.errors]).toEqual([])
  await papa.context.close(); await maman.context.close()
}, 40_000)

test('a phone lent to the other parent keeps what was waiting', async () => {
  // Requests must reach the test's network cut, not the page's own cache worker.
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  const at = instant(addDays(lastNight, -3), '10:00')
  await page.clock.setFixedTime(at)
  const open = async (who: string) => { await page.goto('about:blank'); await page.goto(`${live.url}/#k=${live.tokens[who]}`); await page.getByRole('button', { name: 'Repas' }).waitFor() }
  await open('Papa')
  await page.route('**/api/ops', (r) => r.abort())
  await page.getByRole('button', { name: 'Remarque', exact: true }).click()
  await page.getByRole('dialog').getByRole('textbox', { name: 'Remarque' }).fill('Écrit hors ligne')
  await page.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click()
  await page.getByText('1 saisie en attente de réseau').waitFor()
  await page.unroute('**/api/ops')
  await open('Maman')
  await page.waitForLoadState('networkidle')
  expect(await page.getByText('Écrit hors ligne').count()).toBe(0)
  await open('Papa')
  await page.waitForLoadState('networkidle')
  await page.getByText('Écrit hors ligne').waitFor()
  await open('Maman')
  await page.getByText('Écrit hors ligne').waitFor()
  expect(errors).toEqual([])
  await context.close()
}, 40_000)

test('a phone that cannot store says so instead of promising', async () => {
  const { context, page } = await phone({ serviceWorkers: 'block' })
  await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error('quota') } })
  await page.clock.setFixedTime(inNight(addDays(lastNight, -3), '23:00'))
  await page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await page.getByRole('button', { name: 'Réveillé' }).waitFor()
  await page.route('**/api/ops', (r) => r.abort())
  await page.getByRole('button', { name: 'Réveillé' }).click()
  await page.getByText('ce téléphone ne peut pas le garder').waitFor()
  expect(await page.getByText('gardé sur ce téléphone').count()).toBe(0)
  await context.close()
}, 30_000)

test('a visit cut short right after signing in keeps what was waiting', async () => {
  const { context, page } = await phone({ serviceWorkers: 'block' })
  await page.clock.setFixedTime(instant(addDays(lastNight, -4), '10:00'))
  const open = async (who: string) => { await page.goto('about:blank'); await page.goto(`${live.url}/#k=${live.tokens[who]}`) }
  await open('Papa')
  await page.route('**/api/ops', (r) => r.abort())
  await page.getByRole('button', { name: 'Remarque', exact: true }).click()
  await page.getByRole('dialog').getByRole('textbox', { name: 'Remarque' }).fill('Avant la coupure')
  await page.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click()
  await page.getByText('1 saisie en attente de réseau').waitFor()
  await open('Maman')
  // His journal stays on screen until hers arrives, so the buttons do not prove that she is in.
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('rendormi.base@' + location.pathname.split('/')[2]) ?? 'null')?.me.person === 'Maman')
  // Papa's link is accepted, then the network drops before his journal arrives.
  await page.route('**/api/state', (r) => r.abort())
  await open('Papa')
  await page.getByText('Pas de réseau.').waitFor()
  await page.unroute('**/api/state')
  await page.unroute('**/api/ops')
  await page.reload()
  await page.getByText('Avant la coupure').waitFor()
  await context.close()
}, 40_000)

test('a parent given another name loses nothing, even while the app opens', async () => {
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  await page.clock.setFixedTime(instant(addDays(lastNight, -5), '10:00'))
  const note = async (text: string) => {
    await page.getByRole('button', { name: 'Remarque', exact: true }).click()
    await page.getByRole('dialog').getByRole('textbox', { name: 'Remarque' }).fill(text)
    await page.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click()
  }
  await page.goto(`${live.url}/#k=${live.tokens.Provisoire}`)
  await page.getByRole('button', { name: 'Repas' }).waitFor()
  await page.route('**/api/ops', (r) => r.abort())
  await note('Avant le changement')
  await page.getByText('1 saisie en attente de réseau').waitFor()
  live.sql("UPDATE access SET person = 'Prénom' WHERE person = 'Provisoire'")
  live.sql("UPDATE consents SET person = 'Prénom' WHERE person = 'Provisoire'")

  // The app opens again and its first request is slow: something is noted meanwhile.
  // Laid over the first one, with no gap between the two: the app tries again by itself.
  let release = () => {}
  const held = new Promise<void>((r) => { release = r })
  await page.route('**/api/ops', async (r) => { await held; await r.continue() })
  const first = page.waitForRequest('**/api/ops')
  await page.reload()
  await first
  await note('Pendant l’ouverture')
  release()
  await page.getByRole('button', { name: 'Réglages' }).click()
  await page.getByText('Connecté en tant que Prénom.').waitFor()
  await page.waitForLoadState('networkidle')

  const other = await phone()
  await other.page.clock.setFixedTime(instant(addDays(lastNight, -5), '10:05'))
  await other.page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await other.page.getByText('Avant le changement').waitFor()
  await other.page.getByText('Pendant l’ouverture').waitFor()
  expect([...errors, ...other.errors]).toEqual([])
  await context.close(); await other.context.close()
}, 40_000)

test('a press shows at once on a running clock, and a double press counts once', async () => {
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  // The other tests freeze the clock, which hides a screen that lags behind the press.
  const running = async (ts: number) => { await page.clock.install({ time: ts }); await page.clock.resume() }
  await running(instant(addDays(lastNight, -7), '14:00'))
  await page.goto(`${live.url}/#k=${live.tokens.Maman}`)
  await page.getByRole('button', { name: 'Il s’endort' }).waitFor()
  await page.waitForTimeout(1200)
  await page.getByRole('button', { name: 'Il s’endort' }).dblclick()
  await page.getByText('Il fait la sieste').waitFor({ timeout: 1500 })
  await page.getByRole('button', { name: 'Il se réveille' }).waitFor({ timeout: 1500 })
  await page.waitForTimeout(1000)
  await page.getByRole('button', { name: 'Il se réveille' }).click()
  await page.getByRole('button', { name: 'Il s’endort' }).waitFor({ timeout: 1500 })
  expect(await page.locator('.t-fil .m-sleep').count()).toBe(1)

  // The night screen lights the next button at once too.
  const night = await phone({ serviceWorkers: 'block' })
  await night.page.clock.install({ time: inNight(addDays(lastNight, -7), '23:00') }); await night.page.clock.resume()
  await night.page.goto(`${live.url}/#k=${live.tokens.Maman}`)
  await night.page.getByRole('button', { name: 'Endormi', exact: true }).waitFor()
  await night.page.waitForTimeout(1200)
  await night.page.getByRole('button', { name: 'Endormi', exact: true }).dblclick()
  await night.page.locator('.next', { hasText: 'Réveillé' }).waitFor({ timeout: 1500 })
  await night.page.getByText('Noté 23:00, endormi').waitFor()
  await night.page.waitForTimeout(1000)
  // Later than a finger still going on from the bedtime.
  await night.page.clock.fastForward(30_000)
  await night.page.getByRole('button', { name: 'Réveillé' }).click()
  await night.page.locator('.next', { hasText: 'Rendormi' }).waitFor({ timeout: 1500 })
  expect([...errors, ...night.errors]).toEqual([])
  await context.close(); await night.context.close()
}, 40_000)

test('the night screen opening under the finger notes no waking, and the board says the same as its thread', async () => {
  const day = addDays(lastNight, -10)
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const at = (hhmm: string, s = 0) => page.clock.setFixedTime(inNight(day, hhmm) + s * 1000)
  /** The card on top, then the first point of the thread. */
  const says = async () => [await page.locator('.now-tile .say').innerText(), await page.locator('.t-fil .now b').innerText()]
  await at('19:02', 43)
  await page.goto(`${live.url}/#k=${live.tokens.Maman}`)
  const box = (await button('Il s’endort pour la nuit').boundingBox())!, spot = [box.x + box.width / 2, box.y + box.height / 2] as const
  await page.mouse.click(...spot)
  await page.getByText('La nuit est en cours').waitFor()
  await at('19:02', 46)
  await page.mouse.click(...spot)
  await page.getByText('Déjà noté, endormi à 19:02').waitFor()
  await button('Voir la journée').click()
  expect(await says()).toEqual(['Il dort depuis 19:02', 'Il dort'])

  // A real waking: both say so, and it can be closed from there.
  await at('02:10'); await page.reload()
  await button('Réveillé').click()
  await page.getByText('Noté 02:10, réveillé').waitFor()
  await button('Voir la journée').click()
  expect(await says()).toEqual(['Éveillé depuis 02:10', 'Éveillé'])
  await button('Levé pour la journée').waitFor()
  await shot(page, '9-eveille')
  await at('02:25')
  await button('Il se rendort').click()
  await page.getByText('Il dort depuis 02:25').waitFor()
  expect(await says()).toEqual(['Il dort depuis 02:25', 'Il dort'])
  expect(await button('Il se rendort').count()).toBe(0)
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('milk pressed five times at night, then written by hand, is one milk', async () => {
  const day = addDays(lastNight, -14)
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  const at = (hhmm: string, s = 0) => page.clock.setFixedTime(inNight(day, hhmm) + s * 1000)
  await at('19:30')
  await page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await page.getByRole('button', { name: 'Endormi', exact: true }).or(page.getByRole('button', { name: 'Il s’endort' })).first().click()
  await page.getByText('La nuit est en cours').or(page.getByText('Noté 19:30, endormi')).first().waitFor()

  await at('20:46', 20)
  await page.getByRole('button', { name: 'Lait', exact: true }).click()
  // The answer is on the button itself, right under the finger.
  const done = page.getByRole('button', { name: 'Lait noté à 20:46' })
  await done.waitFor({ timeout: 1500 })
  await shot(page, '7-lait')
  for (const s of [22, 23, 25, 27]) { await at('20:46', s); await done.click() }
  await page.getByText('Déjà noté, lait à 20:46').waitFor()

  await page.getByRole('button', { name: 'Voir la journée' }).click()
  await at('20:47', 5)
  await page.getByRole('button', { name: 'Repas' }).click()
  const form = page.getByRole('dialog', { name: 'Repas' })
  await form.getByRole('button', { name: 'Lait' }).click()
  await form.getByRole('textbox', { name: 'Quantité bue, en ml' }).fill('90')
  await form.getByRole('button', { name: 'Enregistrer' }).click()
  await form.waitFor({ state: 'detached' })
  await page.waitForLoadState('networkidle')
  const milks = async () => ((await (await fetch(`${live.url}/api/state`, { headers: { cookie: `rendormi=${live.tokens.Papa}` } })).json()) as Snapshot).entries
    .filter((e) => e.kind === 'food' && Math.abs(e.start - inNight(day, '20:46')) < 6 * 3600e3)
  expect((await milks()).map((e) => e.data)).toEqual([{ meal: 'lait', ml: 90, place: 'maison' }])

  // The next bottle is another one.
  await at('23:30')
  await page.reload()
  await page.getByRole('button', { name: 'Lait', exact: true }).click()
  await page.getByRole('button', { name: 'Lait noté à 23:30' }).waitFor()
  await page.waitForLoadState('networkidle')
  expect((await milks()).length).toBe(2)
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('taking back « Levé » keeps the night, and deleting the night asks first', async () => {
  const day = addDays(lastNight, -20)
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  const at = (hhmm: string) => page.clock.setFixedTime(inNight(day, hhmm))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const nights = async () => {
    const state = await (await fetch(`${live.url}/api/state`, { headers: { cookie: `rendormi=${live.tokens.Papa}` } })).json() as Snapshot
    return state.entries.filter((e) => e.kind === 'sleep' && Math.abs(e.start - inNight(day, '19:30')) < 3600e3).map((e) => [e.start, e.end])
  }
  /** What the server ends up holding: the press is sent just after the screen changes. */
  const holds = async (want: (number | null)[][]) => {
    for (let i = 0; i < 40 && JSON.stringify(await nights()) !== JSON.stringify(want); i++) await Bun.sleep(50)
    expect(await nights()).toEqual(want)
  }
  await at('19:30')
  await page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await button('Il s’endort pour la nuit').click()
  await page.getByText('La nuit est en cours').waitFor()
  await at('07:11'); await page.reload()
  await button('Levé pour la journée').click()

  // The wrong getting up is taken back from its own line of the thread.
  await button('Ouvrir Le fil').click()
  const thread = page.getByRole('dialog', { name: 'Le fil' })
  // By its hours: the other tests of this file left nights of their own in the thread.
  await thread.getByRole('button', { name: /07:11.*Levé/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Nuit', exact: true })
  await sheet.getByRole('button', { name: 'Effacer le lever' }).waitFor()
  await page.waitForTimeout(400)
  await shot(page, '8-lever')
  await sheet.getByRole('button', { name: 'Effacer le lever' }).click()
  await holds([[inNight(day, '19:30'), null]])

  // The night runs again, so the right one can be noted.
  await at('07:20'); await page.reload()
  await button('Levé pour la journée').click()
  await holds([[inNight(day, '19:30'), inNight(day, '07:20')]])

  // The whole night goes only from its own line, and only once confirmed.
  if (!await thread.count()) await button('Ouvrir Le fil').click()
  await thread.getByRole('button', { name: /19:30.*Endormi pour la nuit.*07:20/ }).click()
  // Pressed twice in the same place: the second press must not confirm.
  const twice = (await sheet.getByRole('button', { name: 'Supprimer la nuit' }).boundingBox())!
  await page.mouse.dblclick(twice.x + twice.width / 2, twice.y + twice.height / 2)
  await holds([[inNight(day, '19:30'), inNight(day, '07:20')]])
  await sheet.getByRole('button', { name: 'Supprimer la nuit' }).click()
  await sheet.getByText('Toute la nuit sera effacée : le coucher de 19:30 et le lever de 07:20.').waitFor()
  await shot(page, '8-nuit')
  await sheet.getByRole('button', { name: 'Garder la nuit' }).click()
  await sheet.getByRole('button', { name: 'Enregistrer' }).waitFor()
  await holds([[inNight(day, '19:30'), inNight(day, '07:20')]])
  await sheet.getByRole('button', { name: 'Supprimer la nuit' }).click()
  await sheet.getByRole('button', { name: 'Oui, supprimer' }).click()
  await sheet.waitFor({ state: 'detached' })
  await holds([])
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('« Lait » asks how much, and that bottle counts once with the others', async () => {
  const day = addDays(lastNight, -30)
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  const at = (hhmm: string) => page.clock.setFixedTime(inNight(day, hhmm))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  /** The bottles the server ends up holding. */
  const holds = async (want: [string, number | undefined][]) => {
    const milks = async () => ((await (await fetch(`${live.url}/api/state`, { headers: { cookie: `rendormi=${live.tokens.Papa}` } })).json()) as Snapshot).entries
      .flatMap((e) => e.kind === 'food' && Math.abs(e.start - inNight(day, '20:10')) < 12 * 3600e3 ? [[hm(e.start), e.data.ml]] : [])
    for (let i = 0; i < 40 && JSON.stringify(await milks()) !== JSON.stringify(want); i++) await Bun.sleep(50)
    expect(await milks()).toEqual(want)
  }
  await at('20:10')
  await page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await button('Il s’endort pour la nuit').click()
  await page.getByText('La nuit est en cours').waitFor()
  await at('20:16')
  await button('Voir la journée').click()
  await button('Ouvrir Le fil').click()
  const thread = page.getByRole('dialog', { name: 'Le fil' }), sheet = page.getByRole('dialog', { name: 'Nuit', exact: true })
  const open = async () => { await thread.getByRole('button', { name: /Endormi pour la nuit.*En cours/i }).first().click(); await sheet.waitFor() }
  const how = sheet.getByRole('group', { name: 'Endormi comment' }), much = sheet.getByRole('textbox', { name: 'Quantité bue, en ml' })
  const save = async () => { await sheet.getByRole('button', { name: 'Enregistrer' }).click(); await sheet.waitFor({ state: 'detached' }) }
  await open()
  await how.getByRole('button', { name: 'Caresses' }).click()
  expect(await much.count()).toBe(0)
  await how.getByRole('button', { name: 'Lait' }).click()
  await much.fill('beaucoup')
  await sheet.getByRole('button', { name: 'Enregistrer' }).click()
  await sheet.getByText('La quantité est un nombre de ml, par exemple 120.').waitFor()
  await much.fill('120')
  await page.waitForTimeout(300)
  await shot(page, '10-lait-nuit')
  await save()
  await holds([['20:10', 120]])
  await thread.getByRole('button', { name: /20:10.*Lait.*120 ml/ }).waitFor()
  // Under « Endormi » comes the bottle, and between the two he was not asleep yet.
  expect(await thread.locator('li', { has: page.getByText('20:10', { exact: true }) }).evaluateAll((all) => all.map((li) => li.querySelector('b')!.textContent))).toEqual(['Endormi pour la nuit', 'Lait'])
  expect(await thread.locator('li', { hasText: '20:10Endormi pour la nuit' }).getAttribute('class')).not.toContain('below-asleep')
  await shot(page, '10-lait-fil')

  // Opened again it is there, and correcting the bedtime takes it along.
  await open()
  expect(await much.inputValue()).toBe('120')
  await much.fill('150')
  await sheet.getByLabel('Endormi', { exact: true }).fill('20:05')
  await save()
  await holds([['20:05', 150]])
  // Not milk after all, or milk nobody measured: no bottle is left behind.
  await open(); await how.getByRole('button', { name: 'Lait' }).click(); await save()
  await holds([])
  await open(); await how.getByRole('button', { name: 'Lait' }).click(); await save()
  await holds([])

  // A bottle already noted by itself is completed, never doubled.
  await page.reload()
  await at('20:12'); await button('Lait').click()
  await holds([['20:12', undefined]])
  await at('20:13'); await button('Voir la journée').click()
  if (!await thread.count()) await button('Ouvrir Le fil').click()
  await open()
  await sheet.getByRole('textbox', { name: 'Lait de 20:12, en ml' }).fill('90')
  await save()
  await holds([['20:12', 90]])
  await thread.getByRole('button', { name: 'Fermer' }).click()
  await thread.waitFor({ state: 'detached' })

  // In the morning, the same for a waking.
  await page.reload()
  await at('02:00'); await button('Réveillé').click()
  await at('02:30'); await button('Rendormi').click()
  await at('07:00'); await page.reload()
  await button('Levé pour la journée').click()
  await button('Ouvrir À relire').click()
  const card = page.locator('.wake-card'), drunk = card.getByRole('textbox', { name: 'Quantité bue, en ml' })
  await page.getByRole('textbox', { name: 'Lait de 20:12, en ml' }).waitFor()
  expect(await page.getByRole('textbox', { name: 'Lait de 20:12, en ml' }).count()).toBe(1)
  await card.getByRole('button', { name: 'Lait' }).click()
  await drunk.fill('60'); await drunk.blur()
  await holds([['20:12', 90], ['02:00', 60]])
  await shot(page, '10-lait-reveil')
  // Changed under the finger, then the whole answer taken back: nothing returns once the field is gone.
  await drunk.fill('70')
  await card.getByRole('button', { name: 'Lait' }).dispatchEvent('click')
  await drunk.waitFor({ state: 'detached' })
  await holds([['20:12', 90]])
  await card.getByRole('button', { name: 'Lait' }).click()
  await drunk.fill('80')
  await card.getByRole('button', { name: 'Supprimer' }).dispatchEvent('click')
  await card.waitFor({ state: 'detached' })
  await page.waitForLoadState('networkidle')
  await holds([['20:12', 90]])
  expect(errors).toEqual([])
  await context.close()
}, 40_000)

test('the milk of a nap and of a bedtime told in the morning, gone with the sleep it was told with', async () => {
  const day = addDays(lastNight, -40), next = addDays(day, 1)
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const holds = async (want: [string, number | undefined, string?][]) => {
    const milks = async () => ((await (await fetch(`${live.url}/api/state`, { headers: { cookie: `rendormi=${live.tokens.Papa}` } })).json()) as Snapshot).entries
      .flatMap((e) => e.kind === 'food' && e.start > instant(day, '08:00') && e.start < instant(next, '12:00') ? [[hm(e.start), e.data.ml, ...(e.data.place ? [e.data.place] : [])]] : [])
    for (let i = 0; i < 40 && JSON.stringify(await milks()) !== JSON.stringify(want); i++) await Bun.sleep(50)
    expect(await milks()).toEqual(want)
  }
  await page.clock.setFixedTime(instant(day, '15:00'))
  await page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await button('Sieste').click()
  const nap = page.getByRole('dialog', { name: 'Sieste', exact: true })
  await nap.getByLabel('Endormi', { exact: true }).fill('13:00')
  await nap.getByLabel('Réveillé', { exact: true }).fill('14:30')
  await nap.getByRole('button', { name: 'Lait' }).click()
  await nap.getByRole('textbox', { name: 'Quantité bue, en ml' }).fill('100 ml')
  await nap.getByRole('button', { name: 'Crèche' }).click()
  await nap.getByRole('button', { name: 'Enregistrer' }).click()
  await holds([['13:00', 100, 'creche']])

  await page.clock.setFixedTime(inNight(day, '20:10'))
  await page.reload()
  await button('Il s’endort pour la nuit').click()
  await page.getByText('La nuit est en cours').waitFor()
  await page.clock.setFixedTime(instant(next, '07:00')); await page.reload()
  await button('Levé pour la journée').click()
  await button('Ouvrir À relire').click()
  const how = page.getByRole('group', { name: 'Endormi comment' }), much = page.getByRole('textbox', { name: 'Quantité bue, en ml' })
  await how.getByRole('button', { name: 'Lait' }).click()
  await much.fill('180'); await much.blur()
  await holds([['13:00', 100, 'creche'], ['20:10', 180]])
  // It is the evening's bottle, not a milk of the night, even once the bedtime is corrected.
  await page.getByLabel('Endormi', { exact: true }).fill('19:50'); await page.getByLabel('Endormi', { exact: true }).blur()
  await holds([['13:00', 100, 'creche'], ['19:50', 180]])
  expect(await page.locator('pre').innerText()).toContain('- 19:50 Lait, 180 ml')
  expect(await page.locator('pre').innerText()).not.toContain('Lait la nuit')
  expect(await page.getByText('de la nuit', { exact: false }).filter({ hasText: /^(Le|L’autre) lait/ }).count()).toBe(0)
  await page.getByRole('button', { name: 'Fermer' }).click()

  await button('Ouvrir Le fil').click()
  await page.getByRole('dialog', { name: 'Le fil' }).getByRole('button', { name: /19:50.*Endormi pour la nuit/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Nuit', exact: true })
  await sheet.getByRole('button', { name: 'Supprimer la nuit' }).click()
  await sheet.getByText('Toute la nuit sera effacée : le coucher de 19:50, son lait et le lever de 07:00.').waitFor()
  await sheet.getByRole('button', { name: 'Oui, supprimer' }).click()
  await holds([['13:00', 100, 'creche']])
  expect(errors).toEqual([])
  await context.close()
}, 30_000)
