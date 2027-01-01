import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { european } from '../worker/europe.ts'
import { EMAIL, readTold } from '../shared/letter.ts'
import { cookieOf, setCookie } from '../worker/http.ts'
import { REFUSED } from './book.ts'
import { clientOf, type Env } from './env.ts'
import { bodyOf, visitor } from './visitor.ts'

export { Install } from './install.ts'
/** Under its first name: Cloudflare finds what it keeps by it. */
export { Book as Sales } from './book.ts'

const HEADERS = { 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'strict-transport-security': 'max-age=31536000', 'cache-control': 'no-store' }
const json = (x: unknown, status = 200, more: Record<string, string> = {}) => new Response(JSON.stringify(x), { status, headers: { ...HEADERS, 'content-type': 'application/json; charset=utf-8', ...more } })
const to = (location: string, more: Record<string, string> = {}) => new Response(null, { status: 303, headers: { ...HEADERS, location, ...more } })
const JOB = /^[\w-]{32}$/
/** Our own way in, to the page that lists the practices. */
const DESK = 'rendormi_admin', MONTH = 30 * 24 * 3600
/** The number of an installation shows in the address of the page. What follows it is the secret that number is the print of, kept by the browser that began, out of sight. */
const jobOf = (secret: string) => createHash('sha256').update(secret).digest('base64url').slice(0, 32)
const begun = (origin: string, secret: string) => `voyage_${jobOf(secret)}=${secret}; Path=/; Max-Age=${3 * 3600}; HttpOnly; SameSite=Lax${origin.startsWith('https:') ? '; Secure' : ''}`
const hers = (r: Request, job: string) => jobOf(cookieOf(r, `voyage_${job}`) ?? '') === job
const same = (a: string, b: string) => { const h = (x: string) => createHash('sha256').update(x).digest(); return timingSafeEqual(h(a), h(b)) }

/** The page itself is a plain file. Behind it: installing, updating, and hearing from those who use the app. No journal ever comes here. */
export default {
  async fetch(r: Request, env: Env): Promise<Response> {
    const { pathname, origin, searchParams } = new URL(r.url), route = `${r.method} ${pathname}`
    const install = (job: string) => european(env.INSTALLS, job, env), book = () => european(env.SALES, 'caisse', env)
    const from = r.headers.get('origin')
    if (r.method !== 'GET' && from && from !== origin) return json({ message: 'Refusé' }, 403)

    // On this computer, the tests press far more than anyone would.
    const counted = !env.ANYWHERE || Boolean(env.COUNTED), who = visitor(r.headers.get('cf-connecting-ip') ?? '')
    // Each of these wakes one of our databases, and the free account has so many of them a day. An installation being followed asks sixty times a minute.
    if (counted && (/^\/(suivi\/|retour$|registre$|admin\/|message$)/.test(pathname)) && !(await env.READS.limit({ key: who })).success) return json({ message: 'trop' }, 429)

    // From the server of an app, not from a browser: they all come from Cloudflare's own addresses, so each is also counted by its key.
    if (route === 'POST /message') {
      const key = r.headers.get('authorization')?.match(/^Bearer ([\w-]{32})$/)?.[1]
      if (!key) return json({ message: 'introuvable' }, 404)
      if (counted && !(await env.LIMIT.limit({ key: `message ${key}` })).success) return json({ message: 'trop' }, 429)
      const told = readTold(await bodyOf(r))
      if (!told) return json({ message: 'demande incomplète' }, 400)
      const is = await book().letter(key, told)
      return is === 'kept' ? json({}) : json({ message: is === 'many' ? 'trop' : 'introuvable' }, is === 'many' ? 429 : 404)
    }

    // Nobody presses ten times in a minute.
    if (r.method === 'POST' && pathname !== '/registre' && counted && !(await env.LIMIT.limit({ key: who })).success) return json({ message: 'Trop d’essais d’un coup. Réessayez dans une minute.' }, 429)

    if (route === 'GET /version') return new Response(VERSION, { headers: HEADERS })
    if (route === 'GET /possible') return json({ account: clientOf(env) !== null, open: env.OPEN === 'oui', trial: Boolean(env.TRIAL), contact: env.CONTACT ?? null })

    if (route === 'POST /commence') {
      const asked = await bodyOf(r)
      const practice = typeof asked?.practice === 'string' ? asked.practice.trim().slice(0, 40) || undefined : undefined
      const secret = randomBytes(24).toString('base64url'), job = jobOf(secret), start = async (trial: boolean) => { const no = await book().start(counted ? who : null, trial); return no && json({ message: REFUSED[no] }, 429) }
      if (asked?.how === 'essai') {
        if (!env.TRIAL) return json({ message: 'L’essai n’est pas ouvert ici.' }, 503)
        if (!practice) return json({ message: 'Écrivez votre nom, comme les parents le liront.' }, 400)
        if (asked.agreed !== true) return json({ message: 'Cochez d’abord la case des conditions de Cloudflare.' }, 400)
        const no = await start(true)
        if (no) return no
        await install(job).trial(origin, practice)
        return json({ job }, 200, { 'set-cookie': begun(origin, secret) })
      }
      const email = typeof asked?.email === 'string' ? asked.email.trim() : ''
      if (email ? !EMAIL.test(email) : asked?.update !== true) return json({ message: 'Écrivez votre adresse e-mail, elle n’a pas l’air complète.' }, 400)
      if (!practice && asked?.update !== true) return json({ message: 'Écrivez votre nom, comme les parents le liront.' }, 400)
      if (!clientOf(env) || (env.OPEN !== 'oui' && asked?.update !== true)) return json({ message: 'L’installation sur votre compte n’est pas encore ouverte.' }, 503)
      const no = await start(false)
      if (no) return no
      return json({ go: await install(job).leave(origin, job, practice, email || undefined) }, 200, { 'set-cookie': begun(origin, secret) })
    }
    if (route === 'GET /retour') {
      const state = searchParams.get('state') ?? '', granted = searchParams.get('code')
      // The way back only works in the browser that left.
      const fine = JOB.test(state) && hers(r, state) && granted && await install(state).back(granted)
      return to(fine ? `/#${state}` : '/?refus=1')
    }
    const job = pathname.match(/^\/suivi\/([\w-]{32})$/)?.[1]
    if (job && r.method === 'GET') return json((hers(r, job) ? await install(job).follow() : null) ?? { stopped: { message: 'Cette installation est trop ancienne. Recommencez.', code: '' } })
    if (route === 'POST /garde') {
      const asked = await bodyOf(r)
      if (typeof asked?.job !== 'string' || !JOB.test(asked.job) || !hers(r, asked.job)) return json({ message: 'Cet essai est terminé. Recommencez.' }, 400)
      const got = await install(asked.job).claim()
      return json(got, 'keep' in got ? 200 : 400)
    }

    if (route === 'POST /admin/entree') {
      const token = await book().enter(origin, await bodyOf(r) ?? {})
      return token ? json({}, 200, { 'set-cookie': setCookie(r, DESK, token, MONTH, '/') }) : json({ message: 'Cette clé n’ouvre pas cette page.' }, 401)
    }
    if (route === 'POST /admin/sortie') {
      await book().leave(cookieOf(r, DESK) ?? '')
      return json({}, 200, { 'set-cookie': setCookie(r, DESK, '', 0, '/') })
    }
    if (pathname === '/registre') {
      const key = r.headers.get('authorization')?.replace(/^Bearer /, '') ?? '', ours = Boolean(env.BOOK) && same(key, env.BOOK!)
      if (!ours && !await book().inside(cookieOf(r, DESK))) return json({ message: 'introuvable' }, 404)
      if (r.method === 'GET') return json(await book().desk())
      const asked = await bodyOf(r)
      // Only from our own computer: whoever holds the desk for a moment cannot make a way in for later.
      if (asked?.door === true) return ours ? json({ code: await book().door() }) : json({ message: 'introuvable' }, 404)
      if (typeof asked?.letter === 'string') return (asked.to === 'done' || asked.to === 'open' || asked.to === 'erase') && await book().sort(asked.letter, asked.to) ? json({}) : json({ message: 'aucun message à ce numéro' }, 404)
      if (typeof asked?.practice === 'string' && (asked.to === 'block' || asked.to === 'free' || asked.to === 'forget')) {
        const done = asked.to === 'forget' ? await book().forget(asked.practice) : await book().block(asked.practice, asked.to === 'block')
        return done ? json({}) : json({ message: 'aucune fiche à ce numéro' }, 404)
      }
      return json({ message: 'demande incomplète' }, 400)
    }
    return pathname.startsWith('/paquet') || r.method !== 'GET' ? json({ message: 'introuvable' }, 404) : env.ASSETS.fetch(r)
  },
}
