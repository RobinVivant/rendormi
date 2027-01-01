/** What the servers of a family and of a practice share: how they read a request and how they answer. */
export const COOKIE = 'rendormi'
export const YEAR = 365 * 24 * 3600
/** In letters, then in bytes: an accent takes two, an emoji four. */
const MAX_BODY = 512 * 1024, MAX_BYTES = 3 * MAX_BODY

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

/** What was sent, or nothing past this weight: the rest is not even read, whatever was announced. */
export async function read(r: Request, most: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(r.headers.get('content-length') ?? 0) > most) return null
  const parts: Uint8Array[] = [], from = r.body?.getReader() as ReadableStreamDefaultReader<Uint8Array> | undefined
  let size = 0
  for (let x = await from?.read(); x?.value; x = await from!.read()) {
    size += x.value.length
    if (size > most) { await from!.cancel().catch(() => undefined); return null }
    parts.push(x.value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const part of parts) { all.set(part, at); at += part.length }
  return all
}
export async function body(r: Request, most = MAX_BYTES): Promise<Record<string, unknown> | null> {
  const bytes = await read(r, most), raw = bytes && new TextDecoder().decode(bytes)
  if (raw === null || raw.length > MAX_BODY) return null
  try {
    const x = JSON.parse(raw)
    return x && typeof x === 'object' && !Array.isArray(x) ? x : null
  } catch { return null }
}

/** What a link or a device carries: 32 bytes nobody can guess. Only its fingerprint is kept. */
export const secret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
