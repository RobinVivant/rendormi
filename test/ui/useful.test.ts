import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Page } from 'playwright'
import type { Snapshot } from '../../src/shared/types.ts'
import { addDays, dateOf, instant } from '../../src/shared/time.ts'
import { demoOps } from '../../src/shared/demo.ts'
import { closeBrowser, phone, shot } from '../phone.ts'
import { startServer } from '../server.ts'

let live: Awaited<ReturnType<typeof startServer>>
const today = dateOf(Date.now()), Y = addDays(today, -1)
const ops = async (who: string, at: number, ...list: object[]) => {
  const r = await fetch(`${live.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${live.tokens[who]}` }, body: JSON.stringify({ ops: list.map((o) => ({ id: crypto.randomUUID(), at, ...o })) }) })
  expect((await r.json() as { results: { ok: boolean }[] }).results.every((x) => x.ok)).toBe(true)
}
const state = async () => (await (await fetch(`${live.url}/api/state`, { headers: { cookie: `rendormi=${live.tokens.Papa}` } })).json()) as Snapshot
const until = async (what: (s: Snapshot) => boolean) => { for (let i = 0; i < 40; i++) { if (what(await state())) return; await Bun.sleep(100) } throw new Error('never saved') }
/** Opened at that hour of today, whatever time it is. */
const open = async (who: string, h: string, opts: object = {}, ready?: (p: Page) => Promise<void>) => {
  const p = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce', ...opts })
  await p.page.clock.setFixedTime(instant(today, h))
  await ready?.(p.page)
  await p.page.goto(`${live.url}/#k=${live.tokens[who]}`)
  return p
}
const plan = (id: string, from: string, text: string) => ({ type: 'plan.put', plan: { id, from, text } })
beforeAll(async () => {
  live = await startServer({ Papa: 'parent', Coach: 'coach' })
  await ops('Papa', instant(Y, '08:00'), ...demoOps(today).map(({ id: _, at: __, ...o }) => o))
  await ops('Coach', instant(Y, '10:00'), plan('main', Y, 'Attendre un peu avant d’entrer. Puis une main posée, sans le prendre. Pas de lait avant 4 h.'), plan('volets', addDays(today, -9), 'Volets fermés pour la sieste'), plan('lampe', addDays(today, -9), 'Lumière rouge le soir'))
}, 60_000)
afterAll(async () => { await closeBrowser(); await live.stop() })
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

test('words picked in a plan by day are on the night screen, and the morning asks how it went', async () => {
  const coach = await open('Coach', '11:00')
  await coach.page.getByRole('button', { name: 'Ouvrir Consigne' }).click()
  await coach.page.getByRole('button', { name: 'Choisir une phrase' }).click()
  const sheet = coach.page.getByRole('dialog', { name: 'La phrase de la nuit' })
  const show = sheet.getByRole('button', { name: 'Afficher la nuit' })
  expect(await show.isDisabled()).toBe(true)
  // Out of order, then from another plan: only one plan speaks at a time.
  await sheet.getByRole('button', { name: 'Volets fermés pour la sieste' }).click()
  await sheet.getByRole('button', { name: 'Pas de lait avant 4 h.' }).click()
  await sheet.getByRole('button', { name: 'Attendre un peu avant d’entrer.' }).click()
  expect(await sheet.locator('.cue').innerText()).toBe('Attendre un peu avant d’entrer. … Pas de lait avant 4 h.')
  await sheet.getByRole('button', { name: 'Pas de lait avant 4 h.' }).click()
  await sheet.getByRole('button', { name: 'Puis une main posée, sans le prendre.' }).click()
  await shot(coach.page, '20-phrase')
  await show.click()
  await sheet.waitFor({ state: 'detached' })
  const words = 'Attendre un peu avant d’entrer. Puis une main posée, sans le prendre.'
  await until((s) => s.cues.some((c) => c.text === words && c.until === null))

  const night = await open('Papa', '23:30')
  await night.page.locator('.night .cue').getByText(words).waitFor()
  await shot(night.page, '20-nuit')
  // The three buttons stay in reach under it, on a small phone too.
  await night.page.setViewportSize({ width: 320, height: 640 })
  expect(await noSideScroll(night.page)).toBe(true)
  expect((await night.page.locator('.pads button').last().boundingBox())!.y).toBeLessThan(640 - 40)
  await night.page.getByRole('button', { name: 'Voir la journée' }).click()
  await night.context.close()

  // The night before, the words had been there since the afternoon.
  live.sql(`UPDATE cues SET at = ${instant(Y, '17:00')}`)
  const papa = await open('Papa', '08:00')
  await papa.page.getByRole('button', { name: /^Ouvrir (À relire|La nuit dernière)$/ }).click()
  const pass = papa.page.getByRole('dialog', { name: /Nuit de/ })
  await pass.getByRole('heading', { name: 'Pour cette nuit, vous aviez prévu :' }).waitFor()
  await pass.locator('.cue').getByText(words).waitFor()
  const answer = pass.getByRole('group', { name: 'Comment ça s’est passé' }).getByRole('button', { name: 'Autrement' })
  await answer.click()
  await until((s) => s.days.find((d) => d.date === Y)?.followed === 'autrement')
  await pass.getByText(`Prévu : « ${words} » Autrement.`).waitFor()
  await shot(papa.page, '20-matin')
  // Pressed again, it is taken back: nothing asks for it.
  await answer.click()
  await until((s) => s.days.find((d) => d.date === Y)?.followed === null)
  await answer.click()
  await until((s) => s.days.find((d) => d.date === Y)?.followed === 'autrement')
  await papa.context.close()

  // A plan that changes takes its words off the night screen, and the night keeps them.
  await ops('Coach', instant(today, '00:01'), plan('main', Y, 'Entrer tout de suite.'))
  expect((await state()).cues[0]!.until).not.toBeNull()
  live.sql(`UPDATE cues SET until = ${instant(today, '08:10')}`)
  await ops('Papa', instant(today, '00:02'), { type: 'day.put', date: Y, night: 'complete' })
  await coach.page.getByRole('dialog', { name: 'Consignes' }).getByRole('button', { name: 'Choisir une phrase' }).waitFor()
  await coach.page.getByRole('button', { name: 'Fermer' }).click()
  await coach.page.getByRole('button', { name: 'Ouvrir Jours et nuits' }).click()
  await coach.page.locator('.days tr', { hasText: 'consigne : autrement' }).getByText('présence').waitFor()
  await coach.page.locator('.days tbody tr').nth(1).getByText('25 min éveillé').waitFor()
  await coach.page.getByRole('button', { name: 'Nuits', exact: true }).click()
  await coach.page.locator('.night-row').last().click()
  await coach.page.locator('.detail').getByText(`Prévu : « ${words} » Autrement.`).waitFor()
  expect([...coach.errors, ...night.errors, ...papa.errors]).toEqual([])
  await coach.context.close()
}, 60_000)

test('several plans are finished in one go, kept with their history, and taken up again', async () => {
  const { context, page, errors } = await open('Coach', '11:30')
  const face = page.locator('.t-consigne')
  // Needing help comes first, then the whole count.
  await page.getByRole('button', { name: 'Ouvrir Consigne' }).click()
  const plans = page.getByRole('dialog', { name: 'Consignes' })
  await plans.getByRole('button', { name: 'Faire le tri' }).click()
  for (const name of ['Volets fermés pour la sieste', 'Lumière rouge le soir', 'Entrer tout de suite.']) if (await plans.getByRole('checkbox', { name }).count()) await plans.getByRole('checkbox', { name }).check()
  await shot(page, '21-tri')
  await plans.getByRole('button', { name: /^Terminer / }).click()
  await until((s) => s.plans.filter((p) => p.done).length >= 2)
  await plans.getByText(/^Terminées \(\d\)$/).click()
  await plans.locator('details .plans').getByText('Volets fermés pour la sieste').click()
  const sheet = page.getByRole('dialog', { name: 'Consigne', exact: true })
  await sheet.getByText(/^Terminée par Coach/).waitFor()
  await sheet.getByText('Ajoutée par Coach').waitFor()
  await sheet.getByRole('button', { name: 'Reprendre' }).click()
  await until((s) => !s.plans.find((p) => p.id === 'volets')!.done)

  // Kept up to a date, then talked about.
  await sheet.getByRole('button', { name: 'Modifier' }).click()
  const form = page.getByRole('dialog', { name: 'Modifier la consigne' })
  await form.getByRole('button', { name: 'Fixer un bilan' }).click()
  await form.getByLabel('Bilan le (facultatif)').fill(addDays(today, 5))
  await form.getByRole('button', { name: 'Enregistrer' }).click()
  await sheet.getByText(/^Jusqu’au .+, puis bilan$/).waitFor()
  await until((s) => s.plans.find((p) => p.id === 'volets')!.until === addDays(today, 5))
  expect((await state()).plans.find((p) => p.id === 'volets')!.log).toHaveLength(1)
  await sheet.getByRole('button', { name: 'Terminer' }).click()
  await sheet.getByRole('button', { name: 'Fermer' }).click()
  await page.getByRole('button', { name: 'Fermer' }).click()
  await face.getByText('Posé éveillé au coucher').waitFor()
  await face.locator('.shift').getByText('avec aide').waitFor()
  expect((await face.locator('.shift').innerText()).replace(/\s+/g, ' ')).toBe('4 1 avec aide')
  expect(await face.locator('.shift-rest').innerText()).toContain('réveils notés')
  await shot(page, '21-consigne')
  expect(errors).toEqual([])
  await context.close()
}, 40_000)

test('a form left open sends only what was changed in it, and a plan taken up again is no news', async () => {
  // By the clock of the phone, stopped at noon: of two changes, the later one stands.
  const noon = instant(today, '12:00'), at = noon - 60_000, F = addDays(today, 6)
  await ops('Coach', at, { type: 'plan.put', plan: { id: 'forme', from: today, text: 'Rituel à 19 h' } })
  const { context, page, errors } = await open('Papa', '12:00')
  await page.getByRole('button', { name: 'Ouvrir Consigne' }).click()
  await page.locator('.grown .plans').getByText('Rituel à 19 h').click()
  const sheet = page.getByRole('dialog', { name: 'Consigne', exact: true }), form = page.getByRole('dialog', { name: 'Modifier la consigne' })
  await sheet.getByRole('button', { name: 'Modifier' }).click()
  await ops('Coach', at + 1000, { type: 'plan.mark', planId: 'forme', until: F })
  await sheet.getByText(/puis bilan$/).waitFor()
  await form.getByLabel('Ce qui change').fill('Rituel à 19 h 15')
  await form.getByRole('button', { name: 'Enregistrer' }).click()
  await until((s) => s.plans.find((p) => p.id === 'forme')!.text === 'Rituel à 19 h 15')
  expect((await state()).plans.find((p) => p.id === 'forme')!.until).toBe(F)
  // The other way round: a date set here leaves alone the words written there.
  await sheet.getByRole('button', { name: 'Modifier' }).click()
  await ops('Coach', noon + 1000, { type: 'plan.put', plan: { id: 'forme', from: today, text: 'Rituel à 19 h 30' } })
  await sheet.getByText('Modifiée par Coach').waitFor()
  await form.getByLabel('Bilan le (facultatif)').fill(addDays(F, 1))
  await form.getByRole('button', { name: 'Enregistrer' }).click()
  await until((s) => s.plans.find((p) => p.id === 'forme')!.until === addDays(F, 1))
  expect((await state()).plans.find((p) => p.id === 'forme')!.text).toBe('Rituel à 19 h 30')
  await sheet.getByRole('button', { name: 'Fermer' }).click()
  await page.getByRole('button', { name: 'Fermer' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })

  await ops('Coach', noon + 2000, { type: 'plan.mark', planId: 'forme', done: true })
  await page.getByText('Coach a terminé une consigne.').waitFor()
  await page.getByRole('button', { name: 'Lire', exact: true }).click()
  await page.getByRole('button', { name: 'Fermer' }).click()
  await page.getByText('Coach a terminé une consigne.').waitFor({ state: 'detached' })
  await ops('Coach', noon + 3000, { type: 'plan.mark', planId: 'forme', done: false }, { type: 'reply.put', planId: 'forme', replyId: 'encore', text: 'On la reprend.' })
  // The answer is news. The plan itself is not.
  await page.getByText('Coach a répondu à une consigne.').waitFor()
  await page.getByRole('button', { name: 'Lire', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Fermer' }).first().click()
  await ops('Coach', noon + 4000, { type: 'reply.delete', planId: 'forme', replyId: 'encore' })
  await until((s) => s.plans.find((p) => p.id === 'forme')!.replies.length === 0)
  await page.waitForTimeout(3500)
  expect(await page.locator('.notice').allInnerTexts()).toEqual([])
  await ops('Coach', noon + 5000, { type: 'plan.delete', planId: 'forme' })
  expect(errors).toEqual([])
  await context.close()
}, 60_000)

/** The consultant had two answers under two long plans of the day before, and could not find them. */
test('new answers come first and in full, on a phone and on a computer', async () => {
  const long = 'Une consigne longue, comme celles du début : ce qui change le soir, puis la nuit, puis au matin. '.repeat(5).trim(), noon = instant(today, '12:00')
  const answers = ['D’accord, il mangera avant la sieste unique.', 'On est sur le coup, merci beaucoup.'], ids = ['longue-1', 'longue-2']
  await ops('Coach', noon - 3 * 3600e3, ...ids.map((id, i) => plan(id, addDays(today, -1), `${i + 1}. ${long}`)))
  const phoneOf = await open('Coach', '12:10'), desk = await open('Coach', '12:10', { viewport: { width: 1440, height: 900 }, isMobile: false })
  await ops('Papa', noon, ...ids.map((planId, i) => ({ type: 'reply.put', planId, replyId: `rep-${i}`, text: answers[i] })))
  const fully = async (page: Page, where: string) => {
    for (const words of answers) {
      const box = (await page.locator(`${where} .answer`, { hasText: words }).boundingBox())!, size = page.viewportSize()!
      expect(box.y >= 0 && box.y + box.height <= size.height).toBe(true)
    }
  }
  for (const [{ page }, where] of [[phoneOf, '.grown'], [desk, '.t-consigne']] as const) {
    // On a computer the answers are on the board already: nothing announces them.
    if (page === phoneOf.page) {
      await page.getByText('Papa a répondu à 2 consignes.').waitFor()
      await page.getByRole('button', { name: 'Lire', exact: true }).click()
    }
    await page.locator(where).getByRole('heading', { name: 'Nouvelles réponses' }).waitFor()
    await fully(page, where)
    await shot(page, where === '.grown' ? '24-reponses' : '24-reponses-ordinateur')
    // One of them opens with its plan, and the other is still there after.
    await page.locator(`${where} .answer`, { hasText: answers[0]! }).click()
    await page.getByRole('dialog', { name: 'Consigne', exact: true }).getByText(`1. ${long}`).first().waitFor()
    await page.getByRole('dialog', { name: 'Consigne', exact: true }).getByRole('button', { name: 'Fermer' }).click()
    await page.locator(`${where} .answer`, { hasText: answers[1]! }).waitFor()
  }
  await phoneOf.page.getByRole('button', { name: 'Fermer' }).click()
  await phoneOf.page.getByRole('dialog').waitFor({ state: 'detached' })
  // A single one opens where it was given, and shows at once, however long the plan.
  await ops('Papa', noon + 1000, { type: 'reply.put', planId: ids[1], replyId: 'rep-2', text: 'Une chose encore.' })
  for (const { page } of [phoneOf, desk]) {
    if (page === desk.page) await page.locator('.t-consigne .answer', { hasText: 'Une chose encore.' }).click()
    else { await page.getByText('Papa a répondu à une consigne.').waitFor(); await page.getByRole('button', { name: 'Lire', exact: true }).click() }
    const said = page.getByRole('dialog', { name: 'Consigne', exact: true }).locator('.replies').getByText('Une chose encore.')
    await said.waitFor()
    const box = (await said.boundingBox())!
    expect(box.y > 0 && box.y + box.height < page.viewportSize()!.height).toBe(true)
  }
  // The other parent changes the plan after answering: the answer is still news to her.
  await ops('Papa', noon + 2000, { type: 'reply.put', planId: ids[0], replyId: 'rep-3', text: 'Et le soir aussi.' })
  await ops('Papa', noon + 3000, plan(ids[0]!, addDays(today, -1), `1. ${long} Et le soir.`))
  await desk.page.getByRole('dialog', { name: 'Consigne', exact: true }).getByRole('button', { name: 'Fermer' }).click()
  await desk.page.locator('.t-consigne .answer', { hasText: 'Et le soir aussi.' }).waitFor()
  expect(await desk.page.locator('.notice').count()).toBe(0)
  // For the parents, what she changed comes first too, even in a plan that started before the others.
  const papa = await open('Papa', '12:20')
  await papa.page.locator('.notice').getByRole('button', { name: 'Lire', exact: true }).click()
  await papa.page.locator('.grown .plans').first().waitFor()
  await papa.page.getByRole('button', { name: 'Fermer' }).click()
  await papa.page.getByRole('dialog').waitFor({ state: 'detached' })
  await ops('Coach', noon + 4000, plan(ids[1]!, addDays(today, -1), 'Changée à midi.'))
  await papa.page.getByText('Coach a modifié une consigne.').waitFor()
  await papa.page.locator('.notice').getByRole('button', { name: 'Lire', exact: true }).click()
  await papa.page.locator('.grown .plans em').first().waitFor()
  expect(await papa.page.locator('.grown .plans li').first().innerText()).toMatch(/Modifiée\s+Changée à midi\./)
  expect(await papa.page.locator('.grown .plans em').count()).toBe(1)
  expect([...phoneOf.errors, ...desk.errors, ...papa.errors]).toEqual([])
  await phoneOf.context.close(); await desk.context.close(); await papa.context.close()
  await ops('Coach', Date.now(), ...ids.map((planId) => ({ type: 'plan.delete', planId })))
}, 60_000)

test('a question asked from a waking stays with it, and is answered from the morning pass', async () => {
  const coach = await open('Coach', '09:00', { viewport: { width: 1200, height: 900 }, isMobile: false })
  await coach.page.getByRole('button', { name: 'Nuits', exact: true }).click()
  await coach.page.locator('.night-row').last().click()
  await coach.page.getByRole('button', { name: 'Poser une question sur le réveil de 01:25' }).click()
  const form = coach.page.getByRole('dialog', { name: 'Réveil de 01:25' })
  await form.getByLabel('Ta question').fill('Rendormi comment ?')
  await form.getByRole('button', { name: 'Envoyer la question' }).click()
  await coach.page.locator('.detail .asked-here').getByText('Pas encore de réponse').waitFor()
  await until((s) => s.plans.some((p) => p.about === `demo-${Y}-wake0`))

  const papa = await open('Papa', '09:05')
  await papa.page.getByRole('button', { name: /^Ouvrir (À relire|La nuit dernière)$/ }).click()
  await papa.page.locator('.wake-card').first().getByText('Rendormi comment ?').last().waitFor()
  await papa.page.locator('.wake-card .asked-here').click()
  const sheet = papa.page.getByRole('dialog', { name: 'Question', exact: true })
  await sheet.getByText(/^Réveil de 01:25, nuit de/).waitFor()
  await sheet.getByLabel('Répondre').fill('Une main sur le ventre.')
  await sheet.getByRole('button', { name: 'Envoyer la réponse' }).click()
  await coach.page.locator('.detail .asked-here').getByText('Une main sur le ventre.').waitFor()
  await coach.page.locator('.t-fil').getByText('Réveil de 01:25 : Rendormi comment ?').waitFor()
  await shot(coach.page, '22-question')
  // Parents answer, they do not question the consultant about their own night.
  await papa.page.keyboard.press('Escape'); await papa.page.keyboard.press('Escape')
  await papa.page.getByRole('button', { name: 'Ouvrir Jours et nuits' }).click()
  await papa.page.locator('.night-row').last().click()
  await papa.page.locator('.detail .asked-here').waitFor()
  expect(await papa.page.getByRole('button', { name: /^Poser une question sur/ }).count()).toBe(0)
  expect([...coach.errors, ...papa.errors]).toEqual([])
  await coach.context.close(); await papa.context.close()
}, 40_000)

test('in the evening the board says what to know to take over, milk of the nursery included', async () => {
  const { context, page, errors } = await open('Papa', '18:00')
  await page.locator('.now-tile').waitFor()
  await page.getByRole('button', { name: 'Crèche', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Journée à la crèche' })
  await sheet.getByLabel('Quantité, en ml').fill('150')
  await sheet.getByRole('button', { name: 'Enregistrer' }).click()
  await sheet.getByText('Il manque l’heure du lait.').waitFor()
  await sheet.getByLabel('Lait, à').fill('15:40')
  await sheet.getByLabel('Sieste 1, de').fill('13:00')
  await sheet.getByLabel('à', { exact: true }).first().fill('14:30')
  await sheet.getByLabel('Ce qu’ils ont dit').fill('Grognon après la sieste.')
  await sheet.getByRole('button', { name: 'Enregistrer' }).click()
  const relay = page.locator('.t-relais')
  await relay.waitFor()
  const said = (await relay.innerText()).replace(/\s+/g, ' ')
  for (const x of ['Dernière sieste finie à 14:30, 1 h 30', 'Dernier repas aucun noté', 'Dernier lait 15:40, 150 ml', 'Crèche Grognon après la sieste.']) expect(said).toContain(x)
  await until((s) => s.entries.some((e) => e.kind === 'food' && e.data.meal === 'lait' && e.data.ml === 150 && e.data.place === 'creche'))
  await shot(page, '23-relais')
  // Once he is in bed, there is nothing left to hand over.
  await page.clock.setFixedTime(instant(today, '15:00'))
  await page.reload()
  await page.locator('.now-tile').waitFor()
  expect(await relay.count()).toBe(0)
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

test('the consultant finds what changed since her last visit, and only her device knows', async () => {
  const last = (at: number) => async (p: Page) => { await p.addInitScript((t) => { if (!localStorage.getItem('rendormi.visite.Coach@' + location.pathname.split('/')[2])) localStorage.setItem('rendormi.visite.Coach@' + location.pathname.split('/')[2], JSON.stringify({ last: t, before: null })) }, at) }
  const { context, page, errors } = await open('Coach', '09:00', {}, last(instant(Y, '15:00')))
  const block = page.locator('.t-visite')
  await block.getByText('Depuis ta dernière visite').waitFor()
  await block.getByText('hier à 15:00').waitFor()
  expect(await block.locator('li').first().innerText()).toMatch(/2 réveils, sans aide, 25 min éveillé, endormi 19:45 \(présence\)/)
  // What was said to her is quoted, and opens where it was said.
  await block.getByRole('button', { name: 'Papa : Une main sur le ventre.' }).click()
  await page.getByRole('dialog', { name: 'Question', exact: true }).getByRole('button', { name: 'Fermer' }).click()
  await block.getByText('Papa : Une main sur le ventre.').waitFor()
  await shot(page, '26-visite')
  // Looking again a little later is the same visit; after lunch it is another.
  await page.clock.setFixedTime(instant(today, '09:20')); await page.reload()
  await block.getByText('hier à 15:00').waitFor()
  await page.clock.setFixedTime(instant(today, '23:59')); await page.reload()
  await block.getByText('aujourd’hui à 09:20').waitFor()
  await page.clock.setFixedTime(instant(addDays(today, 1), '08:00')); await page.reload()
  await block.getByText('Rien de nouveau depuis ta dernière visite, hier à 23:59.').waitFor()
  expect(errors).toEqual([])
  await context.close()
  const papa = await open('Papa', '09:00')
  await papa.page.locator('.now-tile').waitFor()
  expect(await papa.page.locator('.t-visite').count()).toBe(0)
  await papa.context.close()
}, 30_000)

test('what she no longer needs steps back for the parents', async () => {
  const coach = await open('Coach', '10:00')
  await coach.page.getByRole('button', { name: 'Ouvrir Consigne' }).click()
  await coach.page.getByRole('button', { name: 'Alléger ou compléter' }).click()
  const sheet = coach.page.getByRole('dialog', { name: 'Ce qu’il faut noter' })
  for (const name of ['Siestes', 'Repas et laits']) await sheet.getByRole('button', { name }).click()
  await shot(coach.page, '25-alleger')
  await sheet.getByRole('button', { name: 'Enregistrer' }).click()
  await coach.page.getByText('Les nuits et le contexte. Le reste est facultatif.').first().waitFor()
  await until((s) => s.needs.at(-1)?.kinds.join() === 'contexte')
  const { context, page, errors } = await open('Papa', '10:05')
  await page.locator('.adds').getByText('Ce qu’il faut noter : les nuits et le contexte. Le reste est facultatif.').waitFor()
  await page.getByRole('button', { name: /^Ouvrir (À relire|La nuit dernière)$/ }).click()
  const pass = page.getByRole('dialog', { name: /Nuit de/ })
  await pass.getByText('Tout est noté pour la nuit ?').waitFor()
  expect(await pass.getByText('Toutes les siestes sont notées ?').isVisible()).toBe(false)
  expect(await pass.getByRole('heading', { name: 'Contexte' }).isVisible()).toBe(true)
  // Still within reach.
  await pass.getByText('La journée d’avant, facultatif').click()
  await pass.getByRole('button', { name: 'Ajouter une sieste' }).waitFor()
  await shot(page, '25-relecture')
  expect([...coach.errors, ...errors]).toEqual([])
  await context.close(); await coach.context.close()
}, 40_000)

for (const [name, opts] of [['téléphone', {}], ['ordinateur', { viewport: { width: 1200, height: 900 }, isMobile: false }]] as const) {
  test(`the whole follow-up fits a page to print, ${name}`, async () => {
    const { context, page, errors } = await open('Coach', '11:00', opts)
    if (name === 'téléphone') await page.getByRole('button', { name: 'Ouvrir Jours et nuits' }).click()
    await page.getByRole('button', { name: 'Bilan à imprimer, semaine par semaine' }).click()
    const report = page.locator('.report')
    await report.getByRole('heading', { name: 'Bilan du sommeil, semaine par semaine' }).waitFor()
    expect(await report.locator('tbody').count()).toBeGreaterThanOrEqual(2)
    await report.getByText('Posé éveillé au coucher').waitFor()
    await report.getByText(/terminée le/).first().waitFor()
    expect(await noSideScroll(page)).toBe(true)
    // Nothing but the page itself goes to the printer.
    await page.evaluate(() => { (window as unknown as { printed: number }).printed = 0; window.print = () => { (window as unknown as { printed: number }).printed++ } })
    await report.getByRole('button', { name: 'Imprimer ou garder en PDF' }).click()
    expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1)
    await page.emulateMedia({ media: 'print' })
    expect(await report.getByRole('button', { name: 'Retour' }).isVisible()).toBe(false)
    await shot(page, `26-bilan-${name}`)
    await page.emulateMedia({ media: 'screen' })
    await report.getByRole('button', { name: 'Retour' }).click()
    await page.locator(name === 'téléphone' ? '.grown .controls' : '.board .controls').waitFor()
    expect(errors).toEqual([])
    await context.close()
  }, 30_000)
}
