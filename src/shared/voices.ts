import { SPOKEN, type Plan, type Snapshot, type Voice } from './types.ts'
import { clock } from './timeline.ts'

/** What was said about these, oldest first. */
export const saidAbout = (voices: Voice[], ids: string[]) =>
  voices.filter((v) => v.about && ids.includes(v.about)).sort((a, b) => a.addedAt - b.addedAt)

/** Said on its own, or about something that is no longer there: never out of reach. */
export function loose(data: Snapshot): Voice[] {
  const there = new Set([...data.entries.map((e) => e.id), ...data.plans.flatMap((p) => [p.id, ...p.replies.map((r) => r.id)])])
  return data.voices.filter((v) => !v.about || !there.has(v.about))
}

export const typed = (text: string | undefined) => (text === SPOKEN ? '' : text ?? '')
/** What a plan says, written or spoken and since put in words. */
export const wordsOf = (p: Pick<Plan, 'id' | 'text'>, voices: Voice[]) => [typed(p.text), ...saidAbout(voices, [p.id]).flatMap((v) => v.text ?? [])]
/** The written words, then the spoken ones. */
const together = (text: string | undefined, voices: Voice[]) =>
  [typed(text), ...voices.map((v) => v.text || `note vocale de ${clock(v.seconds)}`)].filter(Boolean).join(' · ').replace(/^note/, 'Note')

const known = new WeakMap<Snapshot, Snapshot>()
/** The journal with what was said put in words, where it was said. Only to read: a form must open the journal itself. */
export function heard(data: Snapshot): Snapshot {
  if (!data.voices.some((v) => v.about)) return data
  const before = known.get(data)
  if (before) return before
  const words = <T extends { text?: string }>(id: string, x: T): T => {
    const said = saidAbout(data.voices, [id])
    return said.length ? { ...x, text: together(x.text, said) } : x
  }
  const next = {
    ...data,
    entries: data.entries.map((e) => {
      const d = words(e.id, e.data)
      return d === e.data ? e : { ...e, data: d } as typeof e
    }),
    plans: data.plans.map((p) => ({
      ...words(p.id, p),
      // The versions are compared word for word, so only a plan that never had written words borrows the spoken ones.
      log: p.log.map((v) => v.text === SPOKEN ? words(p.id, v) : v),
      replies: p.replies.map((r) => words(r.id, r)),
    })),
  }
  known.set(data, next)
  known.set(next, next)
  return next
}
