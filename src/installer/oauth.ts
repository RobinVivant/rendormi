import { createHash, randomBytes } from 'node:crypto'
import { Stopped, cloudflare, type Account, type Net } from './cloudflare.ts'

/** Our own registration with Cloudflare. Its name and its verified domain are what she sees on the « Authorize » page. */
export interface Client { id: string; secret?: string; scopes: string[] }
const DASH = 'https://dash.cloudflare.com/oauth2'

export interface Trip { state: string; verifier: string }
/** Where she is sent, and what must come back with her. */
export function depart(client: Client, back: string, state: string): { url: string; trip: Trip } {
  const trip = { state, verifier: randomBytes(48).toString('base64url') }
  return { trip, url: `${DASH}/auth?${new URLSearchParams({ response_type: 'code', client_id: client.id, redirect_uri: back, scope: client.scopes.join(' '), state: trip.state,
    code_challenge: createHash('sha256').update(trip.verifier).digest('base64url'), code_challenge_method: 'S256' })}` }
}

const post = (net: Net, client: Client, path: string, fields: Record<string, string>) => net(`${DASH}/${path}`, { method: 'POST', signal: AbortSignal.timeout(20_000), headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'rendormi-installer/0.1' },
    body: new URLSearchParams({ ...fields, client_id: client.id, ...(client.secret && { client_secret: client.secret }) }).toString() })

/** What Cloudflare lets us do, on the one account she chose. */
export async function arrive(net: Net, client: Client, back: string, trip: Trip, code: string): Promise<Account> {
  const r = await post(net, client, 'token', { grant_type: 'authorization_code', code, redirect_uri: back, code_verifier: trip.verifier }).catch(() => null)
  const token = ((await r?.json().catch(() => null)) as { access_token?: string } | null)?.access_token
  if (!r?.ok || !token) throw new Stopped('Cloudflare n’a pas confirmé l’autorisation. Recommencez depuis le début.', `oauth-${r?.status ?? 'réseau'}`)
  try {
    const accounts = await cloudflare(net, token)<{ id: string }[]>('/accounts?per_page=50')
    // She picks the account on Cloudflare's page. Guessing between several could put the app in the wrong one.
    if (accounts.length !== 1) throw new Stopped(accounts.length ? 'Choisissez un seul compte sur la page de Cloudflare, puis recommencez.' : 'Aucun compte Cloudflare n’a été autorisé. Recommencez.', `comptes-${accounts.length}`)
    return { id: accounts[0]!.id, token }
  } catch (e) { await arrive.back(net, client, token); throw e }
}
/** The authorization lasts for one installation: it is given back, whatever happened. Answers whether Cloudflare took it. */
arrive.back = async (net: Net, client: Client, token: string): Promise<boolean> => {
  for (let i = 0; i < 3; i++) if ((await post(net, client, 'revoke', { token }).catch(() => null))?.ok) return true
  return false
}
