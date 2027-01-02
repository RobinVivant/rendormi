import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Page } from 'playwright'
import { addDays, dateOf, instant } from '../../src/shared/time.ts'
import { startServer } from '../server.ts'
import { demoOps } from '../../src/shared/demo.ts'
import { closeBrowser, phone } from '../phone.ts'

const today = dateOf(Date.now())
const note = { id: 'note-op', at: Date.now(), type: 'entry.put', entry: { id: 'note', kind: 'note', start: instant(today, '00:05'), end: null, data: { text: 'Se frotte la joue.', tags: ['dents'] } } }
/** Just over, so the board offers to write about it. */
const nap = { id: 'nap-op', at: Date.now(), type: 'entry.put', entry: { id: 'nap', kind: 'sleep', start: instant(today, '14:00'), end: instant(today, '14:52'), data: { type: 'sieste', text: 'Dans la poussette.' } } }
type Live = Awaited<ReturnType<typeof startServer>>
let demo: Live, blank: Live, planless: Live
beforeAll(async () => {
  [demo, blank, planless] = await Promise.all([startServer({ Papa: 'parent', Coach: 'coach' }), startServer({ Papa: 'parent', Coach: 'coach' }), startServer({ Papa: 'parent', Coach: 'coach' })])
  await fetch(`${planless.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${planless.tokens.Papa}` }, body: JSON.stringify({ ops: demoOps(today).filter((o) => o.type !== 'plan.put') }) })
  const answers = ['Il a attendu, puis il s’est rendormi.', 'Volets fermés dès la première sieste.'].map((text, i) => ({ type: 'reply.put', planId: 'second', replyId: `said-${i}`, text }))
  const extra = [{ type: 'plan.put', plan: { id: 'second', from: today, text: 'Attendre un peu avant d’entrer, puis une main posée. Volets fermés.' } }, { type: 'plan.mark', planId: 'second', until: addDays(today, 3) }, { type: 'plan.put', plan: { id: 'old', from: addDays(today, -9), text: 'Lumière rouge' } }, { type: 'plan.mark', planId: 'old', done: true },
    { type: 'cue.put', cueId: 'cue', planId: 'second', text: 'Attendre un peu avant d’entrer, puis une main posée.' }, { type: 'needs.put', kinds: ['siestes'] }, { type: 'plan.put', plan: { id: 'asked', from: today, text: 'Rendormi comment ?', asks: true, about: `demo-${addDays(today, -1)}-wake0` } }].map((o, i) => ({ id: `extra-${i}`, at: instant(addDays(today, -1), '16:00') + i, ...o }))
  await fetch(`${demo.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${demo.tokens.Papa}` }, body: JSON.stringify({ ops: [...demoOps(today), note, nap, ...extra, ...answers.map((o, i) => ({ id: `answer-${i}`, at: Date.now() + i, ...o }))] }) })
}, 60_000)
afterAll(async () => { await closeBrowser(); await Promise.all([demo, blank, planless].map((s) => s.stop())) })

const LEAST = 8
/** Blocks that follow one another inside a form or a view, with less than the smallest gap between them. */
const crowded = (page: Page) => page.evaluate((least) => {
  const out: string[] = []
  // The bar that stays at the bottom of a long form covers what scrolls under it: measured at its place in the form.
  const bars = [...document.querySelectorAll<HTMLElement>('.sheet .foot')]
  for (const b of bars) b.style.position = 'static'
  const name = (e: Element) => `${e.tagName.toLowerCase()}.${e.className} « ${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 28)} »`
  const top = [...document.querySelectorAll('dialog')].at(-1) ?? document
  for (const box of top.querySelectorAll('.sheet-in, .sheet form, .in, .in > section, .t-visite, .wake-card, .sign-in, .sign-in form')) {
    const blocks = [...box.children].filter((e) => !(e instanceof HTMLDialogElement) && e.getBoundingClientRect().height > 0)
    blocks.slice(1).forEach((b, i) => {
      // The lines of the thread carry their own space.
      if (b.matches('.thread')) return
      const gap = b.getBoundingClientRect().top - blocks[i]!.getBoundingClientRect().bottom
      if (gap < least - 0.5) out.push(`${Math.round(gap)} px: ${name(blocks[i]!)} / ${name(b)}`)
    })
  }
  // What stands in for missing data, wherever it is.
  for (const e of top.querySelectorAll('.empty')) for (const [a, b] of [[e.previousElementSibling, e], [e, e.nextElementSibling]])
    if (a && b && b.getBoundingClientRect().height > 0) {
      const gap = b.getBoundingClientRect().top - a.getBoundingClientRect().bottom
      if (gap < least - 0.5) out.push(`${Math.round(gap)} px: ${name(a)} / ${name(b)}`)
    }
  for (const t of document.querySelectorAll('.board > .tile')) if (t.scrollHeight > t.clientHeight + 1) out.push(`${t.className} cut: ${t.scrollHeight - t.clientHeight} px`)
  // A date needs about 90 px of text. Under that it is cut off.
  for (const d of top.querySelectorAll<HTMLInputElement>('input[type=date]')) if (d.clientWidth < 130) out.push(`date cut: ${d.clientWidth} px`)
  for (const b of bars) b.style.position = ''
  return out
}, LEAST)

// Four browsers at once through nearly every screen: seconds here, close to a minute on GitHub's computers.
for (const [size, opts] of [['iPhone', { colorScheme: 'dark' }], ['petit', { viewport: { width: 320, height: 640 } }], ['ordinateur', { viewport: { width: 1100, height: 900 }, isMobile: false }], ['portable', { viewport: { width: 1440, height: 780 }, isMobile: false }]] as const) {
  test.concurrent(`nothing touches in the forms and the opened tiles, ${size}`, async () => {
    const { context, page, errors } = await phone({ reducedMotion: 'reduce', serviceWorkers: 'block', ...opts })
    const found: Record<string, string[]> = {}
    const look = async (what: string) => {
      const bad = await crowded(page)
      if (bad.length) found[what] = bad
    }
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const closeTop = async () => { const n = await page.locator('dialog').count(); await page.locator('dialog').last().getByRole('button', { name: 'Fermer' }).first().click(); await page.waitForFunction((n) => document.querySelectorAll('dialog').length < n, n) }
    await page.clock.setFixedTime(instant(today, '15:40'))
    await page.goto(demo.url)
    await button('Ouvrir').waitFor()
    await look('ouverture')
    // The app opens the link by itself: a second reload from here would cut the first.
    await page.goto(`${demo.url}/#k=${demo.tokens.Papa}`)
    await button('Modifier la note de la sieste').waitFor()
    await look('Le tableau')

    // Each form, empty, then with its error shown.
    for (const add of ['Repas', 'Remarque', 'Sieste', 'Crèche']) {
      await page.locator('.adds').getByRole('button', { name: add }).click()
      await page.locator('.sheet form').waitFor()
      await look(add)
      if (add === 'Crèche') await page.getByLabel('à', { exact: true }).first().fill('10:00')
      if (add !== 'Repas') {
        await page.locator('.sheet').getByRole('button', { name: 'Enregistrer' }).click()
        await page.locator('.sheet .error:not(:empty)').waitFor()
        await look(`${add} erreur`)
      }
      await closeTop()
    }

    // An existing entry of each kind, opened from the thread.
    const wide = size === 'ordinateur' || size === 'portable'
    if (!wide) await button('Ouvrir Le fil').click()
    for (const [what, line] of [['Sieste notée', /^\d\d:\d\d\s*Sieste/], ['Nuit notée', /Endormi pour la nuit/], ['Réveil noté', /\d\d:\d\d\s*Réveil/], ['Repas noté', /Déjeuner/], ['Remarque notée', /\d\d:\d\d\s*Remarque/]] as const) {
      await page.locator('.in .thread button', { hasText: line }).first().click()
      await page.locator('.sheet').waitFor()
      await look(what)
      await closeTop()
    }
    if (!wide) { await look('Le fil'); await closeTop() }

    await button('Ouvrir À relire').click()
    await look('À relire')
    await button('Nuit précédente').click()
    await look('Nuit relue')
    await button('Ajouter un réveil').click()
    await look('Réveil')
    await closeTop()
    // Confirmed with no time noted: one more line appears under the answer. The demo starts fourteen nights ago.
    for (let i = 0; i < 13; i++) await button('Nuit précédente').click()
    await button('Oui, tout y est').click()
    await page.getByText('cette nuit reste hors des calculs').waitFor()
    await look('Nuit vide confirmée')
    await closeTop()

    if (!wide) await button('Ouvrir Jours et nuits').click()
    for (const mode of ['Siestes', 'Repas', 'Nuits']) { await page.locator('.controls').getByRole('button', { name: mode, exact: true }).click(); await look(`Nuits ${mode}`) }
    if (!wide) await closeTop()

    await button('Ouvrir Consigne').click()
    await look('Consigne')
    await page.locator('.grown details summary').click()
    await look('Terminées')
    await button('Faire le tri').click()
    await look('Le tri')
    await button('Annuler').click()
    await button('Changer').click()
    await page.locator('.picks button').first().click()
    await look('La phrase de la nuit')
    await closeTop()
    await button('Ajouter une consigne').click()
    await look('Nouvelle consigne')
    await closeTop()
    await page.locator('.plans button').first().click()
    await look('Consigne et historique')
    await button('Modifier').click()
    await look('Consigne modifiée')
    await page.locator('.sheet form').getByRole('button', { name: 'Supprimer' }).click()
    await look('Consigne supprimée')
    await closeTop(); await closeTop(); await closeTop()

    await button('Réglages').click()
    await look('Réglages')
    await closeTop()

    // The evening board, the night with its words, then the consultant's own blocks.
    await page.clock.setFixedTime(instant(today, '18:10'))
    await page.reload()
    await page.locator('.t-relais').waitFor()
    await look('Le soir')
    await page.clock.setFixedTime(instant(today, '23:10'))
    await page.reload()
    await page.locator('.night .cue').waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.clock.setFixedTime(instant(today, '11:10'))
    await page.addInitScript((t) => localStorage.setItem('rendormi.visite.Coach@' + location.pathname.split('/')[2], JSON.stringify({ last: t, before: null })), instant(addDays(today, -1), '12:00'))
    await page.goto(`${demo.url}/?coach#k=${demo.tokens.Coach}`)
    await page.locator('.t-visite').waitFor()
    await look('Depuis la dernière visite')
    expect(await page.locator('.t-visite .answer').count()).toBe(3)
    if (!wide) await button('Ouvrir Consigne').click()
    await page.getByRole('heading', { name: 'Nouvelles réponses' }).waitFor()
    await look('Les nouvelles réponses')
    await button('Alléger ou compléter').click()
    await look('Ce qu’il faut noter')
    await closeTop()
    if (!wide) { await closeTop(); await button('Ouvrir Jours et nuits').click() }
    await button('Nuits').click()
    await page.locator('.night-row').last().click()
    await look('Une nuit et sa question')
    await button('Poser une question sur le réveil de 01:25').click()
    await look('Question sur un réveil')
    await closeTop()
    await button('Bilan à imprimer, semaine par semaine').click()
    await page.locator('.report').waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(found).toEqual({})
    expect(errors).toEqual([])
    await context.close()
  }, 120_000)
}

for (const [size, opts] of [['iPhone', {}], ['ordinateur', { viewport: { width: 1100, height: 900 }, isMobile: false }], ['grand écran', { viewport: { width: 1440, height: 780 }, isMobile: false }]] as const) {
  test.concurrent(`nothing touches while there is little to show, ${size}`, async () => {
    const found: Record<string, string[]> = {}
    for (const [state, live] of [['rien de noté', blank], ['aucune consigne', planless]] as const) for (const who of ['Papa', 'Coach']) {
      const { context, page, errors } = await phone({ reducedMotion: 'reduce', serviceWorkers: 'block', ...opts })
      const look = async (what: string) => { const bad = await crowded(page); if (bad.length) found[`${state}, ${who}, ${what}`] = bad }
      await page.clock.setFixedTime(instant(today, '15:40'))
      await page.goto(`${live.url}/#k=${live.tokens[who]}`)
      await page.locator('.board').waitFor()
      await look('tableau')
      for (const tile of await page.locator('.board').getByRole('button', { name: /^Ouvrir / }).all()) {
        await tile.click()
        await page.locator('dialog.grown').waitFor()
        await look((await page.locator('dialog.grown').getAttribute('aria-label'))!)
        await page.locator('dialog.grown').getByRole('button', { name: 'Fermer' }).click()
        await page.locator('dialog.grown').waitFor({ state: 'detached' })
      }
      expect(errors).toEqual([])
      await context.close()
    }
    expect(found).toEqual({})
  }, 120_000)
}
