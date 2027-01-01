import type { ComponentChildren } from 'preact'
import { HOME } from './place.ts'
import { useEffect, useLayoutEffect, useState } from 'preact/hooks'
import { Close, Expand } from './icons.tsx'
import { useModal } from './ui.tsx'

const PLACES = ['relire', 'fil', 'nuits', 'consigne', 'voix', 'documents', 'reglages', 'bilan'] as const
export type Place = typeof PLACES[number]
const here = (): Place | null => PLACES.find((p) => location.hash === `#${p}`) ?? null

/** The window on screen, and what moves it. */
let shown: { dialog: HTMLDialogElement; id: Place; moves: Animation[]; shut?: Promise<unknown> } | null = null
/** The board has been drawn once: before that, a window opens where it is. */
let drawn = false

/**
 * Grows the window out of its tile, or takes it back there. The dialog cuts its right and bottom edges, the pane
 * inside it the left and top ones, so both only have to move: the graphics chip does it alone, and no frame waits
 * for the page. Resizing anything here would lay the page out again at every frame.
 */
function move(dialog: HTMLDialogElement, id: Place, out: boolean): Animation[] {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return []
  const tile = document.querySelector(`.t-${id}`)?.getBoundingClientRect(), box = dialog.getBoundingClientRect()
  const duration = out ? 220 : 280
  const play = (on: Element, small: Keyframe, full: Keyframe, more: KeyframeAnimationOptions = {}) =>
    on.animate(out ? [full, small] : [small, full], { duration, easing: 'cubic-bezier(.3, 0, .1, 1)', fill: 'both', ...more })
  const by = (x: number, y: number) => ({ transform: `translate(${x}px, ${y}px)` }), still = by(0, 0)
  const fade = [{ opacity: 0 }, { opacity: 1 }] as const
  return [
    // Settings have no tile: they rise a little.
    ...tile ? [play(dialog, by(tile.right - box.right, tile.bottom - box.bottom), still), play(dialog.firstElementChild!, by(box.width - tile.width, box.height - tile.height), still)]
      : [play(dialog, by(0, 28), still)],
    play(dialog, ...fade, { duration: 110, easing: 'linear', delay: out ? duration - 110 : 0 }),
    play(dialog, ...fade, { easing: 'linear', pseudoElement: '::backdrop' }),
  ]
}

const over = (moves: Animation[]) => Promise.allSettled(moves.map((m) => m.finished))

/** Takes the window back into its tile. Asked twice, it goes once. */
function shut(): Promise<unknown> {
  if (!shown) return Promise.resolve()
  const { dialog, id, moves } = shown
  return shown.shut ??= (() => {
    dialog.classList.remove('still')
    // Still opening: it turns back from where it is.
    if (moves.some((m) => m.playState === 'running')) for (const m of moves) m.reverse()
    else shown.moves = move(dialog, id, true)
    return over(shown.moves)
  })()
}

/** The last windows opened, for whoever tells us of a problem. Not the settings: that is where one goes to tell. */
export const trail: string[] = []

/** The open tile has an address, so the back gesture closes it. */
export function usePlace() {
  const [place, set] = useState<Place | null>(here)
  useEffect(() => {
    drawn = true
    const moved = async (e: PopStateEvent) => {
      // A phone that slid the page away under the finger has already shown it leave.
      if (!here() && !e.hasUAVisualTransition) await shut()
      set(here())
    }
    addEventListener('popstate', moved)
    return () => removeEventListener('popstate', moved)
  }, [])
  return {
    place,
    open: (p: Place) => { if (p !== 'reglages') trail.push(p); history.pushState({ opened: true }, '', `#${p}`); set(p) },
    close: async () => {
      if (shown?.shut) return
      await shut()
      if (history.state?.opened) history.back()
      else { history.replaceState(null, '', HOME); set(null) }
    },
  }
}

export function Tile({ id, title, sub, onOpen, tone, children }: {
  id: Place; title: string; sub?: ComponentChildren; onOpen: () => void; tone?: 'ask'; children: ComponentChildren
}) {
  return (
    <section class={`tile t-${id} ${tone ?? ''}`}
      // The whole tile opens, but the button is what the keyboard and VoiceOver use.
      onClick={(e) => { if (!(e.target as Element).closest('button, a, input, summary')) onOpen() }}>
      <header class="head"><h2>{title}</h2>{sub && <p>{sub}</p>}
        <button type="button" class="round ghost" aria-label={`Ouvrir ${title}`} onClick={onOpen}><Expand /></button></header>
      {children}
    </section>
  )
}

export function Grown({ id, title, sub, onClose, children }: { id: Place; title: string; sub?: ComponentChildren; onClose: () => void; children: ComponentChildren }) {
  const ref = useModal()
  useLayoutEffect(() => {
    const dialog = ref.current!
    const moves = drawn ? move(dialog, id, false) : []
    shown = { dialog, id, moves }
    // Its shadow follows the whole dialog, not the part one sees while it moves.
    void over(moves).then(() => { if (!shown?.shut) dialog.classList.add('still') })
    return () => { shown = null }
    // A notification can put another tile in the window that is already open.
  }, [id])
  return (
    <dialog ref={ref} tabIndex={-1} class="grown" aria-label={title}
      onCancel={(e) => { if (e.target !== ref.current) return; e.preventDefault(); onClose() }}
      onClick={(e) => { if (e.target === ref.current) onClose() }}>
      <div class="pane">
        <header class="head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
          <button type="button" class="round" aria-label="Fermer" onClick={onClose}><Close /></button></header>
        <div class="in">{children}</div>
      </div>
    </dialog>
  )
}
