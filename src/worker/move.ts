import type { Cells, Told } from '../shared/pack.ts'
import { MAX_FILE, type DocType, type VoiceType } from '../shared/types.ts'
import { typeOf, voiceTypeOf, type Files } from './files.ts'
import { body, error, json } from './http.ts'
import type { Database } from './store.ts'

/** All that makes a family, in the order it is put back. Not the links and phones, which belong to an address, nor the copies, where deleted words remain. */
export const MOVED = ['entries', 'days', 'plans', 'plan_log', 'replies', 'cues', 'needs', 'consents', 'docs', 'voices', 'ops']
/** The first version whose tables can be moved. */
export const FIRST_STEP = 9

export async function tell(db: Database, coach: string | undefined): Promise<Told> {
  const rows = await db.batch([db.prepare('SELECT max(n) AS n FROM steps'), ...MOVED.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`))])
  return { step: (rows[0]!.results[0] as { n: number }).n, coach: coach ?? '', tables: Object.fromEntries(MOVED.map((t, i) => [t, rows[i + 1]!.results as Cells[]])) }
}

/** What a screen could not draw is refused here: a detail is a word, a number, a yes, or a list of words. */
const plain = (x: unknown): boolean => x === null || ['string', 'number', 'boolean'].includes(typeof x)
function drawable(table: string, row: Cells): boolean {
  try {
    if (table === 'needs') { const kinds = JSON.parse(String(row.kinds)) as unknown; return Array.isArray(kinds) && kinds.every((k) => typeof k === 'string') }
    if (table !== 'entries') return true
    return [row.data, row.stamps].every((cell) => {
      const x = JSON.parse(String(cell)) as unknown
      return typeof x === 'object' && x !== null && !Array.isArray(x) && Object.values(x).every((v) => plain(v) || (Array.isArray(v) && v.every((y) => typeof y === 'string')))
    })
  } catch { return false }
}

/** Takes in a family piece by piece. Nobody reads it, and nothing else writes in it, until `ready`. */
export async function takeIn(r: Request, path: string, env: { DB: Database; FILES: Files }): Promise<Response> {
  if (path === '/api/restore/rows' && r.method === 'POST') {
    const asked = await body(r), table = String(asked?.table), rows = asked?.rows
    if (!MOVED.includes(table) || !Array.isArray(rows)) return error(400, 'table')
    const [known] = await env.DB.batch([env.DB.prepare(`SELECT name FROM pragma_table_info('${table}')`)]), names = new Set((known!.results as { name: string }[]).map((c) => c.name))
    for (const row of rows as unknown[]) {
      const cells = row as Cells | null
      if (!cells || typeof cells !== 'object' || !Object.keys(cells).length || !Object.entries(cells).every(([k, v]) => names.has(k) && plain(v) && typeof v !== 'boolean') || !drawable(table, cells)) return error(400, 'ligne')
    }
    try {
      await env.DB.batch((rows as Cells[]).map((row) => { const keys = Object.keys(row); return env.DB.prepare(`INSERT INTO ${table} (${keys.join()}) VALUES (${keys.map(() => '?').join()})`).bind(...Object.values(row)) }))
    } catch { return error(400, 'ligne') }
    return json({})
  }
  const id = path.match(/^\/api\/restore\/files\/([\w-]{16,64})$/)?.[1]
  if (id && r.method === 'PUT') {
    const bytes = await r.arrayBuffer()
    const [found] = await env.DB.batch([env.DB.prepare('SELECT type, size FROM docs WHERE id = ?1 AND deleted_at IS NULL UNION ALL SELECT type, size FROM voices WHERE id = ?1 AND deleted_at IS NULL').bind(id)])
    const row = found!.results[0] as { type: DocType | VoiceType; size: number } | undefined
    // As when it was first sent: what it is, is read in its bytes.
    if (!row || bytes.byteLength > MAX_FILE || bytes.byteLength !== row.size || (row.type.startsWith('audio/') ? voiceTypeOf(bytes) : typeOf(bytes)) !== row.type) return error(400, 'fichier')
    await env.FILES.put(id, bytes)
    return json({})
  }
  return error(404, 'introuvable')
}

/** Everything that was announced is there, and each picture and recording has its bytes. */
export async function complete(db: Database, counts: Record<string, unknown>): Promise<boolean> {
  const rows = await db.batch([...MOVED.map((t) => db.prepare(`SELECT count(*) AS n FROM ${t}`)),
    db.prepare(`SELECT count(*) AS n FROM (SELECT id FROM docs WHERE deleted_at IS NULL UNION ALL SELECT id FROM voices WHERE deleted_at IS NULL) WHERE id NOT IN (SELECT key FROM files)`)])
  const [missing, ...kept] = rows.map((r) => (r.results[0] as { n: number }).n).reverse()
  return missing === 0 && kept.reverse().every((n, i) => n === (counts[MOVED[i]!] ?? 0))
}
