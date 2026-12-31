/**
 * The real models in the real app, brought from where every practice's app brings them. Apart from the other tests: it downloads up to 1 GB,
 * and needs Google Chrome with a graphics card and the voices of macOS. `bun run test:modeles`
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, devices, webkit, type Page } from 'playwright'
import type { Snapshot } from '../src/shared/types.ts'
import { startServer } from './server.ts'

const FROM = process.env.ENGINES!
let s: Awaited<ReturnType<typeof startServer>>
const SAID = 'Cette nuit il s’est réveillé à trois heures. Il a pleuré cinq minutes, puis il s’est rendormi tout seul dans son lit.'
let recording: ArrayBuffer
beforeAll(async () => {
  s = await startServer({ Papa: 'parent', Coach: 'coach' })
  const out = join(tmpdir(), `rendormi-voix-${Date.now()}`)
  Bun.spawnSync(['say', '-v', 'Thomas', '-o', `${out}.aiff`, SAID])
  Bun.spawnSync(['afconvert', '-f', 'mp4f', '-d', 'aac', '-c', '1', `${out}.aiff`, `${out}.m4a`])
  try { recording = await Bun.file(`${out}.m4a`).arrayBuffer() } finally { for (const end of ['aiff', 'm4a']) rmSync(`${out}.${end}`, { force: true }) }
}, 60_000)
afterAll(async () => { await s.stop() })

const words = (t: string) => t.toLowerCase().replace(/3 ?h(eures)?/g, 'trois heures').replace(/\b5\b/g, 'cinq').replace(/[^\p{L}]+/gu, ' ').trim()
const speak = async (who: string) => { const id = crypto.randomUUID(); expect((await fetch(`${s.url}/api/files/${id}?seconds=9`, { method: 'PUT', headers: { cookie: `rendormi=${s.tokens[who]}` }, body: recording })).status).toBe(200); return id }
const voice = async (id: string) => ((await (await fetch(`${s.url}/api/state`, { headers: { cookie: `rendormi=${s.tokens.Papa}` } })).json()) as Snapshot).voices.find((v) => v.id === id)!
async function writeDown(page: Page, who: string) {
  const id = await speak(who), asked: string[] = [], away = new Set<string>(), errors: string[] = []
  page.on('dialog', (d) => { asked.push(d.message()); void d.accept() })
  page.on('pageerror', (e) => errors.push(e.message))
  page.context().on('request', (r) => { const { origin, protocol } = new URL(r.url()); if (protocol !== 'blob:' && origin !== s.origin) away.add(`${r.method()} ${origin}`) })
  await page.goto(`${s.url}/#k=${s.tokens[who]}`)
  const from = Date.now()
  await page.locator('.t-voix').getByRole('button', { name: 'Mettre par écrit' }).first().click()
  for (let i = 0; i < 400 && !(await voice(id)).text; i++) {
    const why = await page.locator('.t-voix .error').allInnerTexts()
    if (why.length) throw new Error(why.join())
    await Bun.sleep(250)
  }
  const { text, engine } = await voice(id)
  console.log(who, engine, `${((Date.now() - from) / 1000).toFixed(1)} s, download included:`, text)
  expect(errors).toEqual([])
  // One other place, and only to take from it: the voice goes nowhere.
  expect([...away].every((a) => a === `GET ${FROM}`)).toBe(true)
  return { text: words(text ?? ''), engine, asked: asked.length }
}

test('on a computer, with the graphics card', async () => {
  const chrome = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-webgpu'] })
  try {
    const page = await (await chrome.newContext({ locale: 'fr-FR', viewport: { width: 1440, height: 900 } })).newPage()
    expect(await writeDown(page, 'Coach')).toEqual({ engine: 'nano', text: words(SAID), asked: 1 })
  } finally { await chrome.close() }
}, 150_000)

test('on a phone, the light one', async () => {
  // A window that keeps things: a private one has nowhere to put a model.
  const kept = mkdtempSync(join(tmpdir(), 'rendormi-telephone-')), { defaultBrowserType: _, ...iphone } = devices['iPhone 14']!
  const context = await webkit.launchPersistentContext(kept, { ...iphone, locale: 'fr-FR', timezoneId: 'Europe/Paris' })
  const page = context.pages()[0] ?? await context.newPage()
  try {
    const light = await writeDown(page, 'Papa')
    expect([light.engine, light.asked]).toEqual(['fr', 1])
    expect(light.text).toContain('pleuré cinq minutes')
  } finally {
    // This browser keeps the models outside of `kept`, 200 MB for each run.
    await page.evaluate(async () => { const d = await navigator.storage.getDirectory() as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }; for await (const k of d.keys()) await d.removeEntry(k, { recursive: true }) })
    await context.close()
    rmSync(kept, { recursive: true, force: true })
  }
}, 150_000)
