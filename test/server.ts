import { Database as Sqlite } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Role } from '../src/shared/types.ts'
import { SAID } from '../src/shared/consent.ts'
import { sha256 } from '../src/worker/store.ts'

/** A port and one for the inspector, held until `free`: suites run side by side, and one must never talk to the server of another. Both under 49152, where macOS draws its own. */
function ports() {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 14_000), held = join(tmpdir(), `rendormi-port-${port}`)
    try { mkdirSync(held) } catch { continue }
    const free = () => rmSync(held, { recursive: true, force: true })
    try { for (const p of [port, port + 14_000]) void Bun.serve({ port: p, fetch: () => new Response() }).stop(true); return { port, free } } catch { free() }
  }
}

/** One of our real Workers on this computer, with nothing kept from before. */
export async function serve(config: string, health: string, vars: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'rendormi-')), { port, free } = ports()
  const clean = () => { rmSync(dir, { recursive: true, force: true }); free() }
  const env = { PATH: process.env.PATH!, HOME: dir, WRANGLER_SEND_METRICS: 'false', CI: '1' }
  const proc = Bun.spawn(['node_modules/.bin/wrangler', 'dev', '-c', config, '--local', '--port', String(port), '--inspector-port', String(port + 14_000), '--persist-to', dir, '--show-interactive-dev-session=false', ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])], { env, stdout: 'ignore', stderr: 'ignore' })
  const origin = `http://localhost:${port}`
  for (let i = 0; ; i++) {
    if (await fetch(origin + health).then((r) => r.ok, () => false)) break
    if (i > 100 || proc.exitCode !== null) { proc.kill(); clean(); throw new Error(`wrangler dev did not start (exit ${proc.exitCode})`) }
    await Bun.sleep(150)
  }
  return { origin, dir, stop: async () => { proc.kill(); await proc.exited; clean() } }
}

/** The install page. `standIn`: who answers for Cloudflare. */
export const startSite = (standIn: string, vars: Record<string, string> = {}) => serve('site/wrangler.jsonc', '/version', { ANYWHERE: '1', STAND_IN: standIn, ...vars })

/** The app on a throwaway computer-only account: nothing installed yet but the app itself. */
export async function startBox(vars: Record<string, string> = {}) {
  /** What the installer hands to the consultant. */
  const code = 'first-link-'.padEnd(43, 'x')
  const { origin, dir, stop } = await serve('wrangler.jsonc', '/api/health', { CLAIM: await sha256(code), PRACTICE: 'Le cabinet', ...vars })
  /** The database files of the families, or of the practice, as the server keeps them. */
  const kept = (of: 'Family' | 'Practice' = 'Family') => { const at = join(dir, `v3/do/rendormi-${of}`); return readdirSync(at).filter((f) => /^[0-9a-f]+\.sqlite$/.test(f)).map((f) => join(at, f)) }
  const claim = async (link = code) => {
    const r = await fetch(`${origin}/api/claim`, { method: 'POST', body: JSON.stringify({ code: link }) })
    return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '' }
  }
  return { origin, code, claim, kept, stop }
}

/** One family, made as the consultant makes it, with these people in it. */
export async function startServer(people: Record<string, Role>, { PUSH_KEY, ...vars }: Record<string, string> = {}) {
  const box = await startBox(vars)
  // Whatever goes wrong next, the server does not outlive the test.
  try { return await settle(box, people, PUSH_KEY) } catch (e) { await box.stop(); throw e }
}
async function settle(box: Awaited<ReturnType<typeof startBox>>, people: Record<string, Role>, PUSH_KEY?: string) {
  const { cookie } = await box.claim()
  const made = await fetch(`${box.origin}/api/families`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ child: 'Lou', parents: ['Quelqu’un'] }) })
  if (!made.ok) throw new Error(`family: ${made.status} ${await made.text()}`)
  const { id } = await made.json() as { id: string }
  const db = new Sqlite(box.kept()[0]!)
  db.run('PRAGMA busy_timeout = 2000')
  // Links the tests know beforehand, written straight in the family's own database.
  db.run('DELETE FROM access')
  const tokens: Record<string, string> = {}
  for (const [person, role] of Object.entries(people)) {
    tokens[person] = `test-${person}-`.padEnd(43, 'x')
    db.run('INSERT INTO access (token_hash, person, role, created_at) VALUES (?, ?, ?, 0)', [await sha256(tokens[person]!), person, role])
    // They have said yes already, unless a test is about that.
    if (role === 'parent') db.run('INSERT INTO consents (id, person, at, yes, said) VALUES (?, ?, 0, 1, ?)', [`test-${person}`, person, SAID])
  }
  if (PUSH_KEY) db.run("UPDATE about SET v = ? WHERE k = 'key'", [PUSH_KEY])
  return {
    ...box, url: `${box.origin}/f/${id}`, id, tokens, coach: cookie,
    /** Where the app keeps something of this family on a device. */
    key: (name: string) => `rendormi.${name}@${id}`,
    sql: (command: string) => { db.run(command) },
    read: (query: string) => db.query(query).all() as Record<string, unknown>[],
    /** The files really kept, without the copies of the journal. */
    files: () => db.query("SELECT DISTINCT key FROM files WHERE key NOT LIKE 'copie/%'").all().map((r) => (r as { key: string }).key),
    stop: async () => { db.close(); await box.stop() },
  }
}
