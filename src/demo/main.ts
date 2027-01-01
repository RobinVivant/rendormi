import { open, type Serve } from './server.ts'

/** What the two screens find in the page around them. */
export interface Demo { serve: Serve; shelf(who: string, kind: string): object }
type Side = 'cabinet' | 'parent'
const frames = Object.fromEntries((['cabinet', 'parent'] as const).map((s) => [s, document.querySelector<HTMLIFrameElement>(`iframe[name=${s}]`)!])) as Record<Side, HTMLIFrameElement>
const el = (id: string) => document.getElementById(id)!

/** Behaves as `localStorage`, keys on the object included, in the memory of this page. */
function shelf(): object {
  const face = {
    getItem(this: Record<string, string>, k: string) { return Object.hasOwn(this, k) ? this[k] : null },
    setItem(this: Record<string, string>, k: string, v: string) { this[k] = String(v) },
    removeItem(this: Record<string, string>, k: string) { delete this[k] },
  }
  return Object.create(face) as object
}

/** Her board needs this much to look as it does on a computer. With a little less, it is drawn at that width and made smaller. */
const COMPUTER = 1040
function fit() {
  const f = frames.cabinet
  f.removeAttribute('style')
  const { width, height } = f.getBoundingClientRect(), k = width / COMPUTER
  if (!matchMedia('(min-width: 60rem)').matches || k >= 1 || k < 0.75) return
  Object.assign(f.style, { flex: 'none', width: `${COMPUTER}px`, height: `${height / k}px`, maxHeight: 'none', marginRight: `${width - COMPUTER}px`, marginBottom: `${height - height / k}px`, transform: `scale(${k})`, transformOrigin: '0 0' })
}
addEventListener('resize', fit)

/** On a phone, one side at a time. */
function turn(side: Side) {
  document.body.dataset.side = side
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-to]')) b.setAttribute('aria-pressed', String(b.dataset.to === side))
}

async function start() {
  const { serve, code } = await open('Camille')
  const shelves = new Map<string, object>()
  const demo: Demo = {
    serve: async (who, url, init) => {
      const answer = await serve(who, url, init)
      // What one side writes is on the other at once. A real phone finds out within three seconds.
      if (/\/api\/(ops|files\/)/.test(url) && init?.method && init.method !== 'GET' && answer.ok) for (const [side, f] of Object.entries(frames)) if (side !== who) f.contentWindow?.dispatchEvent(new Event('online'))
      return answer
    },
    shelf: (who, kind) => { const k = `${who} ${kind}`; if (!shelves.has(k)) shelves.set(k, shelf()); return shelves.get(k)! },
  }
  Object.assign(window, { rendormi: demo })
  const post = async (path: string, body: object) => (await serve('cabinet', path, { method: 'POST', body: JSON.stringify(body) })).json()
  await post('/api/claim', { code })
  const { id, links } = await post('/api/families', { example: true }) as { id: string; links: { url: string }[] }
  frames.cabinet.src = `/f/${id}/`
  frames.parent.src = new URL(links[0]!.url).href.replace(location.origin, '')
  await Promise.all(Object.values(frames).map((f) => new Promise((r) => f.addEventListener('load', r, { once: true }))))
  document.body.dataset.state = 'ready'
}

for (const b of document.querySelectorAll<HTMLButtonElement>('[data-to]')) b.addEventListener('click', () => turn(b.dataset.to as Side))
// The memory of the page goes with it: a new family, as at the first visit.
el('again').addEventListener('click', () => location.reload())
// Light or dark, said by `theme.js`: both screens follow.
addEventListener('theme', () => { for (const f of Object.values(frames)) f.contentWindow?.dispatchEvent(new Event('theme')) })
turn('cabinet')
fit()
// Opened inside itself, by a way out of the app that nothing foresaw.
if (parent !== window) location.replace('/cabinet')
else start().catch((e: unknown) => { console.error(e); document.body.dataset.state = 'failed' })
