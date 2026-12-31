import type { Night } from './nights.ts'
import type { Waking } from './wakings.ts'
import { AMOUNTS, FOLLOWED, MEALS, MOODS, SETTLES, TAGS, WOKE, type Cue, type FoodEntry, type Settle, type SleepEntry } from './types.ts'
import { duration, hm, longDate, nightName } from './time.ts'
import { mlOf, milkWords } from './milk.ts'
import { noteWords } from './timeline.ts'

const how = (s: Settle[]) => s.map((x) => SETTLES[x].toLowerCase()).join(' + ')
const creche = (e: { data: { place?: string } }) => (e.data.place === 'creche' ? 'crèche' : '')
const list = (...xs: (string | false | undefined)[]) => xs.filter(Boolean).join(', ')

export function wakingLine(w: Waking): string {
  const time = w.startKnown ? hm(w.start) : `rendormi à ${hm(w.end ?? w.start)}`
  const length = !w.startKnown ? 'heure du réveil inconnue' : w.end === null ? 'durée inconnue' : duration(w.end - w.start)
  return `${list(time, length, how(w.how) || 'rendormissement non noté', w.mood && MOODS[w.mood].toLowerCase())}${w.text ? ` : ${w.text}` : ''}`
}

const napLine = (n: SleepEntry) => {
  const detail = list(n.end !== null && duration(n.end - n.start), creche(n), how(n.data.how ?? []), n.data.mood && WOKE[n.data.mood])
  return `${hm(n.start)}-${n.end === null ? '?' : hm(n.end)}${detail ? ` (${detail})` : ''}${n.data.text ? ` : ${n.data.text}` : ''}`
}
const foodLine = (f: FoodEntry) => {
  const { ml, text } = milkWords(f)
  return `- ${hm(f.start)} ${list(MEALS[f.data.meal], ml !== null && `${ml} ml`, f.data.amount && AMOUNTS[f.data.amount].toLowerCase(), creche(f))}${text ? ` : ${text}` : ''}`
}

export const longestText = (n: Night) =>
  n.longest ? `${n.longest.atLeast ? 'au moins ' : ''}${duration(n.longest.ms)}` : null

/** The daily message for WhatsApp. Only what was noted, and it says what was not. `spare`: nobody needs the naps any more, so their absence is not told. */
export function dailyText(n: Night, link?: string, { cue, spare }: { cue?: Cue; spare?: boolean } = {}): string {
  const out: string[] = [`*${nightName(n.date)}*`]
  if (n.asleepAt === null && !n.wakings.length) out.push(n.nightMilks.length ? 'Coucher et réveils non notés.' : 'Rien de noté.')
  else {
    out.push(`Endormi ${n.asleepAt === null ? '?' : hm(n.asleepAt)}${n.how.length ? ` (${how(n.how)})` : ''}, levé ${n.upAt === null ? '?' : hm(n.upAt)}${n.mood ? ` (${WOKE[n.mood]})` : ''}`)
    const c = n.wakings.length
    out.push(c ? `${c} réveil${c > 1 ? 's' : ''} :` : n.coverage === 'complete' ? 'Aucun réveil.' : 'Aucun réveil noté.')
    for (const w of n.wakings) out.push(`- ${wakingLine(w)}`)
    const longest = longestText(n)
    if (longest) out.push(`Plus long bloc : ${longest}`)
    if (cue && n.followed) out.push(`Prévu : « ${cue.text} » ${FOLLOWED[n.followed]}.`)
  }
  if (n.nightMilks.length) out.push(`Lait la nuit : ${n.nightMilks.map((f) => { const ml = mlOf(f); return `${hm(f.start)}${ml ? ` (${ml} ml)` : ''}` }).join(', ')}`)
  if (n.coverage !== 'complete') out.push(n.coverage === 'partial' ? '(nuit notée en partie)' : '(nuit pas encore confirmée)')

  out.push('', `*Journée du ${longDate(n.date)}*`)
  if (n.naps.some((x) => x.data.text)) out.push('Siestes :', ...n.naps.map((x) => `- ${napLine(x)}`))
  else if (n.naps.length) out.push(`Siestes : ${n.naps.map(napLine).join(', ')}`)
  else if (n.napsCoverage === 'complete') out.push('Pas de sieste.')
  else if (!spare) out.push('Siestes : rien de noté.')
  if (!spare && n.naps.length && n.napsCoverage !== 'complete') out.push('(il manque peut-être des siestes)')
  if (n.food.length) out.push('Repas :', ...n.food.map(foodLine))
  const notes = n.notes.filter((x) => noteWords(x))
  if (n.tags.length) out.push(`Contexte : ${n.tags.map((t) => TAGS[t].toLowerCase()).join(', ')}`)
  if (notes.length) out.push('Remarques :', ...notes.map((x) => `- ${noteWords(x)}${creche(x) ? ' (crèche)' : ''}`))
  if (link) out.push('', `Détail : ${link}`)
  return out.join('\n')
}
