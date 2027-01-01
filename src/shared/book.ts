import { diff } from './entry.ts'
import { wordsFor, type Words } from './child.ts'
import { HOUR, MIN, addDays, dateOf, hm, instant, local, longDate, nightOf } from './time.ts'
import { AMOUNTS, FOLLOWED, MEALS, MOODS, SETTLES, TAGS, type Coverage, type Entry, type EntryInput, type Op, type Patch, type Plan, type Snapshot, type WakeEntry } from './types.ts'
import { editWaking, readWakings, type Waking } from './wakings.ts'
import type { Cell, Column, Grid, Page, Read, Table } from './xlsx.ts'

/**
 * A whole journal as sheets someone can read, and back. Written the way the app says it: the night of a date, then hours.
 * What comes back is compared with the journal as it is, and only the differences leave.
 */

/** `gone`: what was deleted from it. Only the consultant is told, to choose whether a file may bring it back. */
export type Journal = Snapshot & { gone?: string[] }
/** `by`: who had noted it. */
export type Carried = Op & { by?: string }

const COVERED: Record<Coverage, string> = { complete: 'Complète', partial: 'Il en manque' }
const PLACES = { maison: 'Maison', creche: 'Crèche' }
const SORTS = { consigne: 'Consigne', question: 'Question' }

interface Field extends Column { key: string }
type Name = 'nuits' | 'reveils' | 'siestes' | 'repas' | 'remarques' | 'relus' | 'consignes' | 'reponses'
const REF: Field = { key: 'id', title: 'Référence', width: 30, small: true }
const note = (title: string): Field => ({ key: 'text', title, width: 46 }), by: Field = { key: 'by', title: 'Noté par', width: 14 }
function sheets({ fem }: Words): Record<Name, { name: string; fields: Field[] }> {
  const time = (key: string, title: string): Field => ({ key, title, width: 11, kind: 'time' }), day = (title: string): Field => ({ key: 'day', title, width: 18, kind: 'date' })
  const lasted: Field = { key: 'lasted', title: 'Durée', width: 11, kind: 'span', soft: true }
  const how = (title: string): Field => ({ key: 'how', title, width: 20 }), mood = (title: string): Field => ({ key: 'mood', title, width: 14, choices: Object.values(MOODS) })
  const place: Field = { key: 'place', title: 'Lieu', width: 11, choices: Object.values(PLACES) }
  return {
    nuits: { name: 'Nuits', fields: [day('Nuit du'), time('start', `Endormi${fem}`), time('end', `Levé${fem}`), lasted, { key: 'wakings', title: 'Réveils', width: 10, kind: 'number', soft: true }, { key: 'awake', title: `Éveillé${fem} en tout`, width: 12, kind: 'span', soft: true },
      { key: 'read', title: 'Nuit relue', width: 13, soft: true }, how(`Endormi${fem} comment`), mood(`Réveillé${fem} comment`), note('Remarque'), by, REF] },
    reveils: { name: 'Réveils', fields: [day('Nuit du'), time('start', `Réveillé${fem}`), time('end', `Rendormi${fem}`), lasted, how(`Rendormi${fem} comment`), mood('Humeur'), note('Remarque'), by, REF] },
    siestes: { name: 'Siestes', fields: [day('Jour'), time('start', `Endormi${fem}`), time('end', `Réveillé${fem}`), lasted, place, how(`Endormi${fem} comment`), mood(`Réveillé${fem} comment`), note('Remarque'), by, REF] },
    repas: { name: 'Repas', fields: [day('Jour'), time('start', 'Heure'), { key: 'meal', title: 'Repas', width: 16, choices: Object.values(MEALS) }, { key: 'amount', title: 'Appétit', width: 14, choices: Object.values(AMOUNTS) }, { key: 'ml', title: 'Lait bu, en ml', width: 11, kind: 'number' }, place, note('Remarque'), by, REF] },
    remarques: { name: 'Remarques', fields: [day('Jour'), time('start', 'Heure'), note('Remarque'), { key: 'tags', title: 'Contexte', width: 22 }, { key: 'temp', title: 'Chambre, en °C', width: 12, kind: 'number' }, place, by, REF] },
    relus: { name: 'Jours relus', fields: [day('Jour'), { key: 'night', title: 'Nuit', width: 15, choices: Object.values(COVERED) }, { key: 'naps', title: 'Siestes', width: 15, choices: Object.values(COVERED) }, { key: 'followed', title: 'Ce qui était prévu', width: 20, choices: Object.values(FOLLOWED) }] },
    consignes: { name: 'Consignes', fields: [{ ...day('À partir du') }, note('Consigne'), { key: 'sort', title: 'Sorte', width: 12, choices: Object.values(SORTS) }, { key: 'at', title: 'Écrite le', width: 20, kind: 'stamp' }, { ...by, title: 'Écrite par' }, { key: 'until', title: 'Jusqu’au', width: 18, kind: 'date' }, { key: 'done', title: 'Terminée le', width: 20, kind: 'stamp' },
      { key: 'about', title: 'Sur le réveil du', width: 20, kind: 'stamp' }, { key: 'before', title: 'Versions d’avant', width: 40, soft: true }, REF] },
    reponses: { name: 'Réponses', fields: [{ key: 'at', title: 'Le', width: 20, kind: 'stamp' }, note('Réponse'), { ...by, title: 'Écrite par' }, { key: 'plan', title: 'À la consigne', width: 40, soft: true }, { key: 'to', title: 'Référence de la consigne', width: 30, small: true }, REF] },
  }
}

/* Out */

const DAYS = 25569
const dayOf = (date: string) => Date.parse(date) / (24 * HOUR) + DAYS
const hourOf = (ts: number) => local(ts).minutes / 1440
const stampOf = (ts: number) => dayOf(dateOf(ts)) + hourOf(ts)
const list = <K extends string>(keys: K[] | undefined, names: Record<K, string>) => keys?.map((k) => names[k]).join(', ') ?? null
/** In the order they come. */
function groups<T>(all: T[], key: (t: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const t of all) { const k = key(t), list = out.get(k); if (list) list.push(t); else out.set(k, [t]) }
  return out
}
/** What was noted of each waking, put together night by night, as the app does. */
function wakingsOf(entries: Entry[]): { night: string; w: Waking; by: string[] }[] {
  const nights = groups(entries.filter((e): e is WakeEntry => e.kind === 'wake'), (e) => nightOf(e.start))
  return [...nights].sort(([a], [b]) => a < b ? -1 : 1).flatMap(([night, of]) => readWakings(of).map((w) => ({ night, w, by: [...new Set(of.filter((e) => w.ids.includes(e.id)).map((e) => e.author))] })))
}

export function toBook(data: Journal, now: number): (Table | Page)[] {
  const words = wordsFor(data.girl), all = sheets(words), { entries } = data
  const fill = (name: Name, rows: Record<string, Cell | undefined>[]): Table => ({ name: all[name].name, columns: all[name].fields, rows: rows.map((r) => all[name].fields.map((f) => r[f.key] ?? null)) })
  /** From one written hour to the other. The two nights clocks change, hours alone would be wrong. */
  const between = (start: number, end: number) => { const apart = (end - start) / (24 * HOUR), seen = (hourOf(end) - hourOf(start) + 1) % 1; return Math.abs(apart - seen) > 0.02 ? { apart } : { seen } }
  /** Excel works it out again when an hour changes. */
  const lasted = (start: number | null, end: number | null, n: number): Cell => {
    const at = n + 2, { apart, seen = '' } = start === null || end === null ? {} : between(start, end)
    return apart ?? { f: `IF(OR(B${at}="",C${at}=""),"",MOD(C${at}-B${at},1))`, v: seen }
  }
  const sorted = [...entries].sort((a, b) => a.start - b.start), wakings = wakingsOf(entries), R = `'${all.reveils.name}'!`
  const kind = <K extends Entry['kind']>(k: K) => sorted.filter((e): e is Extract<Entry, { kind: K }> => e.kind === k)
  const reveils = fill('reveils', wakings.map(({ night, w, by }, n) => ({
    day: dayOf(night), start: w.startKnown ? hourOf(w.start) : null, end: w.end === null ? null : hourOf(w.end), lasted: lasted(w.startKnown ? w.start : null, w.end, n),
    how: list(w.how, words.settles), mood: w.mood && MOODS[w.mood], text: w.text, by: by.join(', '), id: w.ids.join(' '),
  })))
  const nuits = fill('nuits', kind('sleep').filter((e) => e.data.type === 'nuit').map((e, n) => {
    const night = nightOf(e.start), of = wakings.filter((w) => w.night === night), at = n + 2, known = of.every(({ w }) => w.startKnown && w.end !== null), covered = data.days.find((d) => d.date === night)?.night
    return {
      day: dayOf(night), start: hourOf(e.start), end: e.end === null ? null : hourOf(e.end), lasted: lasted(e.start, e.end, n),
      wakings: { f: `COUNTIF(${R}$A:$A,A${at})`, v: of.length },
      awake: { f: `IF(COUNTIFS(${R}$A:$A,A${at},${R}$D:$D,"")>0,"",SUMIF(${R}$A:$A,A${at},${R}$D:$D))`, v: known ? of.reduce((sum, { w }) => { const { apart, seen } = between(w.start, w.end!); return sum + (apart ?? seen!) }, 0) : '' },
      read: { f: `IFERROR(VLOOKUP(A${at},'${all.relus.name}'!$A:$B,2,FALSE)&"","")`, v: covered ? COVERED[covered] : '' },
      how: list(e.data.how, words.settles), mood: e.data.mood && MOODS[e.data.mood], text: e.data.text, by: e.author, id: e.id,
    }
  }))
  const siestes = fill('siestes', kind('sleep').filter((e) => e.data.type === 'sieste').map((e, n) => ({
    day: dayOf(dateOf(e.start)), start: hourOf(e.start), end: e.end === null ? null : hourOf(e.end), lasted: lasted(e.start, e.end, n), place: e.data.place && PLACES[e.data.place],
    how: list(e.data.how, words.settles), mood: e.data.mood && MOODS[e.data.mood], text: e.data.text, by: e.author, id: e.id,
  })))
  const repas = fill('repas', kind('food').map((e) => ({
    day: dayOf(dateOf(e.start)), start: hourOf(e.start), meal: MEALS[e.data.meal], amount: e.data.amount && AMOUNTS[e.data.amount], ml: e.data.ml, place: e.data.place && PLACES[e.data.place], text: e.data.text, by: e.author, id: e.id,
  })))
  const remarques = fill('remarques', kind('note').map((e) => ({
    day: dayOf(dateOf(e.start)), start: hourOf(e.start), text: e.data.text, tags: list(e.data.tags, TAGS), temp: e.data.temp, place: e.data.place && PLACES[e.data.place], by: e.author, id: e.id,
  })))
  const relus = fill('relus', [...data.days].sort((a, b) => a.date < b.date ? -1 : 1).map((d) => ({ day: dayOf(d.date), night: d.night && COVERED[d.night], naps: d.naps && COVERED[d.naps], followed: d.followed && FOLLOWED[d.followed] })))
  const short = (s: string) => s.length > 90 ? `${s.slice(0, 89).trimEnd()}…` : s
  const consignes = fill('consignes', data.plans.map((p) => {
    const waking = p.about ? wakings.find(({ w }) => w.ids.includes(p.about!)) : undefined
    return {
      day: dayOf(p.from), text: p.text, sort: p.asks ? SORTS.question : SORTS.consigne, at: p.log[0] && stampOf(p.log[0].at), by: p.author, until: p.until && dayOf(p.until), done: p.done && stampOf(p.done.at), about: waking && stampOf(waking.w.start),
      before: p.log.slice(0, -1).map((v) => `${longDate(dateOf(v.at))}, ${v.author} : ${v.text}`).join('\n'), id: p.id,
    }
  }))
  const reponses = fill('reponses', data.plans.flatMap((p) => p.replies.map((r) => ({ at: stampOf(r.at), text: r.text, by: r.author, plan: short(p.text), to: p.id, id: r.id }))))

  const stamp = (title: string): Column => ({ title, width: 20, kind: 'stamp', soft: true })
  const cues: Table = { name: 'Phrases de la nuit', soft: true, columns: [stamp('Affichée le'), stamp('Retirée le'), { title: 'Phrase', width: 60, soft: true }, { title: 'Choisie par', width: 16, soft: true }], rows: data.cues.map((c) => [stampOf(c.at), c.until === null ? null : stampOf(c.until), c.text, c.author]) }
  const files: Table = {
    name: 'Documents et voix', soft: true, columns: [stamp('Ajouté le'), { title: 'Sorte', width: 14, soft: true }, { title: 'Nom, ou ce qui est dit', width: 60, soft: true }, { title: 'Minutes et secondes', width: 14, soft: true }, { title: 'Ajouté par', width: 16, soft: true }],
    rows: [...data.docs.map((d) => ({ at: d.addedAt, row: [stampOf(d.addedAt), d.type === 'application/pdf' ? 'PDF' : 'Photo', d.name, null, d.author] as Cell[] })),
      ...data.voices.map((v) => ({ at: v.addedAt, row: [stampOf(v.addedAt), 'Note vocale', v.text, `${Math.floor(v.seconds / 60)}:${String(Math.round(v.seconds) % 60).padStart(2, '0')}`, v.author] as Cell[] }))].sort((a, b) => a.at - b.at).map((x) => x.row),
  }
  const dates = [...sorted.map((e) => dateOf(e.start)), ...data.days.map((d) => d.date)].sort(), coach = data.me.role === 'coach'
  const tables = [nuits, reveils, siestes, repas, remarques, relus, consignes, reponses, ...[cues, files].filter((t) => t.rows.length)]
  const ABOUT: Record<string, string> = {
    [nuits.name]: `Une ligne par nuit, à la date du coucher. Le nombre de réveils et la durée se calculent seuls.`, [reveils.name]: 'Un réveil par ligne, à la date de la nuit : 3 h du matin est encore la nuit de la veille.',
    [siestes.name]: 'Une sieste par ligne.', [repas.name]: 'Repas et laits, à leur heure.', [remarques.name]: 'Ce qui a été raconté, le contexte du jour, la température de la chambre.',
    [relus.name]: 'Ce que les parents ont confirmé : la nuit ou les siestes sont notées en entier, ou il en manque.', [consignes.name]: 'Consignes et questions, avec leur date de départ.', [reponses.name]: 'Ce qui a été répondu sous chaque consigne.',
    [cues.name]: 'Ce qui s’est affiché sur l’écran de nuit.', [files.name]: 'La liste seulement : les photos, les PDF et les enregistrements restent dans l’app.',
  }
  const read: Page = { name: READ, lines: [
    { as: 'title', text: 'Journal de sommeil' },
    { as: 'pair', text: CHILD, value: data.child ?? '' },
    { as: 'pair', text: 'Période', value: dates.length ? `du ${full(dates[0]!)} au ${full(dates.at(-1)!)}` : 'rien de noté pour l’instant' },
    { as: 'pair', text: 'Fichier fait le', value: `${full(dateOf(now))} à ${hm(now)}, par ${data.me.person}` },
    { as: 'head', text: 'Les feuilles' },
    ...tables.map((t) => ({ as: 'pair' as const, text: t.name, value: ABOUT[t.name]! })),
    { as: 'head', text: 'Pour s’y retrouver' },
    { as: 'text', text: 'Une colonne au titre gris se calcule seule, ou sert à l’app. Il n’y a rien à y écrire.' },
    { as: 'text', text: 'Les heures sont celles de Paris.' },
    { as: 'text', text: 'Ce fichier parle d’un enfant. Range-le et envoie-le avec soin.' },
    { as: 'head', text: 'Corriger, puis importer' },
    ...(coach ? [
      'Corrige une case, ou ajoute une ligne en bas d’une feuille. Dans le journal de cette famille, ouvre ensuite les réglages, puis « Importer un fichier ».',
      'Avant d’écrire quoi que ce soit, l’app te montre ce qui va changer.',
      'Pour une nouvelle ligne, laisse la case « Référence » vide. Sur les autres, n’y touche pas : elle dit à l’app de quelle ligne il s’agit.',
      'Quand il y a plusieurs réponses, sépare-les par une virgule : « Bras, Tétine ».',
      'Effacer une ligne ici n’efface rien dans le journal.',
    ] : ['Seule la conseillère peut importer ce fichier dans un journal.']).map((text) => ({ as: 'text' as const, text })),
  ] }
  return [read, ...tables]
}
const READ = 'À lire', CHILD = 'Enfant'
const full = (date: string) => `${longDate(date)} ${date.slice(0, 4)}`.replace(/ 1 /, ' 1er ')
export const fileName = (child: string | undefined, now: number) => `${(child ?? 'Journal').replace(/[/\\:*?"<>|]/g, '-')}, journal du ${full(dateOf(now)).replace(/^\S+ /, '')}.xlsx`

/* In */

export interface Line { sheet: string; row: number; what: string }
export interface Wanted {
  /** Whose journal the file says it is. */
  child: string | null
  ops: Carried[]
  /** What was deleted from the journal and is still in the file. Brought back only if she asks. */
  back: Carried[]
  /** How many lines of each sheet are new. */
  added: [sheet: string, n: number][]; changed: Line[]; returning: number; same: number; problems: Line[]
}
/** Something a line says that cannot be read, told as it is to whoever typed it. */
class Bad extends Error {}
const bad = (what: string): never => { throw new Bad(what) }

const flat = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim()
const tidy = (s: string) => s.replace(/\r\n?/g, '\n').trim()
const two = (n: number) => String(n).padStart(2, '0')
const MONTHS = ['janv', 'fevr', 'mars', 'avr', 'mai', 'juin', 'juil', 'aout', 'sept', 'oct', 'nov', 'dec']
/** A cell with a date, or one typed as words: « 05/01/2027 », « 5 janv. 2027 ». */
function readDay(x: string | number, shift: number): string {
  if (typeof x === 'number') {
    const date = x > 36_000 - shift && x < 73_000 ? new Date((Math.floor(x + shift + 1e-6) - DAYS) * 24 * HOUR).toISOString().slice(0, 10) : ''
    return date || bad('cette date ne se lit pas')
  }
  const s = flat(x), iso = s.match(/(20\d\d)-(\d\d)-(\d\d)/), fr = s.match(/(\d{1,2})[/.-](\d{1,2})[/.-](20\d\d|\d\d)(?!\d)/), word = s.match(/(\d{1,2})(?:er)? ([a-z]{3,})\.? (20\d\d)/)
  const date = iso ? iso[0] : fr ? `${fr[3]!.padStart(4, '20')}-${two(Number(fr[2]))}-${two(Number(fr[1]))}` : word ? `${word[3]}-${two(MONTHS.findIndex((m) => word[2]!.startsWith(m)) + 1)}-${two(Number(word[1]))}` : ''
  // The 31st of February is a date for nobody.
  return Number.isNaN(Date.parse(date)) || new Date(Date.parse(date)).toISOString().slice(0, 10) !== date ? bad(`la date « ${x} » ne se lit pas`) : date
}
/** « 19:40 », « 19h40 », « 7 h », or an hour as Excel counts it: a part of a day. */
function readHour(x: string | number): string {
  if (typeof x === 'number') {
    // « 19 » typed without minutes is nineteen days for Excel.
    if (Number.isInteger(x) && x > 0 && x < 1000) return bad(`l’heure « ${x} » ne se lit pas : ajoute les minutes, comme « 19:40 »`)
    const minutes = Math.round((x - Math.floor(x)) * 1440) % 1440
    return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`
  }
  const [, h, m] = flat(x).match(/(?:^|\s)(\d{1,2})\s*[:h]\s*(\d{2})?(?::\d{2})?$/) ?? []
  return h && Number(h) < 24 && Number(m ?? 0) < 60 ? `${two(Number(h))}:${m ?? '00'}` : bad(`l’heure « ${x} » ne se lit pas`)
}
const number = (x: string | number, min: number, max: number, what: string) => {
  const n = typeof x === 'number' ? x : parseFloat(x.replace(',', '.'))
  return n >= min && n <= max ? Math.round(n * 10) / 10 : bad(`${what} doit être entre ${min} et ${max}`)
}
const choice = <K extends string>(x: string | number, ...names: Partial<Record<K, string>>[]): K => {
  const s = flat(String(x)), found = names.flatMap((n) => Object.entries(n) as [K, string][]).find(([k, name]) => flat(name) === s || k === s)
  return found?.[0] ?? bad(`« ${x} » n’est pas un des choix : ${Object.values(names[0]!).join(', ')}`)
}
const choices = <K extends string>(x: string | number, ...names: Record<K, string>[]) => [...new Set(String(x).split(/[,;/+\n]/).filter((s) => s.trim()).map((s) => choice<K>(s, ...names)))]
const words2000 = (x: string | number) => { const s = tidy(String(x)); return s.length > 2000 ? bad('ce texte dépasse 2000 lettres') : s }

/** The moments a clock in Paris shows this hour that day: two on the night it goes back, none for an hour it jumps over. */
const moments = (date: string, hour: string) => { const ts = instant(date, hour); return [ts - HOUR, ts, ts + HOUR].filter((t) => hm(t) === hour && dateOf(t) === date) }
const first = (all: number[], hour: string) => all[0] ?? bad(`${hour} n’existe pas ce jour-là : l’heure a changé`)
/** The next time a clock shows this hour. */
const since = (start: number, hour: string) => Math.max(start, first([dateOf(start), addDays(dateOf(start), 1)].flatMap((d) => moments(d, hour)).filter((t) => t > start - MIN), hour))
/** Two hours typed the wrong way round make a whole day. */
const credible = (start: number, end: number | null, most: number) => end !== null && end - start > most * HOUR ? bad(`cela ferait ${Math.floor((end - start) / HOUR)} h, vérifie les deux heures`) : end
const empty = (x: unknown) => x === undefined || x === null || x === '' || (Array.isArray(x) && !x.length)
const minute = (ts: number) => `${dateOf(ts)} ${hm(ts)}`

export function readBook(grids: Grid[], data: Journal, now: number): Wanted {
  const out: Wanted = { child: null, ops: [], back: [], added: [], changed: [], returning: 0, same: 0, problems: [] }
  const gone = new Set(data.gone), he = sheets(wordsFor(false)), she = sheets(wordsFor(true))
  const named = grids.find((g) => flat(g.name) === flat(READ))?.rows.find((r) => typeof r[0] === 'string' && flat(r[0]) === flat(CHILD))?.[1]
  out.child = named === undefined || named === null ? null : String(named).trim()

  type Row = { [key: string]: Read | undefined }
  type Doing = { sheet: string; row: number; titles: Record<string, string>; shift: number }
  /** Reads a sheet line by line. A column that was taken out says nothing; an empty cell says there is nothing. */
  const each = (name: Name, work: (r: Row, at: Doing) => void) => {
    const { name: sheet, fields } = he[name], grid = grids.find((g) => flat(g.name) === flat(sheet))
    if (!grid) return
    const where = (r: Read[]) => fields.map((f, i) => r.findIndex((x) => typeof x === 'string' && [f.title, she[name].fields[i]!.title].some((t) => flat(t) === flat(x))))
    const top = grid.rows.slice(0, 10).findIndex((r) => where(r).filter((i) => i >= 0).length >= 2)
    if (top < 0) return void out.problems.push({ sheet, row: 1, what: 'les titres des colonnes ont disparu, cette feuille n’est pas lue' })
    const columns = where(grid.rows[top]!), titles = Object.fromEntries((data.girl ? she : he)[name].fields.map((f) => [f.key, f.title])), before = new Map<string, number>()
    for (const [n, cells] of grid.rows.entries()) {
      if (n <= top) continue
      const row: Row = Object.fromEntries(fields.map((f, i) => { const x = columns[i]! < 0 ? undefined : cells[columns[i]!] ?? null; return [f.key, typeof x === 'string' && !x.trim() ? null : x] }))
      // Emptied, or only its reference left.
      if (fields.every((f) => f.soft || f.small || f.key === 'by' || (row[f.key] ?? null) === null)) continue
      try {
        if (row.id) {
          const id = String(row.id).trim(), twin = before.get(id)
          if (twin) bad(`même référence que la ligne ${twin} : vide cette case pour en faire une nouvelle ligne`)
          before.set(id, n + 1)
        }
        work(row, { sheet, row: n + 1, titles, shift: grid.shift })
      } catch (e) {
        if (!(e instanceof Bad)) throw e
        out.problems.push({ sheet, row: n + 1, what: e.message })
      }
    }
  }
  const needed = (x: Read | undefined, what: string) => x ?? bad(`il manque ${what}`)
  const person = (x: Read | undefined) => x ? String(x).split(',')[0]!.replace(/\s+/g, ' ').trim().slice(0, 40) || undefined : undefined
  const op = (o: Op extends infer O ? O extends Op ? Omit<O, 'id'> : never : never, by?: string) => ({ ...o, id: crypto.randomUUID(), ...(by && { by }) }) as Carried
  const counts = new Map<string, number>()
  const add = (at: Doing, deleted: boolean, ...ops: Carried[]) => { if (deleted) { out.back.push(...ops); out.returning++ } else { out.ops.push(...ops); counts.set(at.sheet, (counts.get(at.sheet) ?? 0) + 1) } }
  const change = (at: Doing, fields: string[], ...ops: Carried[]) => { out.ops.push(...ops); out.changed.push({ sheet: at.sheet, row: at.row, what: [...new Set(fields.map((f) => at.titles[f] ?? at.sheet))].join(', ') }) }
  /** The name it had, if this journal never knew it: what was said about it still finds it. */
  const idFor = (ref: string | undefined) => ref && /^[\w-]{1,64}$/.test(ref) && !gone.has(ref) && !taken.has(ref) ? (taken.add(ref), ref) : crypto.randomUUID()
  const taken = new Set<string>([...data.entries.map((e) => e.id), ...data.plans.flatMap((p) => [p.id, ...p.replies.map((r) => r.id)])])
  /** Every line the file names, on any sheet. */
  const refs = new Set(grids.flatMap(({ rows }) => {
    const i = rows.slice(0, 10).map((r) => r.findIndex((x) => typeof x === 'string' && flat(x) === flat(REF.title))).find((i) => i >= 0)
    return i === undefined ? [] : rows.flatMap((r) => String(r[i] ?? '').trim().split(/\s+/))
  }))
  /** What the file means by a line: the one it names, or one that says the same moment and that no other line names. */
  const finder = <T,>(all: T[], ids: (t: T) => string[], key: (t: T) => string) => {
    const byId = new Map(all.flatMap((t) => ids(t).map((id) => [id, t] as const))), byKey = groups(all.filter((t) => !ids(t).some((id) => refs.has(id))), key)
    return (ref: string[], k: () => string): T | undefined => ref.map((id) => byId.get(id)).find(Boolean) ?? byKey.get(k())?.shift()
  }
  const refOf = (r: Row) => r.id ? String(r.id).trim().split(/\s+/) : []
  const past = (ts: number) => ts > now ? bad('c’est dans le futur') : ts
  /** What was there stays as it was written, when the cell says the same. */
  const said = <T,>(r: Row, key: string, was: T | undefined, read: (x: string | number) => T): T | undefined => {
    const x = r[key]
    if (x === undefined) return was
    const next = x === null ? undefined : read(x)
    return (empty(was) && empty(next)) || (typeof was === 'string' && typeof next === 'string' && tidy(was) === tidy(next)) ? was : next
  }
  const settles = [data.girl ? wordsFor(true).settles : SETTLES, SETTLES, wordsFor(true).settles]

  const entries = finder(data.entries.filter((e) => e.kind !== 'wake'), (e) => [e.id], (e) => `${e.kind}${e.kind === 'sleep' ? e.data.type : ''} ${minute(e.start)}`)
  const entry = (r: Row, at: Doing, kind: 'sleep' | 'food' | 'note', type: 'nuit' | 'sieste' | '', details: (was: Record<string, never>) => object) => {
    const date = readDay(needed(r.day, type === 'nuit' ? 'la date de la nuit' : 'le jour'), at.shift), hour = readHour(needed(r.start, 'l’heure de début'))
    const typed = first(moments(type === 'nuit' && hour < '12:00' ? addDays(date, 1) : date, hour), hour), ref = refOf(r)
    const was = entries(ref, () => `${kind}${type} ${minute(typed)}`)
    if (was && was.kind !== kind) bad('cette référence est celle d’autre chose')
    const start = was && minute(was.start) === minute(typed) ? was.start : past(typed)
    const over = r.end === undefined ? was?.end ?? null : r.end === null ? null : readHour(r.end)
    const end = typeof over !== 'string' ? over : was && was.end !== null && start === was.start && hm(was.end) === over ? was.end : past(credible(start, since(start, over), type === 'nuit' ? 18 : 8)!)
    const d = { ...was?.data, ...details((was?.data ?? {}) as Record<string, never>) }, next = { id: was?.id ?? '', kind, start, end: kind === 'sleep' ? end : was?.end ?? null, data: d } as EntryInput
    if (was) {
      const set = diff(was, next)
      if (!set) return void out.same++
      return change(at, touched(set), op({ type: 'entry.patch', at: now, entryId: was.id, kind, set }))
    }
    const deleted = ref.some((id) => gone.has(id))
    add(at, deleted, op({ type: 'entry.put', at: Math.min(now, next.end ?? start), entry: { ...next, id: idFor(ref[0]) } }, person(r.by)))
  }
  const touched = (set: Patch) => [...Object.keys(set).filter((k) => k !== 'data'), ...Object.keys(set.data ?? {})]
  const how = (r: Row, was: Record<string, never>) => said(r, 'how', was.how, (x) => choices(x, ...settles) as never), mood = (r: Row, was: Record<string, never>) => said(r, 'mood', was.mood, (x) => choice(x, MOODS) as never)
  const text = (r: Row, was: Record<string, never>) => said(r, 'text', was.text, (x) => words2000(x) as never), place = (r: Row, was: Record<string, never>) => said(r, 'place', was.place, (x) => choice(x, PLACES) as never)
  each('nuits', (r, at) => entry(r, at, 'sleep', 'nuit', (was) => ({ type: 'nuit', ...(was.type === 'sieste' && { place: undefined }), how: how(r, was), mood: mood(r, was), text: text(r, was) })))
  each('siestes', (r, at) => entry(r, at, 'sleep', 'sieste', (was) => ({ type: 'sieste', place: place(r, was), how: how(r, was), mood: mood(r, was), text: text(r, was) })))
  each('repas', (r, at) => entry(r, at, 'food', '', (was) => ({
    meal: r.meal === undefined ? was.meal ?? bad('il manque le repas') : choice(needed(r.meal, 'le repas'), MEALS), amount: said(r, 'amount', was.amount, (x) => choice(x, AMOUNTS) as never), ml: said(r, 'ml', was.ml, (x) => Math.round(number(x, 1, 1000, 'le lait bu')) as never), place: place(r, was), text: text(r, was),
  })))
  each('remarques', (r, at) => (r.text ?? r.tags ?? r.temp ?? null) === null && !r.id ? bad('il n’y a rien à noter') : entry(r, at, 'note', '', (was) => ({
    text: text(r, was) ?? '', tags: said(r, 'tags', was.tags, (x) => choices(x, TAGS) as never), temp: said(r, 'temp', was.temp, (x) => number(x, 5, 40, 'la température') as never), place: place(r, was),
  })))

  const noted = wakingsOf(data.entries), wakings = finder(noted, ({ w }) => w.ids, ({ w }) => minute(w.start)), fresh = new Map<string, string>()
  each('reveils', (r, at) => {
    const night = readDay(needed(r.day, 'la date de la nuit'), at.shift), ref = refOf(r), moment = (hour: string) => first(moments(hour < '12:00' ? addDays(night, 1) : night, hour), hour)
    // Midnight is a zero.
    const from = (r.start ?? null) === null ? null : readHour(r.start!), to = (r.end ?? null) === null ? null : readHour(r.end!)
    if (!from && !to) bad('il manque une heure')
    const typed = from ? moment(from) : moment(to!), was = wakings(ref, () => minute(typed))?.w
    const how = said(r, 'how', was?.how, (x) => choices(x, ...settles)), mood = said(r, 'mood', was?.mood, (x) => choice(x, MOODS)), text = said(r, 'text', was?.text, words2000)
    if (!was) {
      const start = past(typed), end = to ? past(from ? credible(start, since(start, to), 8)! : start) : null, id = idFor(ref[0])
      fresh.set(minute(start), id)
      const entry = { id, kind: 'wake' as const, start, end, data: { how, mood, text, unknownStart: from ? undefined : true } }
      return add(at, ref.some((x) => gone.has(x)), op({ type: 'entry.put', at: Math.min(now, end ?? start), entry }, person(r.by)))
    }
    if (r.start === null && was.startKnown) bad('une heure déjà notée ne s’efface pas d’ici')
    if (r.end === null && was.end !== null) bad('une heure déjà notée ne s’efface pas d’ici')
    const start = from && (!was.startKnown || minute(was.start) !== minute(typed)) ? past(typed) : undefined
    const end = to && (was.end === null || hm(was.end) !== to || (start !== undefined && was.end < start)) ? past(credible(start ?? was.start, since(start ?? was.start, to), 8)!) : undefined
    const set = { ...(start !== undefined && { start }), ...(end !== undefined && { end }), ...(how !== was.how && JSON.stringify(how ?? []) !== JSON.stringify(was.how) && { how: how ?? [] }), ...(mood !== was.mood && { mood: mood ?? null }), ...(text !== was.text && { text: text ?? '' }) }
    if (!Object.keys(set).length) return void out.same++
    change(at, Object.keys(set), ...editWaking(was, data.entries, set).map(({ entry, set }) => op({ type: 'entry.patch', at: now, entryId: entry.id, kind: 'wake', set })))
  })

  each('relus', (r, at) => {
    const date = readDay(needed(r.day, 'le jour'), at.shift), was = data.days.find((d) => d.date === date)
    past(instant(date, '00:00'))
    const night = r.night ? choice<Coverage>(r.night, COVERED) : undefined, naps = r.naps ? choice<Coverage>(r.naps, COVERED) : undefined, followed = r.followed ? choice(r.followed, FOLLOWED) : undefined
    const set = { ...(night && night !== was?.night && { night }), ...(naps && naps !== was?.naps && { naps }), ...(followed && followed !== was?.followed && { followed }) }
    if (!Object.keys(set).length) return void out.same++
    // Said when that night was over, so that it is no news today.
    if (!was) return add(at, false, op({ type: 'day.put', at: Math.min(now, instant(addDays(date, 1), '12:00')), date, ...set }))
    change(at, Object.keys(set), op({ type: 'day.put', at: now, date, ...set }))
  })

  const plans = finder(data.plans, (p) => [p.id], (p) => `${p.from} ${flat(p.text)}`), called = new Map<string, string>(data.plans.map((p) => [p.id, p.id]))
  const moment = (x: string | number, shift: number) => { const hour = readHour(x); return first(moments(readDay(x, shift), hour), hour) }
  each('consignes', (r, at) => {
    const from = readDay(needed(r.day, 'la date de départ'), at.shift), text = words2000(needed(r.text, 'la consigne')), ref = refOf(r)
    const was: Plan | undefined = plans(ref, () => `${from} ${flat(text)}`)
    const asks = r.sort ? choice<keyof typeof SORTS>(r.sort, SORTS) === 'question' : Boolean(was?.asks), until = r.until === undefined ? was?.until : r.until === null ? undefined : readDay(r.until, at.shift), done = r.done === undefined ? was?.done?.at : r.done === null ? undefined : past(moment(r.done, at.shift))
    if (was) {
      if (ref[0]) called.set(ref[0], was.id)
      const put = [from !== was.from && 'day', text !== tidy(was.text) && 'text', asks !== Boolean(was.asks) && 'sort'].filter((x) => x !== false), mark = [until !== was.until && 'until', Boolean(done) !== Boolean(was.done) && 'done'].filter((x) => x !== false)
      if (!put.length && !mark.length) return void out.same++
      return change(at, [...put, ...mark], ...(put.length ? [op({ type: 'plan.put', at: now, plan: { id: was.id, from, text: put.includes('text') ? text : was.text, asks } })] : []),
        ...(mark.length ? [op({ type: 'plan.mark', at: now, planId: was.id, ...(mark.includes('until') && { until: until ?? null }), ...(mark.includes('done') && { done: Boolean(done) }) })] : []))
    }
    const id = idFor(ref[0]), by = person(r.by), written = r.at ? past(moment(r.at, at.shift)) : now, waking = r.about ? minute(moment(r.about, at.shift)) : undefined
    if (ref[0]) called.set(ref[0], id)
    const about = waking && (fresh.get(waking) ?? noted.find(({ w }) => minute(w.start) === waking)?.w.ids[0])
    add(at, ref.some((x) => gone.has(x)), op({ type: 'plan.put', at: written, plan: { id, from, text, asks, about: about || undefined } }, by), ...(until ? [op({ type: 'plan.mark', at: written, planId: id, until }, by)] : []), ...(done ? [op({ type: 'plan.mark', at: Math.max(written, done), planId: id, done: true }, by)] : []))
  })

  const replies = finder(data.plans.flatMap((p) => p.replies.map((r) => ({ ...r, plan: p.id }))), (r) => [r.id], (r) => `${r.plan} ${r.author} ${flat(r.text)}`)
  each('reponses', (r, at) => {
    const text = words2000(needed(r.text, 'la réponse')), ref = refOf(r), to = String(needed(r.to, 'la consigne : recopie sa référence')).trim(), plan = called.get(to), by = person(r.by)
    const was = replies(ref, () => `${plan} ${by ?? data.me.person} ${flat(text)}`)
    if (was) return tidy(was.text) === text ? void out.same++ : bad('une réponse déjà envoyée ne se change pas')
    if (!plan) bad('sa consigne n’est pas dans le journal')
    // It goes back with its plan, or not at all.
    const deleted = ref.some((x) => gone.has(x)) || gone.has(to)
    add(at, deleted, op({ type: 'reply.put', at: r.at ? past(moment(r.at, at.shift)) : now, planId: plan!, replyId: idFor(ref[0]), text }, by))
  })
  out.added = [...counts]
  return out
}

/** Whether any sheet of the file is one of ours. */
export const isOurs = (grids: Grid[]) => { const names = Object.values(sheets(wordsFor(false))).map((s) => flat(s.name)); return grids.some((g) => names.includes(flat(g.name))) }
