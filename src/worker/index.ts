import { RINGS, type Me, type Op } from '../shared/types.ts'
import { forget, keepFile, keepVoice, readEngine, readFile, type Files } from './files.ts'
import { publicKey, readDevice, send, tell, type PushEnv } from './push.ts'
import { apply, dropDevice, keepDevice, snapshot, whoIs, type Asked } from './store.ts'
import { isInvalid, parseId, parseName, parseOp, parseTap } from './validate.ts'

interface Env extends PushEnv { ASSETS: { fetch(r: Request): Promise<Response> }; FILES: Files }
/** Work that goes on once the answer has left. */
interface Context { waitUntil(p: Promise<unknown>): void }

const COOKIE = 'dodo'
const YEAR = 365 * 24 * 3600
const MAX_BODY = 512 * 1024
const MAX_OPS = 200

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  })
const error = (status: number, message: string) => json({ error: message }, status)

const cookieToken = (r: Request) =>
  r.headers.get('cookie')?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)
/** Typed by hand on a phone: with or without "Bearer", whatever the spaces. */
const bearer = (r: Request) => r.headers.get('authorization')?.trim().split(/\s+/).at(-1)
/** The shortcut shows the answer as it is, so it is a sentence. */
const say = (message: string, status = 200) =>
  new Response(message, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
const setCookie = (r: Request, value: string, maxAge: number) =>
  `${COOKIE}=${value}; Path=/api; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${new URL(r.url).protocol === 'https:' ? '; Secure' : ''}`

async function body(r: Request): Promise<Record<string, unknown> | null> {
  const raw = await r.text()
  if (raw.length > MAX_BODY) return null
  try {
    const x = JSON.parse(raw)
    return x && typeof x === 'object' && !Array.isArray(x) ? x : null
  } catch { return null }
}

/** The consultant writes plans, answers in them, chooses their words for the night, says what she needs, and changes the documents and the spoken notes she added. */
const allowed = (me: Me, op: Op) => me.role === 'parent' || (me.role === 'coach' && /^(plan|reply|doc|voice|cue|needs)\./.test(op.type))

/** Bad input is refused on its own, so the rest of the queue still goes through. */
function orRefused(id: string, read: () => Op): Asked {
  try { return read() } catch (e) {
    if (!isInvalid(e)) throw e
    return { id, refused: `Saisie refusée (${e.message})` }
  }
}

async function api(r: Request, env: Env, ctx: Context): Promise<Response> {
  const { pathname, origin, searchParams } = new URL(r.url)
  const now = Date.now()
  const route = `${r.method} ${pathname}`
  // Browsers send Origin on every write. The iPhone shortcut sends none and has no cookie.
  const from = r.headers.get('origin')
  if (r.method !== 'GET' && from && from !== origin) return error(403, 'origin')

  if (route === 'POST /api/session') {
    const token = (await body(r))?.token
    const me = await whoIs(env.DB, typeof token === 'string' ? token : undefined)
    if (!me || me.role === 'tap') return error(401, 'Lien inconnu ou révoqué')
    return json(me, 200, { 'set-cookie': setCookie(r, token as string, YEAR) })
  }
  if (route === 'DELETE /api/session') return json({}, 200, { 'set-cookie': setCookie(r, '', 0) })

  if (route === 'POST /api/tap') {
    const id = crypto.randomUUID()
    const raw = (await body(r))?.action
    const press = orRefused(id, () => ({ id, at: now, type: 'tap', action: parseTap(raw) }))
    const done = await apply(env.DB, bearer(r), [press], (me) => me.role !== 'coach', now, 'results')
    if (!done || done.me.role === 'coach') return say('Code du raccourci non reconnu', 401)
    ctx.waitUntil(tell(env, done.news, done.me.person, origin, now))
    const { ok, message, hint } = done.results[0]!
    return ok ? say([message ?? 'Noté', hint].filter(Boolean).join('\n')) : error(400, 'invalide')
  }
  if (route === 'GET /api/state') {
    const state = await snapshot(env.DB, cookieToken(r), searchParams.get('v'), now)
    if (!state) return error(401, 'session')
    return state === 'same' ? new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } }) : json(state)
  }
  if (route === 'POST /api/ops') {
    const list = (await body(r))?.ops
    if (!Array.isArray(list) || list.length > MAX_OPS) {
      const me = await whoIs(env.DB, cookieToken(r))
      return me && me.role !== 'tap' ? error(400, 'ops') : error(401, 'session')
    }
    const ops = list.map((raw) => orRefused(String((raw as { id?: unknown } | null)?.id ?? ''), () => {
      const op = parseOp(raw)
      // A phone with a fast clock must not write into the future.
      return { ...op, at: Math.min(op.at, now) }
    }))
    const done = await apply(env.DB, cookieToken(r), ops, allowed, now, 'journal')
    // The shortcut code is not a session: `allowed` refused all it asked, and it reads nothing.
    if (!done || done.me.role === 'tap') return error(401, 'session')
    const gone = ops.filter((o, i): o is Op => done.results[i]!.ok && 'type' in o && o.type.endsWith('.delete'))
    if (gone.length) ctx.waitUntil(forget(env, gone))
    ctx.waitUntil(tell(env, done.news, done.me.person, origin, now))
    return json({ results: done.results, state: done.state })
  }
  const file = pathname.match(/^\/api\/files\/([\w-]{16,64})$/)?.[1]
  if (file && r.method === 'GET') return await readFile(env, cookieToken(r), file, r.headers.get('range')) ?? error(404, 'introuvable')
  if (file && r.method === 'PUT') {
    const me = await whoIs(env.DB, cookieToken(r))
    if (!me || me.role === 'tap') return error(401, 'session')
    const seconds = searchParams.get('seconds'), about = searchParams.get('about')
    const { refused, news } = seconds === null ? await keepFile(env, me, file, parseName(searchParams.get('name')), r, now) : await keepVoice(env, me, file, Number(seconds), about && parseId(about), r, now)
    ctx.waitUntil(tell(env, news, me.person, origin, now))
    return refused ? error(refused.status, refused.message) : json({})
  }
  const piece = pathname.match(/^\/api\/engines\/([a-z0-9-]{4,40}\/\d{1,2})$/)?.[1]
  if (piece && r.method === 'GET') {
    const me = await whoIs(env.DB, cookieToken(r))
    if (!me || me.role === 'tap') return error(401, 'session')
    return await readEngine(env, piece) ?? error(404, 'introuvable')
  }
  if (pathname === '/api/push') {
    const token = cookieToken(r)
    const me = await whoIs(env.DB, token)
    if (!me || me.role === 'tap') return error(401, 'session')
    if (r.method === 'DELETE') {
      const endpoint = (await body(r))?.endpoint
      if (typeof endpoint === 'string') await dropDevice(env.DB, endpoint)
      return json({})
    }
    if (!env.PUSH_KEY) return error(503, 'notifications')
    if (r.method === 'GET') return json({ key: publicKey(env.PUSH_KEY) })
    if (r.method === 'POST') {
      const asked = await body(r)
      const device = readDevice(asked, env.PUSH_TEST_ORIGIN)
      if (!device) return error(400, 'appareil')
      const mutes = Array.isArray(asked?.mutes) ? Object.keys(RINGS).filter((k) => (asked.mutes as unknown[]).includes(k)) : []
      await keepDevice(env.DB, token!, device, mutes, now)
      // Sent when they are turned on: one sees at once that they do arrive.
      const sent = asked?.hello === true && await send(env, device, { title: 'Notifications activées', body: 'Ce que les autres notent s’affichera ici.', to: '' }, origin)
      return json({ sent })
    }
  }
  return error(404, 'introuvable')
}

export default {
  async fetch(r: Request, env: Env, ctx: Context): Promise<Response> {
    if (!new URL(r.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(r)
    try {
      return await api(r, env, ctx)
    } catch (e) {
      if (isInvalid(e)) return error(400, 'invalide')
      // Name only: a database error can quote the values it was given.
      console.error('api', e instanceof Error ? e.name : 'unknown')
      return error(500, 'erreur')
    }
  },
}
