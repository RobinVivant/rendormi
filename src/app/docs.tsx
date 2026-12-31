import { useEffect, useRef, useState } from 'preact/hooks'
import { api } from './place.ts'
import type { Doc, Snapshot } from '../shared/types.ts'
import { dateOf, dayMonth } from '../shared/time.ts'
import { forget, sendFiles, useSending } from './files.ts'
import { Close, Paper, Picture } from './icons.tsx'
import { Pdf } from './pdf.tsx'
import { send } from './store.ts'
import { Sheet, useModal } from './ui.tsx'

const isPdf = (d: Doc) => d.type === 'application/pdf'
const Row = ({ doc, onOpen }: { doc: Doc; onOpen: () => void }) => (
  <li><button type="button" onClick={onOpen}>{isPdf(doc) ? <Paper /> : <Picture />}<b>{doc.name}</b><span>{dayMonth(dateOf(doc.addedAt))}, {doc.author}</span></button></li>
)

/** The latest ones, one press away. */
export function DocsFace({ docs, onRead }: { docs: Doc[]; onRead: (id: string) => void }) {
  const leaving = useSending().filter((s) => s.kind === 'doc')
  return (
    <>
      {docs.length ? <ul class="docs">{docs.slice(0, 3).map((d) => <Row key={d.id} doc={d} onOpen={() => onRead(d.id)} />)}</ul>
        : !leaving.length && <p class="empty">Aucun pour l’instant. Un PDF ou une photo se retrouve ici.</p>}
      {leaving.length > 0 && <p class="hint" role="status">{leaving.some((s) => s.why) ? 'Un document n’est pas parti.' : 'Envoi en cours…'}</p>}
    </>
  )
}

export function Docs({ data, onRead }: { data: Snapshot; onRead: (id: string) => void }) {
  const leaving = useSending().filter((s) => s.kind === 'doc')
  const picker = useRef<HTMLInputElement>(null)
  return (
    <section>
      {leaving.length > 0 && <ul class="docs">{leaving.map((s) => (
        <li key={s.id} class="leaving"><b>{s.name}</b>{s.why
          ? <><span class="error" role="alert">Pas envoyé. {s.why}</span><p>{s.retry && <button type="button" class="pill" onClick={s.retry}>Réessayer</button>} <button type="button" class={s.retry ? 'quiet' : 'pill'} onClick={() => forget(s.id)}>Abandonner</button></p></>
          : <span role="status">Envoi…</span>}</li>
      ))}</ul>}
      {data.docs.length ? <ul class="docs">{data.docs.map((d) => <Row key={d.id} doc={d} onOpen={() => onRead(d.id)} />)}</ul>
        : !leaving.length && <p class="empty">Aucun document. Ajoute un PDF ou une photo : tout le monde ici pourra l’ouvrir.</p>}
      {/* Naming the formats makes an iPhone hand over a JPEG instead of its own format. */}
      <input ref={picker} type="file" hidden multiple accept="application/pdf,image/jpeg,image/png,image/webp" aria-label="Fichiers à ajouter"
        onChange={(e) => { const from = e.currentTarget; if (from.files?.length) sendFiles(from.files); from.value = '' }} />
      <button type="button" class="pill wide" onClick={() => picker.current!.click()}>Ajouter un PDF ou une photo</button>
    </section>
  )
}

/** Known before the file arrives, so no button moves under the finger once it is there. */
const shares = Boolean(navigator.canShare?.({ files: [new File(['%PDF-'], 'a.pdf', { type: 'application/pdf' })] }))

/** One document, over everything else. */
export function Reader({ doc, mine, onClose }: { doc: Doc; mine: boolean; onClose: () => void }) {
  const ref = useModal()
  const [file, setFile] = useState<File | null>(null)
  const [problem, setProblem] = useState('')
  const [editing, edit] = useState(false)
  const path = api(`files/${doc.id}`)
  useEffect(() => {
    const stop = new AbortController()
    const load = async () => {
      const r = await fetch(path, { credentials: 'same-origin', signal: stop.signal })
      if (!r.ok) throw new Error(String(r.status))
      setFile(new File([await r.blob()], `${doc.name.replace(/[/\\:]/g, '-')}${isPdf(doc) ? '.pdf' : '.jpg'}`, { type: doc.type }))
    }
    void load().catch(() => { if (!stop.signal.aborted) setProblem('Ce document ne s’ouvre pas. Vérifie le réseau, puis rouvre-le.') })
    return () => stop.abort()
  }, [path])
  const share = () => void navigator.share({ files: [file!] }).catch(() => { /* closed without choosing */ })
  return (
    <dialog ref={ref} tabIndex={-1} class="grown reader" aria-label={doc.name}
      onCancel={(e) => { if (e.target !== ref.current) return; e.preventDefault(); e.stopPropagation(); onClose() }}
      onClick={(e) => { e.stopPropagation(); if (e.target === ref.current) onClose() }}>
      <div class="pane">
        <header class="head"><div><h1>{doc.name}</h1><p>{dayMonth(dateOf(doc.addedAt))}, {doc.author}</p></div>
          <button type="button" class="round" aria-label="Fermer" onClick={onClose}><Close /></button></header>
        <div class="in">
          <div class="row-actions">
            {shares ? <button type="button" class="pill" disabled={!file} onClick={share}>Partager</button> : <a class="pill" href={path} download={file?.name ?? doc.name}>Télécharger</a>}
            {mine && <button type="button" class="pill" onClick={() => edit(true)}>Modifier</button>}
          </div>
          {problem ? <p class="empty" role="alert">{problem}</p> : !file ? <p class="empty" role="status">Ouverture…</p>
            : isPdf(doc) ? <Pdf file={file} /> : <img class="leaf" src={path} alt={doc.name} />}
        </div>
      </div>
      {editing && <Edit doc={doc} onClose={() => edit(false)} />}
    </dialog>
  )
}

function Edit({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const [name, setName] = useState(doc.name)
  const [sure, ask] = useState(false)
  return (
    <Sheet title="Document" onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault()
        if (name.trim() && name.trim() !== doc.name) send({ type: 'doc.name', docId: doc.id, name: name.trim() })
        onClose()
      }}>
        <label class="field wide"><span>Nom</span><input type="text" required maxLength={120} value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
        {sure && <p class="hint" role="alert">Il sera effacé pour tout le monde, sans retour possible.</p>}
        <div class="actions">
          {/* As for a night: a double press on « Supprimer » lands on « Garder ». */}
          {sure ? <>
            <button key="yes" type="button" class="pill danger" onClick={() => { send({ type: 'doc.delete', docId: doc.id }); onClose() }}>Oui, supprimer</button>
            <button key="keep" type="button" class="act" onClick={() => ask(false)}>Garder</button>
          </> : <>
            <button key="save" type="submit" class="act">Enregistrer</button>
            <button key="remove" type="button" class="pill danger" onClick={() => ask(true)}>Supprimer</button>
          </>}
        </div>
      </form>
    </Sheet>
  )
}
