import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readBook, toBook, type Journal } from '../../src/shared/book.ts'
import { demoOps } from '../../src/shared/demo.ts'
import { HOUR, addDays, dateOf, inNight } from '../../src/shared/time.ts'
import type { OpResult, Snapshot } from '../../src/shared/types.ts'
import { readXlsx, writeXlsx } from '../../src/shared/xlsx.ts'
import { pushKey, pushService } from '../push-service.ts'
import { startServer } from '../server.ts'

/** The whole journal leaves in a file, and a file comes back in a journal. */
const push = pushService(), now = Date.now(), today = dateOf(now), old = addDays(today, -400)
type Server = Awaited<ReturnType<typeof startServer>>
let from: Server, to: Server
beforeAll(async () => {
  from = await startServer({ Papa: 'parent', Maman: 'parent', Coach: 'coach', Raccourci: 'tap' })
  to = await startServer({ Papa: 'parent', Coach: 'coach', Raccourci: 'tap' }, { PUSH_KEY: await pushKey(), PUSH_TEST_ORIGIN: push.origin })
}, 60_000)
afterAll(async () => { await from?.stop(); await to?.stop(); push.stop() })

const ask = (s: Server, who: string | null, path: string, body?: object) => fetch(`${s.url}/api/${path}`, { method: body ? 'POST' : 'GET', headers: who ? { cookie: `rendormi=${s.tokens[who]}` } : {}, body: body && JSON.stringify(body) })
const op = (o: object) => ({ id: crypto.randomUUID(), at: now, ...o })
const ops = async (s: Server, who: string, ...list: object[]) => (await (await ask(s, who, 'ops', { ops: list })).json() as { results: OpResult[] }).results
const whole = async (s: Server, who: string) => await (await ask(s, who, 'export')).json() as Journal
const fileOf = (data: Journal) => readXlsx(writeXlsx(toBook(data, now), 'Journal'))
async function bring(s: Server, list: object[]) {
  const no: OpResult[] = []
  for (let i = 0; i < list.length; i += 75) no.push(...(await (await ask(s, 'Coach', 'import', { ops: list.slice(i, i + 75) })).json() as { results: OpResult[] }).results.filter((r) => !r.ok))
  return no
}

test('the file has everything from the first day, for the parents and for her, and for nobody else', async () => {
  await ops(from, 'Papa', ...demoOps(today))
  await ops(from, 'Maman', op({ type: 'entry.put', entry: { id: 'vieille-nuit', kind: 'sleep', start: inNight(old, '20:00'), end: inNight(old, '06:00'), data: { type: 'nuit' } } }),
    op({ type: 'entry.put', entry: { id: 'effacee', kind: 'note', start: now - HOUR, end: null, data: { text: 'Trompée de jour' } } }), op({ type: 'entry.delete', at: now + 1, entryId: 'effacee' }),
    op({ type: 'reply.put', planId: 'demo-plan', replyId: 'reponse-1', text: 'On essaie !' }))
  const papa = await whole(from, 'Papa'), coach = await whole(from, 'Coach')
  // The screens stop at two hundred days, the file does not.
  expect((await (await ask(from, 'Papa', 'state')).json() as Snapshot).entries.some((e) => e.id === 'vieille-nuit')).toBe(false)
  for (const all of [papa, coach]) expect(all.entries.find((e) => e.id === 'vieille-nuit')).toMatchObject({ author: 'Maman' })
  expect([papa.child, papa.me.role, coach.me.role]).toEqual(['Lou', 'parent', 'coach'])
  // That something was deleted is told to her alone, and never what it said.
  expect([papa.gone, coach.gone]).toEqual([undefined, ['effacee']])
  expect(JSON.stringify([papa, coach])).not.toContain('Trompée')
  expect((await ask(from, null, 'export')).status).toBe(401)
  expect((await ask(from, 'Raccourci', 'export')).status).toBe(401)
})

test('only she brings a file back, and a file only adds and corrects', async () => {
  const note = op({ type: 'entry.put', entry: { id: 'note-importee', kind: 'note', start: now - 2 * HOUR, end: null, data: { text: 'Lu' } } })
  for (const [who, status] of [[null, 401], ['Raccourci', 401], ['Papa', 403]] as const) expect((await ask(from, who, 'import', { ops: [note] })).status).toBe(status)
  expect((await whole(from, 'Papa')).entries.some((e) => e.id === 'note-importee')).toBe(false)
  for (const bad of [{}, { ops: 'x' }, { ops: Array(201).fill(note) }]) expect((await ask(from, 'Coach', 'import', bad)).status).toBe(400)
  const forbidden = [{ type: 'entry.delete', entryId: 'vieille-nuit' }, { type: 'plan.delete', planId: 'demo-plan' }, { type: 'tap', action: 'toggle' }, { type: 'needs.put', kinds: ['repas'] }, { type: 'cue.clear' }].map(op)
  const { results } = await (await ask(from, 'Coach', 'import', { ops: [...forbidden, { ...note, id: crypto.randomUUID(), by: 'x'.repeat(41) }, { ...note, by: '  La\nnounou ' }] })).json() as { results: OpResult[] }
  expect(results.map((r) => r.ok)).toEqual([false, false, false, false, false, false, true])
  const { entries, plans } = await whole(from, 'Papa')
  expect([entries.some((e) => e.id === 'vieille-nuit'), plans.length]).toEqual([true, 1])
  expect(entries.find((e) => e.id === 'note-importee')).toMatchObject({ author: 'La nounou', data: { text: 'Lu' } })
  // Anywhere else, whoever writes is who they are.
  await ops(from, 'Papa', { ...op({ type: 'entry.put', entry: { ...(note as unknown as { entry: object }).entry, id: 'note-directe' } }), by: 'Maman' })
  expect((await whole(from, 'Papa')).entries.find((e) => e.id === 'note-directe')).toMatchObject({ author: 'Papa' })
})

test('a family goes from one journal to another, whole and without a sound', async () => {
  const papa = await push.phone('papa')
  expect((await ask(to, 'Papa', 'push', papa)).status).toBe(200)
  const grids = fileOf(await whole(from, 'Papa')), wanted = readBook(grids, await whole(to, 'Coach'), now)
  expect(wanted.problems).toEqual([])
  expect(await bring(to, wanted.ops)).toEqual([])
  const copy = await whole(to, 'Coach'), again = readBook(grids, copy, now)
  expect(again).toMatchObject({ ops: [], back: [], added: [], changed: [], problems: [] })
  expect(copy.entries.find((e) => e.id === 'vieille-nuit')).toMatchObject({ author: 'Maman', start: inNight(old, '20:00') })
  expect(copy.plans[0]).toMatchObject({ id: 'demo-plan', author: 'Papa', replies: [{ author: 'Maman', text: 'On essaie !' }] })
  // Sent twice, as on a bad network: nothing is there twice.
  expect(await bring(to, wanted.ops)).toEqual([])
  expect((await whole(to, 'Coach')).entries.length).toBe(copy.entries.length)
  await Bun.sleep(500)
  expect(push.received.length).toBe(0)
}, 30_000)

test('a correction wins over what was noted, and what was deleted since comes back only when asked', async () => {
  const data = await whole(to, 'Coach'), grids = fileOf(data), nights = grids.find((g) => g.name === 'Nuits')!.rows
  nights[1]![nights[0]!.indexOf('Levé')] = '06:10'
  await ops(to, 'Papa', op({ type: 'entry.delete', at: now + 5, entryId: String(nights[2]!.at(-1)) }))
  const wanted = readBook(grids, await whole(to, 'Coach'), now + 10)
  expect(wanted).toMatchObject({ added: [], changed: [{ sheet: 'Nuits', row: 2, what: 'Levé' }], returning: 1, problems: [] })
  expect(await bring(to, [...wanted.ops, ...wanted.back])).toEqual([])
  const after = (await whole(to, 'Coach')).entries.filter((e) => e.kind === 'sleep' && e.data.type === 'nuit')
  expect(after.length).toBe(nights.length - 1)
  expect(after.find((e) => e.id === 'vieille-nuit')).toMatchObject({ end: inNight(old, '06:10'), author: 'Maman' })
})
