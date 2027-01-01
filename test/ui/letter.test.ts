import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Page } from 'playwright'
import { version } from '../../package.json'
import { closeBrowser, phone, shot } from '../phone.ts'
import { startBox, startSite } from '../server.ts'
import { standIn } from '../site/stand-in.ts'

/** A problem or an idea, from the phone where it is written to the desk where it is read. The app and the site are the real ones, and the key between them is the one the installer gave. */
const world = standIn(), { cf } = world, book = { authorization: 'Bearer cahier' }
let site: Awaited<ReturnType<typeof startSite>>, box: Awaited<ReturnType<typeof startBox>>
beforeAll(async () => {
  site = await startSite(world.at, { OAUTH_ID: 'nous', OAUTH_SCOPES: 'x', BOOK: 'cahier' })
  const { licence } = await (await fetch(`${site.origin}/registre`, { method: 'POST', headers: book, body: JSON.stringify({ note: 'Pilote' }) })).json() as { licence: string }
  const left = await fetch(`${site.origin}/commence`, { method: 'POST', body: JSON.stringify({ how: 'compte', practice: 'Le cabinet de Camille', email: 'camille@exemple.fr', licence }) }), at = new URL((await left.json() as { go: string }).go)
  cf.state.granted = ['mine']
  cf.codes.set('oui', { challenge: at.searchParams.get('code_challenge')!, token: 'jeton' })
  await fetch(`${site.origin}/retour?code=oui&state=${at.searchParams.get('state')}`, { headers: { cookie: left.headers.get('set-cookie')!.split(';')[0]! }, redirect: 'manual' })
  for (let i = 0; !(await (await fetch(`${site.origin}/suivi/${at.searchParams.get('state')}`)).json() as { link?: string }).link; i++) { if (i > 200) throw new Error('not installed'); await Bun.sleep(50) }
  box = await startBox({ INSTALLER: site.origin, LETTER_KEY: cf.accounts.get('mine')!.scripts.get('rendormi')!.metadata.bindings.find((b) => b.name === 'LETTER_KEY')!.text! })
}, 60_000)
afterAll(async () => { await closeBrowser(); await Promise.all([box?.stop(), site?.stop()]); await world.stop() })
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)

test('a parent tells of a problem, the consultant of an idea, and both are read and sorted at the desk', async () => {
  const coach = await phone({ serviceWorkers: 'block' })
  await coach.page.goto(`${box.origin}/#c=${box.code}`)
  await coach.page.getByText('Ajoute ta première famille').waitFor()
  const made = await coach.page.evaluate(async () => (await (await fetch('/api/families', { method: 'POST', body: JSON.stringify({ child: 'Zélie', girl: true, parents: ['Maximilien'] }) })).json()) as { links: { url: string }[] })

  const papa = await phone({ serviceWorkers: 'block', reducedMotion: 'reduce' }), { page } = papa
  await page.clock.setFixedTime(new Date(new Date().setHours(10, 0, 0, 0)))
  await page.goto(made.links[0]!.url)
  // Where it may have happened.
  await page.locator('.t-nuits').getByRole('button').first().click()
  await page.getByRole('dialog', { name: 'Jours et nuits' }).getByRole('button', { name: 'Fermer' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Réglages' }).click()
  const open = page.getByRole('button', { name: 'Écrire un message' }), form = page.getByRole('dialog', { name: 'Nous écrire' }), said = form.getByLabel('Que s’est-il passé ?')
  await open.click()
  // Whoever would ask about sleep is told who reads this.
  await form.getByText('pas à ta conseillère').waitFor()
  expect(await form.getByRole('button', { name: 'Envoyer' }).isDisabled()).toBe(true)
  await said.fill('J’ai touché « Réveillée » à 3 h.\nRien ne s’est noté.')
  await shot(page, 'message-parent')
  await papa.context.setOffline(true)
  await form.getByRole('button', { name: 'Envoyer' }).click()
  await form.getByText('Ton message n’est pas parti').waitFor()
  await papa.context.setOffline(false)
  // Closed in between: the words are still there.
  await form.getByRole('button', { name: 'Fermer' }).click()
  await open.click()
  expect(await said.inputValue()).toBe('J’ai touché « Réveillée » à 3 h.\nRien ne s’est noté.')
  await form.getByRole('button', { name: 'Envoyer' }).click()
  await page.getByText('Ton message est bien arrivé').waitFor()
  await page.getByRole('button', { name: 'Terminé' }).click()
  // Another one starts empty.
  await open.click()
  expect(await said.inputValue()).toBe('')

  await coach.page.getByText('Mon app').click()
  await coach.page.getByRole('button', { name: 'Écrire un message' }).click()
  const hers = coach.page.getByRole('dialog', { name: 'Nous écrire' })
  await hers.getByLabel('Que s’est-il passé ?').fill('<img src=x onerror=alert(1)> Une vue par mois.')
  // Changing one's mind about what it is keeps the words.
  await hers.getByRole('button', { name: 'Une idée' }).click()
  expect(await hers.getByLabel('Qu’est-ce qui te serait utile ?').inputValue()).toContain('Une vue par mois.')
  await shot(coach.page, 'message-conseillere')
  await hers.getByLabel('Ton e-mail').fill('camille@exemple')
  await hers.getByRole('button', { name: 'Envoyer' }).click()
  await hers.getByText('Vérifie ton e-mail').waitFor()
  await hers.getByLabel('Ton e-mail').fill('camille@cabinet.fr')
  await hers.getByRole('button', { name: 'Envoyer' }).click()
  await coach.page.getByText('Notre réponse arrivera à camille@cabinet.fr').waitFor()

  const me = await phone({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false, extraHTTPHeaders: book }), desk = me.page
  me.page.on('dialog', (d) => void d.accept())
  await desk.goto(`${site.origin}/admin`)
  await desk.getByText('2 à traiter').waitFor()
  const all = desk.locator('#messages > li'), papas = all.filter({ hasText: 'Réveillée' })
  expect(await all.count()).toBe(2)
  // Typed by someone else, shown as words.
  await all.first().getByText('<img src=x onerror=alert(1)>').first().waitFor()
  await all.first().locator('summary').click()
  expect(await all.first().getByRole('link', { name: 'Répondre' }).getAttribute('href')).toStartWith('mailto:camille@cabinet.fr?subject=')
  await papas.locator('summary').click()
  for (const words of ['Parent, Le cabinet de Camille', 'Pas d’adresse laissée', `${version}, la dernière`, 'nuits']) await papas.getByText(words, { exact: true }).waitFor()
  expect(await papas.getByRole('link', { name: 'Répondre' }).count()).toBe(0)
  expect(await desk.locator('main').innerText()).not.toMatch(/Zélie|Maximilien/)
  await shot(desk, 'admin-messages')
  const only = (kind: string) => desk.getByRole('group', { name: 'Sorte de message' }).getByRole('button', { name: kind }).click()
  for (const [kind, words] of [['Idées', 'Une vue par mois'], ['Problèmes', 'Réveillée']] as const) { await only(kind); expect([kind, await all.count(), (await all.first().innerText()).includes(words)]).toEqual([kind, 1, true]) }
  await only('Avis')
  await desk.getByText('Aucun message de cette sorte').waitFor()
  await only('Tous')
  await papas.locator('summary').click()
  for (const width of [320, 390, 768, 1280]) { await desk.setViewportSize({ width, height: 900 }); expect([width, await fits(desk)]).toEqual([width, 0]) }
  await desk.setViewportSize({ width: 390, height: 844 })
  await shot(desk, 'admin-messages-telephone')
  await papas.getByRole('button', { name: 'Traité' }).click()
  await desk.getByText('1 à traiter').waitFor()
  await desk.getByText('1 traité', { exact: true }).click()
  await desk.locator('#finis li summary').click()
  await desk.getByRole('button', { name: 'À revoir' }).click()
  await desk.getByText('2 à traiter').waitFor()
  for (const left of ['1 à traiter', 'Aucun message pour']) { await all.first().locator('summary').click(); await all.first().getByRole('button', { name: 'Effacer' }).click(); await desk.getByText(left).waitFor() }
  expect([...coach.errors, ...papa.errors, ...me.errors].filter((e) => !/Failed to load|status of 400/.test(e))).toEqual([])
  await Promise.all([coach, papa, me].map((p) => p.context.close()))
}, 60_000)
