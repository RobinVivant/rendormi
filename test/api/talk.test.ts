import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Snapshot } from '../../src/shared/types.ts'
import { startServer } from '../server.ts'

let s: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { s = await startServer({ Papa: 'parent', Maman: 'parent', Coach: 'coach', Raccourci: 'tap' }) }, 60_000)
afterAll(async () => { await s.stop() })

const as = (who?: string): Record<string, string> => (who ? { cookie: `dodo=${s.tokens[who]}` } : {})
const state = async (who = 'Papa') => (await (await fetch(`${s.url}/api/state`, { headers: as(who) })).json()) as Snapshot & { v: string }
const op = async (who: string, what: object, id: string = crypto.randomUUID()) => ((await (await fetch(`${s.url}/api/ops`, { method: 'POST', headers: as(who), body: JSON.stringify({ ops: [{ id, at: Date.now(), ...what }] }) })).json()) as { results?: { ok: boolean; message?: string }[] }).results?.[0]

test('everyone answers in a plan, and takes back only their own words', async () => {
  await op('Coach', { type: 'plan.put', plan: { id: 'q', from: '2026-12-30', text: 'Sur le réveil de 3 h, comment s’est-il rendormi ? '.repeat(30) } })
  const [his, hers] = [crypto.randomUUID(), crypto.randomUUID()], twice = crypto.randomUUID()
  const reply = (replyId: string, text: string) => ({ type: 'reply.put', planId: 'q', replyId, text })
  expect((await op('Papa', reply(his, '  Dans les bras. '), twice))!.ok).toBe(true)
  // Sent again after a lost answer, or under another number.
  await op('Papa', reply(his, 'Dans les bras.'), twice)
  await op('Papa', reply(his, 'Dans les bras.'))
  const { v } = await state('Coach')
  await op('Coach', reply(hers, 'Merci !'))
  const seen = await state('Coach')
  expect(seen.v).not.toBe(v)
  expect(seen.plans[0]!.replies.map((r) => [r.author, r.text])).toEqual([['Papa', 'Dans les bras.'], ['Coach', 'Merci !']])
  expect((await op('Coach', { type: 'reply.delete', planId: 'q', replyId: his }))!.ok).toBe(false)
  expect((await op('Papa', reply(crypto.randomUUID(), '  ')))!.ok).toBe(false)
  expect((await op('Coach', { type: 'reply.delete', planId: 'q', replyId: hers }))!.ok).toBe(true)
  expect((await state()).plans[0]!.replies).toHaveLength(1)
  // The shortcut neither writes nor reads, and nothing answers a plan that is gone.
  expect(await op('Raccourci', reply(crypto.randomUUID(), 'x'))).toBeUndefined()
  await op('Coach', { type: 'plan.delete', planId: 'q' })
  await op('Papa', reply(crypto.randomUUID(), 'Trop tard'))
  expect(s.read('SELECT count(*) AS n FROM replies WHERE deleted_at IS NULL')).toEqual([{ n: 1 }])
  expect((await state()).plans).toEqual([])
})

test('a plan is filed as a question without becoming news, and an older app leaves it one', async () => {
  const put = (text: string, asks?: unknown) => op('Coach', { type: 'plan.put', plan: { id: 'ask', from: '2026-12-30', text, asks } })
  const plan = async () => (await state()).plans.find((p) => p.id === 'ask')!
  await put('Il dort ?')
  expect((await plan()).asks).toBeFalsy()
  const { v } = await state()
  await put('Il dort ?', true)
  expect(await plan()).toMatchObject({ asks: true, log: [{ text: 'Il dort ?' }] })
  expect((await plan()).log).toHaveLength(1)
  // The other screens hear of it all the same.
  expect((await state()).v).not.toBe(v)
  await put('Il dort bien ?')
  expect(await plan()).toMatchObject({ asks: true, text: 'Il dort bien ?' })
  expect((await put('Il dort bien ?', 'oui'))!.ok).toBe(false)
  await put('Il dort bien ?', false)
  expect((await plan()).asks).toBeFalsy()
  await op('Coach', { type: 'plan.delete', planId: 'ask' })
})

test('the consultant finishes plans, picks the words of the night and says what she needs, and the shortcut only hears the words', async () => {
  const plan = { id: 'nuit', from: '2026-12-30', text: 'Attendre un peu. Puis une main posée.' }
  await op('Coach', { type: 'plan.put', plan })
  const cue = (text: unknown, planId = 'nuit') => op('Coach', { type: 'cue.put', cueId: crypto.randomUUID(), planId, text })
  for (const bad of ['', '  ', 'x'.repeat(241), 4]) expect((await cue(bad))!.ok).toBe(false)
  expect((await cue('Attendre un peu.', 'inconnue'))!.ok).toBe(false)
  expect((await cue('Attendre un peu.'))!.ok).toBe(true)
  expect((await cue('Puis une main posée.'))!.ok).toBe(true)
  expect((await state()).cues.map((c) => [c.text, c.author, c.until === null])).toEqual([['Attendre un peu.', 'Coach', false], ['Puis une main posée.', 'Coach', true]])
  // He wakes up: the answer on the locked screen says what was planned.
  const tap = async (action: string) => (await fetch(`${s.url}/api/tap`, { method: 'POST', headers: { authorization: `Bearer ${s.tokens.Raccourci}` }, body: JSON.stringify({ action }) })).text()
  const now = Date.now()
  await op('Papa', { type: 'entry.put', entry: { id: 'dort', kind: 'sleep', start: now - 3 * 3600_000, end: null, data: { type: 'nuit' } } })
  expect(await tap('awake')).toMatch(/^Noté \d\d:\d\d, réveillé\nCette nuit : Puis une main posée\.$/)
  await op('Papa', { type: 'entry.delete', entryId: 'dort' })
  for (const e of (await state()).entries.filter((e) => e.kind === 'wake' && e.start > now - 1000)) await op('Papa', { type: 'entry.delete', entryId: e.id })

  const until = (x: unknown) => op('Coach', { type: 'plan.mark', planId: 'nuit', until: x })
  expect([(await until('demain'))!.ok, (await until('2027-01-05'))!.ok]).toEqual([false, true])
  await op('Coach', { type: 'plan.mark', planId: 'nuit', done: true })
  const seen = await state()
  expect(seen.plans.find((p) => p.id === 'nuit')).toMatchObject({ until: '2027-01-05', done: { author: 'Coach' }, log: [{ text: plan.text }] })
  expect(seen.cues.every((c) => c.until !== null)).toBe(true)
  expect((await op('Coach', { type: 'needs.put', kinds: ['siestes', 'siestes'] }))!.ok).toBe(true)
  expect((await op('Coach', { type: 'needs.put', kinds: ['tout'] }))!.ok).toBe(false)
  expect((await state()).needs.map((n) => n.kinds)).toEqual([['siestes']])
  // The nights are the parents' to confirm, and to say how they went.
  expect((await op('Coach', { type: 'day.put', date: '2026-12-30', followed: 'prevu' }))!.ok).toBe(false)
  expect((await op('Papa', { type: 'day.put', date: '2026-12-30', followed: 'bien' }))!.ok).toBe(false)
  await op('Coach', { type: 'plan.delete', planId: 'nuit' })
})

test('details of a waking, of a bottle and of the room, and what they cannot be', async () => {
  const put = (kind: string, data: object) => op('Papa', { type: 'entry.put', entry: { id: crypto.randomUUID(), kind, start: Date.parse('2026-12-29T20:00:00Z'), end: null, data } })
  expect((await put('food', { meal: 'lait', ml: 120 }))!.ok).toBe(true)
  expect((await put('note', { text: '', temp: 18.5 }))!.ok).toBe(true)
  expect((await put('wake', { how: ['caresses'], mood: 'fort', text: 'Dans les bras' }))!.ok).toBe(true)
  expect((await put('sleep', { type: 'sieste', mood: 'pleurs' }))!.ok).toBe(true)
  for (const [kind, data] of [['sleep', { type: 'sieste', mood: 'furieux' }], ['food', { meal: 'lait', ml: -5 }], ['food', { meal: 'lait', ml: '120' }], ['note', { text: '', temp: 99 }], ['wake', { mood: 'furieux' }]] as const) expect((await put(kind, data))!.ok).toBe(false)
  const all = (await state()).entries.map((e) => e.data)
  expect(all).toContainEqual({ meal: 'lait', ml: 120 })
  expect(all).toContainEqual({ text: '', temp: 18.5 })
  expect(all).toContainEqual({ how: ['caresses'], mood: 'fort', text: 'Dans les bras' })
  expect(all).toContainEqual({ type: 'sieste', mood: 'pleurs' })
})

const mp4 = new Uint8Array(1000).map((_, i) => i % 251)
mp4.set([0, 0, 0, 24, ...new TextEncoder().encode('ftypM4A ')])
const webm = new Uint8Array(64)
webm.set([0x1a, 0x45, 0xdf, 0xa3])
const speak = async (who: string | undefined, id: string, body: BodyInit, seconds: number | string = 12.4) =>
  (await fetch(`${s.url}/api/files/${id}?seconds=${seconds}`, { method: 'PUT', headers: as(who), body })).status
const listen = (who: string | undefined, id: string, range?: string) => fetch(`${s.url}/api/files/${id}`, { headers: { ...as(who), ...(range && { range }) } })

test('a spoken note is heard by those who read the journal, whole or piece by piece as an iPhone asks', async () => {
  const id = crypto.randomUUID()
  expect(await speak(undefined, id, mp4)).toBe(401)
  expect(await speak('Raccourci', id, mp4)).toBe(401)
  expect(await speak('Coach', id, mp4)).toBe(200)
  expect(await speak('Coach', id, mp4)).toBe(200)
  expect(await speak('Papa', id, mp4)).toBe(409)
  expect((await state()).voices).toMatchObject([{ id, type: 'audio/mp4', seconds: 12, author: 'Coach' }])
  const whole = await listen('Papa', id)
  expect(whole.status).toBe(200)
  expect(whole.headers.get('accept-ranges')).toBe('bytes')
  expect(new Uint8Array(await whole.arrayBuffer())).toEqual(mp4)
  for (const [range, a, b] of [['bytes=0-1', 0, 1], ['bytes=100-', 100, 999], ['bytes=-10', 990, 999], ['bytes=900-5000', 900, 999]] as const) {
    const r = await listen('Papa', id, range)
    expect(r.status).toBe(206)
    expect(r.headers.get('content-range')).toBe(`bytes ${a}-${b}/1000`)
    expect(r.headers.get('content-type')).toBe('audio/mp4')
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(mp4.slice(a, b + 1))
  }
  for (const who of [undefined, 'Raccourci']) expect((await listen(who, id)).status).toBe(404)
})

test('only real recordings, not too long; the consultant deletes hers and deleted means gone', async () => {
  const [hers, his] = [crypto.randomUUID(), crypto.randomUUID()]
  expect(await speak('Coach', hers, '<html>')).toBe(415)
  for (const seconds of ['0', '-3', 'abc', '99999']) expect(await speak('Coach', hers, mp4, seconds)).toBe(415)
  expect(await speak('Coach', hers, webm)).toBe(200)
  expect(await speak('Papa', his, mp4)).toBe(200)
  expect((await op('Coach', { type: 'voice.delete', voiceId: his }))!.ok).toBe(false)
  expect((await op('Coach', { type: 'voice.delete', voiceId: hers }))!.ok).toBe(true)
  expect((await op('Papa', { type: 'voice.delete', voiceId: his }))!.ok).toBe(true)
  for (const id of [hers, his]) expect((await listen('Papa', id)).status).toBe(404)
  await Bun.sleep(300)
  expect(s.files()).not.toContain(hers)
})

const about = async (who: string, id: string, to: string) => (await fetch(`${s.url}/api/files/${id}?seconds=5&about=${to}`, { method: 'PUT', headers: as(who), body: mp4 })).status
const voices = async () => (await state()).voices

test('what is said about something stays with it, and leaves with it', async () => {
  const entry = { id: 'remarque-1', kind: 'note', start: Date.parse('2026-12-29T20:00:00Z'), end: null, data: { text: 'Note vocale' } }
  await op('Papa', { type: 'entry.put', entry })
  await op('Coach', { type: 'plan.put', plan: { id: 'orale', from: '2026-12-30', text: 'Note vocale' } })
  await op('Papa', { type: 'reply.put', planId: 'orale', replyId: 'reponse-1', text: 'Note vocale' })
  const [a, b, c] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()] as const
  expect(await about('Papa', a, 'remarque-1')).toBe(200)
  expect(await about('Coach', b, 'orale')).toBe(200)
  expect(await about('Papa', c, 'reponse-1')).toBe(200)
  expect(await about('Papa', crypto.randomUUID(), 'pas%20un%20id')).toBe(400)
  expect(Object.fromEntries((await voices()).filter((v) => v.about).map((v) => [v.id, v.about]))).toEqual({ [a]: 'remarque-1', [b]: 'orale', [c]: 'reponse-1' })
  await op('Papa', { type: 'entry.delete', entryId: 'remarque-1' })
  expect((await voices()).some((v) => v.id === a)).toBe(false)
  expect((await listen('Papa', a)).status).toBe(404)
  // A plan takes along its answers and all that was said in them.
  await op('Coach', { type: 'plan.delete', planId: 'orale' })
  expect((await voices()).filter((v) => v.about)).toEqual([])
  for (let i = 0; i < 20 && s.files().some((f) => ([a, b, c] as string[]).includes(f)); i++) await Bun.sleep(100)
  expect(s.files().filter((f) => ([a, b, c] as string[]).includes(f))).toEqual([])
})

test('the words of a note come from any device, and a correction made later wins', async () => {
  const id = crypto.randomUUID()
  await speak('Papa', id, mp4)
  const write = (who: string, text: string, engine: string | null, at: number) => op(who, { type: 'voice.text', voiceId: id, text, engine, at })
  const now = Date.now(), words = async () => { const v = (await voices()).find((x) => x.id === id)!; return [v.text, v.engine] }
  const { v } = await state('Coach')
  expect((await write('Coach', ' Il a bien dormi. ', 'nano', now - 5000))!.ok).toBe(true)
  expect(await words()).toEqual(['Il a bien dormi.', 'nano'])
  expect((await state('Coach')).v).not.toBe(v)
  await write('Papa', 'Il a très bien dormi.', null, now - 1000)
  await write('Coach', 'Arrivé en retard', 'nano', now - 3000)
  expect(await words()).toEqual(['Il a très bien dormi.', null])
  expect((await write('Papa', '  ', null, now))!.ok).toBe(false)
  expect((await write('Papa', 'x', 'autre', now))!.ok).toBe(false)
  expect(await write('Raccourci', 'x', null, now)).toBeUndefined()
})

test('the models are only given to those who read the journal', async () => {
  const path = `${Bun.env.TMPDIR ?? '/tmp'}/dodo-piece-${Date.now()}`
  await Bun.write(path, 'morceau')
  expect(await s.store('engine/fr-abc/0', path)).toBe(0)
  await Bun.file(path).delete()
  const get = (who?: string, key = 'fr-abc/0') => fetch(`${s.url}/api/engines/${key}`, { headers: as(who) })
  const r = await get('Coach')
  expect([r.status, r.headers.get('cache-control'), await r.text()]).toEqual([200, 'no-store', 'morceau'])
  expect((await get()).status).toBe(401)
  expect((await get('Raccourci')).status).toBe(401)
  expect((await get('Papa', 'fr-abc/9')).status).toBe(404)
})
