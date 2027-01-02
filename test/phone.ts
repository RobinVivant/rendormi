import { mkdirSync } from 'node:fs'
import { devices, webkit, type Browser, type Page } from 'playwright'
import { dateOf, inNight } from '../src/shared/time.ts'

const OUT = 'test-output'
/** GitHub's computers are several times slower, and a red run there keeps a version from going online. */
export const PATIENCE = process.env.CI ? 20_000 : 6_000
/** Kept as a promise, so tests that start together share it. */
let browser: Promise<Browser> | undefined
let shooting = false

/** An iPhone-sized WebKit page that remembers every script error. */
export async function phone(opts: object = {}) {
  mkdirSync(OUT, { recursive: true })
  browser ??= webkit.launch()
  const context = await (await browser).newContext({ ...devices['iPhone 14'], locale: 'fr-FR', timezoneId: 'Europe/Paris', ...opts })
  context.setDefaultTimeout(PATIENCE)
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() !== 'error' || /Failed to load|network|offline/i.test(m.text())) return
    // Playwright injects a stylesheet to take a picture, and the page's policy refuses it.
    if (shooting && m.text().startsWith('Refused to apply a stylesheet')) return
    errors.push(m.text())
  })
  return { context, page, errors }
}
/** The next test file of the same run opens a new one. */
export async function closeBrowser() {
  await (await browser)?.close()
  browser = undefined
}
/** Ten in the morning, after all that was just written. In the evening a parent's phone opens on the night screen, and these tests run at any hour. */
export const byDay = (page: Page) => page.clock.setFixedTime(inNight(dateOf(Date.now()), '10:00'))
/** What a parent answers the first time a real link is opened. */
export const sayYes = (page: Page) => page.getByRole('button', { name: 'Je suis d’accord' }).click()
/** One finger drawn down the screen from the middle of `on`, then let go unless `hold`. */
export const drag = (page: Page, on: string, dy: number, { dx = 0, hold = false } = {}) => page.evaluate(async ([on, dy, dx, hold]) => {
  const target = [...document.querySelectorAll(on)].at(-1)!
  const box = target.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + Math.min(40, box.height / 2)
  const send = (type: string, at: number) => {
    // This WebKit has no Touch to build: an event that reads the same.
    const touches = type === 'touchend' ? [] : [{ clientX: x + dx * at, clientY: y + dy * at }]
    target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches }))
  }
  send('touchstart', 0)
  for (let i = 1; i <= 12; i++) { send('touchmove', i / 12); await new Promise(requestAnimationFrame) }
  if (!hold) send('touchend', 1)
}, [on, dy, dx, hold] as const)
export async function shot(page: Page, name: string) {
  shooting = true
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
  shooting = false
}
