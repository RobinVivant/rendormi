import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium } from 'playwright'
import { addDays, dateOf, inNight, instant } from '../../src/shared/time.ts'
import type { Snapshot } from '../../src/shared/types.ts'
import { PATIENCE, byDay, closeBrowser, phone, shot } from '../phone.ts'
import { startServer } from '../server.ts'

let live: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { live = await startServer({ Papa: 'parent', Coach: 'coach' }) }, 60_000)
afterAll(async () => { await closeBrowser(); await live.stop() })

const today = dateOf(Date.now()), D = addDays(today, -3)
/** Written before the hour shown on the phones: the latest word on a point wins. */
const ops = async (who: string, at: number, ...list: object[]) => {
  const r = await fetch(`${live.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${live.tokens[who]}` }, body: JSON.stringify({ ops: list.map((o) => ({ id: crypto.randomUUID(), at, ...o })) }) })
  expect((await r.json() as { results: { ok: boolean }[] }).results.every((x) => x.ok)).toBe(true)
}
const state = async () => (await (await fetch(`${live.url}/api/state`, { headers: { cookie: `rendormi=${live.tokens.Papa}` } })).json()) as Snapshot
const put = (id: string, kind: string, start: number, end: number | null, data: object) => ({ type: 'entry.put', entry: { id, kind, start, end, data } })

const fake = { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] }
/** A false microphone. The real Chrome records what an iPhone reads; without it, the one of the tests does. */
const microphone = () => chromium.launch({ ...fake, channel: 'chrome' }).catch(() => chromium.launch(fake))

test('a question asked in a plan is answered there, and the answer is announced', async () => {
  await ops('Coach', instant(today, '10:00'), { type: 'plan.put', plan: { id: 'question', from: today, text: 'Sur le réveil de 3 h, comment s’est-il rendormi ?', asks: true } })
  // By day, whatever the hour.
  const [papa, coach] = await Promise.all([phone({ serviceWorkers: 'block' }), phone({ serviceWorkers: 'block' })])
  await Promise.all([papa, coach].map((p) => p.page.clock.setFixedTime(instant(today, '11:00'))))
  await Promise.all([papa.page.goto(`${live.url}/#k=${live.tokens.Papa}`), coach.page.goto(`${live.url}/#k=${live.tokens.Coach}`)])
  await papa.page.getByText('Coach a posé une question.').waitFor()
  await papa.page.locator('.t-consigne').getByText('Une question attend sa réponse').waitFor()
  // One question: it opens at once, on the field to answer in.
  await papa.page.getByRole('button', { name: 'Lire', exact: true }).click()
  const sheet = papa.page.getByRole('dialog', { name: 'Question', exact: true })
  await sheet.getByLabel('Répondre').fill('Dans les bras, puis posé dans son lit.')
  await sheet.getByRole('button', { name: 'Envoyer la réponse' }).click()
  await sheet.locator('.replies').getByText('Dans les bras, puis posé dans son lit.').waitFor()
  expect(await sheet.getByLabel('Répondre').inputValue()).toBe('')
  await shot(papa.page, '12-reponse')

  await papa.page.locator('.t-consigne').getByText('Une question attend sa réponse').waitFor({ state: 'detached' })
  await coach.page.getByText('Papa a répondu à une question.').waitFor()
  await coach.page.locator('.t-fil').getByText('Réponse').waitFor()
  await coach.page.getByRole('button', { name: 'Lire', exact: true }).click()
  const hers = coach.page.getByRole('dialog', { name: 'Question', exact: true })
  await hers.locator('.replies').getByText('Dans les bras').waitFor()
  // Read once, it is no longer news. His words are not hers to delete.
  await coach.page.getByText('Papa a répondu à une question.').waitFor({ state: 'detached' })
  expect(await hers.locator('.replies').getByRole('button', { name: 'Supprimer' }).count()).toBe(0)
  expect([...papa.errors, ...coach.errors]).toEqual([])
  await papa.context.close(); await coach.context.close()
}, 40_000)

test('a question leaves the comparison alone, and a plan can become one', async () => {
  const text = 'Combien de lait hier ?'
  await ops('Coach', instant(today, '10:10'), { type: 'plan.put', plan: { id: 'change', from: D, text: 'Volets fermés' } })
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  await page.clock.setFixedTime(instant(today, '11:00'))
  await page.goto(`${live.url}/#k=${live.tokens.Coach}`)
  const face = page.locator('.t-consigne')
  await face.getByRole('button', { name: 'Poser une question' }).click()
  const form = page.getByRole('dialog', { name: 'Nouvelle question' })
  expect(await form.locator('input[type=date]').count()).toBe(0)
  await form.getByLabel('Ta question').fill(text)
  await form.getByRole('button', { name: 'Envoyer la question' }).click()
  await face.getByText('Une question attend sa réponse').waitFor()
  expect(await face.locator('.plan-text').innerText()).toBe('Volets fermés')
  await page.getByRole('button', { name: 'Ouvrir Consigne' }).click()
  const plans = page.getByRole('dialog', { name: 'Consignes' })
  const titles = () => plans.locator('h2').allInnerTexts()
  await plans.getByText('Depuis le').first().waitFor()
  expect(await plans.locator('.hint').first().innerText()).toContain('Volets fermés')
  expect(await titles()).toEqual(['Nouvelle réponse', 'Questions en attente', 'En ce moment', 'La phrase de la nuit', 'Avant et depuis la dernière consigne', 'Questions', 'Ce qu’il faut noter'])
  await shot(page, '14-questions')
  // A plan that was a question all along is filed again, without a new version.
  await plans.locator('.plans button').filter({ hasText: 'Volets fermés' }).click()
  const sheet = page.getByRole('dialog', { name: 'Consigne', exact: true })
  await sheet.getByRole('button', { name: 'Modifier' }).click()
  await page.getByRole('dialog', { name: 'Modifier la consigne' }).getByRole('button', { name: 'Question', exact: true }).click()
  await page.getByRole('dialog', { name: 'Modifier la question' }).getByRole('button', { name: 'Enregistrer' }).click()
  await page.getByRole('dialog', { name: 'Question', exact: true }).waitFor()
  for (let i = 0; i < 40 && !(await state()).plans.find((p) => p.id === 'change')!.asks; i++) await Bun.sleep(100)
  expect((await state()).plans.find((p) => p.id === 'change')).toMatchObject({ asks: true, log: [{ text: 'Volets fermés' }] })
  await page.getByRole('dialog', { name: 'Question', exact: true }).getByRole('button', { name: 'Fermer' }).click()
  expect(await titles()).not.toContain('Avant et depuis la dernière consigne')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await ops('Coach', instant(today, '10:20'), ...(await state()).plans.filter((p) => p.id !== 'question').map((p) => ({ type: 'plan.delete', planId: p.id })))
  expect(errors).toEqual([])
  await context.close()
}, 40_000)

test('the consultant reads a day on one line, from getting up to breakfast the next morning', async () => {
  const Y = addDays(D, -1)
  await ops('Papa', inNight(D, '06:55'), put('n0', 'sleep', inNight(Y, '19:30'), inNight(Y, '07:00'), { type: 'nuit' }), put('s1', 'sleep', instant(D, '10:10'), instant(D, '11:30'), { type: 'sieste' }),
    put('n1', 'sleep', inNight(D, '18:45'), inNight(D, '06:50'), { type: 'nuit' }), put('w1', 'wake', inNight(D, '03:00'), inNight(D, '03:40'), {}),
    put('m1', 'food', instant(D, '07:25'), null, { meal: 'lait', text: '180 ml' }), put('m2', 'food', inNight(D, '03:08'), null, { meal: 'lait' }), put('m3', 'food', inNight(D, '07:20'), null, { meal: 'petit-dejeuner', amount: 'bien' }), { type: 'day.put', date: D, night: 'complete', naps: 'complete' })
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  await page.clock.setFixedTime(instant(today, '11:00'))
  await page.goto(`${live.url}/#k=${live.tokens.Coach}`)
  await page.getByRole('button', { name: 'Ouvrir Jours et nuits' }).click()
  const line = page.locator('.days tbody tr').nth(3)
  const words = async () => (await line.locator('b').allInnerTexts()).map((s) => s.replaceAll('\u00a0', ' '))
  await line.waitFor()
  // Got up, awake, nap, awake, night, one waking, got up again, milk so far.
  expect(await words()).toEqual(['07:00', '3 h 10', '1 h 20', '7 h 15', '18:45', '1', '06:50', '180 ml'])
  expect((await line.locator('td[data-label="Matin suivant"]').innerText()).replaceAll('\u00a0', ' ').split('\n').filter(Boolean).slice(-2)).toEqual(['06:50', 'petit déj 07:20'])
  expect(await line.locator('td').last().innerText()).toContain('+ 1 sans quantité')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.grown .in')!.scrollWidth <= document.querySelector('.grown .in')!.clientWidth)).toBe(true)
  await line.scrollIntoViewIfNeeded()
  await page.waitForTimeout(400)
  await shot(page, '12-journees')

  // The morning after, the parent says how much, how he was and how it went.
  const papa = await phone({ serviceWorkers: 'block' })
  await papa.page.clock.setFixedTime(instant(addDays(D, 1), '09:00'))
  await papa.page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await papa.page.getByRole('button', { name: /^Ouvrir (À relire|La nuit dernière)$/ }).click()
  await papa.page.getByLabel('Lait de 03:08, en ml').fill('150')
  const waking = papa.page.locator('.wake-card')
  await waking.getByRole('button', { name: 'Pleurs forts' }).click()
  await waking.getByRole('button', { name: 'Caresses' }).click()
  // Closed with the words still under the finger: they are kept.
  await waking.getByLabel('Comment ça s’est passé ?').fill('Sur le matelas à côté.')
  await shot(papa.page, '12-reveil')
  await papa.page.keyboard.press('Escape')
  for (let i = 0; i < 40 && !(await state()).entries.some((e) => e.kind === 'wake' && e.data.text); i++) await Bun.sleep(100)
  const entries = (await state()).entries
  expect(entries.find((e) => e.id === 'w1')!.data).toEqual({ how: ['caresses'], mood: 'fort', text: 'Sur le matelas à côté.' })
  expect(entries.find((e) => e.id === 'm2')!.data).toEqual({ meal: 'lait', ml: 150 })
  await page.waitForFunction(() => document.querySelectorAll('.days tbody tr')[3]!.lastElementChild!.textContent!.includes('330'))
  expect((await words()).at(-1)).toBe('330 ml')
  await page.getByRole('button', { name: 'Nuits', exact: true }).click()
  await page.locator('.night-row').nth(-3).click()
  await page.locator('.detail').getByText('caresses, pleurs forts : Sur le matelas à côté.').waitFor()
  expect([...errors, ...papa.errors]).toEqual([])
  await context.close(); await papa.context.close()
}, 40_000)

test('on a computer, a day with many naps stays within its tile, whatever the width', async () => {
  const many = addDays(D, -2)
  await ops('Papa', instant(many, '20:00'), ...['08:30', '11:00', '13:30', '16:00'].map((h, i) => put(`many${i}`, 'sleep', instant(many, h), instant(many, h) + 45 * 60_000, { type: 'sieste' })))
  const { context, page, errors } = await phone({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, isMobile: false })
  await page.goto(`${live.url}/#k=${live.tokens.Coach}`)
  await page.locator('.days').getByText('Sieste 4').waitFor({ state: 'attached' })
  for (const width of [1050, 1250, 1400, 1440, 1600, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await page.waitForFunction(() => { const box = document.querySelector('.days-box')!; return box.scrollWidth <= box.clientWidth }, undefined, { timeout: 2_000 })
  }
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('a spoken note is recorded, listened to, sent, and heard on the other phone', async () => {
  const chrome = await microphone()
  const page = await (await chrome.newContext({ locale: 'fr-FR', viewport: { width: 1400, height: 900 }, serviceWorkers: 'block', permissions: ['microphone'] })).newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  await page.goto(`${live.url}/#k=${live.tokens.Coach}`)
  await page.getByRole('button', { name: 'Enregistrer une note vocale' }).click()
  const sheet = page.getByRole('dialog', { name: 'Note vocale' })
  await sheet.getByRole('button', { name: 'Commencer' }).click()
  await sheet.getByRole('timer').getByText('0:02').waitFor({ timeout: 8_000 })
  await sheet.getByRole('button', { name: 'Arrêter' }).click()
  const heard = (p: typeof page) => p.evaluate(() => Math.max(...[...document.querySelectorAll('audio')].map((a) => a.error ? -1 : a.currentTime)))
  await sheet.getByRole('button', { name: /^Écouter/ }).click()
  for (let i = 0; i < 40 && (await heard(page)) < .3; i++) await Bun.sleep(100)
  expect(await heard(page)).toBeGreaterThan(.3)
  await sheet.getByRole('button', { name: 'Envoyer' }).click()
  await page.locator('.t-voix .voices').getByText('Coach').waitFor()
  expect(errors).toEqual([])
  await chrome.close()
  const [voice] = (await state()).voices
  expect(voice!.seconds).toBeGreaterThanOrEqual(2)
  console.log('recorded as', voice!.type)

  const papa = await phone({ serviceWorkers: 'block' })
  await papa.page.clock.setFixedTime(instant(today, '11:00'))
  await papa.page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await papa.page.getByText('Coach a laissé une note vocale.').waitFor()
  await papa.page.locator('.notice').getByRole('button', { name: 'Écouter' }).click()
  await papa.page.getByRole('dialog', { name: 'Notes vocales' }).getByRole('button', { name: /^Écouter/ }).click()
  for (let i = 0; i < 40 && (await heard(papa.page)) < .3; i++) await Bun.sleep(100)
  expect(await heard(papa.page)).toBeGreaterThan(.3)
  await shot(papa.page, '12-notes-vocales')
  expect(papa.errors).toEqual([])
  await papa.context.close()
}, 60_000)

/** A real recorder with a false microphone. The engine is replaced: the real ones have their own check, `test:moteurs`. */
async function recording(who: string, view: object) {
  const chrome = await microphone()
  const page = await (await chrome.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', serviceWorkers: 'block', permissions: ['microphone'], reducedMotion: 'reduce', ...view })).newPage()
  page.setDefaultTimeout(PATIENCE)
  const errors: string[] = [], asked: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => { asked.push(d.message()); void d.accept() })
  await page.route('**/a/ecoute-*/*.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "onmessage = ({ data }) => setTimeout(() => postMessage(data.length > 16000 ? { kind: 'said', text: 'Il a dormi d’une traite.' } : { kind: 'failed', why: 'son' }), 300)" }))
  await page.clock.setFixedTime(instant(today, '11:00'))
  await page.goto(`${live.url}/#k=${live.tokens[who]}`)
  const say = async (on: ReturnType<typeof page.locator>, seconds = 2) => {
    await on.getByRole('button', { name: 'Note vocale', exact: true }).click()
    await on.getByRole('timer').getByText(`0:0${seconds}`).waitFor({ timeout: 8_000 })
  }
  return { page, errors, asked, say, close: () => chrome.close() }
}
const until = async (what: (s: Snapshot) => boolean) => { for (let i = 0; i < 60 && !what(await state()); i++) await Bun.sleep(100); return state() }

test('wherever a parent writes, they can speak instead', async () => {
  const { page, errors, asked, say, close } = await recording('Papa', { viewport: { width: 390, height: 844 }, hasTouch: true })
  // A remark without a written word. Saving while still speaking keeps what was said.
  await page.locator('.adds').getByRole('button', { name: 'Remarque' }).click()
  const form = page.getByRole('dialog', { name: 'Remarque' })
  await say(form)
  await shot(page, '13-parle')
  await form.getByRole('button', { name: 'Enregistrer' }).click()
  let s = await until((x) => x.voices.some((v) => v.about))
  const said = s.voices.find((v) => v.about)!, remark = s.entries.find((e) => e.id === said.about)!
  expect(remark.data).toMatchObject({ text: 'Note vocale' })
  await page.locator('.t-fil').getByText(/Note vocale de 0:0\d/).waitFor()
  // Its place is the thread, not the list of those that stand alone.
  expect(await page.locator('.t-voix .voices').getByText('Papa').count()).toBe(0)

  // Opened again: it is there to listen to, the field is empty, and its words can be asked for.
  await page.locator('.t-fil').getByRole('button', { name: 'Ouvrir Le fil' }).click()
  await page.getByRole('dialog', { name: 'Le fil' }).getByRole('button', { name: /Remarque/ }).first().click()
  expect(await form.getByLabel('Remarque', { exact: true }).inputValue()).toBe('')
  await form.getByRole('button', { name: 'Mettre par écrit' }).click()
  await form.getByText('Il a dormi d’une traite.').waitFor()
  expect(asked[0]).toContain('190 Mo')
  await form.getByRole('button', { name: 'Corriger' }).click()
  await form.getByLabel('Texte de la note vocale').fill('Il a dormi d’une traite, sans bruit.')
  await shot(page, '13-corrige')
  await form.getByRole('button', { name: 'Enregistrer' }).click()
  s = await until((x) => x.voices.some((v) => v.engine === null && v.text))
  expect(s.voices.find((v) => v.id === said.id)).toMatchObject({ text: 'Il a dormi d’une traite, sans bruit.', engine: null })
  expect(s.entries.find((e) => e.id === said.about)!.data).toMatchObject({ text: 'Note vocale' })
  await page.getByRole('dialog', { name: 'Le fil' }).getByText('Il a dormi d’une traite, sans bruit.').waitFor()
  await page.keyboard.press('Escape')

  // A waking in the morning review keeps itself: what is said there leaves at once, even if the page closes in the middle.
  await page.getByRole('button', { name: /^Ouvrir (À relire|La nuit dernière)$/ }).click()
  await page.getByRole('button', { name: 'Nuit précédente' }).click()
  await page.getByRole('button', { name: 'Nuit précédente' }).click()
  await say(page.locator('.wake-card'))
  await page.keyboard.press('Escape')
  s = await until((x) => x.voices.some((v) => v.about === 'w1'))
  expect(s.voices.some((v) => v.about === 'w1')).toBe(true)

  // Changing one's mind sends nothing.
  await page.locator('.adds').getByRole('button', { name: 'Remarque' }).click()
  await say(form, 1)
  // Both at once: what was dropped does not leave an empty « Note vocale » behind.
  await form.evaluate((f) => { for (const name of ['Annuler', 'Enregistrer']) [...f.querySelectorAll('button')].find((b) => b.textContent === name)!.click() })
  await form.getByText('La remarque est vide.').waitFor()
  expect((await state()).voices).toHaveLength(s.voices.length)
  expect(errors).toEqual([])
  await close()
}, 60_000)

test('a plan and an answer can be spoken, and the consultant hears what was said about the night', async () => {
  const { page, errors, say, close } = await recording('Coach', { viewport: { width: 1440, height: 900 } })
  await page.getByRole('button', { name: 'Ajouter une consigne' }).click()
  const form = page.getByRole('dialog', { name: 'Nouvelle consigne' })
  await say(form)
  await form.getByRole('button', { name: 'Terminer' }).click()
  await form.getByRole('button', { name: 'Envoyer la consigne' }).click()
  let s = await until((x) => x.plans.some((p) => x.voices.some((v) => v.about === p.id)))
  const plan = s.plans.find((p) => s.voices.some((v) => v.about === p.id))!
  expect(plan.text).toBe('Note vocale')
  await page.locator('.plans button').filter({ hasText: 'Note vocale de' }).click()
  const sheet = page.getByRole('dialog', { name: 'Consigne', exact: true })
  await say(sheet.locator('.reply'))
  await sheet.getByRole('button', { name: 'Envoyer la réponse' }).click()
  s = await until((x) => x.voices.some((v) => v.about === x.plans.find((p) => p.id === plan.id)!.replies[0]?.id))
  await sheet.locator('.replies').getByRole('button', { name: /^Écouter/ }).waitFor()
  await sheet.getByRole('button', { name: 'Fermer' }).click()
  // She changes nothing in the night, but opens what was said about it.
  await page.locator('.t-fil').getByRole('button', { name: /Réveil/ }).click()
  await page.getByRole('dialog', { name: 'Réveil' }).getByRole('button', { name: /^Écouter/ }).waitFor()
  await shot(page, '13-conseillere')
  expect(errors).toEqual([])
  await close()
}, 60_000)

test('a phone keeps the light model until its owner asks for the precise one, and goes back if it does not hold', async () => {
  const id = crypto.randomUUID(), sound = new Uint8Array(64)
  sound.set([0, 0, 0, 24, ...new TextEncoder().encode('ftypM4A ')])
  expect((await fetch(`${live.url}/api/files/${id}?seconds=4`, { method: 'PUT', headers: { cookie: `rendormi=${live.tokens.Papa}` }, body: sound })).status).toBe(200)
  await ops('Papa', Date.now() - 60_000, { type: 'voice.text', voiceId: id, text: 'Il a dort bien.', engine: 'fr' })
  const chrome = await microphone()
  const page = await (await chrome.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage()
  page.setDefaultTimeout(PATIENCE)
  const errors: string[] = [], asked: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => { asked.push(d.message()); void d.accept() })
  // A graphics card that would do, a sound any browser reads, and an engine that only says which one it is.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: { requestAdapter: async () => ({ features: new Set(['shader-f16']) }) } })
    OfflineAudioContext.prototype.decodeAudioData = async () => ({ getChannelData: () => new Float32Array(32000) }) as unknown as AudioBuffer
  })
  let holds = true
  await page.route('**/a/ecoute-*/*.js', (r) => r.fulfill({ contentType: 'text/javascript', body: `onmessage = ({ data }) => { postMessage({ kind: 'loading' }); ${holds ? `setTimeout(() => postMessage({ kind: 'said', text: data.length ? 'Il a bien dormi, ${r.request().url().split('/').at(-1)}.' : '' }), 300)` : ''} }` }))
  await byDay(page)
  await page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await page.getByRole('button', { name: 'Réglages' }).click()
  const settings = page.getByRole('dialog', { name: 'Réglages' })
  await settings.getByRole('button', { name: 'Léger', pressed: true }).waitFor()
  await settings.getByText('Notes vocales par écrit').scrollIntoViewIfNeeded()
  await shot(page, '15-modele')
  await settings.getByRole('button', { name: 'Fermer' }).click()

  await page.getByRole('button', { name: 'Ouvrir Notes vocales' }).click()
  const note = page.locator('.grown li').filter({ hasText: 'Il a dort bien.' })
  await note.getByRole('button', { name: 'Refaire en plus précis' }).waitFor()
  await shot(page, '15-refaire')
  await note.getByRole('button', { name: 'Refaire en plus précis' }).click()
  const voice = async () => (await state()).voices.find((v) => v.id === id)!
  for (let i = 0; i < 50 && (await voice()).engine !== 'nano'; i++) await Bun.sleep(100)
  expect(await voice()).toMatchObject({ engine: 'nano', text: 'Il a bien dormi, big-jspi.js.' })
  expect(asked).toHaveLength(1)
  expect(asked[0]).toContain('420 Mo')
  await page.locator('.grown li').filter({ hasText: 'Il a bien dormi' }).first().waitFor()
  expect(await page.locator('.grown li').filter({ hasText: 'Il a bien dormi' }).getByRole('button', { name: 'Refaire en plus précis' }).count()).toBe(0)
  await page.getByRole('dialog', { name: 'Notes vocales' }).getByRole('button', { name: 'Fermer' }).click()

  // The app is closed while the model is in memory, without a word: a phone that lacks room does that.
  holds = false
  await page.getByRole('button', { name: 'Réglages' }).click()
  await settings.getByRole('button', { name: 'Léger' }).click()
  await settings.getByRole('button', { name: 'Léger', pressed: true }).waitFor()
  await settings.getByRole('button', { name: 'Précis' }).click()
  await settings.getByText('Premier essai du modèle…').waitFor()
  // Its first words come before the engine has answered.
  await page.waitForFunction(() => localStorage.getItem('rendormi.ecoute@' + location.pathname.split('/')[2]) === 'nano')
  await page.evaluate(() => { const set = Storage.prototype.setItem, gone = Storage.prototype.removeItem; Storage.prototype.setItem = function (k, v) { if (k !== 'rendormi.ecoute@' + location.pathname.split('/')[2]) set.call(this, k, v) }; Storage.prototype.removeItem = function (k) { if (k !== 'rendormi.ecoute@' + location.pathname.split('/')[2]) gone.call(this, k) } })
  await page.goto('about:blank'); await page.goto(live.url)
  await page.getByRole('button', { name: 'Réglages' }).click()
  await settings.getByText('n’a pas tenu en mémoire').waitFor()
  await settings.getByRole('button', { name: 'Léger', pressed: true }).waitFor()
  await settings.getByText('Notes vocales par écrit').scrollIntoViewIfNeeded()
  await shot(page, '15-modele-lourd')
  expect(errors).toEqual([])
  await chrome.close()
}, 60_000)
