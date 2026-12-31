/** What the servers of a family and of a practice share: how they read a request and how they answer. */
export const COOKIE = 'rendormi'
export const YEAR = 365 * 24 * 3600
const MAX_BODY = 512 * 1024

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  })
export const error = (status: number, message: string) => json({ error: message }, status)
/** The shortcut shows the answer as it is, so it is a sentence. */
export const say = (message: string, status = 200) =>
  new Response(message, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })

export const cookieOf = (r: Request, name: string) =>
  r.headers.get('cookie')?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1)
export const setCookie = (r: Request, name: string, value: string, maxAge: number, path: string) =>
  `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${new URL(r.url).protocol === 'https:' ? '; Secure' : ''}`

export async function body(r: Request): Promise<Record<string, unknown> | null> {
  const raw = await r.text()
  if (raw.length > MAX_BODY) return null
  try {
    const x = JSON.parse(raw)
    return x && typeof x === 'object' && !Array.isArray(x) ? x : null
  } catch { return null }
}

/** What a link or a device carries: 32 bytes nobody can guess. Only its fingerprint is kept. */
export const secret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
