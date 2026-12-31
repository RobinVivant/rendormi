/**
 * The whole path on a real Cloudflare account, lent for an hour and then deleted by them. Invented data only.
 *   bun scripts/essai-reel.ts            install, use, update, then survive a broken update
 *   bun scripts/essai-reel.ts --garde    the same, and tells where to look at it
 * Running it means accepting Cloudflare's terms. They allow few of these an hour: an account still alive is used again.
 */
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { install, Stopped, type Account, type Net } from '../src/installer/cloudflare.ts'
import { readRelease, type Release } from '../src/installer/release.ts'
import { borrow, type Lent } from '../src/installer/temporary.ts'

const net: Net = (url, init) => fetch(url, init)
const from = Date.now(), say = (...x: unknown[]) => console.log(`${((Date.now() - from) / 1000).toFixed(0).padStart(4)} s `, ...x)
const kept = join(tmpdir(), 'rendormi-compte-prete.json')
let lent: Lent | undefined = existsSync(kept) ? await Bun.file(kept).json() as Lent : undefined
if (!lent || lent.until < Date.now() + 15 * 60_000) {
  lent = await borrow(net, true)
  await Bun.write(kept, JSON.stringify(lent)); chmodSync(kept, 0o600)
  say('compte prêté pour une heure')
} else say('compte prêté, encore là')
const account: Account = lent

const make = async (version: string, more: Record<string, string> = {}): Promise<Release> => {
  const r = Bun.spawnSync(['bun', 'scripts/build.ts'], { env: { ...process.env, VERSION: version, ...more } })
  if (r.exitCode) throw new Error(r.stderr.toString())
  return readRelease('build')
}
const put = async (release: Release, practice?: string) => {
  const code = randomBytes(32).toString('base64url')
  const done = await install(net, account, { release, practice, code, claim: createHash('sha256').update(code).digest('hex'), onStep: (s) => say(' ', s) })
  return { ...done, code }
}
let failed = 0
const check = (what: string, ok: boolean) => { say(ok ? 'oui' : 'NON', what); if (!ok) failed++ }

const one = await make('0.1.0')
const first = await put(one, 'Le cabinet d’essai')
say(first.updated ? 'mise à jour d’une app déjà là' : 'installée', first.origin)
const ask = (path: string, method: string, cookie: string, body?: object) => fetch(first.origin + path, { method, headers: { cookie, 'user-agent': 'rendormi-installer/0.1' }, body: body && JSON.stringify(body) })
const enter = async (code: string) => { const r = await ask('/api/claim', 'POST', '', { code }); return r.ok ? r.headers.get('set-cookie')!.split(';')[0]! : null }
const coach = (await enter(first.code))!
check('le lien d’ouverture marche, une seule fois', coach !== null && await enter(first.code) === null)
const page = await ask('/', 'GET', '')
check('la page arrive avec ses règles de sécurité', page.ok && (page.headers.get('content-security-policy') ?? '').includes("default-src 'none'"))
const made = await (await ask('/api/families', 'POST', coach, { child: 'Lou', parents: ['Papa', 'Maman'] })).json() as { id: string; links: { url: string }[] }
const opened = await ask(`/f/${made.id}/api/session`, 'POST', '', { token: made.links[0]!.url.split('#k=')[1] })
const papa = opened.headers.get('set-cookie')!.split(';')[0]!
const words = `Écrit avant la mise à jour ${Date.now()}`
await ask(`/f/${made.id}/api/ops`, 'POST', papa, { ops: [{ id: crypto.randomUUID(), at: Date.now(), type: 'entry.put', entry: { id: crypto.randomUUID(), kind: 'note', start: Date.now(), end: null, data: { text: words, tags: [] } } }] })
const read = async () => { const r = await ask(`/f/${made.id}/api/state`, 'GET', papa); return r.ok ? await r.text() : `${r.status}` }
check('un parent note, et relit', (await read()).includes(words))
const example = await ask('/api/families', 'POST', coach, { example: true })
check('la famille d’exemple se remplit', example.ok)

// The next version brings a table more.
const steps = join(tmpdir(), `rendormi-etapes-${Date.now()}`)
Bun.spawnSync(['cp', '-R', 'migrations', steps]); await Bun.write(`${steps}/0009_essai.sql`, 'CREATE TABLE essai (n INTEGER); INSERT INTO essai VALUES (1);')
const second = await put(await make('0.1.1', { MIGRATIONS: steps }))
check('mise à jour en place, à la même adresse', second.updated && second.origin === first.origin)
check('le journal est toujours là, et le parent toujours connecté', (await read()).includes(words))
check('la conseillère est toujours connectée', (await ask('/api/practice', 'GET', coach)).ok)
check('la mise à jour donne un nouveau lien d’ouverture', await enter(second.code) !== null)

// One that cannot open the journals must not stay.
await Bun.write(`${steps}/0010_casse.sql`, 'CREATE TABLE essai (n INTEGER);')
const broken = await put(await make('0.1.2', { MIGRATIONS: steps })).then(() => 'installée', (e: Stopped) => e.code)
check('une version cassée est retirée', broken === 'retour')
// Its return takes some seconds to reach all their servers, as an update does.
for (let i = 0; i < 20 && !(await read()).includes(words); i++) await Bun.sleep(1000)
check('la version d’avant répond, avec le journal', (await read()).includes(words) && (await (await ask('/api/health', 'GET', '')).json() as { version: string }).version === '0.1.1')
if (process.argv.includes('--garde')) say('à regarder pendant une heure :', `${first.origin}/f/${made.id}/`)
await make('0.1.0')
say(failed ? `${failed} point(s) en échec` : 'tout est bon')
process.exit(failed ? 1 : 0)
