import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Check, Down, Turn } from './icons.tsx'

/** How far the finger goes before letting go refreshes. */
const FAR = 120
const WORDS = { pulling: 'Tire pour actualiser', ready: 'Relâche pour actualiser', busy: 'Actualisation…', done: 'À jour', failed: 'Pas de réseau' }
type Said = keyof typeof WORDS
type Phase = Said | 'idle'
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Nothing left to scroll above the finger, and nothing being written under it. */
function atTop(target: Element): boolean {
  if (document.querySelector('.sign-in') || target.closest('.sheet, input, textarea')) return false
  const view = target.closest('dialog')
  const inner = target.closest('.in') ?? view?.querySelector('.in')
  return (inner?.scrollTop ?? 0) <= 0 && (Boolean(view) || scrollY <= 0)
}

/** An app on the Home Screen has no reload gesture of its own. `refresh` answers whether the server did. */
export function Pull({ refresh }: { refresh: () => Promise<boolean> }) {
  const ref = useRef<HTMLDivElement>(null)
  const [phase, show] = useState<Phase>('idle')
  // It keeps its words while it slides away.
  const last = useRef<Said>('pulling')
  if (phase !== 'idle') last.current = phase
  const said = last.current
  // Listening from the first drawing on.
  useLayoutEffect(() => {
    let from: { x: number; y: number } | null = null
    let now: Phase = 'idle'
    const to = (p: Phase) => { if (p !== now) show(now = p) }
    /** Where it comes to rest: over the title of the board, or under the one of an open view, where the space opens. */
    let rest = 0
    const down = (share: number) => ref.current!.style.setProperty('--y', `${share * rest}px`)
    const hide = async () => {
      down(0)
      to('idle')
      await wait(220)
      if (now === 'idle') ref.current?.hidePopover?.()
    }
    const start = (e: TouchEvent) => {
      const t = e.touches[0]!
      from = now === 'idle' && e.touches.length === 1 && atTop(e.target as Element) ? { x: t.clientX, y: t.clientY } : null
    }
    const move = (e: TouchEvent) => {
      if (!from) return
      const dx = e.touches[0]!.clientX - from.x, dy = e.touches[0]!.clientY - from.y
      if (now === 'idle') {
        // Sideways, upwards or with two fingers: not for us.
        if (Math.abs(dx) > Math.max(8, dy) || dy < -8 || e.touches.length > 1) { from = null; return }
        if (dy < 16) return
        // Above an open view too, which a plain element never is.
        ref.current!.showPopover?.()
        const head = (e.target as Element).closest('dialog')?.querySelector('.head')
        rest = head ? head.getBoundingClientRect().bottom - ref.current!.getBoundingClientRect().top + 4 : 60
      }
      down(Math.min(Math.max(0, dy), FAR) / FAR)
      to(dy >= FAR ? 'ready' : 'pulling')
    }
    const end = async (e: TouchEvent) => {
      if (!from || now === 'idle') return
      from = null
      if (now !== 'ready' || e.type === 'touchcancel') return void hide()
      to('busy')
      down(1)
      // Long enough to be seen, even when the answer takes no time.
      const [ok] = await Promise.all([refresh(), wait(400)])
      to(ok ? 'done' : 'failed')
      await wait(ok ? 800 : 1800)
      await hide()
    }
    // The finger is only followed. Claiming the gesture on iOS loses either presses that tremble or quick pulls,
    // so the page keeps its own bounce and the message hangs in the space it opens.
    document.addEventListener('touchstart', start, { passive: true })
    document.addEventListener('touchmove', move, { passive: true })
    document.addEventListener('touchend', end)
    document.addEventListener('touchcancel', end)
    return () => {
      document.removeEventListener('touchstart', start)
      document.removeEventListener('touchmove', move)
      document.removeEventListener('touchend', end)
      document.removeEventListener('touchcancel', end)
    }
  }, [])
  return (
    <div ref={ref} popover="manual" class={`pull is-${phase}`} role="status">
      {said === 'done' ? <Check /> : said === 'busy' ? <Turn /> : said !== 'failed' && <Down />}{WORDS[said]}
    </div>
  )
}
