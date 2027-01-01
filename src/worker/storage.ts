import type { Files } from './files.ts'
import type { Database, Statement } from './store.ts'

/** The database inside an object: it answers at once, without a trip. */
export interface Storage {
  sql: { exec<T = Record<string, unknown>>(query: string, ...values: unknown[]): { toArray(): T[] } }
  transactionSync<T>(work: () => T): T
  deleteAll(): Promise<void>
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<void>
  setAlarm(at: number): Promise<void>
}
export interface Here { storage: Storage; waitUntil(p: Promise<unknown>): void }

/** The same face as before: a batch is one transaction, undone as a whole. */
export function database(s: Storage): Database {
  const { sql } = s
  type Bound = Statement & { rows(): Record<string, unknown>[] }
  const statement = (query: string, values: unknown[] = []): Bound => ({
    bind: (...v) => statement(query, v.map((x) => typeof x === 'boolean' ? Number(x) : x)),
    first: async <T,>() => (sql.exec<T & Record<string, unknown>>(query, ...values).toArray()[0] ?? null) as T | null,
    rows: () => sql.exec(query, ...values).toArray(),
  })
  return {
    prepare: (query) => statement(query),
    batch: async (list) => s.transactionSync(() => list.map((x) => ({ results: (x as Bound).rows() }))),
  }
}

/** Named once: the build writes the whole list wherever `MIGRATIONS` is read. */
export const STEPS: string[] = MIGRATIONS

const PIECE = 1024 * 1024
export function files(s: Storage): Files {
  const { sql } = s
  const piece = (key: string, n: number) => sql.exec<{ bytes: ArrayBuffer }>('SELECT bytes FROM files WHERE key = ? AND n = ?', key, n).toArray()[0]?.bytes
  const get = async (key: string, type: 'stream' | 'arrayBuffer') => {
    const first = piece(key, 0)
    if (!first) return null
    if (type === 'arrayBuffer') return new Blob(sql.exec<{ bytes: ArrayBuffer }>('SELECT bytes FROM files WHERE key = ? ORDER BY n', key).toArray().map((r) => r.bytes)).arrayBuffer()
    let n = 0
    return new ReadableStream({
      pull(to) {
        const bytes = n ? piece(key, n) : first
        n++
        if (bytes) to.enqueue(new Uint8Array(bytes)); else to.close()
      },
    })
  }
  return {
    get: get as Files['get'],
    put: async (key, value) => s.transactionSync(() => {
      sql.exec('DELETE FROM files WHERE key = ?', key)
      for (let n = 0; n * PIECE < value.byteLength; n++) sql.exec('INSERT INTO files (key, n, bytes) VALUES (?, ?, ?)', key, n, value.slice(n * PIECE, (n + 1) * PIECE))
    }),
    delete: async (key) => { sql.exec('DELETE FROM files WHERE key = ?', key) },
  }
}

/** Brings the tables to this version, each step whole or not at all. An object nobody opened stays empty. */
export function migrate(s: Storage, steps: string[], open: boolean): boolean {
  const { sql } = s
  const there = sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'steps'").toArray().length > 0
  if (!there && !open) return false
  if (!there) sql.exec('CREATE TABLE steps (n INTEGER PRIMARY KEY, at INTEGER NOT NULL)')
  const done = sql.exec<{ n: number }>('SELECT ifnull(max(n), 0) AS n FROM steps').toArray()[0]!.n
  for (const [i, step] of steps.entries()) if (i >= done) s.transactionSync(() => { sql.exec(step); sql.exec('INSERT INTO steps VALUES (?, ?)', i + 1, Date.now()) })
  return true
}
