import { afterAll, beforeAll, expect, test } from 'bun:test'
import { addDays, dateOf, inNight, instant } from '../../src/shared/time.ts'
import type { Snapshot } from '../../src/shared/types.ts'
import { startServer } from '../server.ts'
import { closeBrowser, drag, phone, shot } from '../phone.ts'

const today = dateOf(Date.now())
let live: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { live = await startServer({ Papa: 'parent', Maman: 'parent', Coach: 'coach' }) }, 60_000)
afterAll(async () => { await closeBrowser(); await live.stop() })

const cookie = () => ({ cookie: `rendormi=${live.tokens.Maman}` })
/** The other parent notes something on her own phone. */
const maman = async (...ops: object[]) => {
  const r = await fetch(`${live.url}/api/ops`, { method: 'POST', headers: cookie(), body: JSON.stringify({ ops: ops.map((o) => ({ id: crypto.randomUUID(), ...o })) }) })
  expect((await r.json() as { results: { ok: boolean }[] }).results.every((x) => x.ok)).toBe(true)
}
const noted = async () => (await (await fetch(`${live.url}/api/state`, { headers: cookie() })).json() as Snapshot).entries
/** A phone left on the table: from here on, nothing on it is touched. Requests must reach the test, not the app's own copy. */
async function open(who: string, ts: number) {
  const p = await phone({ serviceWorkers: 'block' })
  await p.page.clock.setFixedTime(ts)
  await p.page.goto(`${live.url}/#k=${live.tokens[who]}`)
  await p.page.getByRole('button', { name: /Il s’endort|Il se réveille|Réveillé|Ouvrir Le fil/ }).first().waitFor()
  return p
}
const soon = { timeout: 5_000 }

test('a link opened while the network comes and goes still opens the journal', async () => {
  const { page, context } = await phone({ serviceWorkers: 'block' })
  // The phone finds its network again just as the link is being recognised.
  await page.route('**/api/session', async (r) => { await page.evaluate(() => dispatchEvent(new Event('online'))); await Bun.sleep(300); await r.continue() })
  // What it asked meanwhile, as a stranger, is answered last.
  await page.route('**/api/enter', async (r) => { await Bun.sleep(900); await r.continue() })
  await page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await page.getByRole('button', { name: /Il s’endort|Il se réveille|Réveillé|Ouvrir Le fil/ }).first().waitFor(soon)
  await context.close()
})

test('what one parent notes shows on the other screens by itself', async () => {
  const at = instant(addDays(today, -3), '14:00')
  const [papa, coach] = await Promise.all([open('Papa', at), open('Coach', at)])
  await maman({ type: 'tap', action: 'down', at })
  await Promise.all([papa.page.getByText('Il fait la sieste').waitFor(soon), coach.page.getByText('Il dort').waitFor(soon)])

  // A finger already on its way when the button changes must not start the opposite.
  await papa.page.evaluate(() => {
    const button = () => document.querySelector<HTMLButtonElement>('.now-tile .act')!
    new MutationObserver((_, o) => { if (button().textContent === 'Il s’endort') { o.disconnect(); button().click() } })
      .observe(document.querySelector('.now-tile')!, { childList: true, characterData: true, subtree: true })
  })
  await Promise.all([papa, coach].map((p) => p.page.clock.setFixedTime(at + 40 * 60_000)))
  await maman({ type: 'tap', action: 'awake', at: at + 40 * 60_000 })
  await papa.page.getByRole('button', { name: 'Il s’endort' }).waitFor(soon)
  await papa.page.waitForTimeout(1_000)
  expect((await noted()).filter((e) => e.kind === 'sleep').map((e) => [e.start, e.end])).toEqual([[at, at + 40 * 60_000]])
  // Once the new button has been seen, it works.
  await papa.page.clock.setFixedTime(at + 41 * 60_000)
  await papa.page.getByRole('button', { name: 'Il s’endort' }).click()
  await papa.page.getByText('Il fait la sieste').waitFor()
  expect([...papa.errors, ...coach.errors]).toEqual([])
  await papa.context.close(); await coach.context.close()
}, 40_000)

test('fresh data never takes away what is being typed', async () => {
  const night = addDays(today, -8)
  const { page, context, errors } = await open('Papa', inNight(night, '19:28'))
  await page.getByRole('button', { name: 'Repas' }).click()
  const form = page.getByRole('dialog', { name: 'Repas' })
  await form.getByRole('textbox', { name: 'Quoi ?' }).fill('Purée, un demi-yaourt')
  await maman({ type: 'tap', action: 'down', at: inNight(night, '19:28') })
  await page.locator('.now-tile').getByText('Il dort').waitFor({ state: 'attached', ...soon })
  expect(await form.getByRole('textbox', { name: 'Quoi ?' }).inputValue()).toBe('Purée, un demi-yaourt')
  await form.getByRole('button', { name: 'Enregistrer' }).click()
  // The night screen waited for the form to close.
  await page.getByText('La nuit est en cours').waitFor(soon)
  await page.waitForLoadState('networkidle')
  expect((await noted()).some((e) => e.kind === 'food' && e.data.text === 'Purée, un demi-yaourt')).toBe(true)

  // In the morning review: words half written, while the other parent completes the same context and the getting up.
  await page.clock.setFixedTime(inNight(night, '09:30'))
  await page.reload()
  await page.getByRole('button', { name: 'Ouvrir À relire' }).click()
  const words = page.getByLabel('Autre chose à dire ?')
  await words.fill('Il a toussé')
  const sleep = (await noted()).find((e) => e.start === inNight(night, '19:28') && e.kind === 'sleep')!
  await maman(
    { type: 'entry.put', at: inNight(night, '09:30'), entry: { id: `ctx-${night}`, kind: 'note', start: instant(night, '12:00'), end: null, data: { text: '', tags: ['dents'] } } },
    { type: 'entry.patch', at: inNight(night, '09:30'), entryId: sleep.id, kind: 'sleep', set: { end: inNight(night, '07:05') } })
  await page.getByRole('group', { name: 'Contexte' }).getByRole('button', { name: 'Dents', pressed: true }).waitFor(soon)
  expect(await page.getByLabel('Levé').inputValue()).toBe('07:05')
  expect(await words.inputValue()).toBe('Il a toussé')
  await words.blur()
  await page.waitForLoadState('networkidle')
  for (let i = 0; i < 40 && !(await noted()).some((e) => e.kind === 'note' && e.data.text); i++) await Bun.sleep(50)
  expect((await noted()).find((e) => e.id === `ctx-${night}`)?.data).toMatchObject({ text: 'Il a toussé', tags: ['dents'] })
  expect(errors).toEqual([])
  await context.close()
}, 40_000)

test('a phone woken up with a frozen request is fresh within a second or two', async () => {
  const at = instant(addDays(today, -13), '14:00')
  const { page, context } = await open('Papa', at)
  // iOS froze the app in the middle of a request, which will never be answered.
  let asked = 0
  await page.route('**/api/state*', async (r) => { if (asked++) await r.continue() })
  for (let i = 0; i < 100 && !asked; i++) await Bun.sleep(50)
  expect(asked).toBe(1)
  await maman({ type: 'tap', action: 'down', at })
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')) })
  await page.getByText('Il fait la sieste').waitFor({ timeout: 2_000 })
  expect(await page.getByText('Hors ligne').count()).toBe(0)
  await context.close()
}, 30_000)

test('nothing is asked while the app is out of sight', async () => {
  const { page, context } = await open('Papa', instant(addDays(today, -13), '18:00'))
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }))
  await page.waitForTimeout(500)
  let asked = 0
  page.on('request', (r) => { if (r.url().includes('/api/')) asked++ })
  await page.waitForTimeout(7_000)
  expect(asked).toBe(0)
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')) })
  await page.waitForTimeout(500)
  expect(asked).toBe(1)
  await context.close()
}, 30_000)

test('pulling down asks at once, on the board, in an open view and at night', async () => {
  const day = addDays(today, -18)
  const { page, context, errors } = await open('Papa', instant(day, '14:00'))
  let asked = 0, silent = true, broken = false
  // The app's own requests get no answer, so only the gesture can bring something new.
  await page.route('**/api/state*', async (r) => { asked++; if (broken) await r.abort(); else if (!silent) await r.continue() })
  const pill = page.locator('.pull')
  const quiet = async () => { silent = true; await page.locator('.pull.is-idle').waitFor({ state: 'attached' }); const n = asked; for (let i = 0; i < 100 && asked === n; i++) await Bun.sleep(50); return asked }

  await maman({ type: 'tap', action: 'down', at: instant(day, '14:00') })
  let before = await quiet()
  // Too short, sideways, or from the middle of the page: nothing.
  await drag(page, '.now-tile', 60)
  await drag(page, '.now-tile', 130, { dx: 200 })
  await page.evaluate(() => scrollTo(0, 200))
  await drag(page, '.t-fil', 200)
  await page.evaluate(() => scrollTo(0, 0))
  expect(await page.locator('.pull.is-idle').count()).toBe(1)
  expect(asked).toBe(before)

  silent = false
  await drag(page, '.now-tile', 180, { hold: true })
  await pill.getByText('Relâche pour actualiser').waitFor()
  await shot(page, '9-tirer')
  await page.evaluate(() => document.querySelector('.now-tile')!.dispatchEvent(new Event('touchend', { bubbles: true })))
  await page.getByText('Il fait la sieste').waitFor({ timeout: 1_500 })
  await pill.getByText('À jour').waitFor()

  // In an open view, over it.
  await page.clock.setFixedTime(instant(day, '15:00'))
  await page.getByRole('button', { name: 'Ouvrir Le fil' }).click()
  const thread = page.getByRole('dialog', { name: 'Le fil' })
  await thread.waitFor()
  before = await quiet()
  await maman({ type: 'tap', action: 'awake', at: instant(day, '15:00') })
  silent = false
  await drag(page, '.grown .in', 180, { hold: true })
  await pill.getByText('Relâche pour actualiser').waitFor()
  await page.waitForTimeout(300)
  await shot(page, '9-tirer-fil')
  await page.evaluate(() => document.querySelector('.grown .in')!.dispatchEvent(new Event('touchend', { bubbles: true })))
  await thread.getByText('Fin de sieste').waitFor({ timeout: 1_500 })

  // Never while writing: the form keeps the gesture and the words.
  await thread.getByText('Fin de sieste').click()
  await page.locator('.pull.is-idle').waitFor({ state: 'attached' })
  await drag(page, '.sheet-in', 200)
  expect(await page.locator('.pull.is-idle').count()).toBe(1)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: 'Sieste' }).waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await thread.waitFor({ state: 'detached' })

  // No network: it says so.
  broken = true
  await drag(page, '.now-tile', 180)
  await pill.getByText('Pas de réseau').waitFor()
  broken = false
  await page.locator('.pull.is-idle').waitFor({ state: 'attached' })

  await page.clock.setFixedTime(inNight(day, '23:30'))
  await page.reload()
  await page.getByRole('button', { name: 'Réveillé' }).waitFor()
  await drag(page, '.night', 180, { hold: true })
  await pill.getByText('Relâche pour actualiser').waitFor()
  await shot(page, '9-tirer-nuit')
  expect(errors).toEqual([])
  await context.close()
}, 60_000)
