import { Database as Sqlite } from 'bun:sqlite'
import { expect, mock, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { KEPT_DAYS } from '../../src/shared/consent.ts'
import { dateOf } from '../../src/shared/time.ts'
import type { Storage } from '../../src/worker/storage.ts'

/** A family object as Cloudflare runs it, with a clock and an alarm a test can move. */
mock.module('cloudflare:workers', () => import('../../src/demo/object.ts'))
const steps = readdirSync('migrations').sort().map((f) => readFileSync(`migrations/${f}`, 'utf8'))
Object.assign(globalThis, { MIGRATIONS: steps, VERSION: 'test' })
const { Family } = await import('../../src/worker/family.ts')
const { MOVED } = await import('../../src/worker/move.ts')
const DAY = 24 * 3600_000

function room(db = new Sqlite(':memory:')) {
  const seen = { alarm: null as number | null, later: [] as Promise<unknown>[] }
  const storage = {
    sql: { exec: (q: string, ...v: unknown[]) => { if (!v.length && /;\s*\S/.test(q)) { db.exec(q); return { toArray: () => [] } } const rows = db.query(q).all(...v.map((x) => x instanceof ArrayBuffer ? new Uint8Array(x) : x) as []).map((r) => Object.fromEntries(Object.entries(r as object).map(([k, x]) => [k, x instanceof Uint8Array ? x.slice().buffer : x]))); return { toArray: () => rows } } },
    transactionSync: <T,>(work: () => T) => db.transaction(work)(),
    setAlarm: async (at: number) => { seen.alarm = at }, deleteAll: async () => undefined, get: async () => undefined, put: async () => undefined,
  } as unknown as Storage
  const open = () => new Family({ storage, waitUntil: (p: Promise<unknown>) => { seen.later.push(p) } }, {})
  return { db, seen, open, settle: () => Promise.all(seen.later.splice(0)) }
}
const all = (db: Sqlite) => JSON.stringify(db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => db.query(`SELECT * FROM ${(t as { name: string }).name}`).all()))

test('what was deleted before this version is emptied too, and the rest is untouched', () => {
  const { db, open } = room()
  db.exec('CREATE TABLE steps (n INTEGER PRIMARY KEY, at INTEGER NOT NULL)')
  for (const [i, step] of steps.slice(0, 8).entries()) { db.exec(step); db.query('INSERT INTO steps VALUES (?, 0)').run(i + 1) }
  db.exec(`INSERT INTO entries (id, kind, start_at, end_at, data, author, updated_at, deleted_at, stamps) VALUES ('e1', 'note', 5, 9, '{"text":"secret"}', 'qui', 1, 2, '{"text":1}'), ('e2', 'note', 5, NULL, '{"text":"garde"}', 'Papa', 1, NULL, '{"text":1}');
    INSERT INTO ops VALUES ('o1', 1, 'secret 02:20', 'e1'), ('e2', 1, 'Noté 03:00', NULL);
    INSERT INTO plans (id, from_date, text, author, updated_at, deleted_at, about) VALUES ('p1', '2026-12-01', 'secret', 'qui', 1, 2, 'e1'), ('p2', '2026-12-01', 'garde', 'Papa', 1, NULL, NULL);
    INSERT INTO plan_log VALUES ('p1', 1, 'qui', '2026-12-01', 'secret'), ('p2', 1, 'Papa', '2026-12-01', 'garde');
    INSERT INTO replies VALUES ('r1', 'p1', 1, 'qui', 'secret', NULL), ('r2', 'p2', 1, 'Papa', 'garde', NULL), ('r3', 'p2', 1, 'qui', 'secret', 2);
    INSERT INTO cues VALUES ('c1', 'p1', 'secret', 'qui', 1, 2), ('c2', 'p2', 'garde', 'Papa', 1, NULL);
    INSERT INTO docs VALUES ('d1', 'secret', 'image/jpeg', 1, 'qui', 1, 2), ('d2', 'garde', 'image/jpeg', 1, 'Papa', 1, NULL);
    INSERT INTO voices (id, type, seconds, size, author, added_at, about, text, engine, deleted_at) VALUES ('v1', 'audio/mp4', 1, 1, 'qui', 1, 'e1', 'secret', 'fr', 2), ('v2', 'audio/mp4', 1, 1, 'Papa', 1, NULL, 'garde', 'fr', NULL);
    INSERT INTO files VALUES ('v1', 0, 'secret'), ('v2', 0, 'garde'), ('d1', 0, 'secret'), ('d2', 0, 'garde')`)
  open()
  const after = all(db)
  expect(after).not.toContain('secret'); expect(after).not.toContain('qui')
  expect(db.query("SELECT id, deleted_at FROM entries UNION ALL SELECT id, deleted_at FROM plans UNION ALL SELECT id, deleted_at FROM replies UNION ALL SELECT id, deleted_at FROM docs UNION ALL SELECT id, deleted_at FROM voices").all().filter((r) => (r as { deleted_at: number | null }).deleted_at !== null).length).toBe(6)
  expect(after.match(/garde/g)!.length).toBe(9)
  expect(db.query("SELECT message FROM ops WHERE id = 'e2'").get()).toEqual({ message: 'Noté 03:00' })
  expect(db.query('SELECT max(n) AS n FROM steps').get()).toEqual({ n: steps.length })
})

test('a copy a day, before the first change, each gone at its hour even if nobody opens the app again', async () => {
  const { db, seen, open, settle } = room(), family = open(), clock = Date.now
  let now = Date.parse('2027-01-05T09:00:00Z')
  Date.now = () => now
  try {
    await family.begin({ home: '/f/x/', child: 'Lou', key: 'x.y.z', practice: 'Camille' })
    const token = await family.link('Papa'), coach = (await family.enter('Camille', 'un'))!
    const ask = (who: string, path: string, body?: object, method = body ? 'POST' : 'GET') => family.fetch(new Request(`http://x/f/x/api/${path}`, { method, headers: { cookie: `rendormi=${who}` }, body: body && JSON.stringify(body) }))
    const note = async (text: string) => { const r = await ask(token, 'ops', { ops: [{ id: crypto.randomUUID(), at: now, type: 'entry.put', entry: { id: text, kind: 'note', start: now, end: null, data: { text } } }] }); expect(r.status).toBe(200); await settle() }
    const days = async () => (await (await ask(coach, 'copies')).json() as { days: string[] }).days
    // Nothing to keep before the first note, and a stranger makes no copy.
    await ask('z'.repeat(43), 'ops', { ops: [] })
    await note('premier'); expect(await days()).toEqual([])
    now += DAY; await note('second'); await note('troisieme')
    expect(await days()).toEqual(['2027-01-06'])
    const copy = await (await ask(coach, 'copies/2027-01-06')).json() as { child: string; entries: { id: string }[] }
    expect([copy.child, copy.entries.map((e) => e.id)]).toEqual(['Lou', ['premier']])
    const made = now
    expect(seen.alarm).toBe(made + KEPT_DAYS * DAY)
    now += DAY; await note('quatrieme')
    expect(await days()).toEqual(['2027-01-07', '2027-01-06'])
    // The alarm still waits for the oldest. Each ring takes one away, and the last one sets no other.
    expect(seen.alarm).toBe(made + KEPT_DAYS * DAY)
    now = seen.alarm!; seen.alarm = null; await family.alarm()
    expect([await days(), seen.alarm as number | null]).toEqual([['2027-01-07'], made + DAY + KEPT_DAYS * DAY])
    now = seen.alarm!; seen.alarm = null; await family.alarm()
    expect([await days(), seen.alarm]).toEqual([[], null])
    expect(db.query("SELECT count(*) AS n FROM files").get()).toEqual({ n: 0 })
    expect(dateOf(now)).toBe('2027-01-21')
  } finally { Date.now = clock }
})

test('nothing of a family is forgotten when it moves: each table goes, or stays for a reason', () => {
  const { db } = room()
  db.exec('CREATE TABLE steps (n INTEGER PRIMARY KEY, at INTEGER NOT NULL)')
  for (const step of steps) db.exec(step)
  // Links and phones belong to an address, `about` is written again, `turn` starts anew, `files` go one by one, and copies hold deleted words.
  const stays = ['access', 'devices', 'about', 'turn', 'files', 'copies', 'steps']
  expect((db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => t.name).sort()).toEqual([...MOVED, ...stays].sort())
})

test('a family from an older version goes through the steps it had not seen', async () => {
  const { db, open } = room()
  steps.push("ALTER TABLE entries ADD COLUMN later TEXT; UPDATE entries SET later = 'vu ' || id;")
  try {
    let family = open()
    await family.expect({ home: '/f/x/', child: 'Lou', key: 'x.y.z', practice: 'Camille' }, steps.length - 1)
    const coach = (await family.enter('Camille', 'un'))!
    // The server may fall asleep in the middle: it must not go ahead by itself.
    family = open()
    const ask = (path: string, body: object) => family.fetch(new Request(`http://x/f/x/api/${path}`, { method: 'POST', headers: { cookie: `rendormi=${coach}` }, body: JSON.stringify(body) }))
    expect((await ask('restore/rows', { table: 'entries', rows: [{ id: 'e', kind: 'note', start_at: 5, end_at: null, data: '{"text":"mot"}', author: 'Papa', updated_at: 1, deleted_at: null, stamps: '{}', rev: 1 }] })).status).toBe(200)
    expect(await family.ready({ entries: 2 })).toBe(false)
    expect(await family.ready({ entries: 1 })).toBe(true)
    expect(db.query('SELECT id, later FROM entries').all()).toEqual([{ id: 'e', later: 'vu e' }])
    expect((await ask('restore/rows', { table: 'entries', rows: [] })).status).toBe(404)
  } finally { steps.pop() }
})

test('two phones at once: the copy of the day has neither of their changes', async () => {
  const { open } = room(), family = open(), clock = Date.now
  let now = Date.parse('2027-01-05T09:00:00Z')
  Date.now = () => now
  try {
    await family.begin({ home: '/f/x/', child: 'Lou', key: 'x.y.z', practice: 'Camille' })
    const token = await family.link('Papa'), coach = (await family.enter('Camille', 'un'))!
    const note = (text: string) => family.fetch(new Request('http://x/f/x/api/ops', { method: 'POST', headers: { cookie: `rendormi=${token}` }, body: JSON.stringify({ ops: [{ id: text, at: now, type: 'entry.put', entry: { id: text, kind: 'note', start: now, end: null, data: { text } } }] }) }))
    await note('hier')
    now += DAY
    const all = await Promise.all(['un', 'deux', 'trois'].map(note))
    expect(all.map((r) => r.status)).toEqual([200, 200, 200])
    const copy = await (await family.fetch(new Request('http://x/f/x/api/copies/2027-01-06', { headers: { cookie: `rendormi=${coach}` } }))).json() as { entries: { id: string }[] }
    expect(copy.entries.map((e) => e.id)).toEqual(['hier'])
  } finally { Date.now = clock }
})

test('one person alone cannot fill the place of the others', async () => {
  const { db, open } = room(), family = open()
  await family.begin({ home: '/f/x/', child: 'Lou', key: 'x.y.z', practice: 'Camille' })
  const [papa, maman] = [await family.link('Papa'), await family.link('Maman')], jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
  const put = (who: string) => family.fetch(new Request(`http://x/f/x/api/files/${crypto.randomUUID()}?name=x`, { method: 'PUT', headers: { cookie: `rendormi=${who}` }, body: jpeg })).then((r) => r.status)
  const his = (size: number, deleted: number | null) => db.query("INSERT INTO docs VALUES (?, 'x', 'image/jpeg', ?, 'Papa', 1, ?)").run(crypto.randomUUID(), size, deleted)
  for (let i = 0; i < 199; i++) his(1, null)
  his(1e9, 2)
  // Sent together, they do not slip in together.
  expect((await Promise.all([1, 2, 3, 4].map(() => put(papa)))).sort()).toEqual([200, 507, 507, 507])
  expect(await put(maman)).toBe(200)
  db.exec("DELETE FROM docs WHERE author = 'Papa'"); his(600 * 1024 * 1024, null)
  expect([await put(papa), await put(maman)]).toEqual([507, 200])
})

test('one link cannot fill the journal, and a file counts as the first change of a day', async () => {
  const { db, open } = room(), family = open()
  await family.begin({ home: '/f/x/', child: 'Lou', key: 'x.y.z', practice: 'Camille' })
  const papa = await family.link('Papa'), maman = await family.link('Maman'), coach = (await family.enter('Camille', 'un'))!
  const ask = (who: string, path: string, method: string, body?: BodyInit) => family.fetch(new Request(`http://x/f/x/api/${path}`, { method, headers: { cookie: `rendormi=${who}` }, body }))
  const note = (who: string, text = 'x') => { const id = crypto.randomUUID(); return ask(who, 'ops', 'POST', JSON.stringify({ ops: [{ id, at: Date.now(), type: 'plan.put', plan: { id, from: '2027-01-01', text } }] })).then((r) => r.status) }
  expect(await note(papa)).toBe(200)
  db.exec("UPDATE about SET v = (CAST(v AS INTEGER)) || ' 9999900' WHERE k = 'écrit Papa'")
  expect([await note(papa), await note(maman), await note(coach)]).toEqual([429, 200, 200])
  // Room for one, asked for by five at once.
  db.exec("UPDATE about SET v = (CAST(v AS INTEGER)) || ' 9999200' WHERE k = 'écrit Papa'")
  expect((await Promise.all([1, 2, 3, 4, 5].map(() => note(papa)))).sort()).toEqual([200, 429, 429, 429, 429])
  db.exec("UPDATE about SET v = (CAST(v AS INTEGER) - 1) || ' 9999900' WHERE k = 'écrit Papa'; DELETE FROM copies; DELETE FROM files")
  expect(await note(papa)).toBe(200)
  db.exec('DELETE FROM copies; DELETE FROM files')
  const id = crypto.randomUUID()
  expect((await ask(papa, `files/${id}?name=x`, 'PUT', new Uint8Array([0xff, 0xd8, 0xff]))).status).toBe(200)
  const { days } = await (await ask(coach, 'copies', 'GET')).json() as { days: string[] }, copy = await (await ask(coach, `copies/${days[0]}`, 'GET')).json() as { docs: unknown[]; plans: unknown[] }
  expect([days.length, copy.docs, copy.plans.length]).toEqual([1, [], 5])
})
