import type * as Pdfjs from 'pdfjs-dist'
import { useEffect, useRef, useState } from 'preact/hooks'

/**
 * An app on the Home Screen has no PDF viewer of its own, so the pages are drawn here.
 * The reader is heavy: it is only fetched when a PDF is opened.
 */
const [LIB, WORKER, MORE] = ['__PDF__', '__PDF_WORKER__', '__PDF_MORE__']
async function read(bytes: ArrayBuffer): Promise<Pdfjs.PDFDocumentLoadingTask> {
  const lib = await import(LIB!) as typeof Pdfjs
  lib.GlobalWorkerOptions.workerSrc = WORKER!
  // Scanned pages can need decoders, here without WebAssembly, which this page does not allow.
  return lib.getDocument({ data: new Uint8Array(bytes), wasmUrl: MORE, useWasm: false })
}

/** Shown at once. A small PDF can hold a hundred thousand empty pages, and that many would freeze the phone. */
const PAGES = 200

export function Pdf({ file }: { file: Blob }) {
  const [doc, open] = useState<Pdfjs.PDFDocumentProxy | null>(null)
  const [shape, setShape] = useState(210 / 297)
  const [problem, setProblem] = useState(''), [most, setMost] = useState(PAGES)
  useEffect(() => {
    let task: Pdfjs.PDFDocumentLoadingTask | undefined
    let left = false
    void (async () => {
      task = await read(await file.arrayBuffer())
      const d = await task.promise
      const { width, height } = (await d.getPage(1)).getViewport({ scale: 1 })
      if (left) return
      setShape(width / height)
      open(d)
    })().catch((e) => { if (!left) setProblem((e as Error).name === 'PasswordException' ? 'Ce PDF est protégé par un mot de passe.' : 'Ce PDF ne s’ouvre pas ici.') })
    return () => { left = true; void task?.destroy() }
  }, [file])
  if (problem) return <p class="empty">{problem}</p>
  if (!doc) return <p class="empty" role="status">Ouverture…</p>
  return <>{Array.from({ length: Math.min(doc.numPages, most) }, (_, i) => <Leaf key={i} doc={doc} n={i + 1} guess={shape} />)}
    {doc.numPages > most && <button type="button" class="pill wide" onClick={() => setMost(most + PAGES)}>Voir la suite ({(doc.numPages - most).toLocaleString('fr-FR')} pages)</button>}</>
}

/** Drawn when it comes near the screen and let go when it is far: a long PDF would fill the phone's memory. */
function Leaf({ doc, n, guess }: { doc: Pdfjs.PDFDocumentProxy; n: number; guess: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [shape, setShape] = useState(guess)
  const [words, setWords] = useState('')
  useEffect(() => {
    const canvas = ref.current!
    let turn = 0
    let task: Pdfjs.RenderTask | undefined
    const draw = async (mine: number) => {
      const page = await doc.getPage(n)
      const { width, height } = page.getViewport({ scale: 1 })
      if (mine !== turn) return
      setShape(width / height)
      // Sharper than the screen, so that spreading two fingers still reads well.
      const scale = Math.min(canvas.clientWidth * Math.min(4, devicePixelRatio * 1.5) / width, Math.sqrt(12e6 / (width * height)))
      const viewport = page.getViewport({ scale })
      canvas.width = Math.round(viewport.width)
      canvas.height = Math.round(viewport.height)
      task = page.render({ canvas, viewport })
      await task.promise
      const text = await page.getTextContent()
      if (mine === turn) setWords(text.items.map((t) => ('str' in t ? t.str : '')).join(' ').replace(/\s+/g, ' ').trim())
    }
    const eye = new IntersectionObserver(([e]) => {
      turn++
      task?.cancel()
      task = undefined
      if (e!.isIntersecting) void draw(turn).catch(() => { /* let go before the end */ })
      else canvas.width = canvas.height = 0
    }, { root: canvas.closest('.in'), rootMargin: '100% 0px' })
    eye.observe(canvas)
    return () => { turn++; eye.disconnect(); task?.cancel() }
  }, [doc, n])
  return <canvas ref={ref} class="leaf" role="img" aria-label={`Page ${n} sur ${doc.numPages}. ${words}`} style={{ aspectRatio: shape }} />
}
