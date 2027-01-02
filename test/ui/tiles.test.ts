import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Page } from 'playwright'
import { addDays, dateOf, inNight } from '../../src/shared/time.ts'
import { startServer } from '../server.ts'
import { closeBrowser, phone } from '../phone.ts'
import { demoOps } from '../../src/shared/demo.ts'

const today = dateOf(Date.now())
let live: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => {
  live = await startServer({ Papa: 'parent' })
  await fetch(`${live.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${live.tokens.Papa}` }, body: JSON.stringify({ ops: demoOps(today) }) })
}, 60_000)
afterAll(async () => { await closeBrowser(); await live.stop() })

async function board(opts: object = {}) {
  const p = await phone({ serviceWorkers: 'block', ...opts })
  await p.page.clock.setFixedTime(inNight(addDays(today, -1), '10:00'))
  await p.page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await p.page.getByRole('button', { name: 'Ouvrir Le fil' }).waitFor()
  return p
}
/** What moves on the page, and which properties. */
const moving = (page: Page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').flatMap((a) =>
  (a.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k).filter((x) => !['offset', 'computedOffset', 'easing', 'composite'].includes(x)))))
const press = (page: Page, name: string) => page.evaluate((name) => document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!.click(), name)
const free = (page: Page) => page.locator('.grown').waitFor({ state: 'detached' })

test('a tile grows and goes back with nothing but layers that move, so no frame waits for the page', async () => {
  const { context, page, errors } = await board()
  for (const name of ['Ouvrir Le fil', 'Ouvrir Jours et nuits', 'Réglages']) {
    await press(page, name)
    const opening = await moving(page)
    expect(opening.length).toBeGreaterThan(0)
    expect(opening.filter((x) => x !== 'transform' && x !== 'opacity')).toEqual([])
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
    // It rests exactly where the page puts it: six pixels from the edges.
    expect(await page.locator('.pane').evaluate((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, innerWidth - r.right, innerHeight - r.bottom].map(Math.round) })).toEqual([6, 6, 6, 6])
    await press(page, 'Fermer')
    const closing = await moving(page)
    expect(closing.length).toBeGreaterThan(0)
    expect(closing.filter((x) => x !== 'transform' && x !== 'opacity')).toEqual([])
    await free(page)
  }
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('closed while it opens, twice in a row or with the back gesture, it always lands on the board', async () => {
  const { context, page, errors } = await board()
  await press(page, 'Ouvrir Le fil')
  await page.waitForTimeout(80)
  await press(page, 'Fermer')
  await free(page)
  expect(page.url()).toBe(`${live.url}/`)

  // The second press must not go back one page too far.
  await press(page, 'Ouvrir Le fil')
  await page.waitForTimeout(400)
  await page.evaluate(() => { const b = document.querySelector<HTMLElement>('.grown [aria-label="Fermer"]')!; b.click(); b.click() })
  await free(page)
  await page.waitForTimeout(200)
  expect(page.url()).toBe(`${live.url}/`)
  await page.getByRole('button', { name: 'Ouvrir Le fil' }).click()
  await page.getByRole('dialog', { name: 'Le fil' }).waitFor()

  await page.goBack()
  await free(page)
  await page.goForward()
  await page.getByRole('dialog', { name: 'Le fil' }).waitFor()
  // A notification shows another tile in the window already open: it closes into that one.
  await page.evaluate(() => { location.hash = '#consigne' })
  await page.getByRole('dialog', { name: 'Consignes' }).waitFor()
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
  await press(page, 'Fermer')
  // Held as soon as it starts, however long the page takes to start it.
  await page.waitForFunction(() => {
    const moves = document.getAnimations().filter((a) => a.playState === 'running' && (a.effect as KeyframeEffect).target?.closest('.grown'))
    for (const a of moves) { a.pause(); a.currentTime = 219.9 }
    return moves.length
  })
  const [to, tile] = await page.evaluate(() => {
    return ['.pane', '.t-consigne'].map((s) => { const r = document.querySelector(s)!.getBoundingClientRect(); return [r.left, r.top].map(Math.round) })
  })
  expect(to).toEqual(tile!)
  await page.evaluate(() => { for (const a of document.getAnimations()) a.finish() })
  await page.getByRole('dialog', { name: 'Consignes' }).waitFor({ state: 'detached' })
  await page.goto(`${live.url}/#fil`)
  // Opened from its address, it has nowhere to go back to.
  await page.reload()
  await page.getByRole('dialog', { name: 'Le fil' }).waitFor()
  expect(await moving(page)).toEqual([])
  await page.getByRole('dialog', { name: 'Le fil' }).getByRole('button', { name: 'Fermer' }).click()
  await free(page)
  await page.getByRole('button', { name: 'Repas', exact: true }).click()
  await page.getByRole('dialog', { name: 'Repas' }).waitFor()
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('with reduced motion, a tile just opens', async () => {
  const { context, page, errors } = await board({ reducedMotion: 'reduce' })
  await press(page, 'Ouvrir Le fil')
  await page.getByRole('dialog', { name: 'Le fil' }).waitFor()
  expect(await moving(page)).toEqual([])
  await press(page, 'Fermer')
  await free(page)
  expect(errors).toEqual([])
  await context.close()
}, 20_000)
