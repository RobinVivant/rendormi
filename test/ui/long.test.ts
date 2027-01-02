import { afterAll, beforeAll, expect, test } from 'bun:test'
import { webkit, type Browser, type Page } from 'playwright'
import { PACKS, shelf } from '../../src/shared/engines.ts'
import type { Snapshot } from '../../src/shared/types.ts'
import { startServer } from '../server.ts'
import { PATIENCE, byDay, shot } from '../phone.ts'

/** A long note against an engine that falls. The engine is replaced: it says which seconds it was given, so a hole or a repeat shows. */
let live: Awaited<ReturnType<typeof startServer>>, safari: Browser
beforeAll(async () => { live = await startServer({ Papa: 'parent', Coach: 'coach' }); safari = await webkit.launch() }, 60_000)
afterAll(async () => { await safari.close(); await live.stop() })

const state = async () => (await (await fetch(`${live.url}/api/state`, { headers: { cookie: `rendormi=${live.tokens.Papa}` } })).json()) as Snapshot
const voice = async (id: string) => (await state()).voices.find((v) => v.id === id)!
const written = async (id: string) => { for (let i = 0; i < 250 && !(await voice(id)).text; i++) await Bun.sleep(100); return voice(id) }
/** Every second heard once, in order, a few at a time. */
function whole(text: string, seconds: number) {
  const pieces = [...text.matchAll(/(nano|fr)([\d.]+)-([\d.]+)/g)].map((m) => ({ by: m[1], from: Number(m[2]), to: Number(m[3]) }))
  expect(pieces[0]!.from).toBe(0)
  expect(pieces.at(-1)!.to).toBeCloseTo(seconds, 1)
  for (const [n, p] of pieces.entries()) {
    expect(p.to - p.from).toBeLessThanOrEqual(7.01)
    if (n) expect(p.from).toBeCloseTo(pieces[n - 1]!.to, 1)
  }
  return pieces
}

/** What the engine does with a piece it does not write. */
type Trouble = 'fall' | 'silence' | false
async function phone(seconds: number, trouble: string, who = 'Papa') {
  const id = crypto.randomUUID(), sound = new Uint8Array(64)
  sound.set([0, 0, 0, 24, ...new TextEncoder().encode('ftypM4A ')])
  expect((await fetch(`${live.url}/api/files/${id}?seconds=${seconds}`, { method: 'PUT', headers: { cookie: `rendormi=${live.tokens[who]}` }, body: sound })).status).toBe(200)
  const context = await safari.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await context.newPage(), errors: string[] = [], started: string[] = []
  page.setDefaultTimeout(Math.max(8_000, PATIENCE))
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => void d.accept())
  // Each moment of the sound holds its own second. Both models are here, and the precise one was chosen.
  await page.addInitScript(({ seconds, shelves }) => {
    if (location.protocol === 'about:') return
    Object.defineProperty(navigator, 'gpu', { value: { requestAdapter: async () => ({ features: new Set(['shader-f16']) }) } })
    OfflineAudioContext.prototype.decodeAudioData = async () => ({ getChannelData: () => Float32Array.from({ length: seconds * 16000 }, (_, i) => i / 16000) }) as unknown as AudioBuffer
    // No copy of the app is kept here, and coming back on screen looks for a new one.
    ServiceWorkerContainer.prototype.register = async () => ({ update: async () => { /* none */ } }) as unknown as ServiceWorkerRegistration
    // A minute and a half of patience, in a blink. And a way to take the engine from outside.
    const later = window.setTimeout, Real = window.Worker
    Object.assign(window, {
      setTimeout: (f: () => void, ms: number) => later(f, ms === 90_000 ? 1500 : ms),
      Worker: class extends Real { constructor(u: string | URL, o?: WorkerOptions) { super(u, o); Object.assign(window, { taken: () => this.dispatchEvent(new ErrorEvent('error', { message: 'carte reprise' })) }) } },
    })
    // A window that keeps nothing forgets its files between two openings.
    const { getDirectory } = StorageManager.prototype, sizes = new Map(shelves)
    StorageManager.prototype.getDirectory = async function () {
      const root = await getDirectory.call(this).catch(() => null)
      return { getDirectoryHandle: async (name: string, o?: FileSystemGetDirectoryOptions) => {
        if (!sizes.has(name)) { if (root) return root.getDirectoryHandle(name, o); throw new DOMException('absent', 'NotFoundError') }
        return { values: async function* () { yield { getFile: async () => ({ size: sizes.get(name)! }) } } }
      } } as unknown as FileSystemDirectoryHandle
    }
    if (localStorage.getItem('prêt')) return
    localStorage.setItem('prêt', '1')
    localStorage.setItem('rendormi.modele', 'nano')
  }, { seconds, shelves: [PACKS.fr, PACKS.nano].map((p) => [shelf(p), p.size] as const) })
  let now = trouble
  await page.route('**/a/ecoute-*/*.js', (r) => {
    const by = r.request().url().endsWith('small.js') ? 'fr' : 'nano'
    started.push(by)
    return r.fulfill({ contentType: 'text/javascript', body: `let n = 0
      onmessage = ({ data }) => {
        if (!n) postMessage({ kind: 'loading' })
        const by = '${by}', from = data[0], what = (${now})({ n: n++, from, by })
        if (what === 'fall') postMessage({ kind: 'failed', why: 'carte perdue' })
        else if (!what) setTimeout(() => postMessage({ kind: 'said', text: by + from.toFixed(2) + '-' + data.at(-1).toFixed(2) }), 20)
      }` })
  })
  await byDay(page)
  const open = async () => { await page.goto(`${live.url}/#k=${live.tokens.Papa}`); await page.locator('.t-voix').waitFor() }
  return { id, page, errors, started, open, trouble: (t: string) => { now = t }, close: async () => {
    await context.close()
    // The next phone would write it again.
    await fetch(`${live.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${live.tokens.Papa}` }, body: JSON.stringify({ ops: [{ id: crypto.randomUUID(), at: Date.now(), type: 'voice.delete', voiceId: id }] }) })
  } }
}
/** `n`: how many pieces this worker was given before, `from`: the first second of this one. */
const does = (f: (x: { n: number; from: number; by: string }) => Trouble) => String(f)
/** The phone closes the app without a word, which leaves the mark of the model in memory. */
async function killed(page: Page) {
  await page.evaluate(() => {
    const set = Storage.prototype.setItem, gone = Storage.prototype.removeItem
    Storage.prototype.setItem = function (k, v) { if (k !== 'rendormi.ecoute@' + location.pathname.split('/')[2]) set.call(this, k, v) }
    Storage.prototype.removeItem = function (k) { if (k !== 'rendormi.ecoute@' + location.pathname.split('/')[2]) gone.call(this, k) }
  })
  await page.goto('about:blank')
}
const kept = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('rendormi.encours@' + location.pathname.split('/')[2]) ?? 'null') as { at: number; engine: string; closed: boolean } | null)

test('ten minutes are written whole by an engine that falls every few pieces', async () => {
  const p = await phone(600, does(({ n }) => n === 19 && 'fall'))
  await p.open()
  await p.page.locator('.t-voix').getByText(/^Transcription, \d+ %$/).waitFor()
  await shot(p.page, '16-longue')
  const v = await written(p.id)
  expect(v.engine).toBe('nano')
  expect(whole(v.text!, 600).length).toBeGreaterThan(85)
  expect(p.started.length).toBeGreaterThan(4)
  // Nothing is left behind, and the precise model stays.
  expect(await kept(p.page)).toBeNull()
  expect(await p.page.evaluate(() => [localStorage.getItem('rendormi.modele'), localStorage.getItem('rendormi.lourd'), localStorage.getItem('rendormi.ecoute@' + location.pathname.split('/')[2])])).toEqual(['nano', null, null])
  expect(p.errors).toEqual([])
  await p.close()
}, 60_000)

test('where the precise model cannot go on, the light one ends the note', async () => {
  // The first time it says so. The second time it never answers.
  const p = await phone(60, does(({ n, from, by }) => by === 'nano' && from > 28 && (n ? 'fall' : 'silence')))
  await p.open()
  const v = await written(p.id), pieces = whole(v.text!, 60)
  expect(v.engine).toBe('fr')
  for (const x of pieces) expect(x.by).toBe(x.from > 28 ? 'fr' : 'nano')
  expect(p.started).toEqual(['nano', 'nano', 'fr'])
  await p.page.getByRole('button', { name: 'Réglages' }).click()
  await p.page.getByText(/n’a pas tenu en mémoire.+Dernier arrêt : précis, à \d+ s, sans réponse\./).waitFor()
  await p.page.getByText('Notes vocales par écrit').scrollIntoViewIfNeeded()
  await shot(p.page, '16-arret')
  expect(p.errors).toEqual([])
  await p.close()
}, 60_000)

test('a note goes on where it was when the phone closes the app, whoever said it', async () => {
  const p = await phone(60, does(({ from }) => from > 28 && 'silence'), 'Coach')
  await p.open()
  await p.page.locator('.t-voix').getByRole('button', { name: 'Mettre par écrit' }).click()
  for (let i = 0; i < 60 && ((await kept(p.page))?.at ?? 0) < 28 * 16000; i++) await Bun.sleep(50)
  await killed(p.page)
  // Once, the precise one goes on by itself. Closed again further on, the light one does.
  p.trouble(does(({ from }) => from > 45 && 'silence'))
  await p.open()
  for (let i = 0; i < 60 && ((await kept(p.page))?.at ?? 0) < 45 * 16000; i++) await Bun.sleep(50)
  expect(await kept(p.page)).toMatchObject({ engine: 'nano', closed: true })
  expect(await p.page.evaluate(() => localStorage.getItem('rendormi.modele'))).toBe('nano')
  await killed(p.page)
  p.trouble(does(() => false))
  await p.open()
  const v = await written(p.id), pieces = whole(v.text!, 60)
  expect(v.engine).toBe('fr')
  for (const x of pieces) expect(x.by).toBe(x.from > 45 ? 'fr' : 'nano')
  expect(p.started).toEqual(['nano', 'nano', 'fr'])
  expect(await kept(p.page)).toBeNull()
  expect(p.errors).toEqual([])
  await p.close()
}, 60_000)

test('leaving the app does not count as a fall', async () => {
  const p = await phone(30, does(({ from }) => from > 14 && 'silence'))
  await p.open()
  const hide = (hidden: boolean) => p.page.evaluate((h) => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }, hidden)
  // The phone takes the graphics card back each time the app leaves the screen.
  for (let turn = 1; turn <= 3; turn++) {
    for (let i = 0; i < 80 && (p.started.length < turn || ((await kept(p.page))?.at ?? 0) < 14 * 16000); i++) await Bun.sleep(50)
    await Bun.sleep(200)
    await hide(true)
    expect(await p.page.evaluate(() => localStorage.getItem('rendormi.ecoute@' + location.pathname.split('/')[2]))).toBeNull()
    if (turn === 3) p.trouble(does(() => false))
    await p.page.evaluate(() => (window as unknown as { taken(): void }).taken())
    await Bun.sleep(100)
    expect(p.started).toHaveLength(turn)
    await hide(false)
  }
  const v = await written(p.id)
  expect(v.engine).toBe('nano')
  whole(v.text!, 30)
  expect(await p.page.evaluate(() => localStorage.getItem('rendormi.arret'))).toBeNull()
  expect(p.errors).toEqual([])
  await p.close()
}, 60_000)
