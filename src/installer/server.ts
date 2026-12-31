import { createHash, randomBytes } from 'node:crypto'
import { Stopped, install, type Account, type Net, type Step, type Wish } from './cloudflare.ts'
import { arrive, depart, type Client, type Trip } from './oauth.ts'
import type { Release } from './release.ts'
import { borrow } from './temporary.ts'

/** What the page shows. The link and `keep` are only ever told to the browser that asked: its number cannot be guessed. */
interface Job { at: number; step: Step; stopped?: { message: string; code: string }; link?: string; keep?: string; until?: number; updated?: boolean }
interface Options {
  release: Release
  net: Net
  /** Where this page lives, as the browser sees it. */
  origin: string
  /** Without it, only the trial can be offered. */
  client?: Client
  patience?: Wish['patience']
}

const HOUR = 3600_000
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex', 'cache-control': 'no-store',
}
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: HEADERS })
const PAGE = `${import.meta.dir}/page`
const FILES: Record<string, string> = { '/': 'index.html', '/style.css': 'style.css', '/page.js': 'page.js' }

/**
 * The install page and what works behind it. It keeps nothing: jobs and authorizations live in memory,
 * for an hour at most, and it never sees a family. If it disappears, the apps it installed go on.
 */
export function installer({ release, net, origin, client, patience }: Options): (r: Request) => Promise<Response> {
  const jobs = new Map<string, Job>(), trips = new Map<string, { at: number; trip: Trip; practice?: string }>()
  const back = `${origin}/retour`
  const tidy = () => { for (const m of [jobs, trips]) for (const [k, v] of m) if (v.at < Date.now() - HOUR) m.delete(k) }

  function begin(practice: string | undefined, on: () => Promise<Account & { keep?: string; until?: number; leave?(): Promise<void> }>): string {
    const id = randomBytes(24).toString('base64url'), job: Job = { at: Date.now(), step: 'espace' }
    jobs.set(id, job)
    void (async () => {
      let account: Awaited<ReturnType<typeof on>> | undefined
      try {
        account = await on()
        const code = randomBytes(32).toString('base64url')
        const done = await install(net, account, {
          release, practice, code, claim: createHash('sha256').update(code).digest('hex'), patience,
          // An app looks for its next versions here, once this page has a real address.
          installer: origin.startsWith('https://') ? origin : undefined, onStep: (s) => { job.step = s },
        })
        Object.assign(job, { link: `${done.origin}/#c=${code}`, updated: done.updated, keep: account.keep, until: account.until })
      } catch (e) {
        // The reason only: an error can quote an authorization.
        if (!(e instanceof Stopped)) console.error('installer', e instanceof Error ? e.name : 'unknown')
        job.stopped = e instanceof Stopped ? { message: e.message, code: e.code } : { message: 'Une erreur imprévue a tout arrêté. Réessayez.', code: 'imprévu' }
      } finally { await account?.leave?.() }
    })()
    return id
  }

  return async (r) => {
    const url = new URL(r.url), route = `${r.method} ${url.pathname}`
    tidy()
    if (r.method === 'GET' && FILES[url.pathname]) return new Response(Bun.file(`${PAGE}/${FILES[url.pathname]}`), { headers: HEADERS })
    if (route === 'GET /icon-192.png') { const icon = release.files.find((f) => f.path === '/icon-192.png')!; return new Response(icon.bytes, { headers: { ...HEADERS, 'content-type': icon.type } }) }
    if (route === 'GET /version') return new Response(release.version, { headers: HEADERS })
    if (route === 'GET /possible') return json({ account: Boolean(client) })
    if (route === 'POST /commence') {
      const from = r.headers.get('origin')
      if (from && from !== origin) return json({ message: 'Refusé' }, 403)
      const asked = await r.json().catch(() => null) as { how?: unknown; practice?: unknown; agreed?: unknown } | null
      const practice = typeof asked?.practice === 'string' ? asked.practice.trim().slice(0, 40) || undefined : undefined
      if (asked?.how === 'essai') {
        if (!practice) return json({ message: 'Écrivez votre nom, comme les parents le liront.' }, 400)
        if (asked.agreed !== true) return json({ message: 'Cochez d’abord la case des conditions de Cloudflare.' }, 400)
        return json({ job: begin(practice, () => borrow(net, true)) })
      }
      if (!client) return json({ message: 'L’installation sur votre compte n’est pas encore ouverte.' }, 503)
      const { url: go, trip } = depart(client, back)
      trips.set(trip.state, { at: Date.now(), trip, practice })
      // The way back only works in the browser that left.
      return Response.json({ go }, { headers: { ...HEADERS, 'set-cookie': `voyage=${trip.state}; Path=/retour; Max-Age=900; HttpOnly; SameSite=Lax${origin.startsWith('https:') ? '; Secure' : ''}` } })
    }
    if (route === 'GET /retour') {
      const state = url.searchParams.get('state') ?? '', code = url.searchParams.get('code')
      const left = trips.get(state)
      trips.delete(state)
      const same = r.headers.get('cookie')?.split(/;\s*/).includes(`voyage=${state}`)
      if (!client || !left || !same || !code) return new Response(null, { status: 303, headers: { ...HEADERS, location: '/?refus=1' } })
      const job = begin(left.practice, () => arrive(net, client, back, left.trip, code))
      return new Response(null, { status: 303, headers: { ...HEADERS, location: `/#${job}` } })
    }
    const job = url.pathname.match(/^\/suivi\/([\w-]{32})$/)?.[1]
    if (job && r.method === 'GET') { const j = jobs.get(job); return j ? json({ ...j, at: undefined }) : json({ stopped: { message: 'Cette installation est trop ancienne. Recommencez.', code: '' } }, 404) }
    return json({ message: 'introuvable' }, 404)
  }
}
