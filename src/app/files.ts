import { useLayoutEffect, useState } from 'preact/hooks'
import { api } from './place.ts'
import { MAX_FILE } from '../shared/types.ts'
import { dateOf, dayMonth } from '../shared/time.ts'
import { refresh } from './store.ts'

/** A document or a spoken note on its way. `why`: it did not leave. `retry` is missing when this file never will. */
export interface Sending { id: string; kind: 'doc' | 'voice'; about?: string; name: string; why: string | null; retry: (() => void) | null }
let list: Sending[] = []
const listeners = new Set<() => void>()
const show = (next: Sending[]) => { list = next; for (const l of listeners) l() }

/** Kept outside the screens, so closing the section does not lose what is leaving. */
export function useSending(): Sending[] {
  const [seen, see] = useState(list)
  useLayoutEffect(() => {
    const l = () => see(list)
    listeners.add(l)
    l()
    return () => { listeners.delete(l) }
  }, [])
  return seen
}
/** One is on its way, or did not leave and can only be sent again from here. */
export const leaving = () => list.length > 0
export const forget = (id: string) => show(list.filter((s) => s.id !== id))

/** Told as it is to the person who chose the file. `hopeless`: sending it again would change nothing. */
class Refused extends Error { constructor(why: string, readonly hopeless = true) { super(why) } }

const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
/** The camera names its pictures by number, which says nothing. */
function nameOf(f: File): string {
  const stem = f.name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_\s]+/g, ' ').trim()
  const useless = !stem || /^(image|img|photo|dsc|pxl|capture|screenshot)?[\W\d]*$/i.test(stem) || /^[0-9a-f-]{20,}$/i.test(stem)
  return useless ? `${isPdf(f) ? 'Document' : 'Photo'} du ${dayMonth(dateOf(Date.now()))}` : stem.slice(0, 120)
}

/** Enough to read a photographed page. Drawing it again also leaves out where the picture was taken. */
async function picture(f: File): Promise<Blob> {
  const from = await createImageBitmap(f).catch(() => { throw new Refused('Ce fichier n’est ni une image lisible ici, ni un PDF.') })
  const scale = Math.min(1, Math.sqrt(5e6 / (from.width * from.height)), 8000 / Math.max(from.width, from.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(from.width * scale))
  canvas.height = Math.max(1, Math.round(from.height * scale))
  const c = canvas.getContext('2d')!
  c.fillStyle = '#fff'
  c.fillRect(0, 0, canvas.width, canvas.height)
  c.drawImage(from, 0, 0, canvas.width, canvas.height)
  from.close()
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', .86))
  if (!blob) throw new Refused('Cette image est trop grande pour ce téléphone.')
  return blob
}

const NO_NETWORK = 'Pas de réseau.'
addEventListener('online', () => { for (const s of list) if (s.why === NO_NETWORK) s.retry?.() })
const REASONS: Record<number, string> = { 401: 'Ton lien n’est plus reconnu.', 413: 'Plus de 20 Mo, c’est trop.', 415: 'Ce fichier n’est pas lisible ici.', 507: 'Il y a trop de fichiers : supprimes-en un.' }

async function deliver(id: string, query: Record<string, string>, make: () => Promise<Blob>) {
  const say = (set: Partial<Sending>) => show(list.map((s) => (s.id === id ? { ...s, ...set } : s)))
  say({ why: null })
  try {
    const body = await make()
    if (body.size > MAX_FILE) throw new Refused(REASONS[413]!)
    const r = await fetch(api(`files/${id}?${new URLSearchParams(query)}`), { method: 'PUT', body, credentials: 'same-origin', signal: AbortSignal.timeout(180_000) })
    if (!r.ok) throw new Refused(REASONS[r.status] ?? 'Le serveur ne répond pas.', r.status === 413 || r.status === 415)
    await refresh()
    forget(id)
  } catch (e) {
    if (!(e instanceof Refused)) say({ why: NO_NETWORK })
    else say(e.hopeless ? { why: e.message, retry: null } : { why: e.message })
  }
}

export function sendFiles(files: Iterable<File>) {
  const next = [...files].map((f) => ({ id: crypto.randomUUID() as string, name: nameOf(f), f }))
  const go = ({ id, name, f }: typeof next[number]) => deliver(id, { name }, async () => isPdf(f) ? f : picture(f))
  show([...next.map((n) => ({ id: n.id, kind: 'doc' as const, name: n.name, why: null, retry: () => void go(n) })), ...list])
  // One after the other: several pictures drawn at once can be too much for a phone.
  void next.reduce((before, n) => before.then(() => go(n)), Promise.resolve())
}

/** `about`: the entry, plan or answer it was said about. */
export function sendVoice(blob: Blob, seconds: number, about?: string) {
  const id = crypto.randomUUID()
  const go = () => deliver(id, { seconds: seconds.toFixed(1), ...(about && { about }) }, async () => blob)
  show([{ id, kind: 'voice', about, name: 'Note vocale', why: null, retry: () => void go() }, ...list])
  void go()
}
