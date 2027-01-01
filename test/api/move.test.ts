import { afterAll, beforeAll, expect, test } from 'bun:test'
import { demoOps } from '../../src/shared/demo.ts'
import { Unreadable, pack, shaOf, unpack, type Cells, type Head, type Told } from '../../src/shared/pack.ts'
import { dateOf } from '../../src/shared/time.ts'
import { makePdf } from '../pdf.ts'
import { startBox, startServer } from '../server.ts'

/** A family leaves one account and arrives in another, whole. */
let from: Awaited<ReturnType<typeof startServer>>, to: Awaited<ReturnType<typeof startBox>>, her = '', told: Told
beforeAll(async () => { [from, to] = await Promise.all([startServer({ Papa: 'parent', Maman: 'parent', Coach: 'coach', Raccourci: 'tap' }), startBox({ PRACTICE: 'Ailleurs' })]); her = (await to.claim()).cookie }, 60_000)
afterAll(async () => { await Promise.all([from?.stop(), to?.stop()]) })

const there = (who: string, path: string, method = 'GET', body?: BodyInit) => fetch(`${from.url}/api/${path}`, { method, headers: { cookie: `rendormi=${from.tokens[who]}` }, body })
const ops = (who: string, ...list: object[]) => there(who, 'ops', 'POST', JSON.stringify({ ops: list.map((o) => ({ id: crypto.randomUUID(), at: Date.now(), ...o })) }))
const here = (path: string, method = 'GET', body?: BodyInit | object, cookie = her) => fetch(to.origin + path, { method, headers: { cookie }, body: body === undefined || typeof body === 'string' || body instanceof Uint8Array || body instanceof Blob ? body as BodyInit : JSON.stringify(body) })
const start = (more: object = {}) => here('/api/families/import', 'POST', { child: 'Lou', girl: true, parents: ['Papa', 'Maman'], step: told.step, ...more })
const counts = () => Object.fromEntries(Object.entries(told.tables).map(([t, rows]) => [t, rows.length]))
async function enter(id: string) { const r = await here(`/f/${id}/api/enter`, 'POST'); return r.headers.get('set-cookie')!.split(';')[0]! }
const pdf = makePdf(['Plan']), mp4 = new Uint8Array(500).map((_, i) => i % 251), [doc, voice, gone] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
mp4.set([0, 0, 0, 24, ...new TextEncoder().encode('ftypM4A ')])

test('only she takes a family out, and neither links nor copies go with it', async () => {
  await ops('Papa', ...demoOps(dateOf(Date.now())), { type: 'plan.put', plan: { id: 'demo-plan', from: '2026-12-30', text: 'Une chanson.' } }, { type: 'reply.put', planId: 'demo-plan', replyId: 'rep', text: 'D’accord' }, { type: 'cue.put', cueId: 'cue', planId: 'demo-plan', text: 'Une chanson.' },
    { type: 'entry.put', entry: { id: 'parti', kind: 'note', start: Date.now() - 1000, end: null, data: { text: 'ZZZ' } } })
  await ops('Coach', { type: 'needs.put', kinds: ['siestes'] })
  expect((await there('Papa', `files/${doc}?name=Plan`, 'PUT', pdf)).status).toBe(200)
  expect((await there('Maman', `files/${voice}?seconds=4&about=rep`, 'PUT', mp4)).status).toBe(200)
  await there('Papa', `files/${gone}?seconds=4`, 'PUT', mp4)
  await ops('Papa', { type: 'entry.delete', entryId: 'parti' }, { type: 'voice.delete', voiceId: gone })
  expect([(await there('Papa', 'family')).status, (await there('Raccourci', 'family')).status, (await fetch(`${from.url}/api/family`)).status]).toEqual([403, 401, 401])
  told = await (await there('Coach', 'family')).json() as Told
  const all = JSON.stringify(told)
  for (const secret of ['token_hash', 'endpoint', 'copie/', 'ZZZ']) expect(all).not.toContain(secret)
})

test('it arrives whole, and nobody sees it before', async () => {
  const { id } = await (await start()).json() as { id: string }, cookie = await enter(id)
  const list = async () => await (await here('/api/practice')).json() as { families: { id: string; child: string; last: number }[]; coming: { id: string }[] }
  expect(await list()).toMatchObject({ families: [], coming: [{ id }] })
  const put = (table: string, rows: Cells[], as = cookie) => here(`/f/${id}/api/restore/rows`, 'POST', { table, rows }, as).then((r) => r.status)
  expect(await put('days', [], '')).toBe(401)
  // Nothing reads it, writes in it or opens it meanwhile.
  for (const [path, method] of [['state', 'GET'], ['ops', 'POST'], ['family', 'GET'], ['files/' + doc, 'GET']] as const) expect((await here(`/f/${id}/api/${path}`, method, method === 'POST' ? { ops: [] } : undefined, cookie)).status).toBe(404)
  expect((await here(`/api/families/${id}/link`, 'POST', { person: 'Papa' })).status).toBe(404)
  for (const [table, rows] of Object.entries(told.tables)) expect([table, await put(table, rows)]).toEqual([table, 200])
  const file = (key: string, bytes: Uint8Array) => here(`/f/${id}/api/restore/files/${key}`, 'PUT', bytes, cookie).then((r) => r.status)
  const ready = (more: object = {}) => here(`/api/families/${id}/ready`, 'POST', { coach: 'Ailleurs', counts: counts(), ...more }).then((r) => r.status)
  expect(await ready()).toBe(400)
  // A deleted one, one that does not exist, and one that is not what it says.
  expect([await file(gone, mp4), await file(crypto.randomUUID(), mp4), await file(doc, new Uint8Array(pdf.length)), await file(doc, pdf.slice(1))]).toEqual([400, 400, 400, 400])
  expect([await file(doc, pdf), await ready(), await file(voice, mp4), await ready({ counts: { ...counts(), entries: 1 } })]).toEqual([200, 400, 200, 400])
  const done = await here(`/api/families/${id}/ready`, 'POST', { coach: 'Ailleurs', counts: counts() })
  const { links } = await done.json() as { links: { person: string; url: string }[] }
  expect(links.map((l) => l.person)).toEqual(['Papa', 'Maman'])
  expect((await list()).coming).toEqual([])
  expect((await list()).families[0]!.last).toBe(Math.max(...told.tables.ops!.map((o) => Number(o.applied_at))))

  // Read by a parent at both ends, it is the same journal.
  const [at, token] = links[0]!.url.split('#k='), papa = (p: string) => fetch(`${at}api/${p}`, { headers: { cookie: `rendormi=${token}` } })
  const read = async (r: Response) => { const { v: _, coach: __, girl: ___, consents, ...all } = await r.json() as Record<string, unknown>; return { all, consents: consents as { said: number }[] } }
  const [before, after] = [await read(await there('Papa', 'export')), await read(await papa('export'))]
  expect(after.all).toEqual(before.all)
  expect(new Uint8Array(await (await papa(`files/${doc}`)).arrayBuffer())).toEqual(new Uint8Array(pdf))
  expect(new Uint8Array(await (await papa(`files/${voice}`)).arrayBuffer())).toEqual(mp4)
  // They are asked again, even when the file says it comes from the same consultant: anyone can write that in it.
  expect([before.consents.map((c) => c.said), after.consents.map((c) => c.said)]).toEqual([[1, 1], [0, 0]])
  // It lives on, and takes nothing more from a file.
  expect((await fetch(`${at}api/ops`, { method: 'POST', headers: { cookie: `rendormi=${token}` }, body: JSON.stringify({ ops: [{ id: crypto.randomUUID(), at: Date.now(), type: 'entry.patch', entryId: String(told.tables.entries!.find((e) => e.kind === 'note' && e.deleted_at === null)!.id), kind: 'note', set: { data: { text: 'Suite' } } }] }) }).then(async (r) => (await r.json() as { results: { ok: boolean }[] }).results[0]!.ok))).toBe(true)
  expect(await put('days', [])).toBe(404)
  expect(await ready()).toBe(400)
}, 30_000)

test('what is not a family is refused, and what was begun can be erased', async () => {
  const tries = [[{ step: 8 }, 400], [{ step: told.step + 1 }, 409], [{ step: 'x' }, 400], [{ parents: [] }, 400], [{ parents: ['Papa', 'papa'] }, 400], [{ parents: ['ailleurs'] }, 400], [{ child: ' ' }, 400]] as const
  for (const [more, status] of tries) expect([more, (await start(more)).status]).toEqual([more, status])
  const { id } = await (await start()).json() as { id: string }, cookie = await enter(id)
  const row = told.tables.entries![0]!, put = (table: string, rows: unknown) => here(`/f/${id}/api/restore/rows`, 'POST', { table, rows }, cookie).then((r) => r.status)
  for (const bad of [{ ...row, 'id) VALUES (1); --': 1 }, { ...row, data: '{"text":{}}' }, { ...row, data: 'x' }, { ...row, kind: 'autre' }, { ...row, id: null, data: null }, { ...row, rev: { a: 1 } }, null, {}]) expect([bad, await put('entries', [bad])]).toEqual([bad, 400])
  for (const table of ['access', 'about', 'files', 'sqlite_master', 'entries; DROP TABLE entries']) expect(await put(table, [{ k: 'x', v: 'x' }])).toBe(400)
  // A bad line undoes the lines that came with it.
  expect(await put('entries', [row, { ...row, id: 'autre', kind: 'x' }])).toBe(400)
  expect(await put('entries', [row])).toBe(200)
  expect((await here(`/api/families/${id}`, 'DELETE')).status).toBe(200)
  expect((await (await here('/api/practice')).json() as { coming: unknown[] }).coming).toEqual([])
  expect(await put('entries', [row])).toBe(401)
})

test('the file tells when it was cut, changed, or is something else', async () => {
  const a = new Blob([pdf.slice()]), b = new Blob([mp4]), head: Head = { ...told, child: 'Lou', girl: null, parents: ['Papa'], at: 1, version: 'x', files: [{ id: doc, size: a.size, sha: await shaOf(a) }, { id: voice, size: b.size, sha: await shaOf(b) }] }
  const file = await pack(head, [a, b], 'Lou.rendormi'), why = (f: Blob) => unpack(f).then(async (r) => { await r.read(0); await r.read(1); return 'lu' }, (e: unknown) => { if (e instanceof Unreadable) return e.why; throw e }).catch((e: unknown) => (e as Unreadable).why)
  expect((await unpack(file)).head).toEqual(head)
  const bytes = new Uint8Array(await file.arrayBuffer()), changed = (i: number) => { const c = bytes.slice(); c[i]! ^= 1; return new Blob([c]) }
  expect(await why(file)).toBe('lu')
  expect([await why(file.slice(0, -1)), await why(file.slice(0, 12)), await why(new Blob([file, 'x'])), await why(changed(bytes.length - 3)), await why(changed(40)), await why(new Blob(['bonjour'])), await why(new Blob([])), await why(new Blob(['RENDORMI2\n', bytes.slice(10)]))])
    .toEqual(['damaged', 'damaged', 'damaged', 'damaged', 'damaged', 'other', 'other', 'newer'])
})

test('a tiny file that swells once opened is refused before it fills the memory', async () => {
  const swollen = await new Response(new Blob(Array.from({ length: 100 }, () => new Uint8Array(1024 * 1024).fill(32))).stream().pipeThrough(new CompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>)).blob(), size = new DataView(new ArrayBuffer(4))
  size.setUint32(0, swollen.size)
  expect(swollen.size).toBeLessThan(1e6)
  expect(await unpack(new Blob(['RENDORMI1\n', size.buffer, swollen])).catch((e: unknown) => (e as Unreadable).why)).toBe('damaged')
}, 20_000)
