import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

/** An Excel file is a zip of small XML pages. Only what a journal needs is written here, and whatever Excel, Numbers or Google save is read back. */

/** `f`: worked out by Excel itself. `v`: what it gives now, for those who only look at the file without opening it. */
export type Cell = string | number | null | { f: string; v: string | number }
/** `time`: an hour of the day. `span`: how long something lasted. `stamp`: a day and its hour. */
export type Kind = 'text' | 'date' | 'time' | 'span' | 'stamp' | 'number'
/** `soft`: to be read, not written. `small`: of no use to a reader. */
export interface Column { title: string; width: number; kind?: Kind; soft?: boolean; small?: boolean; choices?: string[] }
export interface Table { name: string; columns: Column[]; rows: Cell[][]; /** Only there to be read. */ soft?: boolean }
export interface Page { name: string; lines: { as: 'title' | 'head' | 'text' | 'pair'; text: string; value?: string }[] }

const FONT = '<name val="Arial"/><family val="2"/>'
const INK = 'FF1F2340', GREY = 'FF6B7080'
const FONTS = [
  `<font><sz val="11"/><color rgb="${INK}"/>${FONT}</font>`,
  `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/>${FONT}</font>`,
  `<font><sz val="11"/><color rgb="${GREY}"/>${FONT}</font>`,
  `<font><sz val="8"/><color rgb="FFA0A4B0"/>${FONT}</font>`,
  `<font><b/><sz val="20"/><color rgb="${INK}"/>${FONT}</font>`,
  `<font><b/><sz val="13"/><color rgb="${INK}"/>${FONT}</font>`,
  `<font><b/><sz val="11"/><color rgb="${INK}"/>${FONT}</font>`,
]
const fill = (rgb: string) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`
// The first two are imposed.
const FILLS = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', fill('FF2B3A67'), fill('FF7C8296'), fill('FFF3F4F7')]
const KINDS: Record<Kind, string> = {
  text: '', date: '[$-40C]ddd\\ d\\ mmm\\ yyyy', time: 'hh:mm', span: '[h]:mm', stamp: '[$-40C]d\\ mmm\\ yyyy\\ hh:mm', number: 'General',
}
const NAMES = Object.keys(KINDS) as Kind[]
const LINES = { title: 1, head: 2, text: 3, pair: 4 }
const HEAD = 5, CELLS = 7
/** Where the look of a cell is in the list below: each kind, plain then soft, and the small one last. */
const look = ({ kind = 'text', soft, small }: Column) => small ? CELLS + NAMES.length * 2 : CELLS + NAMES.indexOf(kind) * 2 + Number(soft ?? false)
const LOOKS = [
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  ...[4, 5, 0, 6].map((font) => `<xf numFmtId="0" fontId="${font}" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="${font === 5 ? 'bottom' : 'top'}" wrapText="${font === 0 ? 1 : 0}"/></xf>`),
  ...[2, 3].map((f) => `<xf numFmtId="0" fontId="1" fillId="${f}" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>`),
  ...NAMES.flatMap((kind, i) => [0, 1].map((soft) => `<xf numFmtId="${kind === 'text' ? 49 : 164 + i}" fontId="${soft ? 2 : 0}" fillId="${soft ? 4 : 0}" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"${kind === 'text' ? ' wrapText="1"' : ''}/></xf>`)),
  '<xf numFmtId="49" fontId="3" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>',
]

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PACK = 'http://schemas.openxmlformats.org/package/2006'
/** Signs no XML may carry are left out, and what looks like Excel's own way of writing them is written so that it stays as typed. */
const esc = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff\ud800-\udfff]/gu, '').replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_')
  .replace(/\r\n?/g, '\n').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export const letter = (i: number): string => (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26)
const quoted = (sheet: string) => `'${sheet.replace(/'/g, "''")}'`

export function writeXlsx(sheets: (Table | Page)[], title: string): Uint8Array {
  const words = new Map<string, number>()
  const word = (s: string) => { if (!words.has(s)) words.set(s, words.size); return words.get(s)! }
  const cell = (at: string, style: number, x: Cell): string => {
    if (x === null || x === '') return `<c r="${at}" s="${style}"/>`
    if (typeof x === 'string') return `<c r="${at}" s="${style}" t="s"><v>${word(x)}</v></c>`
    if (typeof x === 'number') return `<c r="${at}" s="${style}"><v>${x}</v></c>`
    return `<c r="${at}" s="${style}"${typeof x.v === 'string' ? ' t="str"' : ''}><f>${esc(x.f)}</f><v>${typeof x.v === 'string' ? esc(x.v) : x.v}</v></c>`
  }
  const paper = '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/><headerFooter><oddFooter>&amp;L&amp;A&amp;R&amp;P / &amp;N</oddFooter></headerFooter>'
  const sheet = (tab: string, more: string) => `${XML}<worksheet xmlns="${MAIN}"><sheetPr><tabColor rgb="${tab}"/><pageSetUpPr fitToPage="1"/></sheetPr>${more}</worksheet>`
  const page = ({ lines }: Page) => sheet('FFFFC72E', `<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="26" customWidth="1"/><col min="2" max="2" width="84" customWidth="1"/></cols><sheetData>${
    lines.map(({ as, text, value }, i) => `<row r="${i + 1}"${as === 'title' ? ' ht="34" customHeight="1"' : as === 'head' ? ' ht="36" customHeight="1"' : ''}>${as === 'text' ? cell(`B${i + 1}`, LINES.text, text) : cell(`A${i + 1}`, LINES[as], text) + (value === undefined ? '' : cell(`B${i + 1}`, LINES.text, value))}</row>`).join('')}</sheetData>${paper}`)
  const table = ({ columns, rows, soft }: Table) => {
    const end = letter(columns.length - 1), lists = columns.flatMap(({ choices }, i) => choices ? [`<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="À choisir dans la liste" error="${esc(choices.join(', '))}" sqref="${letter(i)}2:${letter(i)}${rows.length + 1000}"><formula1>"${esc(choices.join(','))}"</formula1></dataValidation>`] : [])
    return sheet(soft ? 'FF7C8296' : 'FF2F6FE4', `<dimension ref="A1:${end}${rows.length + 1}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/><selection pane="topRight"/><selection pane="bottomLeft"/><selection pane="bottomRight"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${
      columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" style="${look(c)}" customWidth="1"/>`).join('')}</cols><sheetData><row r="1" ht="36" customHeight="1">${columns.map((c, i) => cell(`${letter(i)}1`, HEAD + Number(Boolean(soft || c.soft || c.small)), c.title)).join('')}</row>${
      rows.map((row, n) => `<row r="${n + 2}">${row.map((x, i) => cell(`${letter(i)}${n + 2}`, look(columns[i]!), x)).join('')}</row>`).join('')}</sheetData><autoFilter ref="A1:${end}${rows.length + 1}"/>${lists.length ? `<dataValidations count="${lists.length}">${lists.join('')}</dataValidations>` : ''}${paper}`)
  }
  const files: Record<string, string> = {}
  sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = 'lines' in s ? page(s) : table(s) })
  const tables = sheets.flatMap((s, i) => 'lines' in s ? [] : [{ s, i }])
  files['xl/workbook.xml'] = `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28000" windowHeight="17000"/></bookViews><sheets>${
    sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${
    tables.map(({ s, i }) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${esc(quoted(s.name))}!$A$1:$${letter(s.columns.length - 1)}$${s.rows.length + 1}</definedName>`).join('')}${
    tables.map(({ s, i }) => `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${esc(quoted(s.name))}!$1:$1</definedName>`).join('')}</definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`
  files['xl/styles.xml'] = `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="${NAMES.length - 1}">${NAMES.flatMap((k, i) => KINDS[k] ? [`<numFmt numFmtId="${164 + i}" formatCode="${esc(KINDS[k])}"/>`] : []).join('')}</numFmts><fonts count="${FONTS.length}">${FONTS.join('')}</fonts><fills count="${FILLS.length}">${FILLS.join('')}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFE3E5EC"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${LOOKS.length}">${LOOKS.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  files['xl/sharedStrings.xml'] = `${XML}<sst xmlns="${MAIN}" uniqueCount="${words.size}">${[...words.keys()].map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`
  files['xl/_rels/workbook.xml.rels'] = `${XML}<Relationships xmlns="${PACK}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${RELS}/styles" Target="styles.xml"/><Relationship Id="rId${sheets.length + 2}" Type="${RELS}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`
  files['docProps/core.xml'] = `${XML}<cp:coreProperties xmlns:cp="${PACK}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title><dc:creator>Rendormi</dc:creator></cp:coreProperties>`
  files['_rels/.rels'] = `${XML}<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="${PACK}/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`
  const of = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  files['[Content_Types].xml'] = `${XML}<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${of}.sheet.main+xml"/>${
    sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${of}.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="${of}.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${of}.sharedStrings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`
  // The list of types comes first: some readers only look there.
  return zipSync(Object.fromEntries(Object.entries(files).reverse().map(([k, v]) => [k, strToU8(v)])))
}

export type Read = string | number | null
/** Days are numbers, counted from 1900, or from 1904 in a file that began on an old Mac: here they are all brought back to the first. */
export interface Grid { name: string; rows: Read[][]; /** To add to a day. */ shift: number }

/** What no journal reaches, and what would only fill the memory. */
const BIG = 80 * 1024 * 1024, ROWS = 20_000, COLUMNS = 60
/** The opening, closing and words of an XML page, in order. What a tag is called is said without its prefix, which each program chooses. */
function* tags(xml: string): Generator<{ open?: string; close?: string; text?: string; of: Record<string, string>; alone?: boolean }> {
  for (const [, shut, name, inside = '', alone, cdata, text] of xml.matchAll(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<!\[CDATA\[([\s\S]*?)\]\]>|([^<]+)/g)) {
    if (name) {
      const short = name.slice(name.indexOf(':') + 1)
      if (shut) yield { close: short, of: {} }
      else yield { open: short, alone: Boolean(alone), of: Object.fromEntries([...inside.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, k, a, b]) => [k, plain(a ?? b ?? '')])) }
    } else yield { text: cdata ?? plain(text ?? ''), of: {} }
  }
}
const SIGNS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const plain = (s: string) => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex: string, n: string, name: string) => name ? SIGNS[name] ?? all : String.fromCodePoint(Math.min(0x10ffff, hex ? parseInt(hex, 16) : Number(n))))
const said = (s: string) => s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))).replace(/\r\n?/g, '\n')
const column = (at: string) => [...at.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1

export class NotExcel extends Error {}
export function readXlsx(bytes: Uint8Array): Grid[] {
  let total = 0
  const files = (() => {
    try { return unzipSync(bytes, { filter: ({ name, originalSize }) => /^\/?xl\/.*\.(xml|rels)$/i.test(name) && !/\/(theme|drawings|charts)\//.test(name) && (total += originalSize) < BIG }) } catch { throw new NotExcel() }
  })()
  const part = (path: string) => { const of = files[path] ?? files[`/${path}`]; return of && strFromU8(of) }
  const book = part('xl/workbook.xml'), links = part('xl/_rels/workbook.xml.rels')
  if (!book || !links) throw new NotExcel()
  const where = new Map([...tags(links)].flatMap(({ open, of }) => open === 'Relationship' ? [[of.Id, of.Target?.startsWith('/') ? of.Target.slice(1) : `xl/${of.Target}`] as const] : []))

  const words: string[] = []
  let now: string | null = null, listening = false, hidden = false
  for (const { open, close, text, alone } of tags(part('xl/sharedStrings.xml') ?? '')) {
    if (open === 'si') { now = ''; if (alone) { words.push(''); now = null } }
    else if (close === 'si') { words.push(said(now ?? '')); now = null }
    // How to pronounce a word, in Japanese files, is not part of it.
    else if (open === 'rPh') hidden = !alone; else if (close === 'rPh') hidden = false
    else if (open === 't') listening = !alone && !hidden; else if (close === 't') listening = false
    else if (text !== undefined && listening && now !== null) now += text
  }

  const out: Grid[] = []
  let shift = 0
  for (const { open, of } of tags(book)) {
    if (open === 'workbookPr' && /^(1|true)$/.test(of.date1904 ?? '')) shift = 1462
    if (open !== 'sheet') continue
    const id = Object.entries(of).find(([k]) => /(^|:)id$/.test(k))?.[1], xml = part(where.get(id) ?? '')
    if (xml) out.push({ name: of.name ?? '', shift, rows: grid(xml, words) })
  }
  return out
}

function grid(xml: string, words: string[]): Read[][] {
  const rows: Read[][] = []
  let y = -1, x = -1, type = '', value = '', within = ''
  for (const { open, close, text, of, alone } of tags(xml)) {
    if (open === 'row') { y = of.r ? Number(of.r) - 1 : y + 1; x = -1 }
    else if (open === 'c') { x = of.r ? column(of.r) : x + 1; type = of.t ?? 'n'; value = '' }
    else if (open === 'v' || open === 't') within = alone ? '' : open
    else if (close === 'v' || close === 't') within = ''
    else if (close === 'c') {
      if (value === '' || !(y >= 0 && y < ROWS && x >= 0 && x < COLUMNS)) continue
      const row = rows[y] ??= []
      row[x] = type === 's' ? words[Number(value)] ?? null : type === 'n' ? Number.isFinite(Number(value)) ? Number(value) : value : said(value)
    } else if (close === 'sheetData') break
    else if (text !== undefined && within) value += text
  }
  return Array.from(rows, (r) => Array.from(r ?? [], (v) => v ?? null))
}
