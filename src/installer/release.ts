import { createHash } from 'node:crypto'

/** One version of the app, ready to be put on an account. */
export interface Release {
  version: string
  server: Uint8Array<ArrayBuffer>
  /** The rules of the pages, sent apart from the files they apply to. */
  headers: string
  files: { path: string; hash: string; type: string; bytes: Uint8Array<ArrayBuffer> }[]
}

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png', woff2: 'font/woff2', txt: 'text/plain; charset=utf-8', webmanifest: 'application/manifest+json' }

export async function readRelease(dir: string): Promise<Release> {
  const bytes = async (path: string) => new Uint8Array(await Bun.file(`${dir}/${path}`).arrayBuffer())
  const { readdir } = await import('node:fs/promises')
  const names = (await readdir(`${dir}/app`, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => `${f.parentPath}/${f.name}`.slice(`${dir}/app`.length)).sort()
  return {
    version: ((await Bun.file(`${dir}/release.json`).json()) as { version: string }).version,
    server: await bytes('worker.js'),
    headers: await Bun.file(`${dir}/app/_headers`).text(),
    files: await Promise.all(names.filter((p) => p !== '/_headers').map(async (path) => {
      const b = await bytes(`app${path}`), end = path.split('.').at(-1)!
      const type = TYPES[end]
      if (!type) throw new Error(`no type for ${path}`)
      // The same bytes served as something else are another file.
      return { path, type, bytes: b, hash: createHash('sha256').update(b).update(end).digest('hex').slice(0, 32) }
    })),
  }
}

/** The same, in two files the site can carry: a list, and everything end to end. */
export interface Packed { version: string; headers: string; server: number; files: { path: string; hash: string; type: string; size: number }[] }
export function packed({ version, headers, server, files }: Release): { list: Packed; all: Uint8Array<ArrayBuffer> } {
  const all = new Uint8Array(files.reduce((n, f) => n + f.bytes.length, server.length))
  let at = server.length
  all.set(server)
  for (const f of files) { all.set(f.bytes, at); at += f.bytes.length }
  return { all, list: { version, headers, server: server.length, files: files.map(({ path, hash, type, bytes }) => ({ path, hash, type, size: bytes.length })) } }
}
export function unpacked({ version, headers, server, files }: Packed, all: Uint8Array<ArrayBuffer>): Release {
  let at = server
  return { version, headers, server: all.subarray(0, server), files: files.map(({ size, ...f }) => ({ ...f, bytes: all.subarray(at, at += size) })) }
}
