import { MAX_FILE, MAX_SECONDS, type DocType, type Me, type Op, type VoiceType } from '../shared/types.ts'
import { docPoint, voicePoint, type Point } from '../shared/timeline.ts'
import { sha256, shaped, type Database, type Statement } from './store.ts'

/** The slice of Workers KV used here. A file never changes once written, which is what this store is good at. */
export interface Files {
  put(key: string, value: ArrayBuffer): Promise<void>
  get(key: string, type: 'stream'): Promise<ReadableStream | null>
  get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>
  delete(key: string): Promise<void>
}
interface Env { DB: Database; FILES: Files }

const MANY = 300
const no = (status: number, message: string) => ({ refused: { status, message }, news: [] })

/** What the first bytes say, whatever the phone claims. Nothing else is stored, so nothing else is ever served. */
function typeOf(bytes: ArrayBuffer): DocType | null {
  const b = new Uint8Array(bytes, 0, Math.min(1024, bytes.byteLength))
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  // A few bytes may come before the mark of a PDF.
  return new TextDecoder('latin1').decode(b).includes('%PDF-') ? 'application/pdf' : null
}

/** The same for a recording. */
function voiceTypeOf(bytes: ArrayBuffer): VoiceType | null {
  const b = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength))
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm'
  return new TextDecoder('latin1').decode(b.subarray(4, 8)) === 'ftyp' ? 'audio/mp4' : null
}

type Kept = { refused?: { status: number; message: string }; news: Point[] }
async function bytesOf(r: Request): Promise<ArrayBuffer | null> {
  if (Number(r.headers.get('content-length') ?? 0) > MAX_FILE) return null
  const bytes = await r.arrayBuffer()
  return bytes.byteLength > MAX_FILE ? null : bytes
}

/** The bytes go first: what shows in the list can always be opened. Sent again, it counts once. */
async function keep(env: Env, me: Me, id: string, table: 'docs' | 'voices', bytes: ArrayBuffer, now: number, row: Statement, point: Point): Promise<Kept> {
  const [docs, voices, all] = await env.DB.batch([
    env.DB.prepare('SELECT author FROM docs WHERE id = ?').bind(id),
    env.DB.prepare('SELECT author FROM voices WHERE id = ?').bind(id),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE deleted_at IS NULL`)])
  const same = [...docs!.results, ...voices!.results][0] as { author: string } | undefined
  if (same) return same.author === me.person ? { news: [] } : no(409, 'Déjà utilisé')
  if ((all!.results[0] as { n: number }).n >= MANY) return no(507, 'Trop de fichiers')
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

/** Deleted means gone: the bytes go too, with those of everything said about it. */
export async function forget(env: Env, ops: Op[]): Promise<void> {
  const own = ops.flatMap((o) => o.type === 'doc.delete' ? [o.docId] : o.type === 'voice.delete' ? [o.voiceId] : [])
  const about = ops.flatMap((o) => o.type === 'entry.delete' ? [o.entryId] : o.type === 'plan.delete' ? [o.planId] : o.type === 'reply.delete' ? [o.replyId] : [])
  if (about.length) {
    const [said] = await env.DB.batch([env.DB.prepare(`SELECT id FROM voices WHERE deleted_at IS NOT NULL AND (about IN (SELECT value FROM json_each(?1))
      OR about IN (SELECT id FROM replies WHERE plan_id IN (SELECT value FROM json_each(?1))))`).bind(JSON.stringify(about))])
    own.push(...(said!.results as { id: string }[]).map((v) => v.id))
  }
  await Promise.all(own.map((id) => env.FILES.delete(id)))
}

/** One piece of what a device needs to write spoken notes down by itself. It keeps its own copy, so nothing else has to. */
export async function readEngine(env: Env, key: string): Promise<Response | null> {
  const bytes = await env.FILES.get(`engine/${key}`, 'stream')
  return bytes && new Response(bytes, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}

/** Safari asks for a recording piece by piece, and plays nothing without this. */
function piece(range: string | null, size: number): [number, number] | null {
  const [, a, b] = range?.match(/^bytes=(\d*)-(\d*)$/) ?? []
  if (!a && !b) return null
  const from = a ? Number(a) : Math.max(0, size - Number(b)), to = a && b ? Math.min(Number(b), size - 1) : size - 1
  return from <= to ? [from, to] : null
}

/** Only for someone who reads the journal, and only while it is listed. */
export async function readFile(env: Env, token: string | undefined, id: string, range: string | null): Promise<Response | null> {
  if (!shaped(token)) return null
  const [found] = await env.DB.batch([env.DB.prepare(`SELECT f.type FROM (
      SELECT id, type FROM docs WHERE deleted_at IS NULL UNION ALL SELECT id, type FROM voices WHERE deleted_at IS NULL) AS f, access
    WHERE f.id = ? AND access.token_hash = ? AND access.role <> 'tap'`).bind(id, await sha256(token!))])
  const type = (found!.results[0] as { type: DocType | VoiceType } | undefined)?.type
  if (!type) return null
  const headers = {
    'content-type': type, 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
    // It never changes, so the phone keeps it.
    'cache-control': 'private, max-age=31536000, immutable',
    'content-security-policy': "default-src 'none'; sandbox",
  }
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
