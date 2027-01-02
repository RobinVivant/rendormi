import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Database as Sqlite } from 'bun:sqlite'
import { dateOf } from '../../src/shared/time.ts'
import type { Snapshot } from '../../src/shared/types.ts'
import { makePdf } from '../pdf.ts'
import { startBox } from '../server.ts'

let box: Awaited<ReturnType<typeof startBox>>, coach = ''
beforeAll(async () => { box = await startBox() }, 60_000)
afterAll(async () => { await box.stop() })

const ask = (path: string, method = 'GET', cookie = coach, body?: object | ArrayBuffer) =>
  fetch(box.origin + path, { method, headers: { cookie }, body: body instanceof ArrayBuffer ? body : body && JSON.stringify(body) })
type Links = { id: string; links: { person: string; url: string }[] }
const family = async (child: string, ...parents: string[]) => (await (await ask('/api/families', 'POST', coach, { child, parents })).json()) as Links
/** Opens a parent's link as their phone does. */
async function open(link: string) {
  const [at, token] = link.split('#k=') as [string, string]
  const r = await fetch(`${at}api/session`, { method: 'POST', body: JSON.stringify({ token }) })
  return { at: new URL(at).pathname, status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '', path: r.headers.get('set-cookie')?.match(/Path=([^;]+)/)?.[1] }
}
const note = (text: string) => ({ id: crypto.randomUUID(), at: Date.now(), type: 'entry.put', entry: { id: crypto.randomUUID(), kind: 'note', start: Date.now(), end: null, data: { text, tags: [] } } })
const texts = async (at: string, cookie: string) => ((await (await ask(`${at}api/state`, 'GET', cookie)).json()) as Snapshot).entries.map((e) => 'text' in e.data ? e.data.text : e.kind)

test('nobody gets in before the consultant, and her first link opens one device only', async () => {
  expect((await ask('/api/practice', 'GET', '')).status).toBe(401)
  expect((await ask('/api/families', 'POST', '', { child: 'Lou', parents: ['Papa'] })).status).toBe(401)
  expect((await box.claim('z'.repeat(43))).status).toBe(401)
  const first = await box.claim()
  expect(first.status).toBe(200)
  coach = first.cookie
  expect((await box.claim()).status).toBe(401)
  expect(await (await ask('/api/practice')).json()).toMatchObject({ name: 'Le cabinet', families: [], installer: null })
  // Another device: a link of its own, once too.
  const { url } = (await (await ask('/api/device', 'POST')).json()) as { url: string }
  const second = await box.claim(url.split('#c=')[1])
  expect((await ask('/api/practice', 'GET', second.cookie)).status).toBe(200)
  expect((await box.claim(url.split('#c=')[1])).status).toBe(401)
  expect((await ask('/api/device', 'DELETE', second.cookie)).status).toBe(200)
  expect((await ask('/api/practice', 'GET', second.cookie)).status).toBe(401)
  expect((await ask('/api/practice')).status).toBe(200)
})

test('another site cannot act for her', async () => {
  for (const [path, method] of [['/api/families', 'POST'], ['/api/device', 'POST'], ['/api/claim', 'POST']] as const)
    expect((await fetch(box.origin + path, { method, headers: { cookie: coach, origin: 'https://evil.example' }, body: '{}' })).status).toBe(403)
})

test('names that would mix two people up are refused', async () => {
  for (const parents of [[], ['Papa', 'papa'], ['Le cabinet'], ['  '], ['a'.repeat(41)], 'Papa']) expect((await ask('/api/families', 'POST', coach, { child: 'Lou', parents })).status).toBe(400)
  expect((await ask('/api/families', 'POST', coach, { child: ' ', parents: ['Papa'] })).status).toBe(400)
})

test('two families never meet, whatever is asked with the other one’s link', async () => {
  const a = await family('Lou', 'Papa', 'Maman'), b = await family('Noé', 'Papa')
  expect(a.links.map((l) => l.person)).toEqual(['Papa', 'Maman'])
  const papa = await open(a.links[0]!.url), other = await open(b.links[0]!.url)
  expect([papa.status, papa.path, other.path]).toEqual([200, `/f/${a.id}/api`, `/f/${b.id}/api`])
  await ask(`${papa.at}api/ops`, 'POST', papa.cookie, { ops: [note('Secret de Lou')] })
  await ask(`${other.at}api/ops`, 'POST', other.cookie, { ops: [note('Secret de Noé')] })
  expect(await texts(papa.at, papa.cookie)).toEqual(['Secret de Lou'])
  expect(await texts(other.at, other.cookie)).toEqual(['Secret de Noé'])
  const id = crypto.randomUUID()
  expect((await ask(`${papa.at}api/files/${id}?name=Plan`, 'PUT', papa.cookie, makePdf(['Plan']).slice().buffer as ArrayBuffer)).status).toBe(200)
  // Every way in, with a good link of the wrong family, then with the consultant's own session, which is not a family's.
  for (const cookie of [other.cookie, coach, '']) {
    for (const [method, path, body] of [['GET', 'state'], ['POST', 'ops', { ops: [note('Intrus')] }], ['GET', `files/${id}`], ['PUT', `files/${crypto.randomUUID()}?name=x`, makePdf(['Plan']).slice().buffer], ['GET', 'push'], ['POST', 'push', {}], ['POST', 'shortcut']] as const)
      expect([path, (await ask(`${papa.at}api/${path}`, method, cookie, body as object)).status]).toEqual([path, path.startsWith('files/') && method === 'GET' ? 404 : 401])
    expect((await fetch(`${box.origin}${papa.at}api/tap`, { method: 'POST', headers: { authorization: `Bearer ${cookie.split('=')[1] ?? ''}` } })).status).toBe(401)
  }
  expect((await fetch(`${box.origin}${other.at}api/session`, { method: 'POST', body: JSON.stringify({ token: a.links[0]!.url.split('#k=')[1] }) })).status).toBe(401)
  // A parent is nobody on the consultant's page, and cannot come in as her.
  expect((await ask('/api/practice', 'GET', papa.cookie)).status).toBe(401)
  expect((await ask(`${papa.at}api/enter`, 'POST', papa.cookie)).status).toBe(401)
  expect(await texts(papa.at, papa.cookie)).toEqual(['Secret de Lou'])
})

test('she reads both, as the consultant, and only writes what a consultant writes', async () => {
  const { families } = (await (await ask('/api/practice')).json()) as { families: { id: string; child: string; last: number }[] }
  expect(families.map((f) => f.child)).toEqual(['Lou', 'Noé'])
  for (const f of families) {
    const r = await ask(`/f/${f.id}/api/enter`, 'POST')
    expect(await r.json()).toEqual({ person: 'Le cabinet', role: 'coach' })
    const cookie = r.headers.get('set-cookie')!.split(';')[0]!
    expect(await texts(`/f/${f.id}/`, cookie)).toEqual([`Secret de ${f.child}`])
    const { results } = (await (await ask(`/f/${f.id}/api/ops`, 'POST', cookie, { ops: [note('Pas à elle')] })).json()) as { results: { ok: boolean }[] }
    expect(results[0]!.ok).toBe(false)
    expect(f.last).toBeGreaterThan(Date.now() - 60_000)
    expect((await ask(`/f/${f.id}/api/shortcut`, 'POST', cookie)).status).toBe(403)
  }
})

test('her page says who waits for her, on all her devices, until she has answered', async () => {
  const f = await family('Zoé', 'Papa'), papa = await open(f.links[0]!.url)
  const her = (await ask(`/f/${f.id}/api/enter`, 'POST')).headers.get('set-cookie')!.split(';')[0]!
  const card = async () => ((await (await ask('/api/practice')).json()) as { families: { id: string; seen: number; asks: number; asker: string | null; said: { author: string; kind: string } | null }[] }).families.find((x) => x.id === f.id)!
  const write = (cookie: string, op: object) => ask(`${papa.at}api/ops`, 'POST', cookie, { ops: [{ id: crypto.randomUUID(), at: Date.now(), ...op }] })
  const today = dateOf(Date.now())
  expect(await card()).toMatchObject({ seen: 0, asks: 0, asker: null, said: null })
  await write(papa.cookie, { type: 'plan.put', plan: { id: 'q', from: today, text: 'On le réveille ?', asks: true } })
  await write(her, { type: 'plan.put', plan: { id: 'hers', from: today, text: 'Et le coucher ?', asks: true } })
  // Her own question is not one that waits for her.
  expect(await card()).toMatchObject({ asks: 1, asker: 'Papa', said: null })
  await write(papa.cookie, { type: 'reply.put', planId: 'hers', replyId: 'r1', text: 'Très bien.' })
  expect(await card()).toMatchObject({ asks: 1, said: { author: 'Papa', kind: 'reply' } })
  // A window nobody touches reads nothing, and a parent's reading is not hers.
  await ask(`${papa.at}api/state`, 'GET', her); await ask(`${papa.at}api/state?vu=1`, 'GET', papa.cookie)
  expect((await card()).seen).toBe(0)
  await ask(`${papa.at}api/state?vu=1`, 'GET', her)
  expect((await card()).seen).toBeGreaterThan(Date.now() - 60_000)
  await write(her, { type: 'reply.put', planId: 'q', replyId: 'r2', text: 'Non, laissez-le dormir.' })
  expect(await card()).toMatchObject({ asks: 0, asker: null })
})

test('a lost phone is closed everywhere at once, and signing out leaves no door open', async () => {
  const f = await family('Eli', 'Papa'), papa = await open(f.links[0]!.url)
  const enter = async (cookie: string) => (await ask(`/f/${f.id}/api/enter`, 'POST', cookie)).headers.get('set-cookie')!.split(';')[0]!
  const reads = async (cookie: string) => (await ask(`/f/${f.id}/api/state`, 'GET', cookie)).status
  const another = async (from = coach) => ((await (await ask('/api/device', 'POST', from)).json()) as { url: string }).url.split('#c=')[1]!
  const lost = (await box.claim(await another())).cookie
  const here = await enter(coach), there = await enter(lost), kept = await another(lost)
  expect([await reads(here), await reads(there)]).toEqual([200, 200])
  expect((await ask('/api/device', 'DELETE', coach, { others: true })).status).toBe(200)
  // The phone, the family it had open, and the link it had made for later.
  expect([(await ask('/api/practice', 'GET', lost)).status, await reads(there), (await ask(`/f/${f.id}/api/enter`, 'POST', lost)).status, (await box.claim(kept)).status]).toEqual([401, 401, 401, 401])
  expect([(await ask('/api/practice')).status, await reads(here), await reads(papa.cookie)]).toEqual([200, 200, 200])
  // Signing out of one device closes its families, and only its own.
  const second = (await box.claim(await another())).cookie, inside = await enter(second)
  expect((await ask('/api/device', 'DELETE', second)).status).toBe(200)
  expect([await reads(inside), await reads(here), await reads(papa.cookie)]).toEqual([401, 200, 200])
})

test('she closes one device among others, and only that one', async () => {
  const f = await family('Ana', 'Papa')
  const another = async (from = coach) => ((await (await ask('/api/device', 'POST', from)).json()) as { url: string }).url.split('#c=')[1]!
  const list = async (cookie = coach) => ((await (await ask('/api/devices', 'GET', cookie)).json()) as { devices: { id: string; name: string | null; here: boolean }[] }).devices
  const known = (await list()).map((d) => d.id)
  const phone = (await box.claim(await another())).cookie, tablet = (await box.claim(await another())).cookie, later = await another(phone)
  // Each one says what it is. The one asking comes first.
  await ask(`/api/practice?on=${encodeURIComponent('iPhone, Safari')}`, 'GET', phone); await ask('/api/practice?on=iPad', 'GET', tablet)
  const all = await list()
  expect([all[0]!.here, all.filter((d) => d.here).length, all.filter((d) => !known.includes(d.id)).map((d) => d.name).sort()]).toEqual([true, 1, ['iPad', 'iPhone, Safari']])
  const inside = (await ask(`/f/${f.id}/api/enter`, 'POST', phone)).headers.get('set-cookie')!.split(';')[0]!
  const lost = all.find((d) => d.name === 'iPhone, Safari')!.id
  expect((await ask('/api/device', 'DELETE', '', { id: lost })).status).toBe(401)
  expect((await ask('/api/device', 'DELETE', coach, { id: lost })).status).toBe(200)
  // The phone, the family it had open and the link it had made. Nothing else.
  expect([(await ask('/api/practice', 'GET', phone)).status, (await ask(`/f/${f.id}/api/state`, 'GET', inside)).status, (await box.claim(later)).status]).toEqual([401, 401, 401])
  expect([(await ask('/api/practice', 'GET', tablet)).status, (await ask('/api/practice')).status]).toEqual([200, 200])
  expect((await ask('/api/device', 'DELETE', coach, { id: lost })).status).toBe(404)
  // A name is only words, and not too many.
  await ask(`/api/practice?on=${'x'.repeat(80)}`, 'GET', tablet)
  expect((await list(tablet))[0]!.name).toBe('iPad')
})

test('« elle » or « il » is hers to say, and every open screen hears of it', async () => {
  const made = (await (await ask('/api/families', 'POST', coach, { child: 'Inès', girl: true, parents: ['Papa'] })).json()) as Links, before = await family('Sam', 'Papa')
  const card = async (id: string) => ((await (await ask('/api/practice')).json()) as { families: { id: string; girl: boolean | null }[] }).families.find((x) => x.id === id)!.girl
  // A family from before the question: nothing is chosen for her, and the app says « il ».
  expect([await card(made.id), await card(before.id)]).toEqual([true, null])
  const papa = await open(made.links[0]!.url), sam = await open(before.links[0]!.url)
  const state = async (at: string, cookie: string, v = '') => ask(`${at}api/state?v=${v}`, 'GET', cookie)
  const first = (await (await state(papa.at, papa.cookie)).json()) as Snapshot & { v: string }
  expect([first.girl, ((await (await state(sam.at, sam.cookie)).json()) as Snapshot).girl]).toEqual([true, undefined])
  // The same words in the answer to the shortcut of the phone, which has no screen.
  const { code } = (await (await ask(`${papa.at}api/shortcut`, 'POST', papa.cookie)).json()) as { code: string }
  const tap = async (action: string) => (await fetch(`${box.origin}${papa.at}api/tap`, { method: 'POST', headers: { authorization: `Bearer ${code}` }, body: JSON.stringify({ action }) })).text()
  expect(await tap('down')).toMatch(/^Noté \d\d:\d\d, endormie$/)
  const { v } = (await (await state(papa.at, papa.cookie)).json()) as { v: string }
  expect((await state(papa.at, papa.cookie, v)).status).toBe(204)
  expect((await ask(`/api/families/${made.id}`, 'POST', coach, { girl: false })).status).toBe(200)
  const after = await state(papa.at, papa.cookie, v)
  expect([after.status, ((await after.json()) as Snapshot).girl, await card(made.id)]).toEqual([200, undefined, false])
  expect(await tap('down')).toMatch(/^Déjà noté, endormi à/)
  // Hers alone, and only one or the other.
  expect((await ask(`/api/families/${made.id}`, 'POST', papa.cookie, { girl: true })).status).toBe(401)
  expect((await ask(`/api/families/${made.id}`, 'POST', coach, { girl: 'elle' })).status).toBe(400)
  expect((await ask('/api/families/abcdefghijklmnop', 'POST', coach, { girl: true })).status).toBe(404)
})

test('a new link closes the old one, and leaves the other parent alone', async () => {
  const f = await family('Zoé', 'Papa', 'Maman')
  const papa = await open(f.links[0]!.url), maman = await open(f.links[1]!.url)
  const { links } = (await (await ask(`/api/families/${f.id}/link`, 'POST', coach, { person: 'Papa' })).json()) as Links
  expect((await ask(`${papa.at}api/state`, 'GET', papa.cookie)).status).toBe(401)
  expect((await open(f.links[0]!.url)).status).toBe(401)
  expect((await open(links[0]!.url)).status).toBe(200)
  expect((await ask(`${maman.at}api/state`, 'GET', maman.cookie)).status).toBe(200)
  expect((await ask(`/api/families/${f.id}/link`, 'POST', coach, { person: 'Inconnu' })).status).toBe(400)
})

test('a parent makes the code of their own shortcut, and a new one silences the old', async () => {
  const f = await family('Léo', 'Papa'), papa = await open(f.links[0]!.url)
  const code = async () => ((await (await ask(`${papa.at}api/shortcut`, 'POST', papa.cookie)).json()) as { code: string }).code
  const tap = async (c: string) => (await fetch(`${box.origin}${papa.at}api/tap`, { method: 'POST', headers: { authorization: `Bearer ${c}` }, body: '{"action":"milk"}' })).status
  const one = await code()
  expect(await tap(one)).toBe(200)
  const two = await code()
  expect([await tap(one), await tap(two)]).toEqual([401, 200])
  expect((await ask(`${papa.at}api/state`, 'GET', `rendormi=${two}`)).status).toBe(401)
})

test('a heavy document comes back as it left', async () => {
  const f = await family('Mia', 'Papa'), papa = await open(f.links[0]!.url), id = crypto.randomUUID()
  // More than a row can hold, and not a round number of pieces.
  const heavy = new Uint8Array(5_300_001).map((_, i) => (i * 31) % 251)
  heavy.set(makePdf(['Plan']))
  expect((await ask(`${papa.at}api/files/${id}?name=Lourd`, 'PUT', papa.cookie, heavy.buffer)).status).toBe(200)
  const back = new Uint8Array(await (await ask(`${papa.at}api/files/${id}`, 'GET', papa.cookie)).arrayBuffer())
  expect(back.length).toBe(heavy.length)
  expect(Bun.hash(back)).toBe(Bun.hash(heavy))
})

test('the example family is full, and erasing one leaves nothing of it', async () => {
  const { id, links } = (await (await ask('/api/families', 'POST', coach, { example: true })).json()) as Links
  const papa = await open(links[0]!.url)
  const { entries, days, plans } = (await (await ask(`${papa.at}api/state`, 'GET', papa.cookie)).json()) as Snapshot
  expect([entries.length > 80, days.length, plans.length]).toEqual([true, 13, 1])
  expect(days.at(-1)!.date < dateOf(Date.now())).toBe(true)
  const names = (file: string) => { const db = new Sqlite(file); try { return db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => (r as { name: string }).name) } finally { db.close() } }
  const full = () => box.kept().filter((f) => names(f).includes('entries')).length, before = full()
  expect((await ask(`/api/families/${id}`, 'DELETE')).status).toBe(200)
  expect(full()).toBe(before - 1)
  expect((await ask(`${papa.at}api/state`, 'GET', papa.cookie)).status).toBe(401)
  expect((await open(links[0]!.url)).status).toBe(401)
  expect((await ask(`/f/${id}/api/enter`, 'POST')).status).toBe(401)
  expect(((await (await ask('/api/practice')).json()) as { families: { id: string }[] }).families.map((f) => f.id)).not.toContain(id)
  expect((await ask(`/api/families/${id}`, 'DELETE')).status).toBe(404)
})

test('each family opens at its own address, installed on a phone too', async () => {
  const { id } = await family('Ana', 'Papa'), at = `/f/${id}/`
  const page = await ask(at)
  expect([page.status, page.headers.get('content-security-policy')?.includes("default-src 'none'")]).toEqual([200, true])
  expect(await page.text()).toContain('href="manifest.webmanifest"')
  expect(await (await ask(`${at}manifest.webmanifest`)).json()).toMatchObject({ start_url: at, id: at, scope: '/', name: 'Rendormi', shortcuts: [{ name: 'Écran de nuit', url: `${at}#nuit` }] })
  expect((await fetch(box.origin + at.slice(0, -1), { redirect: 'manual' })).headers.get('location')).toBe(box.origin + at)
  expect((await ask('/f/inconnue/')).status).toBe(404)
  expect((await ask('/f/abcdefghijklmnop/api/state')).status).toBe(401)
})

test('the site is asked for a new version once an hour, and a site that is down takes nothing back', async () => {
  let said = '0.0.9', up = true, asked = 0
  const site = Bun.serve({ port: 0, fetch: () => { asked++; return up ? Response.json([{ version: said, title: 'Du neuf', points: [] }]) : new Response('', { status: 500 }) } }), own = await startBox({ INSTALLER: `http://localhost:${site.port}` })
  try {
    const { cookie } = await own.claim(), latest = async () => ((await (await fetch(`${own.origin}/api/practice`, { headers: { cookie } })).json()) as { latest: { version: string; title: string } | null }).latest
    const later = (minutes: number) => {
      for (const file of own.kept('Practice')) {
        const db = new Sqlite(file); db.run('PRAGMA busy_timeout = 2000')
        db.run("UPDATE about SET v = json_set(v, '$.at', json_extract(v, '$.at') - ?) WHERE k = 'news'", [minutes * 60_000])
        db.close()
      }
    }
    expect([await latest(), asked]).toEqual([null, 1])
    said = '99.0.0'
    later(55)
    expect([await latest(), asked]).toEqual([null, 1])
    later(10)
    expect([await latest(), asked]).toEqual([{ version: '99.0.0', title: 'Du neuf' }, 2])
    // An answer that is not a list changes nothing either.
    said = ''
    later(65)
    expect([await latest(), asked]).toEqual([{ version: '99.0.0', title: 'Du neuf' }, 3])
    up = false
    later(65)
    expect([await latest(), asked]).toEqual([{ version: '99.0.0', title: 'Du neuf' }, 4])
  } finally { await own.stop(); await site.stop(true) }
}, 40_000)

test('a message is passed on with who writes it and the version, and nothing of the family', async () => {
  let status = 200
  const got: { key: string | null; body: Record<string, unknown> }[] = []
  const site = Bun.serve({ port: 0, fetch: async (r) => { if (new URL(r.url).pathname !== '/message') return Response.json([]); got.push({ key: r.headers.get('authorization'), body: await r.json() as Record<string, unknown> }); return new Response('{}', { status }) } })
  const own = await startBox({ INSTALLER: `http://localhost:${site.port}`, LETTER_KEY: 'la-cle' })
  const tell = async (path: string, cookie: string, more: object = {}, at = own.origin) => (await fetch(at + path, { method: 'POST', headers: { cookie }, body: JSON.stringify({ id: crypto.randomUUID(), kind: 'probleme', text: 'Rien ne bouge.', email: null, device: 'iPhone', agent: 'Mozilla', trail: 'nuits', ...more }) })).status
  try {
    const { cookie } = await own.claim(), made = (await (await fetch(`${own.origin}/api/families`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ child: 'Zélie', girl: true, parents: ['Maximilien'] }) })).json()) as Links
    const [at, token] = made.links[0]!.url.split('#k=') as [string, string], path = `${new URL(at).pathname}api/letter`, papa = `rendormi=${token}`
    expect([await tell(path, papa, { by: 'coach', child: 'Zélie' }), await tell('/api/letter', cookie)]).toEqual([200, 200])
    expect(got.map((g) => [g.key, g.body.by])).toEqual([['Bearer la-cle', 'parent'], ['Bearer la-cle', 'coach']])
    for (const { body } of got) expect(Object.keys(body).sort()).toEqual(['agent', 'by', 'device', 'email', 'id', 'kind', 'text', 'trail', 'version'])
    expect(JSON.stringify(got)).not.toMatch(new RegExp(`Zélie|Maximilien|${made.id}|${token}`))
    // Nobody from outside, and not the shortcut, which only sets a mark.
    const { code } = (await (await fetch(`${at}api/shortcut`, { method: 'POST', headers: { cookie: papa } })).json()) as { code: string }
    expect([await tell(path, ''), await tell('/api/letter', ''), await tell(path, `rendormi=${code}`), await tell(path, papa, { text: '' })]).toEqual([401, 401, 401, 400])
    expect(got.length).toBe(2)
    status = 500
    expect(await tell(path, papa)).toBe(502)
    status = 404
    expect(await tell(path, papa)).toBe(503)
    // An app nobody installed has nobody to tell.
    expect(await tell('/api/letter', coach, {}, box.origin)).toBe(503)
  } finally { await own.stop(); await site.stop(true) }
}, 40_000)

test('the link of an installation does not wait for ever, nor once every other device is closed', async () => {
  const [late, other] = await Promise.all([startBox({ CLAIM_UNTIL: String(Date.now() - 1) }), startBox({ CLAIM_UNTIL: String(Date.now() + 60_000) })])
  try { expect([(await late.claim()).status, (await other.claim()).status]).toEqual([401, 200]) } finally { await Promise.all([late.stop(), other.stop()]) }
}, 60_000)
