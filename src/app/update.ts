import { leaving } from './files.ts'
import { listening } from './listen.ts'
import { HOME } from './place.ts'
import { flush, unkept } from './store.ts'

/**
 * The app opens from the phone's own copy. A new version installs behind the screen, then shows by itself:
 * when the app comes back on screen, or once nobody has touched it for a moment. Never under someone's fingers.
 */
const EVERY = 60_000
const CALM = 10_000
/** A release takes about a minute to reach every server. */
const SPREADING = 5 * 60_000
const LEFT = 'rendormi.version'
/** Views that open again as they were, from their address. The others hold a night, a file being chosen or a permission. */
const READING = ['', '#fil', '#nuits', '#consigne']

const mine = `rendormi-${document.querySelector<HTMLMetaElement>('meta[name=build]')!.content}`
let touched = Date.now()
/** The version this page took over from, when, and what was on screen then. */
let left: { build?: string; at: number; day?: boolean; y?: number } = { at: 0 }
try { left = JSON.parse(sessionStorage.getItem(LEFT) ?? 'null') ?? left } catch { /* nothing kept */ }
/** This opening is the update itself. */
const updated = Date.now() - left.at < 5_000
/** And the day was on screen, not the night. */
export const onDay = updated && Boolean(left.day)
/** What scrolls: the open page, or the board. */
const view = () => document.querySelector('.grown .in') ?? document.scrollingElement!

/** A worker takes charge first, and puts the previous version away just after. */
const tidy = () => new Promise<void>((done) => {
  const worker = navigator.serviceWorker.controller
  if (worker?.state === 'activating') worker.addEventListener('statechange', () => done(), { once: true })
  else done()
})
/** Another version is in charge on this phone. */
async function ready(): Promise<boolean> {
  await tidy()
  const there = (await caches.keys()).filter((k) => k.startsWith('rendormi-'))
  if (there.includes(mine)) return false
  // Meanwhile a server can still hand out the version just left: this never goes back to it.
  return there.some((k) => k !== left.build || Date.now() - left.at > SPREADING)
}
/** Something a reload would lose. */
const held = () => unkept() || leaving() || listening() || document.querySelector('.saying') !== null || [...document.querySelectorAll('audio')].some((a) => !a.paused) || !READING.includes(location.hash)
  || Boolean(document.querySelector('.sheet[open], .reader[open]') ?? document.activeElement?.closest('input, textarea, select'))
  || [...document.querySelectorAll<HTMLInputElement>('.sign-in input')].some((i) => i.value)
const calm = () => document.visibilityState === 'visible' && Date.now() - touched >= CALM && !document.querySelector('dialog[open]')

/** Opens the new version if there is one and nothing would be lost. `day`: at night too, it opens on the day. */
export async function show(when = () => true, day = !document.querySelector('.night')): Promise<void> {
  const can = () => when() && !held()
  if (!can() || !(await ready()) || !can()) return
  try { sessionStorage.setItem(LEFT, JSON.stringify({ build: mine, at: Date.now(), day, y: view().scrollTop })) } catch { /* then it may go back and forth once */ }
  location.reload()
}

/** Looks for a new version and installs it. Set below, where the app can be kept on the phone. */
export let renew = async (): Promise<void> => { /* always the latest */ }

/** Once the app is drawn. */
export function keepUpdated(): void {
  if (updated) view().scrollTop = left.y ?? 0
  if (!('serviceWorker' in navigator)) return
  const sw = navigator.serviceWorker
  const touch = () => { touched = Date.now() }
  for (const type of ['pointerdown', 'touchstart', 'touchend', 'keydown', 'scroll']) addEventListener(type, touch, { capture: true, passive: true })
  // A notification was pressed while the app was already open. Words being typed are never thrown away.
  sw.addEventListener('message', (e) => {
    if (HOME !== '/') void flush()
    if (e.data?.to && !document.querySelector('.sheet[open]')) location.hash = e.data.to
  })
  let waiting: ReturnType<typeof setTimeout> | undefined
  const soon = async () => {
    clearTimeout(waiting)
    if (!(await ready())) return
    await show(calm)
    waiting = setTimeout(soon, 1_000)
  }
  sw.addEventListener('controllerchange', soon)
  void sw.register('/sw.js').then((r) => {
    const look = () => r.update().catch(() => { /* no network */ })
    renew = async () => {
      await r.update()
      const next = r.installing
      if (!next) return
      await new Promise<void>((over) => {
        sw.addEventListener('controllerchange', () => over(), { once: true })
        next.addEventListener('statechange', () => { if (next.state === 'redundant') over() })
        setTimeout(over, 8_000)
      })
    }
    setInterval(() => { if (document.visibilityState === 'visible') void look() }, EVERY)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return
      touch()
      // As for any return at night, the night screen comes first.
      void show(undefined, false)
      void look()
    })
  })
}
