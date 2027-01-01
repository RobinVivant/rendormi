import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Snapshot } from '../../src/shared/types.ts'
import { addDays, dateOf, inNight, instant } from '../../src/shared/time.ts'
import { closeBrowser, phone, shot } from '../phone.ts'
import { startServer } from '../server.ts'

/** The first day, the hours when a bedtime looks like a nap, and what a finger did by mistake. Every day here is over: the server lets nothing be written in the future. */
const day = addDays(dateOf(Date.now()), -9)
type Live = Awaited<ReturnType<typeof startServer>>
let live: Live, blank: Live
beforeAll(async () => { [live, blank] = await Promise.all([startServer({ Papa: 'parent', Maman: 'parent', Coach: 'coach' }), startServer({ Papa: 'parent', Coach: 'coach' })]) }, 60_000)
afterAll(async () => { await closeBrowser(); await Promise.all([live.stop(), blank.stop()]) })

const state = async (from = live) => (await (await fetch(`${from.url}/api/state`, { headers: { cookie: `rendormi=${from.tokens.Papa}` } })).json()) as Snapshot
const until = async <T>(read: (s: Snapshot) => T, want: T, from = live) => {
  for (let i = 0; i < 40 && JSON.stringify(read(await state(from))) !== JSON.stringify(want); i++) await Bun.sleep(100)
  expect(read(await state(from))).toEqual(want)
}
const open = async (who: string, at: number, from = live) => {
  const p = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  await p.page.clock.setFixedTime(at)
  await p.page.goto(`${from.url}/#k=${from.tokens[who]}`)
  return { ...p, button: (name: string) => p.page.getByRole('button', { name, exact: true }), at: (to: number) => p.page.clock.setFixedTime(to) }
}

test('the first day asks for one thing, and calls nothing late', async () => {
  const { page, button, errors, context } = await open('Papa', instant(day, '11:00'), blank)
  await page.getByRole('heading', { name: 'Bienvenue' }).waitFor()
  await page.getByText('Quand il s’endort, touche ce bouton').waitFor()
  await page.locator('.tile', { hasText: 'La nuit dernière' }).getByText('facultatif').waitFor()
  expect(await page.getByText('à relire').count()).toBe(0)
  await shot(page, 'premier-jour')
  await button('Il s’endort').click()
  await page.getByText('Il fait la sieste').waitFor()
  await until((s) => s.entries.map((e) => e.kind === 'sleep' && e.data.type), ['sieste'], blank)
  // From her side, it has just begun.
  const coach = await open('Coach', instant(day, '11:05'), blank)
  await coach.page.getByRole('heading', { name: 'Le suivi commence' }).waitFor()
  expect([...errors, ...coach.errors]).toEqual([])
  await context.close(); await coach.context.close()
}, 30_000)

test('towards the evening the button says which sleep it starts, and the other is one press away', async () => {
  const types = (d: string) => (s: Snapshot) => s.entries.flatMap((e) => e.kind === 'sleep' && dateOf(e.start) === d ? [e.data.type] : [])
  const { page, button, at, errors, context } = await open('Papa', instant(day, '17:30'))
  await button('Il s’endort pour la sieste').waitFor()
  await shot(page, 'soir-sieste-ou-nuit')
  await button('C’est pour la nuit').click()
  await until(types(day), ['nuit'])
  // Later than half past six, it is the other way round.
  const next = addDays(day, 1)
  await at(instant(next, '18:40')); await page.reload()
  await button('Il s’endort pour la nuit').waitFor()
  await button('C’est une sieste').click()
  await until(types(next), ['sieste'])
  // Outside these hours there is nothing to choose.
  const last = addDays(day, 2)
  await at(instant(last, '14:00')); await page.reload()
  await button('Il s’endort').waitFor()
  expect(await button('C’est pour la nuit').count()).toBe(0)
  // Taken for a nap all the same: said once, on the nap itself.
  await at(instant(last, '17:10')); await page.reload()
  await button('Il s’endort pour la sieste').click()
  await button('Ajouter une note à la sieste').click()
  await button('C’est la nuit, pas une sieste').click()
  await until(types(last), ['nuit'])
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('a false alarm at night is taken back from the same screen, and only by the phone that noted it', async () => {
  const night = addDays(day, -4), wakings = (s: Snapshot) => s.entries.filter((e) => e.kind === 'wake' && e.start > instant(night, '18:00') && e.start < instant(addDays(night, 1), '12:00')).length
  const { page, button, at, errors, context } = await open('Papa', inNight(night, '23:00'))
  await button('Endormi').click()
  await button('Annuler ce coucher').waitFor()
  await at(inNight(night, '02:10')); await page.reload()
  await button('Réveillé').click()
  await until(wakings, 1)
  // Pressed again: it says so, and still offers the way back.
  await at(inNight(night, '02:10') + 20_000)
  await button('Annuler ce réveil').waitFor()
  await shot(page, 'nuit-annuler')
  // The other parent's phone sees the waking, and cannot take it back by mistake.
  const maman = await open('Maman', inNight(night, '02:11'))
  await maman.page.getByText('Réveil noté à 02:10').waitFor()
  expect(await maman.page.locator('.undo').count()).toBe(0)
  await button('Annuler ce réveil').click()
  await page.getByText('Annulé').waitFor()
  await until(wakings, 0)
  expect(await page.locator('.undo').count()).toBe(0)
  // Five minutes later, what was pressed is history.
  await at(inNight(night, '03:00'))
  await button('Lait').click()
  await button('Annuler ce lait').waitFor()
  await at(inNight(night, '03:00') + 5000)
  await button('Lait noté à 03:00').click()
  await page.getByText('Déjà noté, lait à 03:00').waitFor()
  await button('Annuler ce lait').waitFor()
  await at(inNight(night, '03:06')); await page.reload()
  await page.getByText('La nuit est en cours').waitFor()
  expect(await page.locator('.undo').count()).toBe(0)
  expect([...errors, ...maman.errors]).toEqual([])
  await context.close(); await maman.context.close()
}, 40_000)

test('an answer half written is not lost to a stray finger', async () => {
  const at = instant(day, '09:00')
  await fetch(`${live.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${live.tokens.Coach}` }, body: JSON.stringify({ ops: [{ id: 'ask-op', at, type: 'plan.put', plan: { id: 'ask', from: day, text: 'Comment était le coucher ?', asks: true } }] }) })
  const { page, button, errors, context } = await open('Papa', instant(day, '11:00'))
  await button('Ouvrir Consigne').click()
  await page.locator('.grown').getByText('Comment était le coucher ?').first().click()
  const sheet = page.getByRole('dialog', { name: 'Question', exact: true }), asked: string[] = []
  let yes = false
  page.on('dialog', (d) => { asked.push(d.message()); void (yes ? d.accept() : d.dismiss()) })
  await sheet.getByLabel('Répondre').fill('Très calme')
  await sheet.getByRole('button', { name: 'Fermer' }).click()
  expect(await sheet.getByLabel('Répondre').inputValue()).toBe('Très calme')
  yes = true
  await sheet.getByRole('button', { name: 'Fermer' }).click()
  await sheet.waitFor({ state: 'detached' })
  expect(asked).toEqual(['Abandonner ta réponse ?', 'Abandonner ta réponse ?'])
  expect((await state()).plans[0]!.replies).toEqual([])
  expect(errors).toEqual([])
  await context.close()
}, 20_000)

test('the nursery day claims all the naps only once one is written', async () => {
  const { page, button, errors, context } = await open('Papa', instant(day, '16:00'))
  await button('Crèche').click()
  const all = page.getByRole('checkbox', { name: 'Toutes les siestes du jour sont notées' })
  expect(await all.isChecked()).toBe(false)
  await page.getByLabel('Sieste 1, de').fill('10:00')
  expect(await all.isChecked()).toBe(true)
  // The button never leaves the screen, however long the form.
  const save = (await page.getByRole('dialog', { name: 'Journée à la crèche' }).getByRole('button', { name: 'Enregistrer' }).boundingBox())!
  expect(save.y + save.height).toBeLessThanOrEqual(page.viewportSize()!.height)
  expect(errors).toEqual([])
  await context.close()
}, 20_000)

test('a new plan does not leave the old words on the night screen without saying so', async () => {
  const write = (id: string, op: object, at: number) => fetch(`${live.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${live.tokens.Coach}` }, body: JSON.stringify({ ops: [{ id, at, ...op }] }) })
  const noon = instant(day, '12:00'), says = (s: Snapshot) => s.cues.filter((c) => c.until === null).map((c) => c.text)
  await write('old-plan', { type: 'plan.put', plan: { id: 'old', from: day, text: 'Attendre un peu avant d’entrer.' } }, noon)
  await write('old-cue', { type: 'cue.put', cueId: 'old-cue', planId: 'old', text: 'Attendre un peu avant d’entrer.' }, noon + 1000)
  const { page, errors, context } = await open('Coach', noon + 60_000)
  const add = async (words: string) => {
    await page.locator('.t-consigne').getByRole('button', { name: 'Ajouter une consigne' }).click()
    const form = page.getByRole('dialog', { name: 'Nouvelle consigne' })
    await form.getByLabel('Ce qui change').fill(words)
    await form.getByRole('button', { name: 'Envoyer la consigne' }).click()
  }
  const sheet = page.getByRole('dialog', { name: 'La phrase de la nuit' })
  await add('Entrer tout de suite. Sans lumière.')
  await sheet.locator('.cue', { hasText: 'Attendre un peu avant d’entrer.' }).waitFor()
  await shot(page, 'phrase-d-avant')
  await sheet.getByRole('button', { name: 'Garder la phrase d’avant' }).click()
  await sheet.waitFor({ state: 'detached' })
  await until(says, ['Attendre un peu avant d’entrer.'])
  await add('Une main posée. Sans le prendre.')
  await sheet.getByRole('button', { name: 'Une main posée.' }).click()
  await sheet.getByRole('button', { name: 'Remplacer la phrase' }).click()
  await until(says, ['Une main posée.'])
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('with a keyboard, no field hides under the bar that stays at the bottom', async () => {
  // A short window, as when the phone's own keyboard is up.
  const p = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 420 }, isMobile: false })
  await p.page.clock.setFixedTime(instant(day, '16:00'))
  await p.page.goto(`${live.url}/#k=${live.tokens.Papa}`)
  await p.page.getByRole('button', { name: 'Crèche', exact: true }).click()
  await p.page.getByLabel('Sieste 1, de').focus()
  const hidden: string[] = []
  for (let i = 0; i < 30; i++) {
    await p.page.keyboard.press('Alt+Tab')
    const under = await p.page.evaluate(() => {
      const e = document.activeElement!, foot = document.querySelector('.sheet .foot')!
      if (foot.contains(e) || !e.closest('.sheet form')) return ''
      const a = e.getBoundingClientRect(), b = foot.getBoundingClientRect()
      // A tall field may go on under it, never start there.
      return a.bottom > b.top + 1 && (a.height < 80 || a.top > b.top - 40) ? (e.getAttribute('aria-label') ?? e.textContent ?? e.tagName) || e.tagName : ''
    })
    if (under) hidden.push(under)
  }
  expect(hidden).toEqual([])
  expect(p.errors).toEqual([])
  await p.context.close()
}, 20_000)
