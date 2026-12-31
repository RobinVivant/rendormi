import type { Demo } from './main.ts'

/**
 * Runs in each of the two screens, just before the app, which knows nothing of the demo. What it asks its server is answered by the page
 * around it, and what it keeps on the phone stays in the memory of that page.
 */
const around = (parent as unknown as { rendormi?: Demo }).rendormi
const me = window.name
if (parent === window || !around) location.replace('/')
else {
  const ours = (x: string) => { const u = new URL(x, location.href); return u.origin === location.origin && /^(\/f\/[\w-]{16})?\/api\//.test(u.pathname) }
  const network = window.fetch.bind(window)
  window.fetch = ((what: string | URL | Request, init?: RequestInit) => {
    const url = what instanceof Request ? what.url : String(what)
    return ours(url) ? around.serve(me, new URL(url, location.href).href, init) : network(what, init)
  }) as typeof fetch
  for (const kind of ['localStorage', 'sessionStorage'] as const) Object.defineProperty(window, kind, { value: around.shelf(me, kind) })
  // Nothing of it opens on another device.
  document.documentElement.dataset.demo = ''
  const dress = () => { document.documentElement.dataset.theme = parent.document.documentElement.dataset.theme }
  dress()
  addEventListener('theme', dress)
  // The demo is always the latest version, and never rings.
  delete (Navigator.prototype as { serviceWorker?: unknown }).serviceWorker

  /** A picture or a recording asks for its address by itself: it is given a copy instead. */
  const copy = async (address: string) => URL.createObjectURL(await (await window.fetch(address)).blob())
  for (const { prototype } of [HTMLMediaElement, HTMLImageElement]) {
    const src = Object.getOwnPropertyDescriptor(prototype, 'src')!
    Object.defineProperty(prototype, 'src', { ...src, set(this: HTMLElement, x: string) { if (ours(x)) void copy(x).then((c) => src.set!.call(this, c), () => undefined); else src.set!.call(this, x) } })
  }
  addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest?.('a')
    if (!a) return
    // All the families: at the root of a real app, but the root is the demo itself here.
    if (a.origin === location.origin && a.pathname === '/') { e.preventDefault(); location.href = '/cabinet' }
    if (a.origin === location.origin && ours(a.href)) {
      e.preventDefault()
      void copy(a.href).then((href) => { const file = document.createElement('a'); file.href = href; file.download = a.download; file.click() })
    }
  }, true)
}
