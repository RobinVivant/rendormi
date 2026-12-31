import type { Release } from './release.ts'

/** Everything the installer does goes through here, so a test can stand for Cloudflare. */
export type Net = (url: string, init?: RequestInit) => Promise<Response>
export interface Account { id: string; token: string }

const API = 'https://api.cloudflare.com/client/v4'
/** A plain name: Cloudflare turns away programs that do not say who they are. */
const AGENT = 'rendormi-installer/0.1'
export const SCRIPT = 'rendormi'
/** The two kinds of objects, and since when. A later change adds a step, it never edits this one. */
const OBJECTS = [{ tag: 'v1', new_sqlite_classes: ['Family', 'Practice'] }]

/** Told to the consultant as it is. `code`: what Cloudflare calls it, for whoever helps her. */
export class Stopped extends Error { constructor(message: string, readonly code: string = '') { super(message) } }

const SAYS: Record<number, string> = {
  10034: 'Cloudflare attend que vous confirmiez votre adresse e-mail. Ouvrez leur message, cliquez sur le lien, puis recommencez ici.',
  1013: 'Cloudflare limite le nombre d’essais sans compte. Réessayez dans une heure, ou installez directement sur votre compte.',
  10000: 'Cloudflare n’a pas accepté l’autorisation. Recommencez depuis le début.',
  9109: 'Cloudflare n’a pas accepté l’autorisation. Recommencez depuis le début.',
}

export function cloudflare(net: Net, token?: string) {
  return async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const r = await net(API + path, { signal: AbortSignal.timeout(60_000), ...init, headers: { 'user-agent': AGENT, ...(token && { authorization: `Bearer ${token}` }), ...init.headers } })
      .catch(() => { throw new Stopped('Cloudflare ne répond pas. Vérifiez votre connexion, puis réessayez.', 'réseau') })
    const answer = await r.json().catch(() => null) as { success: boolean; result: T; errors?: { code: number }[] } | null
    if (answer?.success) return answer.result
    const code = answer?.errors?.[0]?.code ?? 0
    throw new Stopped(SAYS[code] ?? 'Cloudflare a refusé une étape. Réessayez, et si cela continue, envoyez-nous ce code.', `${r.status}-${code}-${path.replace(/^\/(accounts\/[^/]+\/)?/, '').replace(/[0-9a-f-]{32,}/g, '…')}`)
  }
}
export const sending = (body: unknown, method = 'POST'): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

export type Step = 'espace' | 'envoi' | 'app' | 'adresse' | 'verification'
export interface Installed { origin: string; updated: boolean }
export interface Wish {
  release: Release
  /** Her practice, as the parents will read it. Kept from before when it is an update. */
  practice?: string
  /** The one-time link's secret, and its fingerprint, which is all the app gets. */
  code: string
  claim: string
  /** Where this installer lives, if the app should look there for its next versions. */
  installer?: string
  onStep?: (s: Step) => void
  /** How long a first address, then a new version, may take, and how long it must then answer without a miss. */
  patience?: { first: number; next: number; every: number; steady: number }
}

interface Binding { type: string; name: string; text?: string; class_name?: string }
type Call = ReturnType<typeof cloudflare>

/** The files Cloudflare does not have yet, then the proof that they are all there. */
async function upload(net: Net, call: Call, at: string, { files }: Release): Promise<string> {
  const { jwt, buckets } = await call<{ jwt: string; buckets?: string[][] }>(`${at}/scripts/${SCRIPT}/assets-upload-session`, sending({ manifest: Object.fromEntries(files.map((f) => [f.path, { hash: f.hash, size: f.bytes.length }])) }))
  let proof = buckets?.length ? '' : jwt
  const send = cloudflare(net, jwt)
  await Promise.all((buckets ?? []).map(async (hashes) => {
    const form = new FormData()
    for (const h of hashes) {
      const f = files.find((x) => x.hash === h)!
      form.set(h, new File([f.bytes.toBase64()], h, { type: f.type }))
    }
    proof = (await send<{ jwt?: string } | null>(`${at}/assets/upload?base64=true`, { method: 'POST', body: form }))?.jwt ?? proof
  }))
  if (!proof) throw new Stopped('L’envoi de l’app n’est pas complet. Réessayez.', 'envoi')
  return proof
}

/** `le cabinet d’Été` becomes `le-cabinet-d-ete`: an address one can read. */
export const slug = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '')

async function address(call: Call, at: string, practice: string): Promise<string> {
  const known = await call<{ subdomain?: string }>(`${at}/subdomain`).catch((e: Stopped) => { if (e.code.startsWith('404')) return null; throw e })
  if (known?.subdomain) return known.subdomain
  for (let i = 0; i < 5; i++) {
    const name = [slug(practice) || 'cabinet', i && Math.floor(1000 + Math.random() * 9000)].filter(Boolean).join('-')
    const got = await call<{ subdomain: string }>(`${at}/subdomain`, sending({ subdomain: name }, 'PUT')).catch((e: Stopped) => { if (/^(400|409)/.test(e.code)) return null; throw e })
    if (got) return got.subdomain
  }
  throw new Stopped('Cloudflare n’a pas donné d’adresse. Réessayez dans un instant.', 'adresse')
}

/** Whether the app answers as this version, all of it: its server, its page, and what the page loads. */
async function whole(net: Net, origin: string, { version, files }: Release, code: string): Promise<boolean> {
  const get = (path: string, init?: RequestInit) => net(origin + path, { signal: AbortSignal.timeout(10_000), ...init })
  const page = new TextDecoder().decode(files.find((f) => f.path === '/index.html')!.bytes)
  const loaded = [...page.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]!).filter((path) => files.some((f) => f.path === path))
  const all = await Promise.all([
    get('/api/check', sending({ code })).then(async (r) => r.ok && ((await r.json()) as { version?: string }).version === version),
    get('/').then(async (r) => r.ok && await r.text() === page),
    ...loaded.map((path) => get(path).then(async (r) => { await r.arrayBuffer(); return r.ok })),
  ]).catch(() => [false])
  return all.every(Boolean)
}

/**
 * Puts the app on an account, or brings the one there to this version. Run twice, it ends the same.
 * The journals are never touched from here: they live in the app's objects, which an update keeps.
 */
export async function install(net: Net, account: Account, wish: Wish): Promise<Installed> {
  const { release, code, onStep = () => { /* nobody watches */ }, patience = { first: 300_000, next: 60_000, every: 1_000, steady: 10_000 } } = wish
  const call = cloudflare(net, account.token), at = `/accounts/${account.id}/workers`
  onStep('espace')
  const there = (await call<{ id: string; migration_tag?: string }[]>(`${at}/scripts`)).find((s) => s.id === SCRIPT)
  let practice = wish.practice, previous: string | undefined
  if (there) {
    const { bindings } = await call<{ bindings: Binding[] }>(`${at}/scripts/${SCRIPT}/settings`)
    // Someone's own program under the same name is not ours to replace.
    if (!bindings.some((b) => b.class_name === 'Practice')) throw new Stopped('Ce compte Cloudflare a déjà un autre programme nommé « rendormi ». Rien n’a été modifié.', 'occupé')
    practice ??= bindings.find((b) => b.name === 'PRACTICE')?.text
    previous = (await call<{ deployments: { versions: { version_id: string }[] }[] }>(`${at}/scripts/${SCRIPT}/deployments`)).deployments[0]?.versions[0]?.version_id
  }
  onStep('envoi')
  const jwt = await upload(net, call, at, release)
  onStep('app')
  const done = OBJECTS.findIndex((o) => o.tag === there?.migration_tag), steps = OBJECTS.slice(done + 1).map(({ tag: _, ...s }) => s)
  const text = (name: string, value?: string): Binding[] => value ? [{ type: 'plain_text', name, text: value }] : []
  const form = new FormData()
  form.set('metadata', new Blob([JSON.stringify({
    main_module: 'worker.js', compatibility_date: '2026-12-01',
    bindings: [{ type: 'assets', name: 'ASSETS' }, { type: 'durable_object_namespace', name: 'FAMILY', class_name: 'Family' }, { type: 'durable_object_namespace', name: 'PRACTICES', class_name: 'Practice' },
      ...text('CLAIM', wish.claim), ...text('PRACTICE', practice), ...text('INSTALLER', wish.installer)],
    ...(steps.length && { migrations: { ...(there?.migration_tag && { old_tag: there.migration_tag }), new_tag: OBJECTS.at(-1)!.tag, steps } }),
    assets: { jwt, config: { run_worker_first: ['/api/*', '/f/*'], _headers: release.headers } },
    // Family data: no request logs are kept.
    observability: { enabled: false },
  })], { type: 'application/json' }))
  form.set('worker.js', new File([release.server], 'worker.js', { type: 'application/javascript+module' }))
  await call(`${at}/scripts/${SCRIPT}`, { method: 'PUT', body: form })
  onStep('adresse')
  const origin = `https://${SCRIPT}.${await address(call, at, practice ?? '')}.workers.dev`
  await call(`${at}/scripts/${SCRIPT}/subdomain`, sending({ enabled: true, previews_enabled: false }))
  onStep('verification')
  const limit = Date.now() + (there ? patience.next : patience.first)
  let since = 0
  // A new address needs its certificate, about two minutes. After an update, Cloudflare's servers answer now as before, now as after,
  // for ten seconds or so: a page opened then would ask for files that are not there. One miss, and the count starts again.
  for (;;) {
    if (!await whole(net, origin, release, code)) since = 0
    else if (Date.now() - (since ||= Date.now()) >= patience.steady) return { origin, updated: Boolean(there) }
    if (!since && Date.now() > limit) break
    await new Promise((next) => setTimeout(next, patience.every))
  }
  if (!previous) throw new Stopped('L’app est installée, mais son adresse ne répond pas encore. Attendez quelques minutes, puis relancez l’installation : elle reprendra là où elle en est.', 'lent')
  await call(`${at}/scripts/${SCRIPT}/deployments`, sending({ strategy: 'percentage', versions: [{ version_id: previous, percentage: 100 }] }))
  throw new Stopped('La nouvelle version n’a pas démarré. Votre version d’avant est de nouveau en place, et rien n’est perdu.', 'retour')
}
