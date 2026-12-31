import { mkdir } from 'node:fs/promises'
import { chromium, webkit, type BrowserContextOptions, type Page } from 'playwright'
import { demoOps } from '../src/shared/demo.ts'
import { addDays, dateOf, inNight, instant } from '../src/shared/time.ts'
import { startServer } from '../test/server.ts'

/**
 * The pictures of the home page: the real app, with a family that does not exist, by day and by night.
 *   bun run build && bun scripts/images.ts        then look at them before keeping them
 */
const OUT = 'site/images'
const today = dateOf(Date.now()), Y = addDays(today, -1)
const PHRASE = 'Attendre un peu avant d’entrer. Puis une main posée.'
await mkdir(OUT, { recursive: true })
const [live, safari, chrome] = await Promise.all([startServer({ Papa: 'parent', Maman: 'parent', Camille: 'coach' }, { PRACTICE: 'Le cabinet de Camille' }), webkit.launch(), chromium.launch({ channel: 'chrome' })])
const ops = async (who: string, at: number, ...list: object[]) => {
  const r = await fetch(`${live.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${live.tokens[who]}` }, body: JSON.stringify({ ops: list.map((o) => ({ id: crypto.randomUUID(), at, ...o })) }) })
  const { results } = await r.json() as { results: { ok: boolean; message?: string }[] }
  for (const x of results) if (!x.ok) throw new Error(x.message)
}
const spoken = (id: string, who: string, seconds: number, at: number, about: string | null, text: string) =>
  live.sql(`INSERT INTO voices (id, type, seconds, size, author, added_at, about, text, engine) VALUES ('${id}', 'audio/mp4', ${seconds}, 9, '${who}', ${at}, ${about ? `'${about}'` : 'NULL'}, '${text}', 'fr')`)

/** Written as it stands: a picture is not worth more bytes than it shows. */
const canvas = await chrome.newPage()
async function keep(name: string, png: Buffer) {
  const [data, width, height] = await canvas.evaluate(async (src) => {
    const i = new Image(); i.src = src; await i.decode()
    const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }); c.getContext('2d')!.drawImage(i, 0, 0)
    return [c.toDataURL('image/webp', 0.86).split(',')[1]!, i.width, i.height] as const
  }, `data:image/png;base64,${png.toString('base64')}`)
  const bytes = Buffer.from(data, 'base64')
  await Bun.write(`${OUT}/${name}.webp`, bytes)
  console.log(`${name}, ${width} × ${height}, ${(bytes.length / 1024).toFixed(0)} kB`)
}

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, DESK: BrowserContextOptions = { viewport: { width: 1320, height: 825 } }
/** The same moment twice, light then dark. `before`: an earlier visit, so that there is something new. */
async function twice(name: string, who: string, h: string, scene: (p: Page) => Promise<void>, { screen = PHONE, before }: { screen?: BrowserContextOptions; before?: number } = {}) {
  await Promise.all((['clair', 'sombre'] as const).map(async (look) => {
    const context = await safari.newContext({ ...screen, deviceScaleFactor: 2, colorScheme: look === 'clair' ? 'light' : 'dark', locale: 'fr-FR', timezoneId: 'Europe/Paris', reducedMotion: 'reduce', serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(8_000)
    if (before) await context.addInitScript(({ key, seen }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(seen)) }, { key: `rendormi.visite.${who}@${live.id}`, seen: { before: before - 24 * 3600e3, last: before } })
    await page.clock.setFixedTime(instant(today, h))
    await page.goto(`${live.url}/#k=${live.tokens[who]}`)
    await scene(page)
    await page.waitForTimeout(300)
    await keep(`${name}-${look}`, await page.screenshot())
    await context.close()
  }))
}
/** Brings that part under the title of the open sheet. */
const under = (page: Page, text: string, gap = 90) => page.getByText(text, { exact: true }).last().evaluate((e, gap) => { let b = e.parentElement!; while (b && !(b.scrollHeight > b.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(b).overflowY))) b = b.parentElement!; b.scrollTop += e.getBoundingClientRect().top - b.getBoundingClientRect().top - gap }, gap)

try {
  // The fortnight of the example family, and a last night with one waking: the one the visitor has just noted at the top of the page.
  const own = demoOps(today).map(({ id: _, at: __, ...o }) => o).filter((o) => !(o.type === 'plan.put') && !(o.type === 'entry.put' && o.entry.id.startsWith(`demo-${Y}-wake`)))
  await ops('Papa', instant(Y, '08:00'), { type: 'plan.put', plan: { id: 'plan', from: addDays(today, -8), text: `Posé éveillé au coucher. ${PHRASE}` } }, ...own)
  live.sql(`UPDATE plan_log SET author = 'Camille', at = ${instant(addDays(today, -8), '11:00')}`); live.sql(`UPDATE plans SET author = 'Camille', updated_at = ${instant(addDays(today, -8), '11:00')}`)
  await ops('Camille', instant(Y, '17:00'), { type: 'cue.put', cueId: 'phrase', planId: 'plan', text: PHRASE })
  await ops('Maman', inNight(Y, '03:24'), { type: 'entry.put', entry: { id: 'reveil', kind: 'wake', start: inNight(Y, '03:10'), end: inNight(Y, '03:24'), data: {} } })

  await twice('phrase', 'Camille', '17:30', async (p) => {
    await p.getByRole('button', { name: 'Ouvrir Consigne' }).click()
    await p.getByRole('button', { name: /Choisir une phrase|Changer/ }).first().click()
    for (const words of PHRASE.split(/(?<=\.) /)) await p.getByRole('dialog', { name: 'La phrase de la nuit' }).getByRole('button', { name: words }).click()
  })

  // The morning: they tell the night, then ask for tonight.
  await ops('Maman', instant(today, '07:05'), { type: 'entry.patch', entryId: 'reveil', kind: 'wake', set: { data: { how: ['caresses'], mood: 'pleurs', text: 'Une main sur le ventre, et il s’est apaisé tout seul.' } } })
  await ops('Maman', instant(today, '07:06'), { type: 'day.put', date: Y, followed: 'prevu' })
  await twice('matin', 'Maman', '07:10', async (p) => {
    await p.getByRole('button', { name: /^Ouvrir (À relire|La nuit dernière)$/ }).click()
    await under(p, 'Rendormi comment ?', 12)
  })
  await ops('Maman', instant(today, '07:12'), { type: 'day.put', date: Y, night: 'complete', naps: 'complete' },
    { type: 'plan.put', plan: { id: 'question', from: today, text: 'Ce soir on dort chez ses grands-parents. On garde la même phrase ?', asks: true } })
  await twice('bureau', 'Camille', '09:00', async (p) => { await p.locator('.t-visite li').first().waitFor() }, { screen: DESK, before: instant(Y, '18:00') })
  await twice('visite', 'Camille', '09:00', async (p) => { await p.locator('.t-visite li').first().waitFor() }, { before: instant(Y, '18:00') })

  await ops('Camille', instant(today, '09:10'), { type: 'reply.put', planId: 'question', replyId: 'reponse', text: 'Note vocale' })
  spoken('voix', 'Camille', 21, instant(today, '09:10'), 'reponse', 'Oui, gardez la même. Et emmenez son doudou et sa petite lumière, pour qu’il retrouve ses repères. Racontez-moi demain matin !')
  await twice('voix', 'Maman', '09:20', async (p) => { await p.getByRole('button', { name: 'Ouvrir Consigne' }).click(); await p.getByRole('dialog', { name: 'Consignes' }).getByText('Oui, gardez la même').first().click() })
  await twice('chemin', 'Camille', '10:00', async (p) => { await p.getByRole('button', { name: 'Ouvrir Consigne' }).click(); await under(p, 'Avant et depuis la dernière consigne', 30) })
} finally { await Promise.all([safari.close(), chrome.close(), live.stop()]) }
