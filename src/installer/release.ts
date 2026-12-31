import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'

/** One version of the app, ready to be put on an account. */
export interface Release {
  version: string
  server: Uint8Array<ArrayBuffer>
  /** The rules of the pages, sent apart from the files they apply to. */
  headers: string
  files: { path: string; hash: string; type: string; bytes: Uint8Array<ArrayBuffer> }[]
}

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png', txt: 'text/plain; charset=utf-8', webmanifest: 'application/manifest+json' }

export async function readRelease(dir: string): Promise<Release> {
  const bytes = async (path: string) => new Uint8Array(await Bun.file(`${dir}/${path}`).arrayBuffer())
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
