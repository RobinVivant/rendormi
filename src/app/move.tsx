import { useRef, useState } from 'preact/hooks'
import { Unreadable, pack, shaOf, unpack, type Cells, type Head, type Told } from '../shared/pack.ts'
import { dateOf, longDate } from '../shared/time.ts'
import { FAILED, ask, when } from './devices.tsx'
import { Sheet } from './ui.tsx'

/** A family leaves in one file, and comes into another account. All of it is done here, in her browser: nothing goes through our site. */
interface Link { person: string; url: string }
const inside = (id: string, path: string, init: RequestInit = {}, most = 60_000) => fetch(`/f/${id}/api/${path}`, { credentials: 'same-origin', signal: AbortSignal.timeout(most), ...init })
/** A heavy file on a slow network. */
const LONG = 5 * 60_000
const full = (at: number) => `${longDate(dateOf(at))} ${dateOf(at).slice(0, 4)}`
const many = (n: number, one: string, several: string) => `${n.toLocaleString('fr-FR')} ${n > 1 ? several : one}`
const weight = (n: number) => n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} ko` : n < 1e9 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace('.', ',')} Mo` : `${(n / 1e9).toFixed(1).replace('.', ',')} Go`

/** All or nothing: half a family would pass for a whole one. */
export async function packFamily(f: { id: string; child: string; girl: boolean | null; parents: string[] }, version: string, onStep: (said: string) => void): Promise<File> {
  onStep('Lecture du journal…')
  let r = await inside(f.id, 'family')
  // Never opened on this device, or last opened here with a parent's link.
  if ((r.status === 401 || r.status === 403) && (await inside(f.id, 'enter', { method: 'POST' })).ok) r = await inside(f.id, 'family')
  if (!r.ok) throw new Error(String(r.status))
  const told = await r.json() as Told, ids = [...told.tables.docs!, ...told.tables.voices!].filter((x) => x.deleted_at === null).map((x) => ({ id: String(x.id), size: Number(x.size) }))
  const blobs: Blob[] = [], files: Head['files'] = []
  for (const [n, { id, size }] of ids.entries()) {
    onStep(`Fichier ${n + 1} sur ${ids.length}`)
    const got = await inside(f.id, `files/${id}`, {}, LONG)
    if (!got.ok) throw new Error(String(got.status))
    const blob = await got.blob()
    if (blob.size !== size) throw new Error('size')
    blobs.push(blob); files.push({ id, size, sha: await shaOf(blob) })
  }
  const at = Date.now()
  return pack({ ...told, child: f.child, girl: f.girl, parents: f.parents, at, version, files }, blobs, `${f.child.replace(/[/\\:*?"<>|]/g, '-')}, ${full(at).replace(/^\S+ /, '')}.rendormi`)
}

const SAYS: Record<Unreadable['why'], string> = {
  other: 'Ce n’est pas un fichier .rendormi.', damaged: 'Ce fichier est abîmé ou incomplet. Exporte à nouveau la famille depuis l’autre compte.', newer: 'Ce fichier vient d’une version plus récente. Mets d’abord ton app à jour.',
}
/** What one request carries. */
const SOME = 200_000
function* parts(rows: Cells[]): Generator<Cells[]> {
  let part: Cells[] = [], size = 0
  for (const row of rows) {
    const n = JSON.stringify(row).length
    if (part.length && size + n > SOME) { yield part; part = []; size = 0 }
    part.push(row); size += n
  }
  if (part.length) yield part
}
/** Told as it is. */
class Said extends Error {}

type Read = Awaited<ReturnType<typeof unpack>> & { size: number }
async function bring({ head, read }: Read, onStep: (said: string) => void): Promise<Link[]> {
  onStep('Préparation…')
  const made = await ask('families/import', 'POST', { child: head.child, girl: head.girl, parents: head.parents, step: head.step })
  const { id, error } = await made.json() as { id?: string; error?: string }
  if (!made.ok || !id) throw new Said(`${error ?? FAILED}.`.replace(/\.\.$/, '.'))
  const sure = (r: Response) => { if (!r.ok) throw new Error(String(r.status)) }
  try {
    sure(await inside(id, 'enter', { method: 'POST' }))
    for (const [table, rows] of Object.entries(head.tables)) for (const part of parts(rows)) {
      onStep('Écriture du journal…')
      sure(await inside(id, 'restore/rows', { method: 'POST', body: JSON.stringify({ table, rows: part }) }))
    }
    for (const [n, f] of head.files.entries()) {
      onStep(`Fichier ${n + 1} sur ${head.files.length}`)
      sure(await inside(id, `restore/files/${f.id}`, { method: 'PUT', body: await read(n) }, LONG))
    }
    onStep('Vérification…')
    const done = await ask(`families/${id}/ready`, 'POST', { coach: head.coach, counts: Object.fromEntries(Object.entries(head.tables).map(([t, rows]) => [t, rows.length])) })
    sure(done)
    return (await done.json() as { links: Link[] }).links
  } catch (e) {
    // Nothing of it stays. Without network it shows in her list, to be erased later.
    await ask(`families/${id}`, 'DELETE').catch(() => undefined)
    throw e
  }
}

export function BringFamily({ me, known, onDone, onStopped }: { me: string; known: string[]; onDone: (child: string, links: Link[]) => void; onStopped: () => void }) {
  const picker = useRef<HTMLInputElement>(null), [read, setRead] = useState<Read | null>(null), [busy, setBusy] = useState(''), [error, setError] = useState('')
  const open = async (file: File) => {
    setError('')
    try { setRead({ ...await unpack(file), size: file.size }) } catch (e) { setError(SAYS[e instanceof Unreadable ? e.why : 'damaged']) }
  }
  const go = async () => {
    setError('')
    try { const links = await bring(read!, setBusy), { child } = read!.head; setRead(null); onDone(child, links) } catch (e) {
      setError(e instanceof Unreadable ? SAYS[e.why] : e instanceof Said ? e.message : 'L’import s’est arrêté, et rien n’a été gardé. Vérifie le réseau, puis réessaie.')
      onStopped()
    }
    setBusy('')
  }
  const close = () => { if (!busy) { setRead(null); setError('') } }
  const head = read?.head, entries = head?.tables.entries!.filter((e) => e.deleted_at === null) ?? [], starts = entries.map((e) => Number(e.start_at)).sort((a, b) => a - b)
  const [from, to] = [starts[0], starts.at(-1)], child = head?.child ?? ''
  return <>
    {/* No `accept`: an iPhone does not know this kind of file, and would grey it out. */}
    <input ref={picker} type="file" hidden aria-label="Fichier .rendormi" onChange={(e) => { const at = e.currentTarget, file = at.files?.[0]; if (file) void open(file); at.value = '' }} />
    <button type="button" class="pill import" onClick={() => picker.current!.click()}>Importer une famille</button>
    {error && !read && <p class="error" role="alert">{error}</p>}
    {head && read && <Sheet title={`Importer ${child}`} onClose={close}><form onSubmit={(e) => { e.preventDefault(); void go() }}>
      <ul class="lines">
        <li><b>Parents</b> <span>{head.parents.join(' et ')}</span></li>
        <li><b>Journal</b> <span>{from && to ? `${many(entries.length, 'saisie', 'saisies')}, du ${full(from)} au ${full(to)}` : 'rien de noté'}</span></li>
        <li><b>Photos, PDF et voix</b> <span>{head.files.length ? many(head.files.length, 'fichier', 'fichiers') : 'aucun'}</span></li>
        <li><b>Exporté</b> <span>le {full(head.at)}, {weight(read.size)}</span></li>
      </ul>
      {known.some((c) => c.toLowerCase() === child.toLowerCase()) && <div class="tip warn"><div><p><b>{child} est déjà dans ta liste.</b> L’import ne complète pas cette famille : il en crée une deuxième, à part.</p></div></div>}
      <p>Chaque parent reçoit un nouveau lien. Il devra aussi réactiver ses notifications et refaire son raccourci de nuit.</p>
      {head.coach !== me && <p>Cette famille était suivie par « {head.coach || 'quelqu’un d’autre'} ». Les parents devront donner leur accord à nouveau.</p>}
      <p class="hint">Vérifie le journal ici, puis efface la famille de l’autre compte : ce qui y serait encore noté n’arriverait pas ici.</p>
      <div class="foot"><p class="error" role="alert">{error}</p>{busy && <p class="hint" role="status">{busy} Garde cette page ouverte.</p>}
        <button type="submit" class="act" disabled={Boolean(busy)}>{busy ? 'Import…' : 'Importer la famille'}</button></div>
    </form></Sheet>}
  </>
}

/** Stopped half-way, or under way on another device: nobody can open it. */
export function Coming({ family: f, now, onGone }: { family: { id: string; child: string; at: number }; now: number; onGone: () => void }) {
  const [error, setError] = useState('')
  return (
    <section class="tile coming"><h2>{f.child}</h2><p>Son import, commencé {when(f.at, now)}, n’est pas terminé. S’il n’est plus en cours, efface-le et recommence.</p>
      <div class="doing"><button type="button" class="pill danger" onClick={() => void ask(`families/${f.id}`, 'DELETE').then((r) => { if (!r.ok) throw new Error(); onGone() }).catch(() => setError(FAILED))}>Effacer cet import</button></div>
      <p class="error" role="alert">{error}</p></section>
  )
}
