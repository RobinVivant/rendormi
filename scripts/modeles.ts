/**
 * What devices need to write spoken notes down by themselves, brought together and cut in pieces. One public place serves them to every
 * practice, as plain files: they say nothing of any family. `bun run modeles` lays them out, then puts them online.
 *
 *   bun scripts/modeles.ts recupere    brings the ones named in src/shared/engines.json from the release `modeles` of this repository
 *   bun scripts/modeles.ts prepare     makes them again from their sources and writes src/shared/engines.json
 *   bun scripts/modeles.ts range       checks every piece and lays them out in build/modeles, ready to go online
 */
import { copyFile, link, mkdir, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { PACKS, type Pack } from '../src/shared/engines.ts'

const HERE = join(homedir(), '.cache/rendormi')
/** The largest file Cloudflare serves this way is 25 MiB. */
const PIECE = 24 * 1024 * 1024
const NANO = 'https://huggingface.co/onnx-community/cohere-transcribe-2.0-nano-ONNX/resolve/772ddbc4c50b683b944afd58dc48e1bbc9040797'
const FR = 'https://huggingface.co/ryusei-46/fastconformer-ctc-eu-ONNX/resolve/6c00f0e4b8aeebb97518675c4572b01946bac4d2/fr'
const ORT = 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded'
const NANO_FILES = ['config.json', 'generation_config.json', 'preprocessor_config.json', 'processor_config.json', 'tokenizer.json', 'tokenizer_config.json',
  'alignment_tokenizer/tokenizer.json', 'alignment_tokenizer/tokenizer_config.json',
  ...['encoder_model', 'decoder_model_merged'].flatMap((f) => [`onnx/${f}_q4f16.onnx`, `onnx/${f}_q4f16.onnx_data`])]

const task = process.argv[2]
const pieceFile = (p: Pack, n: number) => join(HERE, p.id, String(n))
const hashOf = (b: Uint8Array) => new Bun.CryptoHasher('sha256').update(b).digest('hex')

async function get(url: string, name: string): Promise<Uint8Array> {
  const path = join(HERE, 'sources', name)
  if (!(await Bun.file(path).exists())) {
    console.log('download', name)
    const r = await fetch(url)
    if (!r.ok) throw new Error(`${r.status} ${url}`)
    const bytes = new Uint8Array(await r.arrayBuffer())
    await Bun.write(path, bytes)
  }
  return Bun.file(path).bytes()
}
async function pack(name: string, files: Record<string, Uint8Array>): Promise<Pack> {
  const all = new Uint8Array(Object.values(files).reduce((n, b) => n + b.length, 0)), places: Pack['files'] = {}
  let at = 0
  for (const [k, b] of Object.entries(files)) {
    if (!b.length) throw new Error(`${k} is empty`)
    all.set(b, at)
    places[k] = [at, b.length]
    at += b.length
  }
  const p: Pack = { id: `${name}-${hashOf(all).slice(0, 8)}`, size: all.length, piece: PIECE, hashes: [], files: places }
  await mkdir(join(HERE, p.id), { recursive: true })
  for (let n = 0; n * PIECE < all.length; n++) {
    const bytes = all.subarray(n * PIECE, (n + 1) * PIECE)
    p.hashes.push(hashOf(bytes))
    await Bun.write(pieceFile(p, n), bytes)
  }
  return p
}

if (task === 'prepare') {
  const nano = Object.fromEntries(await Promise.all(NANO_FILES.map(async (f) => [f, await get(`${NANO}/${f}`, `nano/${f}`)] as const)))
  await get(`${FR}/model.int8dyn.onnx`, 'fr/source.onnx')
  const dir = join(HERE, 'sources/fr')
  // The weights go to a file of their own, see src/listen/small.ts.
  const split = Bun.spawnSync(['uv', 'run', '-q', '--python', '3.12', '--with', 'onnx==1.24.0', 'python', '-c',
    "import onnx, os; os.path.exists('model.onnx_data') and os.remove('model.onnx_data'); onnx.save_model(onnx.load('source.onnx'), 'model.onnx', save_as_external_data=True, all_tensors_to_one_file=True, location='model.onnx_data', size_threshold=1024, convert_attribute=True)"], { cwd: dir, stderr: 'inherit' })
  if (split.exitCode) process.exit(1)
  const read = (f: string) => Bun.file(f).bytes()
  const packs = {
    nano: await pack('nano', { 'ort.wasm': await read(`${ORT}.asyncify.wasm`), ...nano }),
    jspi: await pack('jspi', { 'ort.wasm': await read(`${ORT}.jspi.wasm`) }),
    fr: await pack('fr', { 'ort.wasm': await read(`${ORT}.wasm`), 'vocab.txt': await get(`${FR}/vocab.txt`, 'fr/vocab.txt'), 'model.onnx': await read(join(dir, 'model.onnx')), 'model.onnx_data': await read(join(dir, 'model.onnx_data')) }),
  }
  await Bun.write('src/shared/engines.json', `${JSON.stringify(packs, null, 1)}\n`)
  for (const p of Object.values(packs)) console.log(p.id, `${Math.round(p.size / 1e6)} MB`, `${p.hashes.length} pieces`)
} else if (task === 'recupere') {
  const dir = join(HERE, 'release')
  const run = (...c: string[]) => { if (Bun.spawnSync(c, { stdout: 'inherit', stderr: 'inherit' }).exitCode) process.exit(1) }
  await mkdir(dir, { recursive: true })
  for (const [name, p] of Object.entries(PACKS)) {
    run('gh', 'release', 'download', 'modeles', '--pattern', `${p.id}.tar`, '--dir', dir, '--clobber')
    run('tar', '-xf', join(dir, `${p.id}.tar`), '-C', dir)
    const got = await pack(name, Object.fromEntries(await Promise.all(Object.keys(p.files).map(async (f) => [f, await Bun.file(join(dir, p.id, f)).bytes()] as const))))
    if (got.id !== p.id || got.hashes.join() !== p.hashes.join()) throw new Error(`${p.id}.tar is not the pack named in engines.json`)
    console.log(p.id, `${p.hashes.length} pieces`)
  }
  await rm(dir, { recursive: true })
} else if (task === 'range') {
  const out = 'build/modeles'
  await rm(out, { recursive: true, force: true })
  for (const p of Object.values(PACKS)) {
    await mkdir(`${out}/${p.id}`, { recursive: true })
    for (const [n, hash] of p.hashes.entries()) {
      const file = pieceFile(p, n)
      if (!(await Bun.file(file).exists()) || hashOf(await Bun.file(file).bytes()) !== hash) throw new Error(`${file} is not the piece named in engines.json: run « recupere »`)
      await link(file, `${out}/${p.id}/${n}`).catch(() => copyFile(file, `${out}/${p.id}/${n}`))
    }
  }
  await copyFile('public/licences.txt', `${out}/licences.txt`)
  await copyFile('modeles/_headers', `${out}/_headers`)
  console.log(`${out} ready`)
} else {
  console.error('recupere, prepare or range')
  process.exit(1)
}
