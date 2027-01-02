import { afterAll, beforeAll, expect, test } from 'bun:test'
import { closeBrowser, phone, sayYes, shot } from '../phone.ts'
import { dateOf, inNight } from '../../src/shared/time.ts'
import { startBox } from '../server.ts'
import { version } from '../../package.json'
import news from '../../site/nouveautes.json'

let box: Awaited<ReturnType<typeof startBox>>
beforeAll(async () => { box = await startBox() }, 60_000)
afterAll(async () => { await closeBrowser(); await box.stop() })

test('from the first link to a parent’s first note, without anything to know', async () => {
  const coach = await phone()
  await coach.page.goto(`${box.origin}/#c=${box.code}`)
  await coach.page.getByRole('heading', { name: 'Le cabinet' }).waitFor()
  // The secret leaves the address bar.
  expect(coach.page.url()).toBe(`${box.origin}/`)
  await coach.page.getByText('Ajoute ta première famille').waitFor()
  await shot(coach.page, 'cabinet-vide')

  await coach.page.getByRole('button', { name: 'Ajouter une famille' }).click()
  await coach.page.getByLabel('Prénom de l’enfant').fill('Lou')
  await coach.page.getByLabel('Un parent').fill('Papa')
  await coach.page.getByLabel('L’autre, si besoin').fill('papa')
  await coach.page.getByRole('button', { name: 'Créer les liens' }).click()
  // « Elle » or « il » is hers to say: nothing is guessed from a name.
  await coach.page.getByText('Choisis « Elle s’endort » ou « Il s’endort ».').waitFor()
  await shot(coach.page, 'cabinet-ajouter')
  await coach.page.getByRole('button', { name: 'Il s’endort' }).click()
  await coach.page.getByRole('button', { name: 'Créer les liens' }).click()
  await coach.page.getByText('noms différents').waitFor()
  await coach.page.getByLabel('L’autre, si besoin').fill('Maman')
  await coach.page.getByRole('button', { name: 'Créer les liens' }).click()
  await coach.page.getByRole('heading', { name: 'Lou : les liens à envoyer' }).waitFor()
  await shot(coach.page, 'cabinet-liens')
  const links = await coach.page.locator('.link-of code').allInnerTexts()
  expect(links).toHaveLength(2)
  await coach.page.getByRole('button', { name: 'C’est envoyé' }).click()
  await coach.page.getByText('Rien de noté encore').waitFor()
  expect(await coach.page.content()).not.toContain('#k=')

  const papa = await phone()
  await papa.page.goto(links[0]!)
  await papa.page.getByRole('heading', { name: 'Avant de commencer' }).waitFor()
  await shot(papa.page, 'accord')
  await sayYes(papa.page)
  // In the evening, the night screen comes first.
  const day = papa.page.getByRole('button', { name: 'Voir la journée' })
  await day.or(papa.page.getByRole('button', { name: 'Remarque' })).first().waitFor()
  if (await day.isVisible()) await day.click()
  await papa.page.getByRole('button', { name: 'Remarque' }).click()
  await papa.page.locator('.sheet textarea').fill('Il a baillé à 18 h')
  await papa.page.locator('.sheet').getByRole('button', { name: /Enregistrer|Ajouter/ }).click()
  await papa.page.locator('.t-fil').getByText('baillé').waitFor()
  // His own code for the shortcut, with the address of this family.
  await papa.page.getByRole('button', { name: 'Réglages' }).click()
  await papa.page.getByRole('button', { name: 'Créer mon code raccourci' }).click()
  const code = await papa.page.locator('.code').innerText()
  const address = await papa.page.locator('ol code').first().innerText()
  const r = await fetch(address, { method: 'POST', headers: { authorization: `Bearer ${code}` } })
  expect([r.status, await r.text()]).toEqual([200, expect.stringMatching(/^Noté/)])
  // A parent sees no way to the other families.
  expect(await papa.page.locator('a.back').count()).toBe(0)

  // She finds it on her page, opens the family, and comes back.
  await coach.page.reload()
  const card = coach.page.locator('.family')
  await card.getByText('Du nouveau aujourd’hui').waitFor()
  await card.getByRole('link').click()
  await coach.page.locator('.board.for-coach').waitFor()
  // Whose journal it is, always in sight.
  await coach.page.locator('.top').getByText('Lou', { exact: true }).waitFor()
  await coach.page.locator('.t-fil').getByText('baillé').waitFor()
  await coach.page.getByRole('link', { name: 'Toutes les familles' }).click()
  await card.getByText('Dernière saisie aujourd’hui').waitFor()
  expect([...coach.errors, ...papa.errors]).toEqual([])
  await coach.context.close(); await papa.context.close()
}, 60_000)

test('a used link lets nobody else in, and her devices are hers to add and remove', async () => {
  const other = await phone()
  await other.page.goto(`${box.origin}/#c=${box.code}`)
  await other.page.getByText('Ce lien a déjà servi').waitFor()

  // A box of its own, opened by a link made for another device.
  const again = await startBox()
  try {
    const { cookie } = await again.claim()
    const { url } = await (await fetch(`${again.origin}/api/device`, { method: 'POST', headers: { cookie } })).json() as { url: string }
    await other.page.goto(url)
    await other.page.getByRole('button', { name: 'Voir une famille d’exemple' }).click()
    await other.page.getByRole('heading', { name: 'Exemple : les liens à envoyer' }).waitFor()
    await other.page.getByRole('button', { name: 'C’est envoyé' }).click()
    await shot(other.page, 'cabinet-exemple')
    await other.page.locator('.family a').click()
    await other.page.locator('.board.for-coach').waitFor()
    await shot(other.page, 'exemple-conseillere')
    const kept = () => other.page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('@')).length)
    expect(await kept()).toBeGreaterThan(0)
    await other.page.getByRole('link', { name: 'Toutes les familles' }).click()

    other.page.on('dialog', (d) => void d.accept())
    await other.page.locator('.family summary').click()
    await other.page.getByRole('button', { name: 'Effacer cette famille' }).click()
    await other.page.getByText('Ajoute ta première famille').waitFor()
    expect(await kept()).toBe(0)

    await other.page.getByRole('button', { name: 'Voir une famille d’exemple' }).click()
    await other.page.getByRole('button', { name: 'C’est envoyé' }).click()
    await other.page.locator('.family a').click()
    await other.page.locator('.board.for-coach').waitFor()
    const inside = other.page.url()
    await other.page.getByRole('link', { name: 'Toutes les familles' }).click()
    // The one the installer opened has never been back since devices have names.
    await other.page.locator('.devices li', { hasText: 'iPhone' }).getByText('Cet appareil').waitFor()
    await other.page.getByRole('button', { name: /^Appareil/ }).click()
    await other.page.getByRole('button', { name: 'Déconnecter cet appareil' }).click()
    await other.page.waitForFunction(() => document.querySelectorAll('.devices li').length === 1)
    await shot(other.page, 'cabinet-appareils')
    expect((await fetch(`${again.origin}/api/practice`, { headers: { cookie } })).status).toBe(401)
    // Signed out, this device keeps nothing of the families, and their address no longer opens. She is warned first: it is the last one, and she has no key.
    await other.page.getByRole('button', { name: /iPhone/ }).click()
    await other.page.getByText('C’est ton seul appareil').waitFor()
    await shot(other.page, 'cabinet-sortir')
    await other.page.getByRole('button', { name: 'Me déconnecter ici' }).click()
    await other.page.getByText('Colle ton lien').waitFor()
    expect(await kept()).toBe(0)
    await other.page.goto(inside)
    await other.page.locator('.sign-in').waitFor()
    expect(await other.page.locator('.board').count()).toBe(0)
    await other.page.goto(again.origin)
    await other.page.getByText('Colle ton lien').waitFor()
    await shot(other.page, 'cabinet-dehors')
    expect(other.errors).toEqual([])
  } finally { await again.stop() }
  await other.context.close()
}, 60_000)

test('she tries a parent’s link in her own browser, and finds her own view again', async () => {
  const own = await startBox()
  // Late in the evening, on a computer: neither of them is sent to the screen made for a phone in the dark.
  const { page, errors, context } = await phone({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false })
  try {
    await page.clock.setFixedTime(inNight(dateOf(Date.now()), '23:30'))
    await page.goto(`${own.origin}/#c=${own.code}`)
    await page.getByRole('button', { name: 'Ajouter une famille' }).click()
    await page.getByLabel('Prénom de l’enfant').fill('Lou')
    await page.getByLabel('Un parent').fill('Papa')
    await page.getByRole('button', { name: 'Il s’endort' }).click()
    await page.getByRole('button', { name: 'Créer les liens' }).click()
    const link = await page.locator('.link-of code').innerText()
    await page.goto(link)
    // The answer is his to give, not hers.
    await page.getByText('C’est à Papa de répondre').waitFor()
    expect(await page.getByRole('button', { name: 'Je suis d’accord' }).count()).toBe(0)
    await shot(page, 'accord-chez-elle')
    await page.getByRole('button', { name: 'Regarder sans répondre' }).click()
    // The whole width, though nothing is written yet.
    await page.locator('.board.for-parent.full .t-nuits').waitFor()
    await page.getByText('Tu vois ce que voit Papa').waitFor()
    await shot(page, 'parent-ordinateur')
    // From her page, it is always her.
    await page.goto(own.origin)
    await page.locator('.family a').click()
    await page.locator('.board.for-coach').waitFor()
    expect(page.url()).toMatch(/\/f\/[\w-]{16}\/$/)
    // The same link, pasted in the same tab, then the way back it offers.
    await page.evaluate((to) => { location.href = to }, link)
    await page.getByRole('button', { name: 'Regarder sans répondre' }).click()
    await page.locator('.board.for-parent').waitFor()
    await page.getByRole('button', { name: 'Revenir à ma vue' }).click()
    await page.locator('.board.for-coach').waitFor()
    await page.reload()
    await page.locator('.board.for-coach').waitFor()
    expect(errors).toEqual([])
  } finally { await context.close(); await own.stop() }
}, 40_000)

test('a new version is offered only when it is newer than hers', async () => {
  // What the site said is kept for an hour: right after an update, it is older than the app itself.
  const offered = async (said: string) => {
    const site = Bun.serve({ port: 0, fetch: () => Response.json([{ version: said, title: news[0]!.title, points: [] }, { version: '0.0.1', title: 'Ancienne', points: [] }]) }), own = await startBox({ INSTALLER: `http://localhost:${site.port}` }), { page, errors, context } = await phone()
    try {
      await page.goto(`${own.origin}/#c=${own.code}`)
      await page.getByText('Ajoute ta première famille').waitFor()
      const seen = await page.getByText('Une nouvelle version est prête').count()
      // What it brings is said before she goes, and the site knows from where she starts.
      if (seen) {
        await page.locator('.news').getByText(news[0]!.title).waitFor()
        expect(await page.getByRole('link', { name: 'Découvrir', exact: true }).getAttribute('href')).toBe(`http://localhost:${site.port}/?maj=${encodeURIComponent(own.origin)}&de=${version}`)
        // The very words of this version, whole on a phone.
        expect(await page.evaluate(() => { const e = document.querySelector('.news')!; return [e.scrollWidth - e.clientWidth, document.documentElement.scrollWidth - innerWidth] })).toEqual([0, 0])
        await shot(page, 'cabinet-nouveaute')
      }
      expect(errors).toEqual([])
      return seen
    } finally { await context.close(); await own.stop(); await site.stop(true) }
  }
  expect(await Promise.all([offered('0.0.9'), offered('99.0.0')])).toEqual([0, 1])
}, 40_000)
