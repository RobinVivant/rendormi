import { cp, rm } from 'node:fs/promises'

/** Makes `build/demo`: the real app, its real server, and the page that holds both. Expects a fresh `bun run build`. */
const out = 'build/demo'
await rm(out, { recursive: true, force: true })
await cp('build/app', out, { recursive: true })
await rm(`${out}/sw.js`)
await rm(`${out}/manifest.webmanifest`)
await cp('demo/style.css', `${out}/demo/style.css`)
await cp('demo/index.html', `${out}/index.html`)
await cp('demo/_redirects', `${out}/_redirects`)
await cp('node_modules/sql.js/dist/sql-wasm-browser.wasm', `${out}/demo/base.wasm`)

const { version } = await Bun.file('build/release.json').json() as { version: string }
const steps = [...new Bun.Glob('*.sql').scanSync('migrations')].sort()
const define = { MIGRATIONS: JSON.stringify(await Promise.all(steps.map((f) => Bun.file(`migrations/${f}`).text()))), VERSION: JSON.stringify(version) }
const make = async (entry: string, format: 'esm' | 'iife', more = {}) => {
  const r = await Bun.build({ entrypoints: [entry], target: 'browser', format, minify: true, define: { ...define, ...more },
    plugins: [{ name: 'object', setup(b) { b.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: `${process.cwd()}/src/demo/object.ts` })) } }] })
  if (!r.success) { console.error(r.logs); process.exit(1) }
  return r.outputs[0]!.text()
}
// Only what the server makes: the demo's own code says `window.Response` when it means the browser's.
await Bun.write(`${out}/demo/demo.js`, await make('src/demo/main.ts', 'esm', { Response: 'Reply' }))
await Bun.write(`${out}/demo/ecran.js`, await make('src/demo/inside.ts', 'iife'))

// The app's page, twice: a family's address, and the consultant's own.
const page = (await Bun.file('build/app/index.html').text()).replace(/<link rel="manifest"[^>]*>\n/, '').replace('<script type="module"', '<script src="/demo/ecran.js"></script>\n<script type="module"')
if (!page.includes('/demo/ecran.js') || page.includes('manifest')) throw new Error('the app page has changed')
for (const name of ['ecran', 'cabinet']) await Bun.write(`${out}/${name}.html`, page)
const headers = (await Bun.file('build/app/_headers').text())
  .replace("script-src 'self'; style-src", "script-src 'self' 'wasm-unsafe-eval'; style-src").replace("img-src 'self' data:", "img-src 'self' data: blob:").replace("frame-ancestors 'none'", "frame-src 'self'; frame-ancestors 'self'")
if (!headers.includes("frame-src 'self'") || !headers.includes('data: blob:')) throw new Error('the headers have changed')
await Bun.write(`${out}/_headers`, headers.replace('/index.html\n  Cache-Control: no-cache\n/sw.js\n  Cache-Control: no-cache\n', '/demo/*\n  Cache-Control: no-cache\n'))
console.log(`demo ready, ${version}`)
