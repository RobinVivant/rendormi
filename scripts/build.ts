import { cp, mkdir, readdir, rm } from 'node:fs/promises'
import { deflateSync } from 'node:zlib'

/**
 * Makes `build/`: the app's files, the server in one piece, and what the installer must know to put them on an account.
 * ENGINES: where the models are downloaded from. Without it, the app offers no transcription.
 */
const { version } = await Bun.file('package.json').json() as { version: string }
const engines = process.env.ENGINES ?? ''
const out = 'build/app'
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })
await cp('public', out, { recursive: true })
// `__dirname`: a library would write down the folder this was built in. Without it, the same code gives the same files anywhere, and `scripts/compare.ts` can tell.
const define = { 'process.env.NODE_ENV': '"production"', __ENGINES__: JSON.stringify(engines), __dirname: '"/"' }

const js = await Bun.build({ entrypoints: ['src/app/main.tsx'], target: 'browser', minify: true, external: ['__PDF__'], define })
if (!js.success) { console.error(js.logs); process.exit(1) }
const hash = (x: string) => Bun.hash(x).toString(36).slice(0, 10)
// The PDF reader stays apart from the app: it is only fetched to open a PDF.
const reader = 'node_modules/pdfjs-dist'
const pdf = await Promise.all(['pdf', 'pdf.worker'].map((f) => Bun.file(`${reader}/legacy/build/${f}.min.mjs`).text()))
const more = `/a/pdf-${hash(pdf.join(''))}/`
// The ones that listen come from the network only when a note has to be written down.
const ear1 = async (file: string, jspi = false) => {
  const r = await Bun.build({
    entrypoints: [`src/listen/${file}.ts`], target: 'browser', minify: true, define: { ...define, JSPI: String(jspi) },
    plugins: jspi ? [{ name: 'jspi', setup(b) { b.onResolve({ filter: /^onnxruntime-web/ }, () => ({ path: `${process.cwd()}/node_modules/onnxruntime-web/dist/ort.jspi.bundle.min.mjs` })) } }] : [],
  })
  if (!r.success) { console.error(r.logs); process.exit(1) }
  return r.outputs[0]!.text()
}
const listen = { 'big-jspi': await ear1('big', true), big: await ear1('big'), small: await ear1('small') }
const ear = `/a/ecoute-${hash(Object.values(listen).join(''))}`
// French quotes keep their words on the same line.
const app = (await js.outputs[0]!.text()).replaceAll('__PDF__', `${more}reader.js`).replaceAll('__PDF_WORKER__', `${more}worker.js`).replaceAll('__PDF_MORE__', more)
  .replaceAll('__NANO__', `${ear}/big-jspi.js`).replaceAll('__NANO_PLAIN__', `${ear}/big.js`).replaceAll('__FR__', `${ear}/small.js`)
  .replaceAll('« ', '«\u00a0').replaceAll(' »', '\u00a0»')
const font = Bun.file('node_modules/@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2'), face = `/a/nunito-${hash(await font.text())}.woff2`
const css = (await Bun.file('src/app/styles.css').text()).replace('__FONT__', face)
const sources = await Promise.all(['src/app/index.html', 'src/app/sw.js'].map((f) => Bun.file(f).text()))
const build = hash(app + css + sources.join(''))
// Named after their content: they can be kept for good, and a half-spread release fails loudly instead of mixing versions.
const names = { __JS__: `/a/app-${hash(app)}.js`, __CSS__: `/a/app-${hash(css)}.css`, __BUILD__: build }
const fill = (x: string) => Object.entries(names).reduce((t, [k, v]) => t.replaceAll(k, v), x)
await Bun.write(out + names.__JS__, app)
await Bun.write(out + names.__CSS__, css)
await Bun.write(out + face, font)
await Bun.write(`${out}${more}reader.js`, pdf[0]!)
await Bun.write(`${out}${more}worker.js`, pdf[1]!)
for (const [name, text] of Object.entries(listen)) await Bun.write(`${out}${ear}/${name}.js`, text)
for (const f of ['openjpeg', 'jbig2']) await cp(`${reader}/wasm/${f}_nowasm_fallback.js`, `${out}${more}${f}_nowasm_fallback.js`)
await Bun.write(`${out}/index.html`, fill(sources[0]!))
await Bun.write(`${out}/sw.js`, fill(sources[1]!))

/** App icon: a blue moon and a small sun, drawn here to avoid a binary asset. `bare`: the moon alone, which Android colours itself at the top of the screen. */
function icon(size: number, bare = false): Uint8Array {
  const px = Buffer.alloc((size * 4 + 1) * size)
  const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i]! - v) * Math.min(1, Math.max(0, t)))
  const colour = (x: number, y: number) => {
    if (bare) return [Number(Math.hypot(x - 0.45, y - 0.55) < 0.43 && Math.hypot(x - 0.643, y - 0.357) > 0.351), 0, 0]
    const sun = Math.hypot(x - 0.685, y - 0.325)
    if (sun < 0.088) return mix([255, 232, 140], [255, 196, 24], sun / 0.075)
    const moon = Math.hypot(x - 0.465, y - 0.545) < 0.3 && Math.hypot(x - 0.6, y - 0.41) > 0.245
    const base = moon ? mix([122, 172, 255], [47, 111, 228], (y - 0.25) / 0.55) : mix([26, 36, 56], [9, 12, 18], y)
    return mix(base, [255, 196, 24], 0.5 * (1 - (sun - 0.088) / 0.2) ** 2 * Number(sun < 0.288))
  }
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    // Nine samples a pixel keep the edges smooth.
    let c = [0, 0, 0]
    for (let k = 0; k < 9; k++) { const s = colour((i + (k % 3) / 3 + 1 / 6) / size, (j + Math.floor(k / 3) / 3 + 1 / 6) / size); c = c.map((v, n) => v + s[n]! / 9) }
    px.set(bare ? [255, 255, 255, Math.round(c[0]! * 255)] : [...c.map(Math.round), 255], j * (size * 4 + 1) + 1 + i * 4)
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const head = Buffer.alloc(4); head.writeUInt32BE(data.length)
    const crc = Buffer.alloc(4); crc.writeUInt32BE(Number(Bun.hash.crc32(body)))
    return Buffer.concat([head, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(px)), chunk('IEND', Buffer.alloc(0))])
}
for (const s of [180, 192, 512]) await Bun.write(`${out}/icon-${s}.png`, icon(s))
await Bun.write(`${out}/badge-96.png`, icon(96, true))
// The listeners fetch the models themselves, so only they may reach that place.
if (engines.startsWith('https://')) await Bun.write(`${out}/_headers`, (await Bun.file(`${out}/_headers`).text()).replace("'wasm-unsafe-eval'; connect-src 'self'", `'wasm-unsafe-eval'; connect-src 'self' ${new URL(engines).origin}`))

const steps = process.env.MIGRATIONS ?? 'migrations'
const migrations = await Promise.all((await readdir(steps)).filter((f) => f.endsWith('.sql')).sort().map((f) => Bun.file(`${steps}/${f}`).text()))
const server = await Bun.build({ entrypoints: ['src/worker/index.ts'], target: 'browser', format: 'esm', external: ['cloudflare:workers'], define: { MIGRATIONS: JSON.stringify(migrations), VERSION: JSON.stringify(process.env.VERSION ?? version) } })
if (!server.success) { console.error(server.logs); process.exit(1) }
if ([app, ...Object.values(listen), await server.outputs[0]!.text()].some((x) => x.includes(process.cwd()))) { console.error('Un fichier contient le nom de ce dossier : personne ne pourrait refaire le même ailleurs.'); process.exit(1) }
await Bun.write('build/worker.js', server.outputs[0]!)
await Bun.write('build/release.json', JSON.stringify({ version: process.env.VERSION ?? version }))
console.log(`build ready, ${process.env.VERSION ?? version}, page ${build}, app.js ${(app.length / 1024).toFixed(0)} kB, server ${(server.outputs[0]!.size / 1024).toFixed(0)} kB`)
