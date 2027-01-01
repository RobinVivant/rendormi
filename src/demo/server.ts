import initSqlJs, { type SqlJsStatic, type SqlValue } from 'sql.js'
import worker, { Family, Practice } from '../worker/index.ts'
import type { Objects } from '../worker/europe.ts'
import type { Here, Storage } from '../worker/storage.ts'
import { sha256 } from '../worker/store.ts'

/**
 * The real server of the app, inside the visitor's page. Its databases are in the memory of that page and nowhere else:
 * nothing leaves, and closing the page erases everything.
 */

/** What the server answers with, in place of a browser's own `Response`, which refuses to carry cookies. See `scripts/demo.ts`. */
class Reply {
  status: number
  headers: Headers
  constructor(readonly body: BodyInit | null, { status = 200, headers }: { status?: number; headers?: HeadersInit } = {}) { this.status = status; this.headers = new Headers(headers) }
  static redirect(location: string, status: number) { return new Reply(null, { status, headers: { location } }) }
}
Object.assign(globalThis, { Reply })

type Row = Record<string, unknown>
const given = (x: unknown): SqlValue => x instanceof ArrayBuffer ? new Uint8Array(x) : typeof x === 'boolean' ? Number(x) : x === undefined ? null : x as SqlValue
const taken = (x: unknown) => x instanceof Uint8Array ? x.slice().buffer : x

/** The same face as an object's own database. */
function storage(SQL: SqlJsStatic): Storage {
  let db = new SQL.Database()
  const run = (query: string, values: unknown[]): Row[] => {
    let rows: Row[] = []
    for (const step of db.iterateStatements(query)) {
      if (values.length) step.bind(values.map(given))
      rows = []
      while (step.step()) rows.push(Object.fromEntries(Object.entries(step.getAsObject()).map(([k, v]) => [k, taken(v)])))
    }
    return rows
  }
  const never = async () => { throw new Error('not in the demo') }
  return {
    sql: { exec: <T,>(query: string, ...values: unknown[]) => { const rows = run(query, values) as T[]; return { toArray: () => rows } } },
    transactionSync: (work) => {
      db.run('SAVEPOINT whole')
      try { const x = work(); db.run('RELEASE whole'); return x } catch (e) { db.run('ROLLBACK TO whole'); db.run('RELEASE whole'); throw e }
    },
    deleteAll: async () => { db.close(); db = new SQL.Database() },
    get: never, put: never,
    // Closed long before any copy of the journal reaches its end.
    setAlarm: async () => undefined,
  }
}

function rooms<T, E>(SQL: SqlJsStatic, Kind: new (here: Here, env: E) => T, env: () => E): Objects<T> {
  const all = new Map<string, T>()
  const me: Objects<T> = {
    jurisdiction: () => me,
    idFromName: (name) => name,
    get: (id) => {
      const name = id as string
      if (!all.has(name)) all.set(name, new Kind({ storage: storage(SQL), waitUntil: (p) => void p.catch(() => undefined) }, env()))
      return all.get(name)!
    },
  }
  return me
}

export type Serve = (who: string, url: string, init?: RequestInit) => Promise<Response>
/** `who`: each screen has its own cookies, as two phones would. */
export async function open(practice: string): Promise<{ serve: Serve; code: string }> {
  const SQL = await initSqlJs({ locateFile: () => '/demo/base.wasm' })
  const code = 'demo'.padEnd(43, '-')
  const FAMILY = rooms(SQL, Family, () => ({}))
  const own = { FAMILY, PRACTICE: practice, CLAIM: await sha256(code) }
  const env = { ...own, PRACTICES: rooms(SQL, Practice, () => own), ASSETS: { fetch: async () => { throw new Error('not in the demo') } } }
  const jars = new Map<string, Map<string, { value: string; path: string }>>()

  const serve: Serve = async (who, address, init = {}) => {
    const url = new URL(address, location.href), jar = jars.get(who) ?? new Map<string, { value: string; path: string }>()
    jars.set(who, jar)
    const headers = new Headers(init.headers)
    headers.set('cookie', [...jar].filter(([, c]) => url.pathname.startsWith(c.path)).map(([k, c]) => `${k.split(' ')[0]}=${c.value}`).join('; '))
    // Read by the browser's own means: text, a picture or a recording.
    const sent = new window.Response(init.body ?? null)
    const answer = await worker.fetch({ url: url.href, method: init.method ?? 'GET', headers, text: () => sent.text(), arrayBuffer: () => sent.arrayBuffer() } as Request, env) as unknown as Reply
    // Asked again meanwhile, or taking too long: as a real network would.
    init.signal?.throwIfAborted()
    const [, name, value, path = '/'] = answer.headers.get('set-cookie')?.match(/^([^=]+)=([^;]*);.*?Path=([^;]+)/) ?? []
    if (name) { if (value) jar.set(`${name} ${path}`, { value, path }); else jar.delete(`${name} ${path}`) }
    answer.headers.delete('set-cookie')
    return new window.Response(answer.body, { status: answer.status, headers: answer.headers })
  }
  return { serve, code }
}
