import { fakeCloudflare } from '../installer/fake.ts'

/** Bun's own reader forgets the type of each file, and that type is what Cloudflare would serve it as. */
async function formOf(r: Request): Promise<FormData> {
  const mark = `--${r.headers.get('content-type')!.match(/boundary="?([^";]+)/)![1]}`, all = Buffer.from(await r.arrayBuffer()), form = new FormData()
  for (let at = all.indexOf(mark) + mark.length, next; (next = all.indexOf(mark, at)) > 0; at = next + mark.length) {
    const part = all.subarray(at + 2, next - 2), cut = part.indexOf('\r\n\r\n'), head = part.subarray(0, cut).toString(), bytes = part.subarray(cut + 4)
    form.append(head.match(/ name="([^"]*)"/)![1]!, new File([new Uint8Array(bytes)], head.match(/filename="([^"]*)"/)?.[1] ?? '', { type: head.match(/content-type: (.*)/i)?.[1] ?? '' }))
  }
  return form
}

/** At one address of this computer: `/https/<host>/<path>` is who the site believes it is speaking to. */
export function standIn(slow = 0) {
  const cf = fakeCloudflare()
  cf.open('mine', 'jeton')
  const server = Bun.serve({ port: 0, async fetch(r) {
    const url = new URL(r.url), [, host, path] = url.pathname.match(/^\/https\/([^/]+)(.*)$/)!
    if (slow && /\/scripts/.test(path!)) await Bun.sleep(slow)
    const form = r.headers.get('content-type')?.startsWith('multipart/')
    try { return await cf.net(`https://${host}${path}${url.search}`, { method: r.method, headers: r.headers, body: r.method === 'GET' ? undefined : form ? await formOf(r) : await r.text() }) }
    // An address without its certificate yet: no answer at all.
    catch { return new Response(null, { status: 599 }) }
  } })
  return { cf, at: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
}
