import { expect, test } from 'bun:test'
import { apply, snapshot } from '../../src/worker/store.ts'
import { project } from '../../src/shared/project.ts'
import { buildNight, buildNights } from '../../src/shared/nights.ts'
import { HOUR, addDays, dateOf, inNight, local } from '../../src/shared/time.ts'
import type { Op, Snapshot } from '../../src/shared/types.ts'
import { demoOps } from '../../src/shared/demo.ts'
import { counted } from '../sqlite.ts'

const TODAY = '2027-04-10'
/** The fictional fortnight, repeated to fill a long follow-up. It crosses the change of clocks. */
const long = (days: number): Op[] => Array.from({ length: Math.ceil(days / 14) }, (_, i) =>
  demoOps(addDays(TODAY, -14 * i)).map((o) => ({ ...o, id: `${o.id}-${i}` }))).flat()
const journalOf = (days: number): Snapshot => project({ me: { person: 'P', role: 'parent' }, entries: [], days: [], plans: [], docs: [], voices: [], cues: [], needs: [] }, long(days))

test('nights built from an index are the ones built from the whole journal', () => {
  const j = journalOf(196)
  const nights = buildNights(addDays(TODAY, -200), TODAY, j.entries, j.days)
  expect(nights).toHaveLength(201)
  for (const n of nights) expect(n).toEqual(buildNight(n.date, j.entries, j.days))
})

test('the clock kept per day agrees with the system calendar, changes of clocks included', () => {
  const f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })
  for (let ts = Date.parse('2026-10-01T00:07:00Z'); ts < Date.parse('2027-11-10T00:00:00Z'); ts += 3 * HOUR + 7 * 60_000) {
    const { date, minutes } = local(ts)
    expect(`${date} ${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`).toBe(f.format(ts))
  }
})

test('six months of nights are rebuilt well within one frame of the screen', () => {
  const j = journalOf(196)
  const times = Array.from({ length: 15 }, () => { const t = performance.now(); buildNights(addDays(TODAY, -196), TODAY, j.entries, j.days); return performance.now() - t })
  expect(times.sort((a, b) => a - b)[7]!).toBeLessThan(16)
})

const all = () => true
const press = (at: number, action = 'awake'): Op => ({ id: crypto.randomUUID(), at, type: 'tap', action } as Op)

test('the journal is one trip, and an unchanged one comes back empty', async () => {
  const { db, token, trips, sql } = await counted()
  await apply(db, token('Papa'), demoOps(TODAY), all, Date.now(), 'results')
  trips.length = 0
  const now = inNight(TODAY, '14:00')
  const s = await snapshot(db, token('Papa'), null, now)
  if (!s || s === 'same') throw new Error('no journal')
  expect(trips).toHaveLength(1)
  expect(s.entries.length).toBeGreaterThan(100)
  expect(await snapshot(db, token('Papa'), s.v, now)).toBe('same')
  expect(trips).toHaveLength(2)
  // Another reader, another name or anything new gives the journal again.
  expect(await snapshot(db, token('Coach'), s.v, now)).toMatchObject({ me: { person: 'Coach', role: 'coach' } })
  sql.exec("UPDATE access SET person = 'Prénom' WHERE person = 'Papa'")
  expect(await snapshot(db, token('Papa'), s.v, now)).toMatchObject({ me: { person: 'Prénom' } })
  await apply(db, token('Maman'), [press(now)], all, now, 'results')
  expect(await snapshot(db, token('Coach'), s.v, now)).not.toBe('same')
  for (const who of ['Code', 'Inconnu']) expect(await snapshot(db, token(who), null, now)).toBeNull()
})

test('a press is two trips, a queue one more for each, and an unknown link stops at the first', async () => {
  const { db, token, trips, sql } = await counted()
  const at = inNight(TODAY, '02:00')
  const done = await apply(db, token('Papa'), [press(at)], all, at, 'journal')
  expect(done!.state!.entries).toHaveLength(1)
  expect(trips).toHaveLength(2)
  trips.length = 0
  const queue = await apply(db, token('Papa'), [press(at + 10 * 60_000, 'asleep'), press(at + HOUR), press(at + 2 * HOUR, 'asleep')], all, at + 3 * HOUR, 'journal')
  expect(trips).toHaveLength(4)
  expect(queue!.results.every((r) => r.ok)).toBe(true)
  trips.length = 0
  expect(await apply(db, token('Inconnu'), [press(at)], all, at, 'journal')).toBeNull()
  expect(trips).toHaveLength(1)
  expect((sql.query('SELECT COUNT(*) n FROM ops').get() as { n: number }).n).toBe(4)
})

test('a press beaten to the database is worked out again, and the ones before it stand', async () => {
  const { db, token, sql, between } = await counted()
  const at = inNight(TODAY, '02:00')
  // The other phone notes the same waking between our reading and our writing.
  between(() => {
    sql.query("INSERT INTO entries (id, kind, start_at, data, author, updated_at, stamps) VALUES ('autre', 'wake', ?, '{}', 'Papa', ?, '{}')").run(at, at)
    sql.exec('UPDATE turn SET n = n + 1')
  })
  const done = await apply(db, token('Papa'), [press(at + 30_000), press(at + 20 * 60_000, 'asleep')], all, at + HOUR, 'journal')
  expect(done!.results.map((r) => r.message)).toEqual(['Déjà noté, réveillé à 02:00', 'Noté 02:20, rendormi'])
  expect(done!.state!.entries.map((e) => e.id)).toContain('autre')
  expect(done!.state!.entries).toHaveLength(2)
})
