import { PACKS, type PackName } from '../shared/engines.ts'
import { unpack, type Unpacked } from './pack.ts'
import { nobody } from './sound.ts'

/** What this worker says. `model`: pieces of it brought so far. `loading`: all is here, and the memory fills up from now on. `said`: the words of the sound just given. */
export type Heard = { kind: 'model'; done: number; of: number } | { kind: 'loading' } | { kind: 'said'; text: string } | { kind: 'failed'; why: string }

/** Several packs as one: what the first has hides the same name in the next. */
async function bring(names: PackName[], onPiece: (done: number, of: number) => void): Promise<Unpacked> {
  const packs = names.map((n) => PACKS[n]), of = packs.reduce((n, p) => n + p.hashes.length, 0), open: Unpacked[] = []
  const close = () => { for (const u of open) u.close() }
  try {
    let before = 0
    for (const p of packs) { open.push(await unpack(p, (n) => onPiece(before + n, of))); before += p.hashes.length }
  } catch (e) { close(); throw e }
  const having = (name: string) => open[packs.findIndex((p) => p.files[name])]
  return { whole: (name) => having(name)?.whole(name) ?? null, inPlace: (name) => having(name)!.inPlace(name), close }
}

/** Off the page, so the screen never freezes. A few seconds of sound come in, their words come out, and nothing leaves the device. The page holds the thread: this can stop at any time. */
export function serve(names: PackName[], load: (pack: Unpacked) => Promise<(piece: Float32Array) => Promise<string>>) {
  const port = self as unknown as { onmessage: (e: { data: Float32Array }) => void; postMessage(x: Heard): void }
  let hear: ReturnType<typeof load> | undefined
  port.onmessage = async ({ data }) => {
    try {
      // One tab at a time: a file read this way opens only once.
      hear ??= navigator.locks.request('moteur', async () => {
        const pack = await bring(names, (done, of) => port.postMessage({ kind: 'model', done, of }))
        port.postMessage({ kind: 'loading' })
        try { return await load(pack) } finally { pack.close() }
      })
      const write = await hear
      // Where nobody speaks, an engine can make words up.
      port.postMessage({ kind: 'said', text: nobody(data) ? '' : (await write(data)).trim() })
    } catch (e) {
      port.postMessage({ kind: 'failed', why: e instanceof Error ? e.message : String(e) })
    }
  }
}
