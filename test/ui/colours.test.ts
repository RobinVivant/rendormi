import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Page } from 'playwright'
import { addDays, dateOf, instant } from '../../src/shared/time.ts'
import type { SleepEntry, Snapshot } from '../../src/shared/types.ts'
import { startServer } from '../server.ts'
import { closeBrowser, phone, shot } from '../phone.ts'

const day = addDays(dateOf(Date.now()), -1)
let live: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { live = await startServer({ Papa: 'parent', Coach: 'coach' }) }, 60_000)
afterAll(async () => { await closeBrowser(); await live.stop() })
const as = (who: string) => ({ cookie: `rendormi=${live.tokens[who]}` })
const post = (who: string, ...ops: object[]) => fetch(`${live.url}/api/ops`, { method: 'POST', headers: as(who), body: JSON.stringify({ ops: ops.map((o) => ({ id: crypto.randomUUID(), at: instant(day, '09:00'), ...o })) }) })
const naps = async () => (await (await fetch(`${live.url}/api/state`, { headers: as('Papa') })).json() as Snapshot).entries.filter((e): e is SleepEntry => e.kind === 'sleep')
/** The press leaves on its own: wait for it, not for a quiet network, which can come before. */
const mood = async (kept: string | undefined) => { for (let i = 0; i < 50 && (await naps())[0]!.data.mood !== kept; i++) await Bun.sleep(100); return (await naps())[0]!.data.mood }

test('how he woke up is one press on the board, and reads the same everywhere', async () => {
  const { page, errors } = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  const at = (h: string) => page.clock.setFixedTime(instant(day, h))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const choice = page.getByRole('group', { name: 'Il s’est réveillé comment' })
  await at('13:00')
  await page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await button('Il s’endort').click()
  await button('Il se réveille').waitFor()
  expect(await choice.count()).toBe(0)
  await at('13:50')
  await page.waitForTimeout(600)
  await button('Il se réveille').click()
  await choice.getByRole('button', { name: 'Pleurs', exact: true }).click()
  expect(await mood('pleurs')).toBe('pleurs')
  // Pressed twice, it stays: nothing here takes it back by accident.
  await choice.getByRole('button', { name: 'Pleurs', exact: true }).dblclick()
  await choice.getByRole('button', { name: 'Pleurs', exact: true, pressed: true }).waitFor()
  await shot(page, 'reveil-comment')
  await button('Ouvrir Le fil').click()
  await page.getByText('après 50 min, pleurs').last().waitFor()
  // Corrected from the thread, then taken back.
  await page.locator('.grown .thread button', { hasText: 'Fin de sieste' }).click()
  const how = page.getByRole('dialog', { name: 'Sieste' }).getByRole('group', { name: 'Réveillé comment' })
  await how.getByRole('button', { name: 'Pleurs', exact: true }).click()
  await button('Enregistrer').click()
  await page.getByText(/^après 50 min$/).last().waitFor()
  expect(await mood(undefined)).toBeUndefined()
  await page.getByRole('dialog', { name: 'Le fil' }).getByRole('button', { name: 'Fermer' }).click()
  // Two hours later it is no longer news.
  await at('16:00')
  await page.reload()
  await button('Il s’endort').waitFor()
  expect(await choice.count()).toBe(0)
  expect(errors).toEqual([])
}, 30_000)

/** Contrast between a text and what is really behind it. */
const contrast = (page: Page, on: string, layer?: string) => page.evaluate(([on, layer]) => {
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  const over = (colours: string[]) => { c.clearRect(0, 0, 1, 1); for (const x of colours) { c.fillStyle = x; c.fillRect(0, 0, 1, 1) } return [...c.getImageData(0, 0, 1, 1).data] }
  const light = (rgb: number[]) => { const [r, g, b] = rgb.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const e = [...document.querySelectorAll(on!)].at(-1)!
  const behind: string[] = []
  for (let x: Element | null = e; x; x = x.parentElement) behind.unshift(...[getComputedStyle(x).backgroundColor, ...(layer && x.matches(layer) ? [getComputedStyle(x, '::before').backgroundColor] : [])])
  const back = over(behind), [a, b] = [light(over([...behind, getComputedStyle(e).color])), light(back)]
  return { ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), yellow: back[2]! < Math.min(back[0]!, back[1]!) * 0.7 }
}, [on, layer] as const)

for (const scheme of ['light', 'dark'] as const) test(`a plan is on yellow and easy to read, ${scheme}`, async () => {
  await post('Coach', { type: 'plan.put', plan: { id: 'p', from: day, text: 'Volets fermés pour la sieste' } }, { type: 'plan.put', plan: { id: 'q', from: day, text: 'Combien de laits ?', asks: true } })
  const { page, errors } = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: scheme })
  await page.clock.setFixedTime(instant(day, '16:00'))
  await page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await page.locator('.t-consigne .plan-text').waitFor()
  const wrong: string[] = []
  const check = async (on: string, layer?: string) => { const { ratio, yellow } = await contrast(page, on, layer); if (ratio < 4.5 || !yellow) wrong.push(`${on} ${ratio.toFixed(1)} ${yellow}`) }
  for (const on of ['.t-consigne .plan-text', '.t-consigne h2', '.t-consigne .asked', '.t-consigne .empty', '.notice.is-plan']) await check(on)
  await check('.t-fil .m-plan b', '.m-plan > *')
  await shot(page, `consigne-${scheme}`)
  await page.getByRole('button', { name: 'Ouvrir Le fil' }).click()
  await check('.grown .m-plan span', '.m-plan > *')
  await page.getByRole('dialog', { name: 'Le fil' }).getByRole('button', { name: 'Fermer' }).click()
  await page.getByRole('button', { name: 'Ouvrir Consigne' }).click()
  await check('.plans .is-plan span'); await check('.plans .is-plan time')
  // A question asks nothing of the night: it keeps the plain colour.
  expect((await contrast(page, '.plans li:not(.is-plan) span')).yellow).toBe(false)
  await page.locator('.plans .is-plan button').click()
  await check('.plan.is-plan > .words')
  expect(wrong).toEqual([])
  expect(errors).toEqual([])
}, 30_000)
