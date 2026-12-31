/**
 * Opens the install page on this computer.
 *   bun run installe
 * CLOUDFLARE_OAUTH_ID: our registration with Cloudflare. Without it, only the one-hour trial is offered.
 */
import { installer } from '../src/installer/server.ts'
import { readRelease } from '../src/installer/release.ts'

const port = Number(process.env.PORT ?? 4600), origin = process.env.ORIGIN ?? `http://localhost:${port}`
const id = process.env.CLOUDFLARE_OAUTH_ID
const answer = installer({
  release: await readRelease('build'), net: (url, init) => fetch(url, init), origin,
  client: id ? { id, secret: process.env.CLOUDFLARE_OAUTH_SECRET, scopes: (process.env.CLOUDFLARE_OAUTH_SCOPES ?? '').split(' ').filter(Boolean) } : undefined,
})
Bun.serve({ port, hostname: '127.0.0.1', fetch: answer })
console.log(`La page d'installation est ouverte : ${origin}`)
