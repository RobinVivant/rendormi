import { expect, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { fileName, isOurs, readBook, toBook, type Carried, type Journal } from '../../src/shared/book.ts'
import { demoOps } from '../../src/shared/demo.ts'
import { buildNight } from '../../src/shared/nights.ts'
import { project } from '../../src/shared/project.ts'
import { addDays, dateOf, hm, inNight, instant } from '../../src/shared/time.ts'
import type { Op, Snapshot } from '../../src/shared/types.ts'
import { NotExcel, readXlsx, writeXlsx, type Grid, type Read } from '../../src/shared/xlsx.ts'

const TODAY = '2027-02-10', NOW = instant(TODAY, '11:00')
const nobody: Snapshot = { me: { person: 'Camille', role: 'coach' }, child: 'Zélie', girl: true, entries: [], days: [], plans: [], docs: [], voices: [], cues: [], needs: [] }
const as = (data: Journal, person: string, ...ops: object[]): Journal => ({ ...data, ...project({ ...data, me: { person, role: 'parent' } }, ops.map((o, i) => ({ id: `op-${i}`, at: NOW, ...o }) as Op)), me: data.me })
const note = (id: string, start: number, data: object) => ({ type: 'entry.put', entry: { id, kind: 'note', start, end: null, data } })
/** What she confirms, as the server writes it: under the name of whoever had noted it. */
const write = (data: Journal, ops: Carried[]) => ops.reduce<Journal>((d, { by, ...op }) => ({ ...as(d, by ?? 'Camille', op) }), data)
/** A whole family: what the example says, and what it does not. */
const family = as(as(nobody, 'Papa', ...demoOps(TODAY)), 'Maman',
  note('note-longue', instant(addDays(TODAY, -2), '18:10'), { text: 'Colère au bain, « non » à tout.\nElle dit & redit <dodo>.', tags: ['dents', 'malade'], temp: 19.5, place: 'maison' }),
  { type: 'entry.put', entry: { id: 'lait-1234', kind: 'food', start: inNight(addDays(TODAY, -2), '03:10'), end: null, data: { meal: 'lait', ml: 150 } } },
  { type: 'entry.put', entry: { id: 'wake-double', kind: 'wake', start: inNight(addDays(TODAY, -3), '05:00') + 21_000, end: null, data: {} } },
  { type: 'entry.put', entry: { id: 'wake-moitie', kind: 'wake', start: inNight(addDays(TODAY, -3), '05:20') + 7_000, end: inNight(addDays(TODAY, -3), '05:20') + 7_000, data: { unknownStart: true, how: ['bras', 'tetine'], mood: 'fort' } } },
  { type: 'reply.put', planId: 'demo-plan', replyId: 'reponse-1', text: 'On essaie ce soir !' },
  { type: 'plan.put', plan: { id: 'question-1', from: TODAY, text: 'La réveiller de la sieste à 16 h ?', asks: true, about: 'wake-double' } },
  { type: 'plan.mark', planId: 'question-1', done: true },
  { type: 'day.put', date: addDays(TODAY, -2), followed: 'prevu' })

const fileOf = (data: Journal) => readXlsx(writeXlsx(toBook(data, NOW), 'Journal de sommeil'))
const sheet = (grids: Grid[], name: string) => grids.find((g) => g.name === name)!
/** Types in a cell, as she would: by the title of its column. */
const type = (grids: Grid[], name: string, row: number, cells: Record<string, Read>) => {
  const { rows } = sheet(grids, name), line = rows[row - 1] ??= []
  for (const [title, x] of Object.entries(cells)) { const i = rows[0]!.indexOf(title); if (i < 0) throw new Error(`no column ${title}`); line[i] = x }
}
const day = (date: string) => Date.parse(date) / 864e5 + 25569
/** What a reader sees, without the references. */
const seen = (data: Journal) => toBook(data, NOW).slice(1).map((t) => 'rows' in t && [t.name, t.rows.map((r) => r.filter((_, i) => !t.columns[i]!.small).map((c) => c && typeof c === 'object' ? c.v : c))])

test('a file brought back as it left changes nothing, whoever made it and for a boy too', () => {
  for (const data of [family, { ...family, girl: false }]) for (const role of ['coach', 'parent'] as const) {
    const wanted = readBook(fileOf({ ...data, me: { person: 'X', role } }), family, NOW)
    expect({ ...wanted, same: wanted.same > 150 }).toEqual({ child: 'Zélie', ops: [], back: [], added: [], changed: [], returning: 0, same: true, problems: [] })
  }
})

test('in an empty journal it gives back every night, with who had noted it', () => {
  const grids = fileOf(family), { ops, problems, added } = readBook(grids, nobody, NOW), copy = write(nobody, ops)
  expect(problems).toEqual([])
  expect(Object.fromEntries(added)).toMatchObject({ Nuits: 14, Consignes: 2, Réponses: 1, Remarques: 2 })
  // The two halves of a waking are one line, and now one note of the first who wrote it.
  const joined = (x: unknown) => JSON.parse(JSON.stringify(x).replaceAll('Maman, Papa', 'Maman').replaceAll('Papa, Maman', 'Papa')) as unknown
  expect(joined(seen(copy))).toEqual(joined(seen(family)))
  for (let n = 1; n < 14; n++) {
    const date = addDays(TODAY, -n), [a, b] = [family, copy].map((d) => { const { wakings, ...night } = buildNight(date, d.entries, d.days); return { date, wakings: wakings.map((w) => [hm(w.start), w.end && hm(w.end), w.how, w.aided]), coverage: night.coverage, usable: night.usable } })
    expect(b).toEqual(a!)
  }
  expect(copy.plans.find((p) => p.asks)).toMatchObject({ about: copy.entries.find((e) => e.kind === 'wake' && hm(e.start) === '05:00' && dateOf(e.start) === addDays(TODAY, -2))!.id, author: 'Maman' })
  // The same file again, even without its references.
  expect(readBook(grids, copy, NOW)).toMatchObject({ ops: [], changed: [], added: [], problems: [] })
  for (const g of grids) { const i = g.rows[0]!.indexOf('Référence'); if (i > 0) for (const r of g.rows.slice(1)) r[i] = null }
  expect(readBook(grids, copy, NOW)).toMatchObject({ ops: [], changed: [], added: [], problems: [] })
})

test('what she corrects and adds is found line by line, and nothing else moves', () => {
  const grids = fileOf(family), night = addDays(TODAY, -3), { rows } = sheet(grids, 'Réveils'), half = rows.findIndex((r) => String(r.at(-1)).includes('wake-double')) + 1, end = sheet(grids, 'Siestes').rows.length + 1, told = sheet(grids, 'Remarques').rows.findIndex((r) => r.at(-1) === 'note-longue') + 1
  type(grids, 'Nuits', 3, { Levée: '6 h 45', 'Endormie comment': 'bras ; Tétine' })
  type(grids, 'Réveils', half, { Rendormie: 5.5 / 24, Humeur: null })
  type(grids, 'Siestes', end, { Jour: '09/02/2027', Endormie: '13h10', Réveillée: 14.5 / 24, Lieu: 'creche', 'Noté par': 'La nounou' })
  type(grids, 'Remarques', told, { 'Chambre, en °C': '20,5', Contexte: 'Dents' })
  type(grids, 'Consignes', 2, { 'Jusqu’au': day('2027-02-20') })
  const wanted = readBook(grids, family, NOW), after = write(family, wanted.ops)
  expect(wanted.problems).toEqual([])
  expect(wanted.added).toEqual([['Siestes', 1]])
  expect(wanted.changed).toEqual([
    { sheet: 'Nuits', row: 3, what: 'Levée, Endormie comment' }, { sheet: 'Remarques', row: told, what: 'Contexte, Chambre, en °C' },
    { sheet: 'Réveils', row: half, what: 'Rendormie, Humeur' }, { sheet: 'Consignes', row: 2, what: 'Jusqu’au' }])
  const first = after.entries.find((e) => e.id === String(sheet(grids, 'Nuits').rows[2]!.at(-1)))!
  expect([hm(first.end!), first.data]).toMatchObject(['06:45', { how: ['bras', 'tetine'] }])
  expect(buildNight(night, after.entries, after.days).wakings.find((w) => w.ids.includes('wake-double'))).toMatchObject({ end: inNight(night, '05:30'), mood: undefined, how: ['bras', 'tetine'] })
  expect(after.entries.find((e) => e.author === 'La nounou')).toMatchObject({ kind: 'sleep', start: instant('2027-02-09', '13:10'), end: instant('2027-02-09', '14:30'), data: { type: 'sieste', place: 'creche' } })
  expect(after.entries.find((e) => e.id === 'note-longue')!.data).toMatchObject({ temp: 20.5, tags: ['dents'], text: 'Colère au bain, « non » à tout.\nElle dit & redit <dodo>.' })
  expect(after.plans.find((p) => p.id === sheet(grids, 'Consignes').rows[1]!.at(-1))!.until).toBe('2027-02-20')
  // Her file is now what the journal says.
  expect(readBook(grids, after, NOW)).toMatchObject({ ops: [], changed: [], added: [], problems: [] })
})

test('a line that cannot be read is left out and told, and the others go through', () => {
  const grids = fileOf(family), n = sheet(grids, 'Nuits').rows.length
  const say = (name: string, cells: Record<string, Read>) => { const g = structuredClone(grids); type(g, name, name === 'Nuits' ? n + 1 : sheet(g, name).rows.length + 1, cells); const w = readBook(g, family, NOW); return w.ops.length ? w.ops : w.problems.map((p) => p.what).join() }
  const nap = { Jour: '09/02/2027', Endormie: '13:00' }
  expect(say('Siestes', { Endormie: '13:00' })).toBe('il manque le jour')
  expect(say('Siestes', { Jour: '31/02/2027', Endormie: '13:00' })).toBe('la date « 31/02/2027 » ne se lit pas')
  expect(say('Siestes', { ...nap, Réveillée: '25:00' })).toBe('l’heure « 25:00 » ne se lit pas')
  expect(say('Siestes', { ...nap, Endormie: 13 })).toBe('l’heure « 13 » ne se lit pas : ajoute les minutes, comme « 19:40 »')
  expect(say('Siestes', { ...nap, Réveillée: '12:50' })).toBe('cela ferait 23 h, vérifie les deux heures')
  expect(say('Siestes', { ...nap, Jour: '12/02/2027' })).toBe('c’est dans le futur')
  expect(say('Siestes', { ...nap, 'Réveillée comment': 'Grognon' })).toBe('« Grognon » n’est pas un des choix : Calme, Pleurs, Pleurs forts')
  expect(say('Siestes', { ...nap, Remarque: 'x'.repeat(2001) })).toBe('ce texte dépasse 2000 lettres')
  expect(say('Repas', { Jour: '09/02/2027', Heure: '12:00' })).toBe('il manque le repas')
  expect(say('Repas', { Jour: '09/02/2027', Heure: '12:00', Repas: 'Déjeuner', 'Lait bu, en ml': 5000 })).toBe('le lait bu doit être entre 1 et 1000')
  expect(say('Remarques', { Jour: '09/02/2027', Heure: '12:00' })).toBe('il n’y a rien à noter')
  expect(say('Réponses', { Réponse: 'Oui', 'Référence de la consigne': 'inconnue' })).toBe('sa consigne n’est pas dans le journal')
  expect(say('Siestes', { ...nap, Référence: String(sheet(grids, 'Siestes').rows[1]!.at(-1)) })).toBe('même référence que la ligne 2 : vide cette case pour en faire une nouvelle ligne')
  // Only what she sees counts: a name alone is no line.
  expect(say('Siestes', { 'Noté par': 'Papa' })).toBe('')
  expect(say('Siestes', nap)).toMatchObject([{ type: 'entry.put', entry: { kind: 'sleep', start: instant('2027-02-09', '13:00'), end: null } }])
})

test('what was deleted since only comes back if she says so', () => {
  const grids = fileOf(family), lost = { ...as(family, 'Papa', { type: 'entry.delete', entryId: 'note-longue' }, { type: 'plan.delete', planId: 'demo-plan' }), gone: ['note-longue', 'demo-plan', 'reponse-1'] }
  const wanted = readBook(grids, lost, NOW)
  expect(wanted).toMatchObject({ ops: [], added: [], changed: [], problems: [], returning: 3 })
  const after = write(lost, wanted.back)
  expect(after.plans.find((p) => p.replies.length)).toMatchObject({ replies: [{ text: 'On essaie ce soir !', author: 'Maman' }] })
  // The server never writes over what was deleted: it gets a new name.
  expect(after.entries.find((e) => e.kind === 'note' && e.data.temp)!.id).not.toBe('note-longue')
  expect(readBook(fileOf(after), after, NOW)).toMatchObject({ ops: [], back: [], problems: [] })
})

test('the two nights clocks change keep their length', () => {
  for (const [date, hours] of [['2026-10-24', 11.5], ['2026-03-28', 9.5]] as const) {
    const sleep = { type: 'entry.put', entry: { id: 'nuit-horloge', kind: 'sleep', start: inNight(date, '20:00'), end: inNight(date, '06:30'), data: { type: 'nuit' } } }, data = as(nobody, 'Papa', sleep, { type: 'entry.put', entry: { id: 'reveil-tard', kind: 'wake', start: inNight(date, '03:20'), end: inNight(date, '03:40'), data: {} } })
    const nights = toBook(data, NOW)[1]!
    expect('rows' in nights && nights.rows[0]![3]).toBeCloseTo(hours / 24, 6)
    expect(readBook(fileOf(data), data, NOW)).toMatchObject({ ops: [], same: 2, problems: [] })
    expect(seen(write(nobody, readBook(fileOf(data), nobody, NOW).ops))).toEqual(seen(data))
  }
  const grids = fileOf(nobody)
  type(grids, 'Réveils', 2, { 'Nuit du': '28/03/2026', Réveillée: '02:30' })
  expect(readBook(grids, nobody, NOW).problems).toEqual([{ sheet: 'Réveils', row: 2, what: '02:30 n’existe pas ce jour-là : l’heure a changé' }])
})

test('columns moved or taken out, and days counted from 1904, are still read', () => {
  const grids = fileOf(family)
  for (const g of grids.slice(1)) {
    const top = g.rows[0]!, gone = top.indexOf('Remarque'), days = top.flatMap((t, i) => /Nuit du|^Jour$|À partir|Jusqu|Écrite le|Terminée|Sur le réveil|^Le$/.test(String(t)) ? [i] : [])
    for (const r of g.rows) { for (const i of days) if (typeof r[i] === 'number') r[i] = (r[i] as number) - 1462; while (r.length < top.length) r.push(null); if (gone >= 0) r.splice(gone, 1); r.reverse() }
    g.shift = 1462
  }
  expect(readBook(grids, family, NOW)).toMatchObject({ ops: [], changed: [], problems: [] })
  sheet(grids, 'Nuits').rows.shift()
  expect(readBook(grids, family, NOW).problems).toEqual([{ sheet: 'Nuits', row: 1, what: 'les titres des colonnes ont disparu, cette feuille n’est pas lue' }])
})

test('files other programs save are read, and what is no Excel file is refused', () => {
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const made = zipSync(Object.fromEntries(Object.entries({
    'xl/workbook.xml': `<x:workbook xmlns:x="${main}" xmlns:r="r"><x:workbookPr date1904="1"/><x:sheets><x:sheet name="L&#39;été &amp; l&apos;hiver" sheetId="4" r:id="a7"/></x:sheets></x:workbook>`,
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Target="/xl/worksheets/feuille.xml" Id="a7"/></Relationships>',
    'xl/sharedStrings.xml': `<sst><si><r><t>Endor</t></r><r><rPr><b/></rPr><t xml:space="preserve">mie </t></r><rPh><t>no</t></rPh></si><si/><si><t>a_x000D_b</t></si></sst>`,
    'xl/worksheets/feuille.xml': `<x:worksheet xmlns:x="${main}"><x:sheetData><x:row r="2"><x:c r="B2" t="s"><x:v>0</x:v></x:c><x:c r="D2" t="inlineStr"><x:is><x:t>là &lt;3</x:t></x:is></x:c><x:c t="s"><x:v>2</x:v></x:c></x:row><x:row><x:c><x:v>0.5</x:v></x:c><x:c t="str"><x:f>A1</x:f><x:v>oui</x:v></x:c><x:c t="n"/></x:row></x:sheetData></x:worksheet>`,
  }).map(([k, v]) => [k, strToU8(v)])))
  expect(readXlsx(made)).toEqual([{ name: 'L\'été & l\'hiver', shift: 1462, rows: [[], [null, 'Endormie ', null, 'là <3', 'a\nb'], [0.5, 'oui']] }])
  expect(isOurs(readXlsx(made))).toBe(false)
  expect(isOurs(fileOf(nobody))).toBe(true)
  for (const bytes of [strToU8('bonjour'), new Uint8Array(), zipSync({ 'mot.txt': strToU8('a') })]) expect(() => readXlsx(bytes)).toThrow(NotExcel)
})

test('the file is named after the child, and never breaks a folder', () => {
  expect(fileName('Zélie', NOW)).toBe('Zélie, journal du 10 février 2027.xlsx')
  expect(fileName('Zélie', instant('2027-01-01', '11:00'))).toBe('Zélie, journal du 1er janvier 2027.xlsx')
  expect(fileName('A/B: "C"', NOW)).toBe('A-B- -C-, journal du 10 février 2027.xlsx')
})
