/** What someone writes to us about the app. It leaves the consultant's own account, so it carries nothing of a journal: only what is listed here. */
export const KINDS = { probleme: 'Un problème', idee: 'Une idée', avis: 'Un avis' }
export type Kind = keyof typeof KINDS
export const MOST = 2000
/** Without what separates or adds recipients in a link that writes to it. */
export const EMAIL = /^[^\s@,;:?&=%<>()"\\]{1,64}@[^\s@,;:?&=%<>()"\\]{1,100}\.[^\s@.,;:?&=%<>()"\\]{2,20}$/
/** `id`: sent again after an answer that never came, it is still one. `device`, `agent`: what it was seen on. `trail`: the last windows opened. */
export interface Letter { id: string; kind: Kind; text: string; email: string | null; device: string; agent: string; trail: string }
/** With what the app's own server says of it. */
export interface Told extends Letter { by: 'parent' | 'coach'; version: string }

const line = (x: unknown, most: number) => typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, most) : ''
/** Read twice, by the app's server then by ours: whatever is not expected is left behind. */
export function readLetter(x: Record<string, unknown> | null): Letter | null {
  const text = typeof x?.text === 'string' ? x.text.trim() : '', email = line(x?.email, 200)
  if (!x || typeof x.kind !== 'string' || !Object.hasOwn(KINDS, x.kind) || typeof x.id !== 'string' || !/^[\w-]{16,64}$/.test(x.id) || !text || text.length > MOST || (email && !EMAIL.test(email))) return null
  return { id: x.id, kind: x.kind as Kind, text, email: email || null, device: line(x.device, 60), agent: line(x.agent, 300), trail: line(x.trail, 80) }
}
export function readTold(x: Record<string, unknown> | null): Told | null {
  const t = readLetter(x)
  return t && (x!.by === 'parent' || x!.by === 'coach') ? { ...t, by: x!.by, version: line(x!.version, 40) } : null
}
