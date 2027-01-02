import { afterAll, beforeAll, expect, test } from 'bun:test'
import { devices } from 'playwright'
import { byDay, closeBrowser, phone, shot } from '../phone.ts'
import { startServer } from '../server.ts'

/** The browser is not Chrome, but the page only reads what it says of itself. The rest was checked on a real Android. */
const { defaultBrowserType: _, ...pixel } = devices['Pixel 7']!
let s: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { s = await startServer({ Papa: 'parent' }) }, 60_000)
afterAll(async () => { await closeBrowser(); await s.stop() })
const open = async (opts = {}) => {
  const it = await phone({ ...pixel, permissions: [], ...opts })
  await byDay(it.page)
  await it.page.goto(`${s.url}/#k=${s.tokens.Papa}`)
  await it.page.locator('.board').waitFor()
  return it
}

test('on Android, the app offers to install itself, and says how when it cannot', async () => {
  const { page, context, errors } = await open()
  await page.getByRole('button', { name: 'Réglages' }).click()
  await page.getByText('Dans Chrome, touche les trois points').waitFor()
  // The phone's own question, lent by Chrome.
  await page.evaluate(() => { dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => { (window as { asked?: number }).asked = 1; return { outcome: 'dismissed' } } })) })
  await page.getByRole('button', { name: 'Installer l’app' }).click()
  expect(await page.evaluate(() => (window as { asked?: number }).asked)).toBe(1)
  // Refused once, it cannot be asked again: the words are back.
  await page.getByText('Dans Chrome, touche les trois points').waitFor()
  await page.evaluate(() => { dispatchEvent(new Event('appinstalled')) })
  await page.getByText('L’app s’installe').waitFor()
  await page.getByRole('group', { name: 'Ton appareil' }).getByRole('button', { name: 'iPhone, iPad' }).click()
  await page.getByText('Dans Safari, touche les trois points').waitFor()
  await shot(page, 'android-reglages')
  expect(errors).toEqual([])
  await context.close()
}, 40_000)

test('the line to copy notes a waking, as the app that reads it would send it', async () => {
  const { page, context, errors } = await open()
  await page.getByRole('button', { name: 'Réglages' }).click()
  await page.getByRole('button', { name: 'Créer mon code raccourci' }).click()
  const line = await page.locator('ol code.code').innerText()
  const [, head, url] = line.match(/^curl -X POST -H "Authorization: ([^"]+)" (\S+)$/)!
  const r = await fetch(url!, { method: 'POST', headers: { authorization: head! } })
  expect([r.status, await r.text()]).toEqual([200, expect.stringMatching(/^Noté/)])
  expect(errors).toEqual([])
  await context.close()
}, 40_000)

test('the shortcut of the icon opens the night screen at any hour, over anything, and only once', async () => {
  const { page, context, errors } = await open(), leave = page.getByRole('button', { name: 'Voir la journée' })
  await page.goto('about:blank')
  await page.goto(`${s.url}/#nuit`)
  await leave.click()
  await page.locator('.board').waitFor()
  await page.reload()
  await page.locator('.board').waitFor()
  await page.getByRole('button', { name: 'Réglages' }).click()
  await page.evaluate(() => { location.hash = '#nuit' })
  await leave.click()
  await page.locator('.board').waitFor()
  await page.waitForFunction(() => !document.querySelector('.grown'))
  expect(new URL(page.url()).hash).toBe('')
  expect(errors).toEqual([])
  await context.close()
}, 40_000)
