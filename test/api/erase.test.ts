import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Database as Sqlite } from 'bun:sqlite'
import { readBook, toBook, type Journal } from '../../src/shared/book.ts'
import { readXlsx, writeXlsx } from '../../src/shared/xlsx.ts'
import type { Snapshot } from '../../src/shared/types.ts'
import { startServer } from '../server.ts'

/** What is deleted leaves the database, what is copied comes back, and who said yes is known. */
let s: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { s = await startServer({ Papa: 'parent', Maman: 'parent', Coach: 'coach', Raccourci: 'tap' }) }, 60_000)
afterAll(async () => { await s.stop() })

const ask = (who: string, path: string, method = 'GET', body?: BodyInit) => fetch(`${s.url}/api/${path}`, { method, headers: { cookie: `rendormi=${s.tokens[who]}` }, body })
const ops = async (who: string, ...list: object[]) => ((await (await ask(who, 'ops', 'POST', JSON.stringify({ ops: list.map((o) => ({ id: crypto.randomUUID(), at: Date.now(), ...o })) }))).json()) as { results: { ok: boolean; message?: string }[] }).results
const state = async (who = 'Papa') => (await (await ask(who, 'state')).json()) as Snapshot
const TABLES = ['entries', 'plans', 'plan_log', 'replies', 'cues', 'docs', 'voices', 'ops', 'days', 'files']
const kept = () => JSON.stringify(TABLES.map((t) => s.read(`SELECT * FROM ${t} WHERE ${t === 'files' ? "key NOT LIKE 'copie/%'" : '1'}`)))
const mp4 = new Uint8Array(200); mp4.set([0, 0, 0, 24, ...new TextEncoder().encode('ftypM4A ')])

test('whatever is deleted leaves the database: words, versions, answers, recordings, and what was shown at night', async () => {
  const [about, loose, doc] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()], from = '2026-12-30'
  await ops('Papa', { type: 'entry.put', entry: { id: 'e', kind: 'note', start: Date.now() - 1000, end: null, data: { text: 'ZZZ un' } } },
    { type: 'plan.put', plan: { id: 'p', from, text: 'ZZZ avant.' } }, { type: 'plan.put', plan: { id: 'p', from, text: 'ZZZ deux.' } }, { type: 'reply.put', planId: 'p', replyId: 'r', text: 'ZZZ trois' }, { type: 'cue.put', cueId: 'c', planId: 'p', text: 'ZZZ deux.' },
    { type: 'plan.put', plan: { id: 'q', from, text: 'Gardée.' } }, { type: 'reply.put', planId: 'q', replyId: 'r2', text: 'ZZZ quatre' })
  for (const [id, on] of [[about, 'e'], [loose, 'q']]) expect((await ask('Papa', `files/${id}?seconds=3&about=${on}`, 'PUT', mp4)).status).toBe(200)
  await ops('Papa', { type: 'voice.text', voiceId: about, text: 'ZZZ cinq', engine: 'fr' }, { type: 'voice.text', voiceId: loose, text: 'ZZZ six. Doucement.', engine: 'fr' })
  // A past night showed words that only the recording had said, another one words of the plan itself.
  await ops('Papa', { type: 'cue.put', cueId: 'dit', planId: 'q', text: 'ZZZ six.' }); await ops('Papa', { type: 'cue.put', cueId: 'ecrit', planId: 'q', text: 'Gardée.' })
  expect((await ask('Papa', `files/${doc}?name=ZZZ`, 'PUT', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]))).status).toBe(200)
  expect(kept().match(/ZZZ/g)!.length).toBeGreaterThan(8)
  const done = await ops('Papa', { type: 'entry.delete', entryId: 'e' }, { type: 'plan.delete', planId: 'p' }, { type: 'reply.delete', planId: 'q', replyId: 'r2' }, { type: 'voice.delete', voiceId: loose }, { type: 'doc.delete', docId: doc })
  expect(done.map((r) => r.ok)).toEqual([true, true, true, true, true])
  expect(kept()).not.toContain('ZZZ')
  expect(s.files()).toEqual([])
  const now = await state()
  expect([now.plans.map((p) => p.text), now.cues.map((c) => c.id), now.voices, now.docs]).toEqual([['Gardée.'], ['ecrit'], [], []])
})

test('a phone that was offline does not bring a deleted note back, and the same recording sent again stays deleted', async () => {
  const at = Date.now() - 5000, entry = (text: string) => ({ id: 'hors', kind: 'note', start: at, end: null, data: { text } }), voice = crypto.randomUUID()
  await ops('Papa', { type: 'entry.put', at, entry: entry('Avant') }, { type: 'entry.delete', at: at + 2000, entryId: 'hors' })
  const late = await ops('Maman', { type: 'entry.put', at: at + 1000, entry: entry('Tard') }, { type: 'entry.patch', at: at + 3000, entryId: 'hors', kind: 'note', set: { data: { text: 'Tard' } } })
  expect(late.map((r) => r.message)).toEqual(['Supprimé depuis', 'Supprimé depuis'])
  expect(kept()).not.toContain('Tard')
  await ask('Papa', `files/${voice}?seconds=3`, 'PUT', mp4); await ops('Papa', { type: 'voice.delete', voiceId: voice })
  expect((await ask('Papa', `files/${voice}?seconds=3`, 'PUT', mp4)).status).toBe(200)
  expect([s.files(), (await state()).voices]).toEqual([[], []])
  // Written again on purpose, it is whole, and by whoever wrote it.
  await ops('Maman', { type: 'entry.put', entry: entry('Exprès') })
  expect((await state()).entries.find((e) => e.id === 'hors')).toMatchObject({ author: 'Maman', start: at, data: { text: 'Exprès' } })
})

test('the copy of the day brings back what was deleted since, for her alone', async () => {
  await ops('Papa', { type: 'entry.put', entry: { id: 'nuit', kind: 'sleep', start: Date.now() - 9 * 3600_000, end: Date.now() - 3600_000, data: { type: 'nuit', text: 'Une belle nuit' } } })
  // As on the next morning: the copy this very day began with is not the one to read.
  s.sql("DELETE FROM copies"); s.sql("DELETE FROM files")
  await ops('Maman', { type: 'entry.delete', entryId: 'nuit' })
  const days = async () => (await (await ask('Coach', 'copies')).json() as { days: string[] }).days
  for (let i = 0; i < 40 && !(await days()).length; i++) await Bun.sleep(50)
  const [day] = await days()
  for (const path of ['copies', `copies/${day}`]) expect([(await ask('Papa', path)).status, (await ask('Raccourci', path)).status]).toEqual([403, 401])
  expect([(await ask('Papa', 'copies', 'DELETE')).status, (await ask('Coach', 'copies/2020-01-01')).status, (await ask('Coach', `files/copie-${day}`)).status]).toEqual([403, 404, 404])
  const copy = await (await ask('Coach', `copies/${day}`)).json() as Journal, now = await (await ask('Coach', 'export')).json() as Journal
  const wanted = readBook(readXlsx(writeXlsx(toBook(copy, Date.now()), 'x')), now, Date.now())
  expect(wanted).toMatchObject({ returning: 1, added: [], changed: [], problems: [], child: 'Lou' })
  expect((await ask('Coach', 'import', 'POST', JSON.stringify({ ops: wanted.back }))).status).toBe(200)
  expect((await state()).entries.find((e) => e.kind === 'sleep')).toMatchObject({ author: 'Papa', data: { text: 'Une belle nuit' } })
  expect((await ask('Coach', 'copies', 'DELETE')).status).toBe(200)
  expect([await days(), s.read('SELECT key FROM files')]).toEqual([[], []])
})

test('a parent says yes, then no: both are kept, and their shortcut and phones fall silent', async () => {
  s.sql('DELETE FROM consents')
  const say = (who: string, yes: unknown, said: unknown = 1) => ops(who, { type: 'consent.put', yes, said })
  const family = async () => ((await (await fetch(`${s.origin}/api/practice`, { headers: { cookie: s.coach } })).json()) as { families: { consents: { person: string; yes: boolean }[] }[] }).families[0]!.consents
  expect(await family()).toEqual([])
  for (const [yes, said] of [['oui', 1], [true, 0], [true, 1.5], [true, null]]) expect((await say('Papa', yes, said))[0]!.ok).toBe(false)
  // It is theirs to say: not hers, not a shortcut's, not through a file.
  expect((await say('Coach', true))[0]!.ok).toBe(false)
  expect(((await (await ask('Coach', 'import', 'POST', JSON.stringify({ ops: [{ id: crypto.randomUUID(), at: Date.now(), type: 'consent.put', yes: true, said: 1, by: 'Papa' }] }))).json()) as { results: { ok: boolean }[] }).results[0]!.ok).toBe(false)
  expect((await say('Papa', true))[0]!.ok).toBe(true)
  await say('Maman', true)
  const { code } = await (await ask('Papa', 'shortcut', 'POST')).json() as { code: string }
  const tap = () => fetch(`${s.url}/api/tap`, { method: 'POST', headers: { authorization: `Bearer ${code}` }, body: '{}' }).then((r) => r.status)
  expect(await tap()).toBe(200)
  s.sql("INSERT INTO devices (endpoint, p256dh, auth, token_hash, created_at) SELECT 'https://x/' || person, '', '', token_hash, 0 FROM access WHERE role IN ('parent', 'coach')")
  await say('Papa', false)
  expect(await tap()).toBe(401)
  expect(s.read('SELECT endpoint FROM devices ORDER BY endpoint').map((d) => d.endpoint)).toEqual(['https://x/Coach', 'https://x/Maman'])
  expect((await state()).consents!.map((c) => [c.person, c.yes])).toEqual([['Papa', true], ['Maman', true], ['Papa', false]])
  expect((await family()).map((c) => [c.person, c.yes]).sort()).toEqual([['Maman', true], ['Papa', false]])
})

test('nothing of a deleted word is left in the file itself', async () => {
  const word = `mot-${crypto.randomUUID()}`
  await ops('Papa', { type: 'entry.put', entry: { id: 'trace', kind: 'note', start: Date.now() - 500, end: null, data: { text: word } } })
  await ops('Papa', { type: 'entry.delete', entryId: 'trace' })
  const db = new Sqlite(s.kept()[0]!)
  const left = TABLES.concat('consents', 'copies', 'about', 'needs').some((t) => JSON.stringify(db.query(`SELECT * FROM ${t}`).all()).includes(word))
  db.close()
  expect(left).toBe(false)
})
