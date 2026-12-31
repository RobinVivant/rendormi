import { Database as Sqlite } from 'bun:sqlite'
import { readFileSync, readdirSync } from 'node:fs'
import { sha256, type Database, type Statement } from '../src/worker/store.ts'

/** The real tables, with a count of the trips a request makes to reach them. */
export async function counted() {
  const sql = new Sqlite(':memory:')
  for (const f of readdirSync('migrations').sort()) sql.exec(readFileSync(`migrations/${f}`, 'utf8'))
  const token = (who: string) => who.padEnd(43, 'x')
  for (const [who, role] of [['Papa', 'parent'], ['Maman', 'parent'], ['Coach', 'coach'], ['Code', 'tap']] as const)
    sql.query('INSERT INTO access (token_hash, person, role, created_at) VALUES (?, ?, ?, 0)').run(await sha256(token(who)), who, role)
  type Bound = Statement & { all(): unknown[] }
  const trips: number[] = []
  let interfere: (() => void) | null = null
  const statement = (q: string, values: unknown[] = []): Bound => ({
    bind: (...v) => statement(q, v),
    first: async <T,>() => { trips.push(1); return (sql.query(q).get(...values as []) ?? null) as T | null },
    all: () => sql.query(q).all(...values as []),
  })
  const db: Database = {
    prepare: (q) => statement(q),
    batch: async (list) => {
      if (trips.length && interfere) { interfere(); interfere = null }
      trips.push(list.length)
      return sql.transaction(() => list.map((s) => ({ results: (s as Bound).all() })))()
    },
  }
  return { sql, db, token, trips, between: (f: () => void) => { interfere = f } }
}
