import { KEPT_DAYS } from '../shared/consent.ts'
import { dateOf } from '../shared/time.ts'
import type { Snapshot } from '../shared/types.ts'
import type { Files } from './files.ts'
import { everything, sha256, shaped, type Database } from './store.ts'

/**
 * A copy of the journal before the first change of each day, for what was deleted or written over by mistake. In the family's own database:
 * it protects from a mistake, not from the loss of the account. What was deleted stays readable there, so each copy has an end, kept by an alarm.
 */
interface Env { DB: Database; FILES: Files; wake(at: number): Promise<void> }
const KEPT = KEPT_DAYS * 24 * 3600_000
/** No file sent by a phone can take this name. */
const keyOf = (day: string) => `copie/${day}`

async function through(bytes: BlobPart, by: CompressionStream | DecompressionStream): Promise<ArrayBuffer> {
  const from = new Blob([bytes]).stream().pipeThrough(by as unknown as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>).getReader(), all: Uint8Array<ArrayBuffer>[] = []
  for (let r = await from.read(); !r.done; r = await from.read()) all.push(r.value)
  return new Blob(all).arrayBuffer()
}
const had = async (db: Database, day: string) => Boolean(await db.prepare('SELECT 1 AS n FROM copies WHERE day = ?').bind(day).first())

/** Called before a change by someone who may make one, and waited for: two phones writing at once must not leave a copy that already has the change of the first. */
export async function copyFirst(env: Env, token: string | undefined, now: number): Promise<void> {
  const day = dateOf(now)
  if (!shaped(token) || await had(env.DB, day) || !await env.DB.prepare('SELECT 1 AS n FROM access WHERE token_hash = ?').bind(await sha256(token!)).first()) return
  // Without a copy, the change goes through all the same.
  try {
    const all = await everything(env.DB)
    if (!all.entries.length && !all.plans.length) return
    const bytes = await through(JSON.stringify(all), new CompressionStream('gzip'))
    // Two phones at once: the first copy stands, it is the one before both.
    if (await had(env.DB, day)) return
    await env.FILES.put(keyOf(day), bytes)
    await env.DB.batch([env.DB.prepare('INSERT INTO copies (day, at) VALUES (?, ?)').bind(day, now)])
    await expire(env, now)
  } catch (e) { console.error('copie', e instanceof Error ? e.name : 'unknown') }
}

/** Takes away those past their time, and comes back for the next one. */
export async function expire(env: Env, now: number): Promise<void> {
  await clear(env, now - KEPT)
  const next = await env.DB.prepare('SELECT min(at) AS at FROM copies').first<{ at: number | null }>()
  if (next?.at) await env.wake(next.at + KEPT)
}
/** Those made until then, or all of them. */
export const clear = (env: Env, until = Number.MAX_SAFE_INTEGER) => env.DB.batch([
  env.DB.prepare("DELETE FROM files WHERE key IN (SELECT 'copie/' || day FROM copies WHERE at <= ?)").bind(until), env.DB.prepare('DELETE FROM copies WHERE at <= ?').bind(until)])

export async function listCopies(env: Env): Promise<string[]> {
  const [all] = await env.DB.batch([env.DB.prepare('SELECT day FROM copies ORDER BY day DESC')])
  return (all!.results as { day: string }[]).map((c) => c.day)
}
export async function readCopy(env: Env, day: string): Promise<Snapshot | null> {
  const bytes = await env.FILES.get(keyOf(day), 'arrayBuffer')
  return bytes && JSON.parse(new TextDecoder().decode(await through(bytes, new DecompressionStream('gzip')))) as Snapshot
}
