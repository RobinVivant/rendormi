import type { Me } from '../shared/types.ts'
import type { Family } from './family.ts'
import { COOKIE, YEAR, body, cookieOf, error, json, setCookie } from './http.ts'
import { european, type Objects } from './europe.ts'
import { COACH, type Practice, type PracticeEnv } from './practice.ts'

export { Family } from './family.ts'
export { Practice } from './practice.ts'

interface Env extends PracticeEnv { ASSETS: { fetch(r: Request | string): Promise<Response> }; PRACTICES: Objects<Practice>; FAMILY: Objects<Family> }

/** Everyone gets the same page: its address says whose journal it opens. */
export default {
  async fetch(r: Request, env: Env): Promise<Response> {
    const { pathname, origin, search } = new URL(r.url)
    if (pathname === '/api/health') return json({ app: 'rendormi', version: VERSION, europe: !env.ANYWHERE, site: env.INSTALLER ?? null })
    const practice = () => european(env.PRACTICES, 'cabinet', env)
    if (pathname === '/api/check' && r.method === 'POST') return await practice().check((await body(r))?.code) ? json({ version: VERSION }) : error(401, 'code')
    const [, id, rest] = pathname.match(/^\/f\/([\w-]{16})(\/.*)?$/) ?? []
    if (!id) return pathname.startsWith('/api/') ? practice().fetch(r) : pathname.startsWith('/f/') ? error(404, 'introuvable') : env.ASSETS.fetch(r)
    if (!rest) return Response.redirect(`${origin}${pathname}/${search}`, 302)
    if (rest === '/') return env.ASSETS.fetch(`${origin}/`)
    if (rest === '/manifest.webmanifest') {
      const app = await env.ASSETS.fetch(`${origin}${rest}`)
      return new Response(JSON.stringify({ ...await app.json() as object, id: pathname.slice(0, -rest.length + 1), start_url: pathname.slice(0, -rest.length + 1) }), { headers: app.headers })
    }
    if (rest === '/api/enter' && r.method === 'POST') {
      const from = r.headers.get('origin')
      if (from && from !== origin) return error(403, 'origin')
      const owner = await practice().owner(cookieOf(r, COACH))
      const token = owner && await european(env.FAMILY, id, env).enter(owner.person, owner.device)
      return token ? json({ person: owner.person, role: 'coach' } satisfies Me, 200, { 'set-cookie': setCookie(r, COOKIE, token, YEAR, `/f/${id}/api`) }) : error(401, 'session')
    }
    return rest.startsWith('/api/') ? european(env.FAMILY, id, env).fetch(r) : error(404, 'introuvable')
  },
}
