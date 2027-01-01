import { zipSync } from 'fflate'
import { useRef, useState } from 'preact/hooks'
import { KEPT_DAYS } from '../shared/consent.ts'
import { dateOf, longDate } from '../shared/time.ts'
import type { OpResult } from '../shared/types.ts'
import { fileName, isOurs, readBook, toBook, type Journal, type Line, type Wanted } from '../shared/book.ts'
import { NotExcel, readXlsx, writeXlsx } from '../shared/xlsx.ts'
import { Check } from './icons.tsx'
import { api } from './place.ts'
import { refresh } from './store.ts'
import { Sheet } from './ui.tsx'

const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
/** A phone keeps a file by sharing it. A computer simply downloads it. */
const shares = matchMedia('(pointer: coarse)').matches && Boolean(navigator.canShare?.({ files: [new File(['PK'], 'a.xlsx', { type: TYPE })] }))
const lines = (n: number) => `${n.toLocaleString('fr-FR')} ligne${n > 1 ? 's' : ''}`

/** The whole journal as the server has it, once what waits on this phone has left. */
async function whole(): Promise<Journal> {
  if (!await refresh()) throw new Error('offline')
  const r = await fetch(api('export'), { credentials: 'same-origin', signal: AbortSignal.timeout(30_000) })
  if (!r.ok) throw new Error(String(r.status))
  return await r.json() as Journal
}
const NO_NETWORK = 'Le journal ne répond pas. Vérifie le réseau, puis réessaie.'

function save(file: File, anyway = false) {
  if (shares && !anyway && navigator.canShare({ files: [file] })) return void navigator.share({ files: [file] }).catch((e: Error) => { if (e.name !== 'AbortError') save(file, true) })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = file.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}
const bookOf = (data: Journal, now: number) => writeXlsx(toBook(data, now), 'Journal de sommeil') as Uint8Array<ArrayBuffer>

/** `make`: what the button prepares. A phone then needs a second touch. */
export function Saver({ label, make: prepare, failed = NO_NETWORK }: { label: string; make: () => Promise<File>; failed?: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed' | File>('idle')
  const make = async () => {
    setState('busy')
    try {
      const file = await prepare()
      setState(file)
      // A phone only shares what a finger has just asked for, and making the file took a moment.
      if (!shares) save(file)
    } catch { setState('failed') }
  }
  return state instanceof File
    ? <><button type="button" class="pill" onClick={() => save(state)}>{shares ? 'Enregistrer ou envoyer' : 'Télécharger à nouveau'}</button><p class="hint" role="status">{shares ? 'Le fichier est prêt' : 'C’est téléchargé'} : {state.name}</p></>
    : <><button type="button" class="pill" disabled={state === 'busy'} onClick={() => void make()}>{state === 'busy' ? 'Préparation…' : label}</button>{state === 'failed' && <p class="error" role="alert">{failed}</p>}</>
}

const Export = ({ label }: { label: string }) =>
  <Saver label={label} make={async () => { const data = await whole(), now = Date.now(); return new File([bookOf(data, now)], fileName(data.child, now), { type: TYPE }) }} />

/** All her families at once, one file each. Nothing is kept unless everything is there: half a copy would pass for a whole one. */
export async function everyJournal(ids: string[], onStep: (n: number) => void): Promise<File> {
  const now = Date.now(), files: Record<string, Uint8Array> = {}
  for (const [n, id] of ids.entries()) {
    onStep(n + 1)
    const ask = (path: string, method = 'GET') => fetch(`/f/${id}/api/${path}`, { method, credentials: 'same-origin', signal: AbortSignal.timeout(30_000) })
    let r = await ask('export')
    // Never opened on this device yet.
    if (r.status === 401 && (await ask('enter', 'POST')).ok) r = await ask('export')
    if (!r.ok) throw new Error(String(r.status))
    const data = await r.json() as Journal, name = fileName(data.child, now)
    files[files[name] ? name.replace(/\.xlsx$/, ` (${n + 1}).xlsx`) : name] = bookOf(data, now)
  }
  // Each of them is packed already.
  return new File([zipSync(files, { level: 0 }) as Uint8Array<ArrayBuffer>], `Journaux, ${longDate(dateOf(now))}.zip`, { type: 'application/zip' })
}

/** The journal as it was at the beginning of a day, for what was deleted or changed by mistake. */
export function Copies() {
  const [days, setDays] = useState<string[] | null>(null), [busy, setBusy] = useState(false), [said, say] = useState(''), [error, setError] = useState('')
  const [read, setRead] = useState<{ wanted: Wanted; child: string; day: string } | null>(null)
  const ask = async (path: string, method = 'GET') => {
    const r = await fetch(api(path), { method, credentials: 'same-origin', signal: AbortSignal.timeout(30_000) })
    if (!r.ok) throw new Error(String(r.status))
    return r.json()
  }
  const doing = async (work: () => Promise<void>) => { setBusy(true); setError(''); say(''); try { await work() } catch { setError(NO_NETWORK) } setBusy(false) }
  const list = () => doing(async () => setDays((await ask('copies') as { days: string[] }).days))
  /** Read as a file would be, so it is compared and shown the same way. */
  const open = (day: string) => doing(async () => {
    const then = await ask(`copies/${day}`) as Journal, now = await whole()
    setRead({ wanted: readBook(readXlsx(bookOf(then, Date.now())), now, Date.now()), child: now.child ?? '', day })
  })
  const clear = () => {
    if (confirm('Effacer toutes les copies de secours de cette famille ? Ce qui a été supprimé du journal ne pourra plus être remis.')) void doing(async () => { await ask('copies', 'DELETE'); setDays([]); say('Les copies sont effacées.') })
  }
  return (
    <section class="copies">
      <h2>Les copies de secours</h2>
      <p>Chaque jour, avant le premier changement, l’app garde une copie du journal pendant {KEPT_DAYS} jours. Elle sert à remettre ce qui a été supprimé ou changé par erreur, sauf les photos, les PDF et les enregistrements.</p>
      {days === null ? <button type="button" class="pill" disabled={busy} onClick={() => void list()}>{busy ? 'Un instant…' : 'Voir les copies'}</button>
        : days.length ? <>
          <h3>Revoir le journal du début de ce jour</h3>
          <div class="doing">{days.map((d) => <button key={d} type="button" class="pill" disabled={busy} onClick={() => void open(d)}>{longDate(d)}</button>)}</div>
          <p class="hint">Une famille demande que tout ce qu’elle a supprimé disparaisse vraiment ? Efface aussi ses copies.</p>
          <button type="button" class="pill danger" disabled={busy} onClick={clear}>Effacer les copies</button>
        </> : !said && <p class="hint">Aucune copie pour l’instant.</p>}
      <p class="hint" role="status">{said}</p>
      <p class="error" role="alert">{error}</p>
      {read && <Import wanted={read.wanted} child={read.child} day={read.day} onClose={() => setRead(null)} />}
    </section>
  )
}

/** The journal in a file, and for the consultant alone, a file in the journal. */
export function Excel({ parent }: { parent: boolean }) {
  const picker = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [read, setRead] = useState<{ wanted: Wanted; child: string } | null>(null)
  const open = async (file: File) => {
    setBusy(true); setError('')
    try {
      const grids = readXlsx(new Uint8Array(await file.arrayBuffer()))
      if (!isOurs(grids)) return setError('Ce fichier ne vient pas de l’app. Exporte d’abord ce journal, puis remplis ce fichier-là.')
      const data = await whole()
      setRead({ wanted: readBook(grids, data, Date.now()), child: data.child ?? '' })
    } catch (e) {
      setError(e instanceof NotExcel ? 'Ce fichier ne s’ouvre pas. Il doit être au format Excel (.xlsx), sans mot de passe.' : NO_NETWORK)
    } finally { setBusy(false) }
  }
  return (
    <section class="excel">
      <h2>Le journal dans Excel</h2>
      <p>{parent ? 'Nuits, siestes, réveils, repas, remarques et consignes, depuis le premier jour, dans un fichier à garder ou à envoyer.'
        : 'Tout le journal dans un fichier à garder ou à envoyer. Tu peux aussi y corriger ou y ajouter des lignes, puis l’importer ici.'}</p>
      <Export label="Exporter" />
      {!parent && <>
        <input ref={picker} type="file" hidden accept={`.xlsx,${TYPE}`} aria-label="Fichier à importer" onChange={(e) => { const from = e.currentTarget, file = from.files?.[0]; if (file) void open(file); from.value = '' }} />
        <button type="button" class="pill" disabled={busy} onClick={() => picker.current!.click()}>{busy ? 'Lecture…' : 'Importer un fichier'}</button>
      </>}
      <p class="error" role="alert">{error}</p>
      {read && <Import {...read} onClose={() => setRead(null)} />}
    </section>
  )
}

/** More than this many lines are counted, not listed. */
const LISTED = 40
const List = ({ title, all }: { title: string; all: Line[] }) => (
  <details><summary>{title}</summary>
    <ul class="lines">{all.slice(0, LISTED).map((l, i) => <li key={i}><b>{l.sheet}, ligne {l.row}</b> <span>{l.what}</span></li>)}</ul>
    {all.length > LISTED && <p class="hint">Et {lines(all.length - LISTED)} de plus.</p>}
  </details>
)
const same = (a: string, b: string) => a.trim().localeCompare(b.trim(), 'fr', { sensitivity: 'base' }) === 0
/** What one request carries, even if each line is as long as it can be. */
const SOME = 75

/** What the file would change, shown before anything is written. */
function Import({ wanted, child, day, onClose }: { wanted: Wanted; child: string; /** From the copy of that day: what was deleted comes back, and what changed since only if she says so. */ day?: string; onClose: () => void }) {
  const { added, changed, problems, returning } = wanted, stranger = wanted.child && !same(wanted.child, child) ? wanted.child : null
  const [back, setBack] = useState(Boolean(day)), [sure, setSure] = useState(!stranger), [undo, setUndo] = useState(!day)
  const [state, setState] = useState<'asks' | 'done' | number>('asks'), [error, setError] = useState(''), [refused, setRefused] = useState<OpResult[]>([])
  const ops = [...(undo ? wanted.ops : []), ...(back ? wanted.back : [])], more = added.reduce((sum, [, k]) => sum + k, 0) + changed.length, n = (undo ? more : 0) + (back ? returning : 0)
  const go = async () => {
    setError('')
    const no: OpResult[] = []
    for (let i = 0; i < ops.length; i += SOME) {
      setState(i)
      const r = await fetch(api('import'), { method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(30_000), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ops: ops.slice(i, i + SOME) }) }).catch(() => null)
      if (!r?.ok) {
        setState('asks')
        setError(i && day ? 'Cela s’est arrêté en route. Ferme, puis rouvre la même copie : l’app reprendra où elle en était.' : i ? 'L’import s’est arrêté en route. Ce qui est déjà écrit reste : ferme, puis importe le même fichier, l’app reprendra où elle en était.' : NO_NETWORK)
        return void refresh()
      }
      no.push(...((await r.json()) as { results: OpResult[] }).results.filter((x) => !x.ok))
    }
    setRefused(no)
    setState('done')
    void refresh()
  }
  const busy = typeof state === 'number'
  if (state === 'done') return (
    <Sheet title={day ? 'C’est remis' : 'C’est importé'} onClose={onClose}>
      <p class="good" role="status"><Check /><span>{lines(n)} {n > 1 ? 'sont' : 'est'} dans le journal.</span></p>
      {refused.length > 0 && <p class="error" role="alert">{refused.length > 1 ? `${refused.length} saisies n’ont pas été prises` : 'Une saisie n’a pas été prise'} : {[...new Set(refused.map((r) => r.message))].join(', ')}.</p>}
      <button type="button" class="act" onClick={onClose}>Terminé</button>
    </Sheet>
  )
  return (
    <Sheet title={day ? `Copie du ${longDate(day)}` : child ? `Importer pour ${child}` : 'Importer'} onClose={() => { if (!busy) onClose() }}><form onSubmit={(e) => { e.preventDefault(); void go() }}>
      {stranger && <div class="tip warn"><div><p><b>Ce fichier est celui de {stranger}.</b> Ici, tu es dans le journal de {child}.</p>
        <label class="check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.currentTarget.checked)} /> C’est voulu</label></div></div>}
      {more + returning === 0 && <p>{day ? 'Rien à remettre : le journal dit toujours la même chose.' : problems.length ? 'Rien à importer pour l’instant.' : 'Rien à importer : le journal dit déjà la même chose.'}</p>}
      {added.length > 0 && <><h3>À ajouter</h3><ul class="lines">{added.map(([sheet, k]) => <li key={sheet}><b>{sheet}</b> <span>{lines(k)}</span></li>)}</ul></>}
      {returning > 0 && <label class="check"><input type="checkbox" checked={back} onChange={(e) => setBack(e.currentTarget.checked)} /> {returning > 1 ? `Remettre ${day ? '' : 'aussi '}${lines(returning)} effacées du journal depuis` : `Remettre ${day ? '' : 'aussi '}une ligne effacée du journal depuis`}</label>}
      {day && more > 0 && <label class="check"><input type="checkbox" checked={undo} onChange={(e) => setUndo(e.currentTarget.checked)} /> {more > 1 ? `Reprendre aussi ${lines(more)} comme elles étaient ce jour-là` : 'Reprendre aussi une ligne comme elle était ce jour-là'}</label>}
      {changed.length > 0 && <List title={`${day ? 'Changé depuis' : 'À changer'} : ${lines(changed.length)}`} all={changed} />}
      {problems.length > 0 && !day && <List title={`À corriger dans le fichier : ${lines(problems.length)}`} all={problems} />}
      {changed.length > 0 && undo && <div class="keep"><p class="hint">Ce qui change prend la place de ce qui est noté. Garde d’abord une copie du journal, si tu as un doute.</p><Export label="Garder une copie" /></div>}
      <p class="hint">{[wanted.same && `${lines(wanted.same)} ${wanted.same > 1 ? 'n’ont' : 'n’a'} pas changé.`, problems.length > 0 && !day && 'Les lignes à corriger ne seront pas prises.', day ? 'Ce qui a été noté depuis reste, et personne n’est prévenu.' : 'L’import n’efface rien et ne prévient personne.'].filter(Boolean).join(' ')}</p>
      <div class="foot"><p class="error" role="alert">{error}</p>
        {n > 0 || returning > 0 ? <button type="submit" class="act" disabled={busy || !sure || !n}>{busy ? `${day ? 'En cours' : 'Import'}… ${Math.round(state / ops.length * 100)} %` : `${day ? 'Remettre' : 'Importer'} ${lines(n)}`}</button>
          : <button type="button" class="act" onClick={onClose}>Fermer</button>}</div>
    </form></Sheet>
  )
}
