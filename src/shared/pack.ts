/**
 * A whole family in one file, to move it from one account to another. Ten letters that say what it is, four bytes for the length of the
 * list, the list itself (compressed JSON), then the bytes of each file in the order of the list. Read piece by piece: it can be heavy.
 */
const MARK = 'RENDORMI1\n'
export type Cells = Record<string, string | number | null>
/** What a server tells of a family. `step`: how far its tables had come. `coach`: who followed it. */
export interface Told { step: number; coach: string; tables: Record<string, Cells[]> }
export interface Head extends Told { child: string; girl: boolean | null; parents: string[]; at: number; version: string; files: { id: string; size: number; sha: string }[] }

/** `damaged`: cut, or changed on the way. `newer`: written by a version this one does not know. */
export class Unreadable extends Error { constructor(readonly why: 'other' | 'damaged' | 'newer') { super(why) } }

const through = (b: Blob, by: CompressionStream) => new Response(b.stream().pipeThrough(by as unknown as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>)).blob()
/** What the list of a family may weigh once opened: ten years of a full journal stay far below. A tiny file can otherwise swell until the browser falls. */
const MOST = 64 * 1024 * 1024
async function opened(b: Blob): Promise<string> {
  const from = b.stream().pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>).getReader(), all: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  for (let r = await from.read(); !r.done; r = await from.read()) {
    size += r.value.length
    if (size > MOST) { await from.cancel().catch(() => undefined); throw new Unreadable('damaged') }
    all.push(r.value)
  }
  return new Blob(all).text()
}
export const shaOf = async (b: Blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))].map((x) => x.toString(16).padStart(2, '0')).join('')

export async function pack(head: Head, files: Blob[], name: string): Promise<File> {
  const list = await through(new Blob([JSON.stringify(head)]), new CompressionStream('gzip')), size = new DataView(new ArrayBuffer(4))
  size.setUint32(0, list.size)
  return new File([MARK, size.buffer, list, ...files], name, { type: 'application/octet-stream' })
}

const isHead = (x: unknown): x is Head => {
  const h = x as Partial<Head> | null
  return Boolean(h && typeof h.step === 'number' && typeof h.coach === 'string' && typeof h.child === 'string' && typeof h.at === 'number' && Array.isArray(h.parents) && h.parents.length && h.parents.every((p) => typeof p === 'string')
    && h.tables && Object.values(h.tables).every(Array.isArray) && Array.isArray(h.tables.entries) && Array.isArray(h.files) && h.files.every((f) => typeof f.id === 'string' && Number.isInteger(f.size) && f.size > 0 && typeof f.sha === 'string'))
}
export async function unpack(file: Blob): Promise<{ head: Head; /** Checked as it is read. */ read(n: number): Promise<Blob> }> {
  const mark = await file.slice(0, MARK.length).text()
  if (mark !== MARK) throw new Unreadable(/^RENDORMI\d/.test(mark) ? 'newer' : 'other')
  const from = MARK.length + 4, sized = await file.slice(MARK.length, from).arrayBuffer()
  if (sized.byteLength < 4) throw new Unreadable('damaged')
  const start = from + new DataView(sized).getUint32(0)
  const head = await opened(file.slice(from, start)).then((t) => JSON.parse(t) as unknown).catch(() => { throw new Unreadable('damaged') })
  if (!isHead(head) || start + head.files.reduce((n, f) => n + f.size, 0) !== file.size) throw new Unreadable('damaged')
  const at: number[] = []
  head.files.reduce((n, f) => { at.push(n); return n + f.size }, start)
  return { head, read: async (n) => {
    const f = head.files[n]!, b = file.slice(at[n]!, at[n]! + f.size)
    if (await shaOf(b) !== f.sha) throw new Unreadable('damaged')
    return b
  } }
}
