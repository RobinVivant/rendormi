import { createHash } from 'node:crypto'
import { Stopped, cloudflare, sending, type Account, type Net } from './cloudflare.ts'

/** An account Cloudflare lends for an hour. Whoever opens `keep` in time makes it theirs, with all that is in it. */
export interface Lent extends Account { keep: string; until: number }

/** The sum Cloudflare asks for, so that nobody makes accounts by the thousand. Under a second. */
export function solve({ seed, k, g }: { seed: string; k: number; g: number }): string {
  const start = Buffer.from(seed, 'base64url')
  if (start.length !== 32 || !(Number.isInteger(k) && Number.isInteger(g) && k > 0 && g > 0) || k * g > 64_000_000) throw new Stopped('Cloudflare a changé sa façon de faire. Prévenez-nous.', 'calcul')
  const next = (b: Uint8Array) => createHash('sha256').update(b).digest()
  let h = next(start)
  const marks = [h]
  for (let i = 0; i < k; i++) { for (let j = 0; j < g; j++) h = next(h); marks.push(h) }
  return Buffer.concat(marks).toString('base64')
}

/** `agreed`: she accepted Cloudflare's terms and privacy policy. Without it, nothing is asked. */
export async function borrow(net: Net, agreed: boolean): Promise<Lent> {
  if (!agreed) throw new Stopped('Il faut accepter les conditions de Cloudflare pour continuer.', 'conditions')
  const call = cloudflare(net)
  const asked = await call<{ challengeToken: string; seed: string; k: number; g: number }>('/provisioning/previews/challenge', sending({}))
  const { account, claim } = await call<{ account: { id: string; apiToken: string; expiresAt: string }; claim: { url: string; expiresAt: string } }>('/provisioning/previews', sending({
    termsOfService: 'https://www.cloudflare.com/terms/', privacyPolicy: 'https://www.cloudflare.com/privacypolicy/', acceptTermsOfService: 'yes',
    challengeToken: asked.challengeToken, solution: { checkpoints: solve(asked) },
  }))
  return { id: account.id, token: account.apiToken, keep: claim.url, until: Math.min(Date.parse(account.expiresAt), Date.parse(claim.expiresAt)) }
}
