import { MAX_FILE, MAX_SECONDS, type DocType, type Me, type VoiceType } from '../shared/types.ts'
import { docPoint, voicePoint, type Point } from '../shared/timeline.ts'
import { read } from './http.ts'
import { sha256, shaped, type Database, type Statement } from './store.ts'

/** Where the bytes go. A file never changes once written. */
export interface Files {
  put(key: string, value: ArrayBuffer): Promise<void>
  get(key: string, type: 'stream'): Promise<ReadableStream | null>
  get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>
  delete(key: string): Promise<void>
}
interface Env { DB: Database; FILES: Files }

const MANY = 300
/** What one person may leave there, in number then in weight: one link alone must not fill the consultant's account, nor take everyone's place. */
const MINE = 200, WEIGHT = 600 * 1024 * 1024
const no = (status: number, message: string) => ({ refused: { status, message }, news: [] })

/** What the first bytes say, whatever the phone claims. Nothing else is stored, so nothing else is ever served. */
export function typeOf(bytes: ArrayBuffer): DocType | null {
  const b = new Uint8Array(bytes, 0, Math.min(1024, bytes.byteLength))
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  // A few bytes may come before the mark of a PDF.
  return new TextDecoder('latin1').decode(b).includes('%PDF-') ? 'application/pdf' : null
}

/** The same for a recording. */
export function voiceTypeOf(bytes: ArrayBuffer): VoiceType | null {
  const b = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength))
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm'
  return new TextDecoder('latin1').decode(b.subarray(4, 8)) === 'ftyp' ? 'audio/mp4' : null
}

type Kept = { refused?: { status: number; message: string }; news: Point[] }
const bytesOf = async (r: Request): Promise<ArrayBuffer | null> => (await read(r, MAX_FILE))?.buffer ?? null

/** One file after the other in a family: sent together, they would all be counted before any of them is there. */
const turns = new WeakMap<Database, Promise<unknown>>()
function keep(...all: Parameters<typeof keepNow>): Promise<Kept> {
  const { DB } = all[0], mine = (turns.get(DB) ?? Promise.resolve()).then(() => keepNow(...all))
  turns.set(DB, mine.catch(() => undefined))
  return mine
}
/** The bytes go first: what shows in the list can always be opened. Sent again, it counts once. */
async function keepNow(env: Env, me: Me, id: string, table: 'docs' | 'voices', bytes: ArrayBuffer, now: number, row: Statement, point: Point): Promise<Kept> {
  const [docs, voices, all, hers] = await env.DB.batch([
    env.DB.prepare('SELECT author, deleted_at FROM docs WHERE id = ?').bind(id),
    env.DB.prepare('SELECT author, deleted_at FROM voices WHERE id = ?').bind(id),
    env.DB.prepare(`SELECT COUNT(*) AS n, ifnull(SUM(author = ?), 0) AS mine FROM ${table} WHERE deleted_at IS NULL`).bind(me.person),
    env.DB.prepare('SELECT ifnull(SUM(size), 0) AS size FROM (SELECT size, author, deleted_at FROM docs UNION ALL SELECT size, author, deleted_at FROM voices) WHERE deleted_at IS NULL AND author = ?').bind(me.person)])
  const same = [...docs!.results, ...voices!.results][0] as { author: string; deleted_at: number | null } | undefined
  // Deleted since: sent again by a phone that had no answer, it stays deleted.
  if (same) return same.deleted_at !== null || same.author === me.person ? { news: [] } : no(409, 'Déjà utilisé')
  const { n, mine } = all!.results[0] as { n: number; mine: number }
  if (n >= MANY || mine >= MINE || (hers!.results[0] as { size: number }).size + bytes.byteLength > WEIGHT) return no(507, 'Trop de fichiers')
  await env.FILES.put(id, bytes)
  await env.DB.batch([row,
    // Counted as an operation, so the other screens see that something changed.
    env.DB.prepare('INSERT INTO ops (id, applied_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING').bind(`file-${id}`, now)])
  return { news: [point] }
}

export async function keepFile(env: Env, me: Me, id: string, name: string, r: Request, now: number): Promise<Kept> {
  const bytes = await bytesOf(r)
  if (!bytes) return no(413, 'Trop lourd')
  const type = typeOf(bytes)
  if (!type) return no(415, 'Ni PDF ni image')
  return keep(env, me, id, 'docs', bytes, now,
    env.DB.prepare('INSERT INTO docs (id, name, type, size, author, added_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING').bind(id, name, type, bytes.byteLength, me.person, now),
    docPoint({ id, name, addedAt: now }))
}

/** `seconds` is what the phone counted: a recording often does not say how long it is. */
export async function keepVoice(env: Env, me: Me, id: string, seconds: number, about: string | null, r: Request, now: number): Promise<Kept> {
  const bytes = await bytesOf(r)
  if (!bytes) return no(413, 'Trop lourd')
  const type = voiceTypeOf(bytes)
  if (!type || !(seconds > 0 && seconds <= MAX_SECONDS + 5)) return no(415, 'Pas une note vocale')
  const long = Math.max(1, Math.round(seconds))
  const kept = await keep(env, me, id, 'voices', bytes, now,
    env.DB.prepare('INSERT INTO voices (id, type, seconds, size, author, added_at, about) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING').bind(id, type, long, bytes.byteLength, me.person, now, about),
    voicePoint({ id, author: me.person, seconds: long, addedAt: now }))
  // The others already heard of what it is about.
  return about ? { ...kept, news: [] } : kept
}

/** Safari asks for a recording piece by piece, and plays nothing without this. */
function piece(range: string | null, size: number): [number, number] | null {
  const [, a, b] = range?.match(/^bytes=(\d*)-(\d*)$/) ?? []
  if (!a && !b) return null
  const from = a ? Number(a) : Math.max(0, size - Number(b)), to = a && b ? Math.min(Number(b), size - 1) : size - 1
  return from <= to ? [from, to] : null
}

/** Only for someone who reads the journal, and only while it is listed. */
export async function readFile(env: Env, token: string | undefined, id: string, range: string | null, held: string | null): Promise<Response | null> {
  if (!shaped(token)) return null
  const [found] = await env.DB.batch([env.DB.prepare(`SELECT f.type FROM (
      SELECT id, type FROM docs WHERE deleted_at IS NULL UNION ALL SELECT id, type FROM voices WHERE deleted_at IS NULL) AS f, access
    WHERE f.id = ? AND access.token_hash = ? AND access.role <> 'tap'`).bind(id, await sha256(token!))])
  const type = (found!.results[0] as { type: DocType | VoiceType } | undefined)?.type
  if (!type) return null
  const headers = {
    'content-type': type, 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
    // It never changes, so the phone may keep it. But it asks each time: deleted, or its link closed, it opens no more.
    'cache-control': 'private, no-cache', etag: `"${id}"`,
    'content-security-policy': "default-src 'none'; sandbox",
  }
  if (held?.includes(`"${id}"`)) return new Response(null, { status: 304, headers })
  if (!type.startsWith('audio/')) {
    const bytes = await env.FILES.get(id, 'stream')
    return bytes && new Response(bytes, { headers })
  }
  const bytes = await env.FILES.get(id, 'arrayBuffer')
  if (!bytes) return null
  const part = piece(range, bytes.byteLength)
  if (!part) return new Response(bytes, { headers: { ...headers, 'accept-ranges': 'bytes' } })
  return new Response(bytes.slice(part[0], part[1] + 1), { status: 206, headers: { ...headers, 'accept-ranges': 'bytes', 'content-range': `bytes ${part[0]}-${part[1]}/${bytes.byteLength}` } })
}
