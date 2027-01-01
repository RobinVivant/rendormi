import { afterAll, beforeAll, expect, test } from 'bun:test'
import { MAX_FILE, type Snapshot } from '../../src/shared/types.ts'
import { makePdf } from '../pdf.ts'
import { startServer } from '../server.ts'

let s: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { s = await startServer({ Papa: 'parent', Maman: 'parent', Coach: 'coach', Raccourci: 'tap' }) }, 60_000)
afterAll(async () => { await s.stop() })

const as = (who?: string): Record<string, string> => (who ? { cookie: `rendormi=${s.tokens[who]}` } : {})
const put = async (who: string | undefined, id: string, body: BodyInit, name = 'Plan de sommeil') =>
  (await fetch(`${s.url}/api/files/${id}?name=${encodeURIComponent(name)}`, { method: 'PUT', headers: as(who), body })).status
const get = (who: string | undefined, id: string) => fetch(`${s.url}/api/files/${id}`, { headers: as(who) })
const state = async (who = 'Papa') => (await (await fetch(`${s.url}/api/state`, { headers: as(who) })).json()) as Snapshot & { v: string }
const op = async (who: string, what: object) => ((await (await fetch(`${s.url}/api/ops`, { method: 'POST', headers: as(who), body: JSON.stringify({ ops: [{ id: crypto.randomUUID(), at: Date.now(), ...what }] }) })).json()) as { results: { ok: boolean }[] }).results[0]!.ok
const pdf = makePdf(['Un', 'Deux'])
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

test('a file is read back as it was sent, by those who read the journal and nobody else', async () => {
  const id = crypto.randomUUID()
  const before = (await state()).v
  expect(await put(undefined, id, pdf)).toBe(401)
  expect(await put('Raccourci', id, pdf)).toBe(401)
  expect(await put('Papa', id, pdf, '  Plan\n de   sommeil ')).toBe(200)
  const r = await get('Coach', id)
  expect(new Uint8Array(await r.arrayBuffer())).toEqual(pdf)
  expect(r.headers.get('content-type')).toBe('application/pdf')
  // Kept by the phone, and asked about each time: once deleted, it opens no more there either.
  const held = (who?: string) => fetch(`${s.url}/api/files/${id}`, { headers: { ...as(who), 'if-none-match': r.headers.get('etag')! } }).then((x) => x.status)
  expect([r.headers.get('cache-control'), await held('Coach'), await held(), await held('Raccourci')]).toEqual(['private, no-cache', 304, 404, 404])
  expect(r.headers.get('content-security-policy')).toContain('sandbox')
  for (const who of [undefined, 'Raccourci']) expect((await get(who, id)).status).toBe(404)
  const now = await state('Maman')
  expect(now.v).not.toBe(before)
  expect(now.docs).toMatchObject([{ id, name: 'Plan de sommeil', type: 'application/pdf', size: pdf.byteLength, author: 'Papa' }])
  // Sent again by the same phone it counts once, and nobody else can write over it.
  expect(await put('Papa', id, pdf)).toBe(200)
  expect(await put('Maman', id, jpeg)).toBe(409)
  expect((await state()).docs).toHaveLength(1)
  expect(new Uint8Array(await (await get('Papa', id)).arrayBuffer())).toEqual(pdf)
})

test('only real PDF and JPEG files, of a reasonable weight and with a name', async () => {
  const id = crypto.randomUUID()
  expect(await put('Papa', id, '<html><script>alert(1)</script>')).toBe(415)
  expect(await put('Papa', id, '')).toBe(415)
  expect(await put('Papa', id, new Uint8Array(MAX_FILE + 1).fill(0xff))).toBe(413)
  expect(await put('Papa', id, pdf, '   ')).toBe(400)
  expect(await put('Papa', '../../secret', pdf)).toBe(404)
  expect((await fetch(`${s.url}/api/files/${id}?name=x`, { method: 'PUT', headers: { ...as('Papa'), origin: 'https://evil.example' }, body: pdf })).status).toBe(403)
  expect((await get('Papa', id)).status).toBe(404)
  // As heavy as allowed.
  const heavy = new Uint8Array(MAX_FILE)
  heavy.set(jpeg)
  expect(await put('Papa', id, heavy)).toBe(200)
  expect((await (await get('Maman', id)).arrayBuffer()).byteLength).toBe(MAX_FILE)
  expect(await op('Papa', { type: 'doc.delete', docId: id })).toBe(true)
}, 30_000)

test('the consultant adds hers and changes only those; deleted means gone', async () => {
  const [hers, his] = [crypto.randomUUID(), crypto.randomUUID()]
  expect(await put('Coach', hers, pdf, 'Conseils')).toBe(200)
  expect(await put('Papa', his, jpeg, 'Photo')).toBe(200)
  expect(await op('Coach', { type: 'doc.name', docId: his, name: 'Autre' })).toBe(false)
  expect(await op('Coach', { type: 'doc.delete', docId: his })).toBe(false)
  expect(await op('Coach', { type: 'doc.name', docId: hers, name: 'Conseils de janvier' })).toBe(true)
  expect((await state()).docs.map((d) => d.name)).toContain('Conseils de janvier')
  expect((await get('Coach', his)).status).toBe(200)
  expect(await op('Maman', { type: 'doc.delete', docId: hers })).toBe(true)
  expect((await get('Coach', hers)).status).toBe(404)
  expect((await state()).docs.map((d) => d.id)).not.toContain(hers)
  await Bun.sleep(300)
  expect(s.files()).toContain(his)
  expect(s.files()).not.toContain(hers)
}, 30_000)

test('a parent who took their yes back leaves nothing more, until they say yes again', async () => {
  const say = (yes: boolean) => op('Maman', { type: 'consent.put', yes, said: 1 }), note = () => op('Maman', { type: 'entry.put', entry: { id: crypto.randomUUID(), kind: 'note', start: Date.now(), end: null, data: { text: 'x' } } })
  const shortcut = () => fetch(`${s.url}/api/shortcut`, { method: 'POST', headers: as('Maman') }).then((r) => r.status)
  expect([await note(), await say(false), await note(), await put('Maman', crypto.randomUUID(), jpeg), await shortcut()]).toEqual([true, true, false, 403, 403])
  expect((await state('Maman')).me).toEqual({ person: 'Maman', role: 'parent' })
  expect([await put('Papa', crypto.randomUUID(), jpeg), await say(true), await note(), await put('Maman', crypto.randomUUID(), jpeg)]).toEqual([200, true, true, 200])
})

test('a demand too heavy is not read to its end, even when it does not say its weight', async () => {
  let given = 0
  const endless = new ReadableStream({ pull(c) { given++; if (given > 400) c.close(); else c.enqueue(new Uint8Array(65536).fill(32)) } })
  const r = await fetch(`${s.origin}/api/claim`, { method: 'POST', body: endless }).then((x) => x.status, () => 401)
  expect(r).toBe(401)
  // An honest one, in letters that take several bytes, still goes through.
  expect(await op('Papa', { type: 'plan.put', plan: { id: 'long', from: '2027-01-01', text: '🌙'.repeat(900) } })).toBe(true)
})
