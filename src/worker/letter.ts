import { readLetter, type Told } from '../shared/letter.ts'
import { body, error, json } from './http.ts'

/** `INSTALLER`: who made the app. `LETTER_KEY`: what the installer gave this app to be recognised by, and nothing else. */
export interface LetterEnv { INSTALLER?: string; LETTER_KEY?: string }

/** Passed on by the app's own server: whoever writes never meets ours, which learns neither their name, nor their family, nor their address on the internet. */
export async function passOn(r: Request, env: LetterEnv, by: Told['by']): Promise<Response> {
  const told = readLetter(await body(r))
  if (!told) return error(400, 'message')
  if (!env.INSTALLER || !env.LETTER_KEY) return error(503, 'message')
  const sent = await fetch(`${env.INSTALLER}/message`, {
    method: 'POST', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json', authorization: `Bearer ${env.LETTER_KEY}` },
    body: JSON.stringify({ ...told, by, version: VERSION } satisfies Told),
  }).then((a) => a.status, () => 0)
  return sent === 200 ? json({}) : sent === 404 ? error(503, 'message') : error(502, 'message')
}
