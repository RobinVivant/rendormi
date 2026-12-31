import { cp, mkdir, rm } from 'node:fs/promises'
import { packed, readRelease } from '../src/installer/release.ts'

/** Makes `build/site`: the install page, and the app it carries. `scripts/demo.ts` makes the demo. Expects a fresh `bun run build`. */
const release = await readRelease('build'), out = 'build/site'
await rm(out, { recursive: true, force: true })
await mkdir(`${out}/paquet`, { recursive: true })
await cp('site/page', out, { recursive: true })
await cp('site/images', `${out}/images`, { recursive: true })
await cp('node_modules/@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2', `${out}/nunito.woff2`)
// French marks keep their word on the same line.
for (const f of new Bun.Glob('*.html').scanSync(out)) await Bun.write(`${out}/${f}`, (await Bun.file(`${out}/${f}`).text()).replaceAll('« ', '«\u00a0').replace(/ ([»?!:;])/g, '\u00a0$1').replace(/(\d) (h|€)\b/g, '$1\u00a0$2'))
await cp('site/_headers', `${out}/_headers`)
await cp('public/licences.txt', `${out}/licences.txt`)
await Bun.write(`${out}/robots.txt`, 'User-agent: *\nDisallow: /\n')
// The large one is for Cloudflare's « Authorize » page.
for (const size of [192, 512]) await cp(`build/app/icon-${size}.png`, `${out}/icon-${size}.png`)
// Never served as such: `src/site/index.ts` keeps this folder to itself.
const { list, all } = packed(release)
await Bun.write(`${out}/paquet/liste.json`, JSON.stringify(list))
await Bun.write(`${out}/paquet/app.bin`, all)

const server = await Bun.build({ entrypoints: ['src/site/index.ts'], target: 'browser', format: 'esm', external: ['cloudflare:workers', 'node:*'], define: { VERSION: JSON.stringify(release.version) } })
if (!server.success) { console.error(server.logs); process.exit(1) }
await Bun.write('build/serveur/site.js', server.outputs[0]!)
console.log(`site ready, carries ${release.version}, ${(all.length / 1e6).toFixed(1)} MB, server ${(server.outputs[0]!.size / 1024).toFixed(0)} kB`)
