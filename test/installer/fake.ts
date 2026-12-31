import { createHash } from 'node:crypto'
import type { Net } from '../../src/installer/cloudflare.ts'
import { version } from '../../package.json'

interface Script { version: string; metadata: { bindings: { type: string; name: string; text?: string; class_name?: string }[]; migrations?: { old_tag?: string; new_tag: string; steps: object[] }; assets: { jwt: string; config: Record<string, unknown> }; observability: { enabled: boolean } }; tag?: string; code: string; live: boolean; pages: Record<string, { hash: string }> }
/** Stands for Cloudflare, as strict as the real one where a mistake would cost: nothing here is reached by network. */
export function fakeCloudflare() {
  const accounts = new Map<string, { token: string; subdomain?: string; scripts: Map<string, Script>; versions: Script[]; files: Set<string> }>()
  const calls: string[] = [], revoked: string[] = [], uploads = new Map<string, { account: string; want: Set<string>; manifest: Script['pages'] }>(), contents = new Map<string, Uint8Array<ArrayBuffer>>()
  const codes = new Map<string, { challenge: string; token: string }>()
  const state = { /** What a real server, which does not say it in its text, answers as its version. */ real: version, accounts, calls, revoked, codes, /** The next versions do not start. */ broken: false, /** The new address answers after this many tries. */ slow: 0, /** After an update, one answer in two is still the old one, this many times. */ mixed: 0, /** Answers these errors, once each. */ errors: [] as { on: string; status: number; code: number }[], /** Accounts the authorization covers. */ granted: ['mine'] }
  const ok = (result: unknown, status = 200) => Response.json({ success: true, result, errors: [] }, { status })
  const no = (status: number, code: number) => Response.json({ success: false, result: null, errors: [{ code }] }, { status })
  const open = (id: string, token: string) => { const a: { token: string; subdomain?: string; scripts: Map<string, Script>; versions: Script[]; files: Set<string> } = { token, scripts: new Map(), versions: [], files: new Set() }; accounts.set(id, a); return a }

  const net: Net = async (address, init = {}) => {
    const url = new URL(address), method = init.method ?? 'GET', headers = new Headers(init.headers), bearer = headers.get('authorization')?.slice(7)
    if (!headers.get('user-agent')?.startsWith('rendormi-installer') && !url.host.endsWith('workers.dev')) return no(403, 1010)
    calls.push(`${method} ${url.pathname.replace('/client/v4', '')}`)
    const planned = state.errors.findIndex((e) => `${method} ${url.pathname}`.includes(e.on))
    if (planned >= 0) { const [e] = state.errors.splice(planned, 1); return no(e!.status, e!.code) }

    if (url.host.endsWith('.workers.dev')) {
      if (state.slow-- > 0) throw new TypeError('certificate')
      const [name, subdomain] = url.host.split('.')
      const home = [...accounts.values()].find((a) => a.subdomain === subdomain), now = home?.scripts.get(name!)
      if (!now?.live) throw new TypeError('no such place')
      const app = state.mixed > 0 && state.mixed-- % 2 ? home!.versions.at(-2) ?? now : now
      if (method === 'GET') { const page = app.pages[url.pathname === '/' ? '/index.html' : url.pathname]; return page ? new Response(contents.get(page.hash)) : new Response(null, { status: 404 }) }
      if (app.version.includes('cassée')) return Response.json({}, { status: 500 })
      const { code } = JSON.parse(String(init.body)) as { code: string }
      const claim = app.metadata.bindings.find((b) => b.name === 'CLAIM')?.text
      return createHash('sha256').update(code).digest('hex') === claim ? Response.json({ version: app.version }) : Response.json({}, { status: 401 })
    }
    if (url.host === 'dash.cloudflare.com') {
      const f = new URLSearchParams(String(init.body))
      if (url.pathname === '/oauth2/revoke') { revoked.push(f.get('token')!); return new Response(null) }
      const known = codes.get(f.get('code')!)
      if (!known || createHash('sha256').update(f.get('code_verifier')!).digest('base64url') !== known.challenge) return Response.json({ error: 'invalid_grant' }, { status: 400 })
      codes.delete(f.get('code')!)
      return Response.json({ access_token: known.token, token_type: 'bearer' })
    }
    const path = url.pathname.replace('/client/v4', '')
    if (path === '/provisioning/previews/challenge') return ok({ challengeToken: 'défi', seed: Buffer.alloc(32, 7).toString('base64url'), k: 4, g: 3 })
    if (path === '/provisioning/previews') {
      const b = JSON.parse(String(init.body))
      if (b.acceptTermsOfService !== 'yes' || Buffer.from(b.solution.checkpoints, 'base64').length !== 5 * 32) return no(400, 1)
      open('lent', 'jeton-prete').subdomain = 'pret-du-jour'
      const at = new Date(Date.now() + 3600_000).toISOString()
      return ok({ account: { id: 'lent', apiToken: 'jeton-prete', expiresAt: at }, claim: { url: 'https://dash.cloudflare.com/claim-preview?claimToken=x', expiresAt: at } })
    }
    if (path === '/accounts') return ok(state.granted.map((id) => ({ id })))
    const [, , id, , ...rest] = path.split('/'), at = rest.join('/')
    const a = accounts.get(id!)
    if (at === 'assets/upload') {
      const up = uploads.get(bearer!)
      if (!up || !a) return no(401, 10000)
      for (const [hash, file] of init.body as FormData) {
        const bytes = Buffer.from(await (file as File).text(), 'base64')
        if (!up.want.delete(hash) || !bytes.length || !(file as File).type) return no(400, 10304)
        a.files.add(hash); contents.set(hash, new Uint8Array(bytes))
      }
      return up.want.size ? ok({}, 202) : ok({ jwt: `complet-${bearer}` }, 201)
    }
    if (!a || a.token !== bearer) return no(403, 10000)
    if (at === 'scripts') return ok([...a.scripts].map(([name, s]) => ({ id: name, migration_tag: s.tag })))
    if (at === 'subdomain') {
      if (method === 'GET') return a.subdomain ? ok({ subdomain: a.subdomain }) : no(404, 10007)
      const { subdomain } = JSON.parse(String(init.body))
      if ([...accounts.values()].some((x) => x.subdomain === subdomain) || !/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(subdomain)) return no(409, 10032)
      a.subdomain = subdomain
      return ok({ subdomain })
    }
    const [, name, what] = rest, script = a.scripts.get(name!)
    if (what === 'assets-upload-session') {
      const { manifest } = JSON.parse(String(init.body)) as { manifest: Record<string, { hash: string; size: number }> }
      if (Object.entries(manifest).some(([p, f]) => !p.startsWith('/') || !/^[0-9a-f]{32}$/.test(f.hash))) return no(400, 10304)
      const want = [...new Set(Object.values(manifest).map((f) => f.hash))].filter((h) => !a.files.has(h)), jwt = `envoi-${uploads.size}`
      uploads.set(jwt, { account: id!, want: new Set(want), manifest })
      return ok({ jwt: want.length ? jwt : `complet-${jwt}`, buckets: want.length ? [want.slice(0, 3), want.slice(3)].filter((b) => b.length) : [] })
    }
    if (what === 'settings') return script ? ok({ bindings: script.metadata.bindings }) : no(404, 10007)
    if (what === 'subdomain') { script!.live = JSON.parse(String(init.body)).enabled; return ok({}) }
    if (what === 'deployments') {
      if (method === 'GET') return ok({ deployments: [{ versions: [{ version_id: String(a.versions.indexOf(script!)) }] }] })
      a.scripts.set(name!, a.versions[Number(JSON.parse(String(init.body)).versions[0].version_id)]!)
      return ok({})
    }
    if (!what && method === 'PUT') {
      const form = init.body as FormData, metadata = JSON.parse(await (form.get('metadata') as File).text()) as Script['metadata'], code = await (form.get('worker.js') as File).text()
      if (!metadata.assets.jwt.startsWith('complet-')) return no(400, 10304)
      // The real one refuses to create twice what is there, and to be told of another past.
      if (metadata.migrations ? metadata.migrations.old_tag !== script?.tag : !script?.tag) return no(400, 10079)
      const s: Script = { metadata, code, tag: metadata.migrations?.new_tag ?? script?.tag, version: `${code.match(/VERSION=(\S+)/)?.[1] ?? state.real}${state.broken ? '-cassée' : ''}`, live: script?.live ?? false, pages: uploads.get(metadata.assets.jwt.slice('complet-'.length))!.manifest }
      a.versions.push(s)
      a.scripts.set(name!, s)
      return ok({ migration_tag: s.tag })
    }
    return no(404, 7000)
  }
  return { ...state, state, net, open }
}
