/**
 * What must be true before a version goes online by itself. `.github/workflows/publier.yml` asks it of every pull request.
 *
 * - An app that changed has a new number. Otherwise nobody would be told of it, and the code under its tag would no longer be the one installed.
 * - The voice models it names are already online: they are put there by hand.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PACKS } from '../src/shared/engines.ts'

const MODELS = 'https://modeles.rendormi.com', { version } = await Bun.file('package.json').json() as { version: string }, tag = `v${version}`
const stop = (why: string): never => { console.error(why); process.exit(1) }
const run = (cwd: string, ...c: string[]) => { const r = Bun.spawnSync(c, { cwd, env: { ...process.env, ENGINES: MODELS }, stderr: 'inherit' }); if (r.exitCode) stop(`« ${c.join(' ')} » a échoué.`) }
/** Each file of the app and its server, with the print of its bytes. */
async function made(dir: string): Promise<Map<string, string>> {
  const files = [...new Bun.Glob('app/**/*').scanSync(join(dir, 'build')), 'worker.js'].sort()
  return new Map(await Promise.all(files.map(async (f) => [f, new Bun.CryptoHasher('sha256').update(await Bun.file(join(dir, 'build', f)).bytes()).digest('hex')] as const)))
}

const pieces = Object.values(PACKS).flatMap((p) => p.hashes.map((_, n) => `${MODELS}/${p.id}/${n}`))
const missing = (await Promise.all(pieces.map(async (url) => (await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(30_000) }).catch(() => null))?.ok ? null : url))).filter((x) => x !== null)
if (missing.length) stop(`Ces morceaux des modèles ne sont pas en ligne. Lancez d’abord « bun run modeles » :\n${missing.join('\n')}`)

if (Bun.spawnSync(['git', 'rev-parse', '-q', '--verify', `refs/tags/${tag}`]).exitCode) console.log(`${tag} est une nouvelle version`)
else {
  const there = await mkdtemp(join(tmpdir(), 'rendormi-avant-'))
  try {
    run('.', 'git', 'worktree', 'add', '--detach', there, tag)
    run(there, 'bun', 'install', '--frozen-lockfile'); run(there, 'bun', 'run', 'build'); run('.', 'bun', 'run', 'build')
    const [before, now] = [await made(there), await made('.')], changed = [...new Set([...before.keys(), ...now.keys()])].filter((f) => before.get(f) !== now.get(f))
    if (changed.length) { console.error(`L’app n’est plus celle de ${tag} :\n${changed.join('\n')}\nDonnez-lui un nouveau numéro dans package.json, et dites ce qu’il apporte dans site/nouveautes.json.`); process.exitCode = 1 }
    else console.log(`L’app est toujours celle de ${tag}`)
  } finally { Bun.spawnSync(['git', 'worktree', 'remove', '--force', there]); await rm(there, { recursive: true, force: true }) }
}
