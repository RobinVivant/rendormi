import { cp, mkdir, rm } from 'node:fs/promises'
import { packed, readRelease } from '../src/installer/release.ts'

/** Makes `build/site`: the install page, and the app it carries. `scripts/demo.ts` makes the demo. Expects a fresh `bun run build`. */
const release = await readRelease('build'), out = 'build/site'
// What a version brings is told to those who have not got it yet: none goes out without a word.
const news = await Bun.file('site/nouveautes.json').text(), [last] = JSON.parse(news) as { version: string }[]
if (last?.version !== release.version) { console.error(`site/nouveautes.json commence par ${last?.version}, et l’app est en ${release.version} : écrivez ce que cette version apporte.`); process.exit(1) }
await rm(out, { recursive: true, force: true })
await mkdir(`${out}/paquet`, { recursive: true })
await cp('site/page', out, { recursive: true })
await cp('site/images', `${out}/images`, { recursive: true })
await cp('node_modules/@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2', `${out}/nunito.woff2`)
// French marks keep their word on the same line.
const french = (text: string) => text.replaceAll('« ', '«\u00a0').replace(/ ([»?!:;])/g, '\u00a0$1').replace(/(\d) (h|€)\b/g, '$1\u00a0$2')
for (const f of new Bun.Glob('*.html').scanSync(out)) await Bun.write(`${out}/${f}`, french(await Bun.file(`${out}/${f}`).text()))
await Bun.write(`${out}/nouveautes.json`, french(news))
await cp('site/_headers', `${out}/_headers`)
await cp('public/licences.txt', `${out}/licences.txt`)
// What search engines may show. The other pages say themselves that they are not for them.
await Bun.write(`${out}/robots.txt`, 'User-agent: *\nAllow: /\n\nSitemap: https://rendormi.com/sitemap.xml\n')
await Bun.write(`${out}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['', 'confidentialite', 'mentions'].map((p) => `<url><loc>https://rendormi.com/${p}</loc></url>`).join('\n')}\n</urlset>\n`)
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
