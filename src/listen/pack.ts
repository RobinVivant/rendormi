import { pieceUrl, shelf, type Pack } from '../shared/engines.ts'

/** Files of this device that a worker reads at once, without waiting. TypeScript only knows them inside a worker. */
interface Handle { read(to: Uint8Array, o: { at: number }): number; write(from: Uint8Array, o: { at: number }): number; flush(): void; getSize(): number; close(): void }
type Shelf = FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }
type Place = FileSystemFileHandle & { createSyncAccessHandle(): Promise<Handle> }

export interface Unpacked {
  /** A file in memory. */
  whole(name: string): Uint8Array<ArrayBuffer> | null
  /** A file left where it is. An engine asks for its weights one by one, and only that one comes to memory: together they do not fit in a phone. */
  inPlace(name: string): Uint8Array
  close(): void
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const full = () => new Error('place')

/** Brings what is missing to this device, once, then reads it from there. */
export async function unpack(p: Pack, onPiece: (done: number, of: number) => void): Promise<Unpacked> {
  const root = await navigator.storage.getDirectory().catch(() => { throw full() }) as Shelf
  const others = shelf({ ...p, id: p.id.split('-')[0]! })
  const stale: string[] = []
  for await (const k of root.keys()) if (k.startsWith(others) && k !== shelf(p)) stale.push(k)
  for (const k of stale) await root.removeEntry(k, { recursive: true })
  const dir = await root.getDirectoryHandle(shelf(p), { create: true })
  // Where the first version kept them.
  const old = await caches.has(shelf(p)) ? await caches.open(shelf(p)) : null
  const handles: Handle[] = []
  const close = () => { for (const h of handles.splice(0)) h.close() }
  try {
    for (const [n, hash] of p.hashes.entries()) {
      const h = await (await dir.getFileHandle(String(n), { create: true }) as Place).createSyncAccessHandle()
      handles.push(h)
      const size = Math.min(p.piece, p.size - n * p.piece)
      if (h.getSize() === size) continue
      onPiece(n, p.hashes.length)
      const url = pieceUrl(p, n), r = await old?.match(url) ?? await fetch(url)
      if (!r.ok) throw new Error('réseau')
      const bytes = await r.arrayBuffer()
      if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== hash) throw new Error('réseau')
      try { if (h.write(new Uint8Array(bytes), { at: 0 }) !== size) throw full() } catch { throw full() }
      h.flush()
      await old?.delete(url)
    }
  } catch (e) { close(); throw e }
  if (old) await caches.delete(shelf(p))

  const copy = (from: number, out: Uint8Array) => {
    for (let done = 0; done < out.length;) {
      const at = from + done, n = Math.floor(at / p.piece)
      const got = handles[n]!.read(out.subarray(done, done + (n + 1) * p.piece - at), { at: at % p.piece })
      if (!got) throw full()
      done += got
    }
    return out
  }
  // One room for all the weights, as large as the largest.
  let room = new Uint8Array(0)
  return {
    whole: (name) => { const place = p.files[name]; return place ? copy(place[0], new Uint8Array(place[1])) as Uint8Array<ArrayBuffer> : null },
    inPlace: (name) => {
      const [from, size] = p.files[name]!
      const subarray = (a: number, b: number) => { if (room.length < b - a) room = new Uint8Array(b - a); return copy(from + a, room.subarray(0, b - a)) }
      return Object.create(Uint8Array.prototype, { byteLength: { value: size }, length: { value: size }, subarray: { value: subarray } }) as Uint8Array
    },
    close,
  }
}
