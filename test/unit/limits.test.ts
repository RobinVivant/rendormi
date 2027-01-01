import { Database } from 'bun:sqlite'
import { afterEach, expect, mock, setSystemTime, test } from 'bun:test'
import type { Here } from '../../src/worker/storage.ts'
import type { Env } from '../../src/site/env.ts'

/** The limits of a day, on the real book, with a clock we can move. Cloudflare's own object is only a place to keep things. */
void mock.module('cloudflare:workers', () => ({ DurableObject: class { constructor(readonly ctx: Here, readonly env: Env) {} } }))
Object.assign(globalThis, { VERSION: '1.0.0' })
const { Book, MOST } = await import('../../src/site/book.ts')

function open() {
  const db = new Database(':memory:')
  let alarm = 0
  const storage = { sql: { exec: (query: string, ...values: never[]) => { if (!values.length && query.includes(';')) { db.run(query); return { toArray: () => [] } } const rows = db.query(query).all(...values); return { toArray: () => rows } } }, setAlarm: async (at: number) => { alarm = at } }
  return { db, book: new Book({ storage } as unknown as Here, {} as Env), alarm: () => alarm }
}
const times = async <T,>(n: number, what: (i: number) => Promise<T>) => { const all: T[] = []; for (let i = 0; i < n; i++) all.push(await what(i)); return all }
afterEach(() => { setSystemTime() })

test('a visitor starts so many times a day, others are not bothered, and tomorrow is another day', async () => {
  setSystemTime(new Date('2027-01-05T10:00:00Z'))
  const { book, db, alarm } = open()
  expect(new Set(await times(MOST.visitor, () => book.start('203.0.113.7', false)))).toEqual(new Set([null]))
  const before = db.query('SELECT * FROM uses').all()
  expect([await book.start('203.0.113.7', false), await book.start('203.0.113.8', false)]).toEqual(['visitor', null])
  // The address is nowhere, and nothing is left of it after midnight.
  expect(JSON.stringify(before)).not.toContain('203.0.113')
  expect(new Date(alarm()).toISOString()).toBe('2027-01-06T00:00:00.000Z')
  setSystemTime(new Date(alarm()))
  await book.alarm()
  expect([db.query('SELECT * FROM uses').all(), db.query('SELECT * FROM salts').all()]).toEqual([[], []])
  expect(await book.start('203.0.113.7', false)).toBeNull()
})

test('from as many addresses as one likes, a day has an end, and refusing writes nothing', async () => {
  const { book, db } = open()
  expect((await times(MOST.starts, (i) => book.start(`10.0.${i >> 8}.${i & 255}`, false))).every((x) => x === null)).toBe(true)
  const all = () => JSON.stringify([db.query('SELECT * FROM uses').all(), db.query('SELECT * FROM counts').all()]), before = all()
  expect(await book.start('192.0.2.1', false)).toBe('everyone')
  expect(all()).toBe(before)
  expect(await book.desk()).toMatchObject({ full: true, month: { started: MOST.starts } })
})

test('a book from when the app was sold opens as it is, practices included', async () => {
  const { db } = open()
  for (const t of ['practices', 'counts', 'uses', 'salts']) db.run(`DROP TABLE ${t}`)
  db.run("CREATE TABLE practices (account TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT, origin TEXT NOT NULL, version TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL)")
  db.run("INSERT INTO practices VALUES ('abc', 'Camille', NULL, 'https://rendormi.camille.workers.dev', '0.5.1', 1, 2)")
  db.run('CREATE TABLE licences (hash TEXT PRIMARY KEY, number TEXT NOT NULL, at INTEGER NOT NULL, account TEXT UNIQUE, ended INTEGER)')
  const exec = (query: string, ...values: never[]) => { if (!values.length && query.includes(';')) { db.run(query); return { toArray: () => [] } } const rows = db.query(query).all(...values); return { toArray: () => rows } }
  const book = new Book({ storage: { sql: { exec }, setAlarm: async () => undefined } } as unknown as Here, {} as Env)
  expect((await book.desk()).practices).toEqual([{ id: 'abc', name: 'Camille', email: null, origin: 'https://rendormi.camille.workers.dev', version: '0.5.1', first: 1, last: 2, blocked: null }])
})

test('one rented network counts as a few homes, and what never goes further closes the door to nobody', async () => {
  const { book } = open(), home = (i: number, network = '20010db80012') => network + i.toString(16).padStart(2, '0')
  const all = await times(MOST.everyone + 1, (i) => book.start(home(i % 256), false))
  expect([all.filter((x) => x === null).length, all.at(-1)]).toEqual([MOST.near, 'visitor'])
  expect([await book.start(home(0, '20010db80013'), false), await book.open('un compte')]).toEqual([null, null])
  // As many others have started as could be installed in a day: an update still goes through.
  await times(MOST.everyone, (i) => book.start(`10.0.${i >> 8}.${i & 255}`, false))
  expect([await book.start('192.0.2.1', false), await book.open('un autre')]).toEqual([null, null])
  // Accounts really authorized, and trials, which cost far more, keep the near limit.
  await times(MOST.everyone - 2, (i) => book.open(`compte ${i}`))
  expect([await book.open('un de trop'), await book.start('192.0.2.2', true), await book.start('192.0.2.2', false)]).toEqual(['everyone', 'everyone', null])
})
