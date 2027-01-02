// Keeps the whole app on the phone: it opens at once, with or without network.
const CACHE = 'rendormi-__BUILD__'
const FILES = ['__CSS__', '__JS__', '/manifest.webmanifest', '/icon-192.png']

async function install() {
  const page = await fetch('/', { cache: 'no-store' })
  // Right after a release, a server can still hand out the previous page. Then wait for the next try.
  if (!page.ok || !(await page.clone().text()).includes('__BUILD__')) throw new Error('release not complete')
  const c = await caches.open(CACHE)
  await Promise.all([c.put('/', page), c.addAll(FILES)])
  await self.skipWaiting()
}
self.addEventListener('install', (e) => e.waitUntil(install()))
self.addEventListener('activate', (e) => {
  // The models are not part of a version: they are heavy, and look after themselves.
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== CACHE && !k.startsWith('moteur-')).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()))
})
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || /^\/(f\/[\w-]+\/)?api\//.test(url.pathname)) return
  // Written for each family by the server, and here from the common one when there is no network.
  const [, family] = url.pathname.match(/^(\/f\/[\w-]+\/)manifest\.webmanifest$/) ?? []
  if (family) return e.respondWith(fetch(e.request).catch(async () => Response.json({ ...await (await caches.match('/manifest.webmanifest')).json(), id: family, start_url: family, shortcuts: [{ name: 'Écran de nuit', url: `${family}#nuit`, icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }] }] })))
  const key = e.request.mode === 'navigate' ? '/' : e.request
  e.respondWith(caches.match(key).then((hit) => hit ?? fetch(e.request)))
})

// Safari takes the permission back if a message shows nothing, so something always shows.
self.addEventListener('push', (e) => {
  let m = { title: 'Rendormi', body: 'Du nouveau dans le journal.', to: '/' }
  try { m = e.data.json() } catch { /* unreadable: the plain words above */ }
  e.waitUntil(self.registration.showNotification(m.title, { body: m.body, icon: '/icon-192.png', badge: '/badge-96.png', lang: 'fr', data: m.to }))
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const to = new URL(e.notification.data || '/', location.origin)
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((open) => {
    // Never another family's page: hers opens on its own.
    const app = open.find((c) => new URL(c.url).pathname === to.pathname)
    if (!app) return self.clients.openWindow(to.href)
    app.postMessage({ to: to.hash })
    return app.focus()
  }))
})
