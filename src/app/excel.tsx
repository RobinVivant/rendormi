import { useRef, useState } from 'preact/hooks'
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

function Export({ label }: { label: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed' | File>('idle')
  const save = (file: File, anyway = false) => {
    if (shares && !anyway) return void navigator.share({ files: [file] }).catch((e: Error) => { if (e.name !== 'AbortError') save(file, true) })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(file)
    a.download = file.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
  }
  const make = async () => {
    setState('busy')
    try {
      const data = await whole(), now = Date.now()
      const file = new File([writeXlsx(toBook(data, now), 'Journal de sommeil') as Uint8Array<ArrayBuffer>], fileName(data.child, now), { type: TYPE })
      setState(file)
      // A phone only shares what a finger has just asked for, and making the file took a moment.
      if (!shares) save(file)
    } catch { setState('failed') }
  }
  return state instanceof File
    ? <><button type="button" class="pill" onClick={() => save(state)}>{shares ? 'Enregistrer ou envoyer' : 'Télécharger à nouveau'}</button><p class="hint" role="status">{shares ? 'Le fichier est prêt' : 'C’est téléchargé'} : {state.name}</p></>
    : <><button type="button" class="pill" disabled={state === 'busy'} onClick={() => void make()}>{state === 'busy' ? 'Préparation…' : label}</button>{state === 'failed' && <p class="error" role="alert">{NO_NETWORK}</p>}</>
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
function Import({ wanted, child, onClose }: { wanted: Wanted; child: string; onClose: () => void }) {
  const { added, changed, problems, returning } = wanted, stranger = wanted.child && !same(wanted.child, child) ? wanted.child : null
  const [back, setBack] = useState(false), [sure, setSure] = useState(!stranger)
  const [state, setState] = useState<'asks' | 'done' | number>('asks'), [error, setError] = useState(''), [refused, setRefused] = useState<OpResult[]>([])
  const ops = back ? [...wanted.ops, ...wanted.back] : wanted.ops, n = added.reduce((sum, [, k]) => sum + k, 0) + changed.length + (back ? returning : 0)
  const go = async () => {
    setError('')
    const no: OpResult[] = []
    for (let i = 0; i < ops.length; i += SOME) {
      setState(i)
      const r = await fetch(api('import'), { method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(30_000), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ops: ops.slice(i, i + SOME) }) }).catch(() => null)
      if (!r?.ok) {
        setState('asks')
        setError(i ? 'L’import s’est arrêté en route. Ce qui est déjà écrit reste : ferme, puis importe le même fichier, l’app reprendra où elle en était.' : NO_NETWORK)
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
    <Sheet title="C’est importé" onClose={onClose}>
      <p class="good" role="status"><Check /><span>{lines(n)} {n > 1 ? 'sont' : 'est'} dans le journal.</span></p>
      {refused.length > 0 && <p class="error" role="alert">{refused.length > 1 ? `${refused.length} saisies n’ont pas été prises` : 'Une saisie n’a pas été prise'} : {[...new Set(refused.map((r) => r.message))].join(', ')}.</p>}
      <button type="button" class="act" onClick={onClose}>Terminé</button>
    </Sheet>
  )
  return (
    <Sheet title={child ? `Importer pour ${child}` : 'Importer'} onClose={() => { if (!busy) onClose() }}><form onSubmit={(e) => { e.preventDefault(); void go() }}>
      {stranger && <div class="tip warn"><div><p><b>Ce fichier est celui de {stranger}.</b> Ici, tu es dans le journal de {child}.</p>
        <label class="check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.currentTarget.checked)} /> C’est voulu</label></div></div>}
      {n + returning === 0 && <p>{problems.length ? 'Rien à importer pour l’instant.' : 'Rien à importer : le journal dit déjà la même chose.'}</p>}
      {added.length > 0 && <><h3>À ajouter</h3><ul class="lines">{added.map(([sheet, k]) => <li key={sheet}><b>{sheet}</b> <span>{lines(k)}</span></li>)}</ul></>}
      {returning > 0 && <label class="check"><input type="checkbox" checked={back} onChange={(e) => setBack(e.currentTarget.checked)} /> {returning > 1 ? `Remettre aussi ${lines(returning)} effacées du journal depuis` : 'Remettre aussi une ligne effacée du journal depuis'}</label>}
      {changed.length > 0 && <List title={`À changer : ${lines(changed.length)}`} all={changed} />}
      {problems.length > 0 && <List title={`À corriger dans le fichier : ${lines(problems.length)}`} all={problems} />}
      {changed.length > 0 && <div class="keep"><p class="hint">Ce qui change prend la place de ce qui est noté. Garde d’abord une copie du journal, si tu as un doute.</p><Export label="Garder une copie" /></div>}
      <p class="hint">{[wanted.same && `${lines(wanted.same)} ${wanted.same > 1 ? 'n’ont' : 'n’a'} pas changé.`, problems.length && 'Les lignes à corriger ne seront pas prises.', 'L’import n’efface rien et ne prévient personne.'].filter(Boolean).join(' ')}</p>
      <div class="foot"><p class="error" role="alert">{error}</p>
        {n > 0 || returning > 0 ? <button type="submit" class="act" disabled={busy || !sure || !n}>{busy ? `Import… ${Math.round(state / ops.length * 100)} %` : `Importer ${lines(n)}`}</button>
          : <button type="button" class="act" onClick={onClose}>Fermer</button>}</div>
    </form></Sheet>
  )
}
