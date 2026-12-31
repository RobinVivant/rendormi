import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Op, OpResult, Snapshot } from '../../src/shared/types.ts'
import { inNight, instant, nightOf } from '../../src/shared/time.ts'
import { readWakings } from '../../src/shared/wakings.ts'
import { startServer } from '../server.ts'

let s: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { s = await startServer({ Papa: 'parent', Maman: 'parent', Coach: 'coach', Raccourci: 'tap' }) }, 60_000)
afterAll(() => s.stop())

const cookie = (who: string) => `rendormi=${s.tokens[who]}`
const ops = async (who: string, ...list: object[]) => {
  const r = await fetch(`${s.url}/api/ops`, { method: 'POST', headers: { cookie: cookie(who) }, body: JSON.stringify({ ops: list }) })
  return { status: r.status, ...((await r.json()) as { results: OpResult[]; state: Snapshot }) }
}
const id = () => crypto.randomUUID()
const tap = (body: object, headers: Record<string, string>) => fetch(`${s.url}/api/tap`, { method: 'POST', headers, body: JSON.stringify(body) })

test('no data without a link', async () => {
  expect((await fetch(`${s.url}/api/state`)).status).toBe(401)
  expect((await fetch(`${s.url}/api/state`, { headers: { cookie: 'rendormi=' + 'z'.repeat(43) } })).status).toBe(401)
})

test('a link opens a session that scripts cannot read', async () => {
  const r = await fetch(`${s.url}/api/session`, { method: 'POST', body: JSON.stringify({ token: s.tokens.Papa }) })
  expect(await r.json()).toEqual({ person: 'Papa', role: 'parent' })
  expect(r.headers.get('set-cookie')).toContain('HttpOnly; SameSite=Strict')
})

test('another site cannot write', async () => {
  const r = await fetch(`${s.url}/api/ops`, { method: 'POST', headers: { cookie: cookie('Papa'), origin: 'https://evil.example' }, body: '{"ops":[]}' })
  expect(r.status).toBe(403)
})

test('the shortcut code writes a mark and reads nothing', async () => {
  const auth = { authorization: `Bearer ${s.tokens.Raccourci}` }
  const r = await tap({ action: 'milk' }, auth)
  expect(await r.text()).toMatch(/^Noté \d\d:\d\d, lait$/)
  expect((await fetch(`${s.url}/api/state`, { headers: { cookie: cookie('Raccourci') } })).status).toBe(401)
  expect((await fetch(`${s.url}/api/session`, { method: 'POST', body: JSON.stringify({ token: s.tokens.Raccourci }) })).status).toBe(401)
  expect((await tap({ action: 'nope' }, auth)).status).toBe(400)
  // As typed on an iPhone, or with no body at all.
  for (const b of [{ action: 'Toggle ' }, { action: '' }, {}]) expect((await tap(b, auth)).status).toBe(200)
  const bare = await fetch(`${s.url}/api/tap`, { method: 'POST', headers: { authorization: `bearer  ${s.tokens.Raccourci} ` } })
  expect([bare.status, bare.headers.get('content-type')]).toEqual([200, 'text/plain; charset=utf-8'])
  expect((await tap({}, { authorization: `Bearer ${s.tokens.Coach}` })).status).toBe(401)
})

test('the consultant reads and writes plans only', async () => {
  const note: Partial<Op> = { id: id(), at: Date.now(), type: 'entry.put', entry: { id: id(), kind: 'note', start: Date.now(), end: null, data: { text: 'x' } } }
  const plan = { id: id(), at: Date.now(), type: 'plan.put', plan: { id: id(), from: '2027-01-11', text: 'Posé éveillé' } }
  const r = await ops('Coach', note, plan)
  expect(r.results.map((x) => x.ok)).toEqual([false, true])
  expect(r.state.plans).toMatchObject([{ text: 'Posé éveillé', author: 'Coach' }])
})

test('every version of a plan is kept, in order, with who wrote it', async () => {
  const planId = id(), t = Date.now() - 60_000
  const put = (at: number, text: string, from = '2027-01-11') => ({ id: id(), at, type: 'plan.put', plan: { id: planId, from, text } })
  const log = (state: Snapshot) => state.plans.find((p) => p.id === planId)?.log
  await ops('Coach', put(t, 'Deux siestes'))
  await ops('Papa', put(t + 2, 'Une sieste'))
  // Written before by a phone that was offline, or saved without a change: neither is a version.
  await ops('Maman', put(t + 1, 'Trois siestes'), put(t + 3, 'Une sieste'))
  const { state } = await ops('Coach', put(t + 4, 'Une sieste', '2027-01-12'))
  expect(log(state)).toEqual([
    { at: t, author: 'Coach', from: '2027-01-11', text: 'Deux siestes' }, { at: t + 2, author: 'Papa', from: '2027-01-11', text: 'Une sieste' }, { at: t + 4, author: 'Coach', from: '2027-01-12', text: 'Une sieste' }])
  expect(state.plans.find((p) => p.id === planId)).toMatchObject({ author: 'Coach', from: '2027-01-12', text: 'Une sieste' })
  // Changed on three phones at once: the last one written is in force, whatever order they arrive in.
  await Promise.all(['Papa', 'Maman', 'Coach'].map((who, i) => ops(who, put(t + 10 + i, `Version de ${who}`))))
  const after = (await ops('Papa')).state.plans.find((p) => p.id === planId)!
  expect(after.text).toBe('Version de Coach')
  expect(after.log.at(-1)).toMatchObject({ author: 'Coach', text: 'Version de Coach' })
  // Deleted, it leaves with its versions, and a late change does not bring it back.
  await ops('Papa', { id: id(), at: t + 20, type: 'plan.delete', planId })
  expect(log((await ops('Papa', put(t + 30, 'Encore'))).state)).toBeUndefined()
})

test('a resent queue changes nothing', async () => {
  const op = { id: id(), at: Date.now(), type: 'entry.put', entry: { id: id(), kind: 'note', start: Date.now(), end: null, data: { text: 'une fois' } } }
  await ops('Papa', op)
  const r = await ops('Papa', op, op)
  expect(r.results.every((x) => x.ok)).toBe(true)
  expect(r.state.entries.filter((e) => e.kind === 'note' && e.data.text === 'une fois')).toHaveLength(1)
})

const N = '2026-11-10'
const at = (h: string) => inNight(N, h)
const wakings = (state: Snapshot) => readWakings(state.entries.filter((e) => nightOf(e.start) === N))

test('late presses from a phone that was offline all find their place', async () => {
  await ops('Maman', { id: id(), at: at('19:40'), type: 'tap', action: 'down' }, { id: id(), at: at('02:01'), type: 'tap', action: 'awake' })
  const late = await ops('Papa', { id: id(), at: at('01:00'), type: 'tap', action: 'awake' }, { id: id(), at: at('01:10'), type: 'tap', action: 'asleep' }, { id: id(), at: at('02:00'), type: 'tap', action: 'awake' })
  expect(late.results.every((r) => r.ok)).toBe(true)
  await ops('Maman', { id: id(), at: at('02:20'), type: 'tap', action: 'asleep' }, { id: id(), at: at('07:00'), type: 'tap', action: 'up' })
  const { state } = await ops('Papa', { id: id(), at: at('05:10'), type: 'tap', action: 'awake' })
  expect(wakings(state).map((e) => [e.start, e.end])).toEqual([[at('01:00'), at('01:10')], [at('02:00'), at('02:20')], [at('05:10'), null]])
})

test('two parents complete the same waking from outdated screens', async () => {
  const { state } = await ops('Papa')
  const w = wakings(state)[2]!
  const patch = (set: object, when: string) => ({ id: id(), at: at(when), type: 'entry.patch', entryId: w.ids[0], kind: 'wake', set })
  await ops('Papa', patch({ end: at('05:30') }, '08:00'))
  const r = await ops('Maman', patch({ data: { how: ['bras'] } }, '08:01'), patch({ end: at('05:20') }, '07:30'))
  expect(wakings(r.state)[2]).toMatchObject({ end: at('05:30'), how: ['bras'] })
  const both = await Promise.all([ops('Papa', patch({ start: at('05:05') }, '08:02')), ops('Maman', patch({ data: { how: ['lait'] } }, '08:02'))])
  expect(both.flatMap((b) => b.results).every((x) => x.ok)).toBe(true)
  expect(wakings((await ops('Papa')).state)[2]).toMatchObject({ start: at('05:05'), end: at('05:30'), how: ['lait'] })
})

test('an edit that would end before it starts is refused out loud', async () => {
  const w = wakings((await ops('Papa')).state)[2]!
  const r = await ops('Papa', { id: id(), at: at('09:00'), type: 'entry.patch', entryId: w.ids[0], kind: 'wake', set: { end: at('04:00') } })
  expect(r.results).toMatchObject([{ ok: false, message: 'La fin serait avant le début' }])
  expect(wakings(r.state)[2]!.end).toBe(at('05:30'))
})

test('a deleted context can be written again', async () => {
  const ctx = (tags: string[], when: string) => ({ id: id(), at: at(when), type: 'entry.put', entry: { id: `ctx-${N}`, kind: 'note', start: at('12:00'), end: null, data: { text: '', tags } } })
  await ops('Papa', ctx(['dents'], '08:00'), { id: id(), at: at('08:01'), type: 'entry.delete', entryId: `ctx-${N}` })
  const r = await ops('Papa', ctx(['malade'], '08:02'))
  expect(r.state.entries.find((e) => e.id === `ctx-${N}`)).toMatchObject({ data: { tags: ['malade'] } })
})

test('night and naps are confirmed independently, in any order of arrival', async () => {
  await ops('Maman', { id: id(), at: at('08:05'), type: 'day.put', date: N, naps: 'complete' })
  const r = await ops('Papa', { id: id(), at: at('08:00'), type: 'day.put', date: N, night: 'complete' })
  expect(r.state.days).toContainEqual({ date: N, night: 'complete', naps: 'complete', followed: null, nightAt: at('08:00') })
})

test('an older offline edit does not undo a newer one', async () => {
  const entry = { id: id(), kind: 'note', start: Date.now() - 9e6, end: null }
  await ops('Papa', { id: id(), at: Date.now() - 1000, type: 'entry.put', entry: { ...entry, data: { text: 'récent' } } })
  const r = await ops('Maman', { id: id(), at: Date.now() - 60_000, type: 'entry.put', entry: { ...entry, data: { text: 'ancien' } } })
  expect(r.state.entries.find((e) => e.id === entry.id)).toMatchObject({ data: { text: 'récent' }, author: 'Papa' })
})

test('two phones tapping together note one bedtime and one waking', async () => {
  const together = (action: string, when: number) => Promise.all(Array.from({ length: 6 }, (_, i) =>
    ops(i % 2 ? 'Papa' : 'Maman', { id: id(), at: when, type: 'tap', action })))
  const M = '2026-11-20'
  const all = [...await together('down', inNight(M, '19:40')), ...await together('awake', inNight(M, '02:00'))]
  expect(all.every((r) => r.status === 200 && r.results[0]!.ok)).toBe(true)
  const mine = (await ops('Papa')).state.entries.filter((e) => nightOf(e.start) === M)
  expect(mine.filter((e) => e.kind === 'sleep')).toHaveLength(1)
  expect(readWakings(mine)).toHaveLength(1)
}, 20_000)

test('an edit made before the phone knew its press had joined another one', async () => {
  const M = '2026-11-22'
  const first = id(), press = id()
  await ops('Papa', { id: first, at: inNight(M, '02:00'), type: 'tap', action: 'awake' })
  const r = await ops('Papa', { id: press, at: inNight(M, '02:01'), type: 'tap', action: 'awake' },
    { id: id(), at: inNight(M, '08:00'), type: 'entry.patch', entryId: press, kind: 'wake', set: { data: { how: ['bras'] } } })
  expect(r.results.every((x) => x.ok)).toBe(true)
  expect(r.state.entries.find((e) => e.id === first)).toMatchObject({ data: { how: ['bras'] } })
})

test('a nap carries a note, whoever writes it, and an empty one goes away', async () => {
  const D = '2026-11-24'
  const nap = id()
  const seen = (r: { state: Snapshot }) => r.state.entries.find((e) => e.id === nap)
  await ops('Papa', { id: id(), at: instant(D, '14:00'), type: 'entry.put', entry: { id: nap, kind: 'sleep', start: instant(D, '14:00'), end: null, data: { type: 'sieste', text: 'Dans la poussette.' } } })
  await ops('Maman', { id: id(), at: instant(D, '15:00'), type: 'tap', action: 'awake' })
  const patch = (text: string | null, h: string) => ({ id: id(), at: instant(D, h), type: 'entry.patch', entryId: nap, kind: 'sleep', set: { data: { text } } })
  expect(seen(await ops('Maman', patch('Réveillé par le bruit.', '15:05')))).toMatchObject({ end: instant(D, '15:00'), data: { type: 'sieste', text: 'Réveillé par le bruit.' } })
  const long = await ops('Papa', patch('x'.repeat(2001), '15:06'))
  expect(long.results[0]!.ok).toBe(false)
  expect(seen(await ops('Papa', patch(null, '15:07')))!.data).toEqual({ type: 'sieste' })
})

test('bad input is refused one by one, the rest goes through', async () => {
  const good = { id: id(), at: Date.now(), type: 'day.put', date: '2027-01-05', night: 'complete' }
  const r = await ops('Papa',
    { id: id(), at: Date.now(), type: 'entry.put', entry: { id: id(), kind: 'wake', start: 2e12, end: 1.9e12, data: {} } },
    { id: id(), at: Date.now(), type: 'entry.put', entry: { id: "x'; DROP TABLE entries", kind: 'wake', start: 1.8e12, data: {} } },
    { id: id(), at: Date.now(), type: 'drop' }, good)
  expect(r.results.map((x) => x.ok)).toEqual([false, false, false, true])
  expect(r.state.days).toContainEqual(expect.objectContaining({ date: '2027-01-05', night: 'complete', naps: null }))
})

test('pages carry the privacy headers', async () => {
  const h = (await fetch(s.url)).headers
  expect(h.get('content-security-policy')).toContain("default-src 'none'")
  expect(h.get('x-robots-tag')).toContain('noindex')
  expect(h.get('referrer-policy')).toBe('no-referrer')
})
