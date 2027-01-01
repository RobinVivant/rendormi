import { AMOUNTS, MEALS, MOODS, TAGS, WOKE, type Coverage, type Cue, type Doc, type Entry, type Need, type NoteEntry, type Plan, type PlanVersion, type Reply, type Voice } from './types.ts'
import { HE } from './child.ts'
import { needWords } from './cues.ts'
import { condense, diffWords, plain, type Part } from './diff.ts'
import { dateOf, dayMonth, duration, hm, nightName } from './time.ts'
import { buildNight, type Night } from './nights.ts'
import { milkWords } from './milk.ts'
import { sleepAt } from './tap.ts'
import { readWakings, type Waking } from './wakings.ts'

const names = <T extends string>(xs: T[] | undefined, of: Record<T, string>) => (xs ?? []).map((x) => of[x].toLowerCase()).join(', ')

/** Nothing to say yet, so a notification leaves these out. */
const RUNNING = 'en cours', AWAKE = 'pas encore de fin'
export const isBare = (detail: string) => detail === RUNNING || detail === AWAKE

export const degrees = (t: number) => `${String(t).replace('.', ',')} °C`
/** What a remark says besides its tags. */
export const noteWords = (n: NoteEntry) => [n.data.temp && degrees(n.data.temp), n.data.text].filter(Boolean).join(' · ')

/** Short text for a journal line. Wakings are read together, see `readWakings`. */
export function describe(e: Entry, { settles } = HE): { what: string; detail: string } {
  const own = (before: string, text?: string) => [before, text].filter(Boolean).join(' · ')
  const place = 'place' in e.data && e.data.place === 'creche' ? 'crèche' : ''
  const parts = (...xs: (string | false | undefined)[]) => xs.filter(Boolean).join(', ')
  if (e.kind === 'sleep') {
    const span = e.end === null ? (sleepAt([e], Date.now()) ? RUNNING : 'fin inconnue') : `jusqu’à ${hm(e.end)} (${duration(e.end - e.start)})`
    return { what: e.data.type === 'nuit' ? 'Nuit' : 'Sieste', detail: own(parts(span, names(e.data.how, settles), place, e.data.mood && WOKE[e.data.mood]), e.data.text) }
  }
  if (e.kind === 'wake') {
    return { what: 'Réveil', detail: names(e.data.how, settles) }
  }
  if (e.kind === 'food') {
    const { ml, text } = milkWords(e)
    return { what: MEALS[e.data.meal], detail: own(parts(ml !== null && `${ml} ml`, e.data.amount && AMOUNTS[e.data.amount], place), text) }
  }
  return { what: 'Remarque', detail: own(parts(names(e.data.tags, TAGS), place), noteWords(e)) }
}

/** The morning context once every tag and word was taken back. */
export const isEmptyNote = (e: Entry) => e.kind === 'note' && !e.data.text && !e.data.tags?.length && !e.data.temp

/** `ending`: the line shows when a sleep ended, not the sleep itself. */
export interface Line { key: string; at: number; what: string; detail: string; entry?: Entry; waking?: Waking; ending?: boolean }

/** What was noted, one line per thing that happened. */
export function journalLines(entries: Entry[], words = HE): Line[] {
  const wakings = readWakings(entries).map((w): Line => {
    const span = !w.startKnown ? 'heure du réveil inconnue' : w.end === null ? AWAKE : duration(w.end - w.start)
    return { key: w.ids[0]!, at: w.start, what: 'Réveil', detail: [[span, names(w.how, words.settles), w.mood && MOODS[w.mood].toLowerCase()].filter(Boolean).join(', '), w.text].filter(Boolean).join(' · '), waking: w }
  })
  const others = entries.filter((e) => e.kind !== 'wake' && !isEmptyNote(e)).map((e): Line => ({ key: e.id, at: e.start, entry: e, ...describe(e, words) }))
  // At the same minute he wakes up, drinks, then falls asleep.
  const turn = (l: Line) => l.waking ? 0 : l.entry?.kind === 'food' ? 1 : 2
  return [...wakings, ...others].sort((a, b) => a.at - b.at || turn(a) - turn(b))
}

/** One point of the thread. A press corrects its `line`, or opens the plan or the document whose id is `opens`. */
export interface Point {
  key: string; at: number; what: string; detail: string; mark: 'sleep' | 'wake' | 'food' | 'note' | 'plan'
  quiet?: boolean; /** Said of the whole day, at no given hour. */ timeless?: boolean; /** What changed, in place of `detail`. */ parts?: Part[]
  line?: Line; opens?: string; /** About a question. */ asks?: boolean
}

/** One point per moment. A sleep gives two: when it starts and when it ends. */
export function entryPoints(entries: Entry[], words = HE): Point[] {
  return journalLines(entries, words).flatMap((l): Point[] => {
    const e = l.entry
    if (l.waking) return [{ key: l.key, at: l.at, what: l.what, detail: l.detail, mark: 'wake', line: l }]
    if (e?.kind === 'sleep') {
      const night = e.data.type === 'nuit'
      // How he woke up is told once, where the sleep ends.
      const start: Point = { key: l.key, at: e.start, what: night ? `Endormi${words.fem} pour la nuit` : 'Sieste', detail: describe({ ...e, data: { ...e.data, mood: undefined } }, words).detail, mark: 'sleep', line: l }
      return e.end === null ? [start] : [start, { key: `${l.key}-fin`, at: e.end, what: night ? `Levé${words.fem}` : 'Fin de sieste', detail: `après ${duration(e.end - e.start)}${e.data.mood ? `, ${MOODS[e.data.mood].toLowerCase()}` : ''}`, quiet: true, mark: 'wake', line: { ...l, ending: true } }]
    }
    const timeless = l.key.startsWith('ctx-')
    return [{ key: l.key, at: l.at, what: timeless ? 'Contexte' : l.what, detail: l.detail, mark: e?.kind === 'food' ? 'food' : 'note', timeless, line: l }]
  })
}

export const docPoint = (d: Pick<Doc, 'id' | 'name' | 'addedAt'>): Point =>
  ({ key: d.id, at: d.addedAt, what: 'Document', detail: d.name, mark: 'note', opens: d.id })

/** 1:31, as any player shows it. */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
export const voicePoint = (v: Pick<Voice, 'id' | 'author' | 'seconds' | 'addedAt'> & { text?: string | null }): Point =>
  ({ key: v.id, at: v.addedAt, what: 'Note vocale', detail: [`${v.author}, ${clock(v.seconds)}`, v.text].filter(Boolean).join(' · '), mark: 'note', opens: v.id })

/** The night a plan starts from, when it moved. */
export const movedFrom = (was: PlanVersion, v: PlanVersion): Part[] => was.from === v.from ? []
  : [{ type: 'same', text: 'à partir du ' }, { type: 'out', text: dayMonth(was.from) }, { type: 'in', text: dayMonth(v.from) }]

/** A plan was added, or changed from what it was. */
/** `on`: the waking a question is about. */
export function planPoint(id: string, v: PlanVersion, was?: PlanVersion, asks = false, on?: string): Point {
  const point = { key: `${id}@${v.at}`, at: v.at, mark: asks ? 'note' as const : 'plan' as const, opens: id, asks }, what = asks ? 'Question' : 'Consigne'
  if (!was) return { ...point, what, detail: !asks && v.from > dateOf(v.at) ? `${v.text} (à partir du ${dayMonth(v.from)})` : on ? `${on} : ${v.text}` : v.text }
  const words = was.text === v.text ? [] : condense(diffWords(was.text, v.text))
  const moved = movedFrom(was, v)
  const parts: Part[] = words.length && moved.length ? [...moved, { type: 'same', text: '· ' }, ...words] : [...moved, ...words]
  return { ...point, what: `${what} modifiée`, detail: plain(parts), parts }
}
/** Someone answered in a plan. */
export const replyPoint = (planId: string, r: Reply, asks = false): Point => ({ key: r.id, at: r.at, what: 'Réponse', detail: `${r.author} : ${r.text}`, mark: 'note', opens: planId, asks })
export const planPoints = (plans: Plan[], entries: Entry[] = []): Point[] => plans.flatMap((p) => {
  const on = p.about && entries.find((e) => e.id === p.about)
  return [...p.log.map((v, i) => planPoint(p.id, v, p.log[i - 1], p.asks, on ? onWaking(on.start) : undefined)), ...p.replies.map((r) => replyPoint(p.id, r, p.asks)), ...(p.done ? [donePoint(p, p.done.at)] : [])]
})
/** Which waking a question is about. */
export const onWaking = (start: number) => `Réveil de ${hm(start)}`

export const OVER = 'Consigne terminée', CUE = 'Phrase de la nuit', NEED = 'Ce qu’il faut noter', READ = 'Nuit relue'
export const donePoint = (p: Pick<Plan, 'id' | 'text'>, at: number): Point => ({ key: `${p.id}@fin${at}`, at, what: OVER, detail: p.text, mark: 'plan', opens: p.id })
export const cuePoint = (c: Cue): Point => ({ key: c.id, at: c.at, what: CUE, detail: c.text, mark: 'plan', opens: c.planId })
export const needPoint = (n: Need): Point => ({ key: n.id, at: n.at, what: NEED, detail: needWords(n.kinds), mark: 'note' })

const some = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`
/** « 3 réveils, 1 avec aide, 35 min éveillé ». What was not noted is said, never guessed. */
export function nightWords(n: Pick<Night, 'wakings' | 'awakeMs' | 'coverage'>, { fem } = HE): string {
  const c = n.wakings.length
  if (!c) return n.coverage === 'complete' ? 'aucun réveil' : 'aucun réveil noté'
  const by = (want: boolean | null) => n.wakings.filter((w) => w.aided === want).length
  return [some(c, 'réveil'), by(true) ? `${by(true)} avec aide` : !by(null) && 'sans aide', by(null) && `${by(null)} à préciser`, n.awakeMs !== null && `${duration(n.awakeMs)} éveillé${fem}`].filter(Boolean).join(', ')
}
/** Not a point of the thread, where the night already is: only what the consultant is told once it can be read. */
export const nightPoint = (date: string, entries: Entry[], night: Coverage, at: number, words = HE): Point =>
  ({ key: `nuit-${date}`, at, what: READ, detail: `${nightName(date)}, ${nightWords(buildNight(date, entries, [{ date, night, naps: null }]), words)}${night === 'partial' ? ' (notée en partie)' : ''}`, mark: 'sleep' })

/** The points a change adds to the thread. Completing one that was there adds none. */
export function newPoints(before: Entry[], after: Entry[], words = HE): Point[] {
  const known = new Set([...entryPoints(before).map((p) => p.key), ...before.map((e) => e.id)])
  return entryPoints(after, words).filter(({ key, line }) => {
    if (line!.waking) return !line!.waking.ids.some((id) => known.has(id))
    // A sleep noted at once with its end is one thing to tell, not two.
    return !known.has(key) && (!line!.ending || known.has(line!.key))
  })
}
