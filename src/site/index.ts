import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { european } from '../worker/europe.ts'
import { body, cookieOf, setCookie } from '../worker/http.ts'
import { clientOf, saleOf, type Env } from './env.ts'
import { readLicence } from './licence.ts'
import { REFUSED } from './sales.ts'
import { EMAIL, readTold } from '../shared/letter.ts'
import { Unsure } from './paypal.ts'

export { Install } from './install.ts'
export { Sales } from './sales.ts'

const HEADERS = { 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' }
const json = (x: unknown, status = 200, more: Record<string, string> = {}) => new Response(JSON.stringify(x), { status, headers: { ...HEADERS, 'content-type': 'application/json; charset=utf-8', ...more } })
const to = (location: string, more: Record<string, string> = {}) => new Response(null, { status: 303, headers: { ...HEADERS, location, ...more } })
const JOB = /^[\w-]{32}$/
/** Our own way in, to the page that lists the practices and the sales. */
const DESK = 'rendormi_admin', MONTH = 30 * 24 * 3600
const newJob = () => randomBytes(24).toString('base64url')
/** Kept while she is away on another site, and only sent back where it is awaited. */
const away = (origin: string, name: string, value: string, path: string, seconds: number) => `${name}=${value}; Path=${path}; Max-Age=${seconds}; HttpOnly; SameSite=Lax${origin.startsWith('https:') ? '; Secure' : ''}`
const same = (a: string, b: string) => { const h = (x: string) => createHash('sha256').update(x).digest(); return timingSafeEqual(h(a), h(b)) }

/** Counted by Cloudflare for a minute, never kept by us. One home has many IPv6 addresses, all beginning alike. */
const visitor = (r: Request) => { const ip = r.headers.get('cf-connecting-ip') ?? ''; return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip }

/** The page itself is a plain file. Behind it: buying, installing, updating, and hearing from those who use the app. No journal ever comes here. */
export default {
  async fetch(r: Request, env: Env): Promise<Response> {
    const { pathname, origin, searchParams } = new URL(r.url), route = `${r.method} ${pathname}`
    const install = (job: string) => european(env.INSTALLS, job, env), sales = () => european(env.SALES, 'caisse', env)
    const from = r.headers.get('origin')
    if (r.method !== 'GET' && from && from !== origin) return json({ message: 'Refusé' }, 403)

    // From the server of an app, not from a browser: they all come from Cloudflare's own addresses, so each is counted by its key.
    if (route === 'POST /message') {
      const key = r.headers.get('authorization')?.match(/^Bearer ([\w-]{32})$/)?.[1], told = key && readTold(await body(r))
      if (!key) return json({ message: 'introuvable' }, 404)
      if (!told) return json({ message: 'demande incomplète' }, 400)
      if (!env.ANYWHERE && !(await env.LIMIT.limit({ key: `message ${key}` })).success) return json({ message: 'trop' }, 429)
      const is = await sales().letter(key, told)
      return is === 'kept' ? json({}) : json({ message: is === 'many' ? 'trop' : 'introuvable' }, is === 'many' ? 429 : 404)
    }

    // Each of these costs something: an order at PayPal, an installation. Nobody presses ten times in a minute.
    if (r.method === 'POST' && pathname !== '/registre' && !env.ANYWHERE && !(await env.LIMIT.limit({ key: visitor(r) })).success) return json({ message: 'Trop d’essais d’un coup. Réessayez dans une minute.' }, 429)

    if (route === 'GET /version') return new Response(VERSION, { headers: HEADERS })
    if (route === 'GET /possible') return json({ account: clientOf(env) !== null, sale: saleOf(env), trial: Boolean(env.TRIAL), price: Number(env.PRICE), seller: env.SELLER ?? null, contact: env.CONTACT ?? null })

    if (route === 'POST /licence') {
      const licence = readLicence((await body(r))?.licence)
      return json(licence && await sales().home(licence) || {})
    }
    if (route === 'POST /commence') {
      const asked = await body(r)
      const practice = typeof asked?.practice === 'string' ? asked.practice.trim().slice(0, 40) || undefined : undefined
      const job = newJob()
      if (asked?.how === 'essai') {
        if (!env.TRIAL) return json({ message: 'L’essai n’est pas ouvert ici.' }, 503)
        if (!practice) return json({ message: 'Écrivez votre nom, comme les parents le liront.' }, 400)
        if (asked.agreed !== true) return json({ message: 'Cochez d’abord la case des conditions de Cloudflare.' }, 400)
        await install(job).trial(origin, practice)
        return json({ job })
      }
      const typed = asked?.licence, licence = readLicence(typed)
      if (typed && !licence) return json({ message: REFUSED.unknown }, 400)
      const no = licence && await sales().good(licence)
      if (no) return json({ message: REFUSED[no] }, 400)
      // An update needs no licence here: the account it is on says enough, once she has authorized.
      if (!licence && asked?.update !== true) return json({ message: REFUSED.none }, 400)
      const email = typeof asked?.email === 'string' ? asked.email.trim() : ''
      if (email ? !EMAIL.test(email) : asked?.update !== true) return json({ message: 'Écrivez votre adresse e-mail, elle n’a pas l’air complète.' }, 400)
      const go = await install(job).leave(origin, job, practice, licence ?? undefined, email || undefined)
      return go ? json({ go }, 200, { 'set-cookie': away(origin, 'voyage', job, '/retour', 3600) }) : json({ message: 'L’installation sur votre compte n’est pas encore ouverte.' }, 503)
    }
    if (route === 'GET /retour') {
      const state = searchParams.get('state') ?? '', granted = searchParams.get('code')
      // The way back only works in the browser that left.
      const fine = JOB.test(state) && cookieOf(r, 'voyage') === state && granted && await install(state).back(granted)
      return to(fine ? `/#${state}` : '/?refus=1', { 'set-cookie': away(origin, 'voyage', '', '/retour', 0) })
    }
    const job = pathname.match(/^\/suivi\/([\w-]{32})$/)?.[1]
    if (job && r.method === 'GET') return json(await install(job).follow() ?? { stopped: { message: 'Cette installation est trop ancienne. Recommencez.', code: '' } })
    if (route === 'POST /garde') {
      const asked = await body(r)
      if (typeof asked?.job !== 'string' || !JOB.test(asked.job)) return json({ message: 'Cet essai est terminé. Recommencez.' }, 400)
      const got = await install(asked.job).claim(readLicence(asked.licence))
      return json(got, 'keep' in got ? 200 : 400)
    }

    if (route === 'POST /achat') {
      if (saleOf(env) === 'fermée') return json({ message: 'Les ventes ne sont pas encore ouvertes.' }, 503)
      const sale = await sales().buy(origin).catch((e: unknown) => { console.error('buy', e instanceof Unsure || e instanceof Error ? e.message.slice(0, 60) : 'unknown'); return null })
      return sale ? json({ go: sale.go }, 200, { 'set-cookie': away(origin, 'achat', sale.licence, '/achat', 24 * 3600) }) : json({ message: 'PayPal ne répond pas. Rien n’a été payé, réessayez dans un instant.' }, 503)
    }
    if (route === 'GET /achat/retour') {
      const licence = readLicence(cookieOf(r, 'achat')), order = searchParams.get('token') ?? ''
      const is = licence && /^[A-Z0-9]{10,40}$/.test(order) ? await sales().back(order, licence) : 'unknown'
      if (typeof is === 'object') return to(is.again)
      // After the « # », so it never travels to a server, ours included.
      if (is === 'paid') return to(`/#licence=${licence}`, { 'set-cookie': away(origin, 'achat', '', '/achat', 0) })
      return to(is === 'waiting' ? `/?paiement=attente#licence=${licence}` : `/?paiement=${{ 'not-yet': 'annule', refused: 'refuse', unsure: `inconnu&achat=${order}`, unknown: 'perdu' }[is]}`)
    }
    if (route === 'GET /achat/annule') return to('/?paiement=annule')

    if (route === 'POST /admin/entree') {
      const token = await sales().enter(origin, await body(r) ?? {})
      return token ? json({}, 200, { 'set-cookie': setCookie(r, DESK, token, MONTH, '/') }) : json({ message: 'Cette clé n’ouvre pas cette page.' }, 401)
    }
    if (route === 'POST /admin/sortie') {
      await sales().leave(cookieOf(r, DESK) ?? '')
      return json({}, 200, { 'set-cookie': setCookie(r, DESK, '', 0, '/') })
    }
    if (pathname === '/registre') {
      const key = r.headers.get('authorization')?.replace(/^Bearer /, '') ?? '', ours = Boolean(env.BOOK) && same(key, env.BOOK!)
      if (!ours && !await sales().inside(cookieOf(r, DESK))) return json({ message: 'introuvable' }, 404)
      if (r.method === 'GET') return json(await sales().desk())
      const asked = await body(r)
      // Only from our own computer: whoever holds the desk for a moment cannot make a way in for later.
      if (asked?.door === true) return ours ? json({ code: await sales().door() }) : json({ message: 'introuvable' }, 404)
      if (asked?.check === true) { await sales().checked(); return json(await sales().desk()) }
      if (typeof asked?.letter === 'string') return (asked.to === 'done' || asked.to === 'open' || asked.to === 'erase') && await sales().sort(asked.letter, asked.to) ? json({}) : json({ message: 'aucun message à ce numéro' }, 404)
      if (typeof asked?.number === 'string' && asked.forget === true) return await sales().forget(asked.number) ? json({}) : json({ message: 'aucune fiche à ce numéro' }, 404)
      if (typeof asked?.note === 'string') return json({ licence: await sales().offer(asked.note) })
      if (typeof asked?.number === 'string' && asked.end === true) return await sales().end(asked.number) ? json({}) : json({ message: 'aucune licence à ce numéro' }, 404)
      if (typeof asked?.number === 'string') { const licence = await sales().replace(asked.number, asked.free === true); return licence ? json({ licence }) : json({ message: 'aucune licence à ce numéro' }, 404) }
      return json({ message: 'demande incomplète' }, 400)
    }
    return pathname.startsWith('/paquet') || r.method !== 'GET' ? json({ message: 'introuvable' }, 404) : env.ASSETS.fetch(r)
  },
}
