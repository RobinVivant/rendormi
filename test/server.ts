import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Role } from '../src/shared/types.ts'
import { sha256 } from '../src/worker/store.ts'

/** The real Worker on a throwaway local database, with no Cloudflare login in reach. */
export async function startServer(people: Record<string, Role>, vars: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dodo-'))
  const env = { PATH: process.env.PATH!, HOME: dir, WRANGLER_SEND_METRICS: 'false', CI: '1' }
  const wrangler = (...args: string[]) => {
    const r = Bun.spawnSync(['node_modules/.bin/wrangler', ...args, '--persist-to', dir], { env, stdout: 'pipe', stderr: 'pipe' })
    if (r.exitCode) throw new Error(r.stderr.toString() + r.stdout.toString())
    return r.stdout.toString()
  }
  wrangler('d1', 'migrations', 'apply', 'DB', '--local')
  const tokens: Record<string, string> = {}
  const rows: string[] = []
  for (const [person, role] of Object.entries(people)) {
    tokens[person] = `test-${person}-`.padEnd(43, 'x')
    rows.push(`INSERT INTO access VALUES ('${await sha256(tokens[person]!)}', '${person}', '${role}', 0)`)
  }
  wrangler('d1', 'execute', 'DB', '--local', '--command', rows.join(';'))
  const port = 20_000 + Math.floor(Math.random() * 20_000)
  const proc = Bun.spawn(['node_modules/.bin/wrangler', 'dev', '--local', '--port', String(port), '--inspector-port', String(port + 20_000), '--persist-to', dir, '--show-interactive-dev-session=false', ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])], { env, stdout: 'ignore', stderr: 'ignore' })
  const url = `http://localhost:${port}`
  for (let i = 0; ; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) break
    if (i > 60 || proc.exitCode !== null) { proc.kill(); throw new Error(`wrangler dev did not start (exit ${proc.exitCode})`) }
    await Bun.sleep(250)
  }
  const sql = (command: string) => wrangler('d1', 'execute', 'DB', '--local', '--command', command)
  const read = (query: string) => JSON.parse(wrangler('d1', 'execute', 'DB', '--local', '--json', '--command', query))[0].results as Record<string, unknown>[]
  /** A file put in the store by hand. */
  const store = (key: string, path: string) => Bun.spawn(['node_modules/.bin/wrangler', 'kv', 'key', 'put', key, '--path', path, '--binding', 'FILES', '--local', '--persist-to', dir], { env, stdout: 'ignore', stderr: 'ignore' }).exited
  /** The files really kept. */
  const files = () => (JSON.parse(wrangler('kv', 'key', 'list', '--binding', 'FILES', '--local')) as { name: string }[]).map((k) => k.name)
  return { url, tokens, sql, read, files, store, stop: async () => { proc.kill(); await proc.exited; rmSync(dir, { recursive: true, force: true }) } }
}
