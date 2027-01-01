import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Close } from './icons.tsx'
import type { Entry } from '../shared/types.ts'
import { HOUR, hm, nightWindow, onStrip } from '../shared/time.ts'
import { sleepAt } from '../shared/tap.ts'
import type { Night } from '../shared/nights.ts'

let opened = 0
const onOpened = new Set<() => void>()
const count = (n: number) => { opened += n; for (const f of onOpened) f() }

/** A window over the board, open for as long as it is drawn. */
export function useModal() {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const d = ref.current!
    d.showModal()
    d.focus()
    count(1)
    return () => { d.close(); count(-1) }
  }, [])
  return ref
}
/** Someone is reading or writing in a window. */
export function useBusy(): boolean {
  const [busy, set] = useState(opened > 0)
  useLayoutEffect(() => {
    const f = () => set(opened > 0)
    onOpened.add(f)
    f()
    return () => { onOpened.delete(f) }
  }, [])
  return busy
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  const ref = useModal()
  /** With a keyboard, Safari leaves a field half under the bar of the form. Never on a press: what moves under a finger is missed. */
  const clear = (e: FocusEvent) => { const at = e.target as Element; if (at !== ref.current && at.matches(':focus-visible') && !at.closest('.foot') && ref.current!.querySelector('.foot')) at.scrollIntoView({ block: 'nearest' }) }
  return (
    <dialog ref={ref} tabIndex={-1} class="sheet" aria-label={title} onFocusIn={clear} onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose() }}
      onClick={(e) => { e.stopPropagation(); if (e.target === ref.current) onClose() }}>
      <div class="sheet-in">
        <header class="head"><h2>{title}</h2><button type="button" class="round" aria-label="Fermer" onClick={onClose}><Close /></button></header>
        {children}
      </div>
    </dialog>
  )
}

/** Several choices can be true at once: rocked, then settled with a dummy. */
export function Chips<T extends string>({ label, options, value, onChange }: {
  label: string; options: Record<T, string>; value: T[]; onChange: (v: T[]) => void
}) {
  return (
    <div class="chips" role="group" aria-label={label}>
      {(Object.entries(options) as [T, string][]).map(([k, name]) => {
        const on = value.includes(k)
        return <button type="button" key={k} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])}>{name}</button>
      })}
    </div>
  )
}

/** One of a few, as a single capsule. For answers that need their full words, see `Choice`. */
export function Seg<T extends string>({ label, options, value, onChange }: {
  label: string; options: Record<T, string>; value: T; onChange: (v: T) => void
}) {
  return (
    <div class="seg" role="group" aria-label={label}>
      {(Object.entries(options) as [T, string][]).map(([k, name]) => (
        <button type="button" key={k} aria-pressed={value === k} onClick={() => onChange(k)}>{name}</button>
      ))}
    </div>
  )
}

export function Choice<T extends string>({ label, options, value, onChange }: {
  label: string; options: Record<T, string>; value: T | null; onChange: (v: T) => void
}) {
  return (
    <div class="choice" role="group" aria-label={label}>
      {(Object.entries(options) as [T, string][]).map(([k, name]) => (
        <button type="button" key={k} aria-pressed={value === k} onClick={() => onChange(k)}>{name}</button>
      ))}
    </div>
  )
}

/** iPhone fires a change on every wheel notch, so the value is sent once the field is left. */
export function TimeField({ label, value, onCommit }: { label: string; value: number | null; onCommit: (hhmm: string) => void }) {
  const shown = value === null ? '' : hm(value)
  // Only what was typed here: a time changed on the other phone shows at once, and leaving the field does not undo it.
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label class="field">
      <span>{label}</span>
      <input type="time" value={draft ?? shown} onInput={(e) => setDraft(e.currentTarget.value)}
        onBlur={() => { if (draft && draft !== shown) onCommit(draft); setDraft(null) }} />
    </label>
  )
}

/** Saved once the field is left, or when its window closes with the words still in it. */
export function Kept({ label, value, rows, most = 2000, placeholder, focus, onCommit, onDone }: {
  label: string; value: string; rows?: number; most?: number; placeholder?: string; focus?: boolean; onCommit: (words: string) => void; onDone?: () => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const last = useRef({ draft, value, onCommit })
  last.current = { draft, value, onCommit }
  const commit = () => {
    const { draft, value, onCommit } = last.current
    last.current.draft = null
    if (draft !== null && draft.trim() !== value) onCommit(draft.trim())
  }
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (focus) field.current?.focus(); return commit }, [])
  const props = { value: draft ?? value, placeholder, onInput: (e: { currentTarget: { value: string } }) => setDraft(e.currentTarget.value), onBlur: () => { commit(); setDraft(null); onDone?.() } }
  return (
    <label class="field wide"><span>{label}</span>
      {rows ? <textarea ref={field} rows={rows} maxLength={most} {...props} /> : <input type="text" inputMode="numeric" autocomplete="off" {...props} />}</label>
  )
}

/** Room for the board to show the nights and the thread in full. */
export const WIDE = '(min-width: 1000px)'
export function useScreen(is: string) {
  const q = matchMedia(is)
  const [wide, set] = useState(q.matches)
  useEffect(() => {
    const f = () => set(q.matches)
    q.addEventListener('change', f)
    return () => q.removeEventListener('change', f)
  }, [])
  return wide
}

/** Read again at every drawing: a press must never look like it lies in the future of the screen. */
export function useNow(every = 30_000): number {
  const [, set] = useState(0)
  useEffect(() => {
    const tick = () => set(Date.now())
    const t = setInterval(tick, every)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', tick) }
  }, [])
  return Date.now()
}

/**
 * The button changes meaning as soon as it is pressed, so the second half of a double press is dropped.
 * `meaning` also changes when the other parent presses: a finger already on its way was aiming at the old button.
 */
export function useSingle(meaning: string) {
  const last = useRef(0)
  const shown = useRef({ meaning, at: 0 })
  if (shown.current.meaning !== meaning) shown.current = { meaning, at: Date.now() }
  return (press: () => void) => {
    if ([last.current, shown.current.at].some((t) => Math.abs(Date.now() - t) < 700)) return
    last.current = Date.now()
    press()
  }
}

export function useWidth(): [{ current: HTMLDivElement | null }, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [w, set] = useState(0)
  useLayoutEffect(() => {
    set(ref.current!.clientWidth)
    const o = new ResizeObserver(([e]) => requestAnimationFrame(() => set(Math.floor(e!.contentRect.width))))
    o.observe(ref.current!)
    return () => o.disconnect()
  }, [])
  return [ref, w]
}

export type Mode = 'settle' | 'naps' | 'food'

/** Nights read noon to noon. Naps and meals belong to a day, so theirs starts in the morning. */
const firstHour = (mode: Mode) => (mode === 'naps' || mode === 'food' ? 6 : 12)

const MINI = { first: 18.5, span: 14 }
export const miniX = (date: string, ts: number) => Math.min(100, onStrip(date, ts, MINI.first) * (24 / MINI.span) * 100)
export const MiniHours = () => (
  <div class="hours" aria-hidden="true">{[20, 0, 4, 8].map((h) => <span key={h} style={{ left: `${(((h - MINI.first + 24) % 24) / MINI.span) * 100}%` }}>{h} h</span>)}</div>
)

/** One 24-hour strip. Unknown time is hatched, never left blank as if nothing happened. */
export function Ribbon({ night, entries, mode, now, mini }: { night: Night; entries: Entry[]; mode: Mode; now: number; mini?: boolean }) {
  const { date } = night
  // The small one keeps to the night itself, 18:30 to 8:30.
  const first = mini ? MINI.first : firstHour(mode)
  const span = mini ? MINI.span : 24
  const x = (ts: number) => (mini ? miniX(date, ts) : onStrip(date, ts, first) * 100)
  const noon = nightWindow(date)[0]
  const from = noon + (first - 12) * HOUR
  const to = from + span * HOUR
  const past = now > noon + 24 * HOUR
  const here = entries.filter((e) => e.start >= from && e.start < to)
  const bars: { cls: string; a: number; b: number }[] = []
  const add = (cls: string, a: number, b: number) => bars.push({ cls, a: Math.max(a, from), b: Math.min(b, to) })

  for (const e of here) {
    if (e.kind !== 'sleep' || e.data.type !== 'sieste') continue
    const running = e.end === null && sleepAt(entries, now)?.id === e.id
    add(e.end === null && !running ? 'nap open' : 'nap', e.start, e.end ?? (running ? now : e.start + HOUR / 2))
  }
  if (!mini && !night.naps.length && night.napsCoverage !== 'complete' && now > noon + 6 * HOUR) add('miss', noon - (first === 6 ? 3 : 0) * HOUR, noon + 5 * HOUR)

  const known = [night.asleepAt, ...night.wakings.flatMap((w) => [w.start, w.end]), night.upAt].filter((x): x is number => x !== null)
  if (night.asleepAt !== null) {
    const running = night.upAt === null && !past && now - night.asleepAt < 16 * HOUR
    const end = night.upAt ?? (running ? now : Math.max(...known))
    add(night.coverage === 'partial' ? 'sleep partial' : 'sleep', night.asleepAt, end)
    if (night.upAt === null && !running) add('miss', end, Math.max(end, noon + 19 * HOUR))
  } else if (past || known.length) add('miss', noon + 7.5 * HOUR, noon + 19 * HOUR)
  for (const w of night.wakings) {
    add(`wake ${w.aided === null ? 'wake-unknown' : w.aided ? 'wake-aided' : 'wake-alone'}`, w.start, w.end ?? w.start)
  }

  return (
    <span class={`ribbon mode-${mode}`}>
      {bars.map((b, i) => {
        const left = x(b.a)
        return <i key={i} class={b.cls} style={{ left: `${left}%`, width: `${Math.max(0, x(b.b) - left)}%` }} />
      })}
      {mode === 'food' && here.filter((e) => e.kind === 'food').map((e) => (
        <i key={e.id} class={e.kind === 'food' && e.data.meal === 'lait' ? 'dot milk' : 'dot meal'} style={{ left: `${x(e.start)}%` }} />
      ))}
    </span>
  )
}

export const Hours = ({ mode }: { mode: Mode }) => (
  <div class="hours" aria-hidden="true">
    {[0, 1, 2, 3, 4].map((i) => <span key={i} style={{ left: `${i * 25}%` }}>{(firstHour(mode) + i * 6) % 24} h</span>)}
  </div>
)
