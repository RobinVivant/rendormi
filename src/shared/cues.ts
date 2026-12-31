import { MAX_CUE, NEEDS, type Cue, type Need, type NeedKind } from './types.ts'
import type { Waking } from './wakings.ts'

/** What the night screen shows now. */
export const cueNow = (cues: Cue[]): Cue | undefined => cues.findLast((c) => c.until === null)

/** What was on the night screen when he woke up. A night keeps it, whatever the plans became since. */
export const cueOf = (cues: Cue[], wakings: Pick<Waking, 'start' | 'end'>[]): Cue | undefined =>
  cues.findLast((c) => wakings.some((w) => c.at <= (w.end ?? w.start) && (c.until === null || c.until > w.start)))

/** At 3 am nobody reads a paragraph. */
const LONG = 160
const cutAt = (s: string, mark: RegExp) => s.split(mark).map((x) => x.trim()).filter(Boolean)
/** Glues short pieces back together, so a list of three words is not three choices. */
function pack(parts: string[]): string[] {
  const out: string[] = []
  for (const p of parts) {
    const last = out.at(-1)
    if (last !== undefined && last.length + p.length < LONG) out[out.length - 1] = `${last} ${p}`
    else out.push(p)
  }
  return out
}
/** The sentences of a plan, word for word. One that is too long, as speech often is, is cut at a pause, or between two words. */
export function sentences(text: string): string[] {
  return text.split('\n').flatMap((line) => cutAt(line.replace(/^\s*(?:[-–•*]|\d+[.)])\s+/, ''), /(?<=[.!?…])\s+(?=\S)/))
    .flatMap((s) => s.length <= LONG ? [s] : pack(cutAt(s, /(?<=[;:,])\s+/)))
    .flatMap((s) => s.length <= LONG ? [s] : pack(s.split(/\s+/)))
    .filter((s) => /\p{L}/u.test(s))
}

/** The chosen sentences in the order of the plan. « … » says that something between two of them was left out. */
export const phrase = (all: string[], chosen: number[]): string =>
  [...chosen].sort((a, b) => a - b).reduce((out, n, i, xs) => (i ? `${out}${n - xs[i - 1]! > 1 ? ' … ' : ' '}` : '') + all[n]!, '')
/** Every piece is there as it stands: nobody reads at night what a plan no longer says. */
export const isSaid = (words: string, sources: string[]): boolean => {
  const all = ` ${sources.flatMap(sentences).join(' ')} `
  return words.split(' … ').every((piece) => all.includes(` ${piece} `))
}
export const fits = (words: string) => words.length > 0 && words.length <= MAX_CUE

export const needNow = (needs: Need[]): Need | undefined => needs.at(-1)
/** Everything, until the consultant says otherwise. */
export const needed = (needs: Need[], kind: NeedKind) => needNow(needs)?.kinds.includes(kind) ?? true
const list = (xs: string[]) => xs.length > 1 ? `${xs.slice(0, -1).join(', ')} et ${xs.at(-1)}` : xs[0]!
/** « Les nuits et les siestes. Le reste est facultatif. » */
export function needWords(kinds: NeedKind[]): string {
  const all = Object.keys(NEEDS) as NeedKind[]
  if (all.every((k) => kinds.includes(k))) return 'Tout : les nuits, les siestes, les repas et le contexte.'
  const names: Record<NeedKind, string> = { siestes: 'les siestes', repas: 'les repas et les laits', contexte: 'le contexte' }
  const said = list(['les nuits', ...all.filter((k) => kinds.includes(k)).map((k) => names[k])])
  return `${said[0]!.toUpperCase()}${said.slice(1)}. Le reste est facultatif.`
}
