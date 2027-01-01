/**
 * Was an installed app really made from this code? Compares every file it serves with the ones built here.
 *   bun run compare https://rendormi.mon-cabinet.workers.dev
 * Take the code of its version first: `git checkout v0.6.1`, then `bun install`.
 * The server's program cannot be seen from outside. Whoever owns the account adds CLOUDFLARE_ACCOUNT_ID and a CLOUDFLARE_API_TOKEN that may read Workers, and it is compared too.
 */
import { createHash } from 'node:crypto'
import { readRelease } from '../src/installer/release.ts'

const asked = process.argv[2]
if (!asked?.startsWith('https://')) { console.error('Donnez l’adresse de l’app : bun run compare https://…'); process.exit(1) }
const { origin } = new URL(asked), ours = await readRelease('build'), print = (x: Uint8Array) => createHash('sha256').update(x).digest('hex')
const health = await fetch(`${origin}/api/health`).then((r) => r.json()).catch(() => null) as { app?: string; version?: string } | null
if (health?.app !== 'rendormi') { console.error(`${origin} n’est pas une app Rendormi.`); process.exit(1) }
if (health.version !== ours.version) { console.error(`L’app est en ${health.version} et ce code en ${ours.version}. Prenez le même : git checkout v${health.version}`); process.exit(1) }

const other = (await Promise.all(ours.files.map(async ({ path, bytes }) => {
  const r = await fetch(origin + (path === '/index.html' ? '/' : path), { cache: 'no-store' })
  return r.ok && print(new Uint8Array(await r.arrayBuffer())) === print(bytes) ? null : path
}))).filter((p) => p !== null)
for (const path of other) console.log(`différent   ${path}`)
console.log(`${ours.files.length - other.length} fichiers identiques sur ${ours.files.length}, version ${ours.version}`)

const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env
let server = true
if (account && token) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/rendormi/content/v2`, { headers: { authorization: `Bearer ${token}` } })
  // It comes wrapped with its name: ours must be in there, whole.
  server = r.ok && Buffer.from(await r.arrayBuffer()).includes(ours.server)
  console.log(r.ok ? `programme du serveur ${server ? 'identique' : 'différent'}` : `programme du serveur illisible (${r.status})`)
} else console.log(`programme du serveur non comparé, empreinte ici : ${print(ours.server)}`)
process.exit(other.length || !server ? 1 : 0)
