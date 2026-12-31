import { useEffect, useLayoutEffect, useState } from 'preact/hooks'
import { ENGINES, PACKS, RATE, megabytes, shelf, type Pack } from '../shared/engines.ts'
import { cueNow } from '../shared/cues.ts'
import type { Engine, Snapshot, Voice } from '../shared/types.ts'
import type { Heard } from '../listen/serve.ts'
import { endOf } from '../listen/cut.ts'
import { api, keyOf } from './place.ts'
import { send } from './store.ts'

/** What this device is writing down, what waits for its turn, and why some did not work. `done`, `of`: pieces of the model, or how far in the sound. */
interface State { now: { id: string; kind: 'model' | 'words'; done: number; of: number; text: string } | null; waiting: string[]; failed: Record<string, string> }
let state: State = { now: null, waiting: [], failed: {} }
const listeners = new Set<() => void>()
const show = (next: Partial<State>) => { state = { ...state, ...next }; for (const l of listeners) l() }
export function useListening(): State {
  const [seen, see] = useState(state)
  useLayoutEffect(() => {
    const l = () => see(state)
    listeners.add(l)
    l()
    return () => { listeners.delete(l) }
  }, [])
  return seen
}

export const able = ENGINES !== '' && 'caches' in window && 'Worker' in window && 'WebAssembly' in window && 'OfflineAudioContext' in window && Boolean(navigator.storage?.getDirectory)
let busy = false
export const listening = () => busy

/** `CHOSEN`: the model asked for on this device. `STARTED`: the one in memory. `HEAVY`: the one that did not hold. `STOPPED`: where it last stopped, and what it said. `HALF`: the note being written. */
const CHOSEN = 'rendormi.modele', HEAVY = 'rendormi.lourd', STOPPED = 'rendormi.arret', STARTED = keyOf('ecoute'), HALF = keyOf('encours')
const read = (k: string) => { try { return localStorage.getItem(k) ?? '' } catch { return '' } }
const note = (k: string, v: string) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k) } catch { /* asked again next time */ } }
const giveUp = (e: string) => { if (e === 'nano') note(CHOSEN, 'fr'); note(HEAVY, e) }

/** What is written stays, so whatever stops a long note costs a few seconds. `at`: samples already heard. `closed`: the app was closed on it. */
interface Half { id: string; engine: Engine; at: number; text: string; closed: boolean }
const half = (): Half | null => { try { return JSON.parse(read(HALF) || 'null') as Half | null } catch { return null } }
const keep = (h: Half | null) => note(HALF, h ? JSON.stringify(h) : '')
const stopped = (e: string, at: number, why: string) => note(STOPPED, `${e === 'nano' ? 'précis' : 'léger'}, à ${Math.round(at / RATE)} s, ${why}`.slice(0, 200))

// Still marked when the page opens: the app was closed in the middle, most likely for lack of memory. A note goes on from there once. Then that model is too much.
const shut = read(STARTED)
if (shut) {
  const h = half()
  stopped(shut, h?.at ?? 0, 'app fermée')
  note(STARTED, '')
  if (h && !h.closed) keep({ ...h, closed: true })
  else giveUp(shut)
}

const phone = navigator.maxTouchPoints > 0 || !matchMedia('(hover: hover) and (pointer: fine)').matches
/** A browser that can pause a program runs a far smaller one. Without it, a phone lacks memory. */
const pauses = 'Suspending' in WebAssembly
/** The big one needs a graphics card that counts in half precision. */
const card = (async () => {
  const { gpu } = navigator as { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }
  return able && (pauses || !phone) && Boolean((await gpu?.requestAdapter().catch(() => null))?.features.has('shader-f16'))
})()
/** A computer takes the big one by itself. A phone waits to be asked: it is a large download. */
const engineHere = async (): Promise<Engine> => (await card) && (read(CHOSEN) || (phone ? 'fr' : 'nano')) === 'nano' ? 'nano' : 'fr'

const packsOf = (e: Engine) => (e === 'nano' && pauses ? [PACKS.jspi, PACKS.nano] : [PACKS[e]])
/** A pack is already on this device, whole. The first version kept them with the pages. */
async function has(p: Pack): Promise<boolean> {
  try {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(shelf(p)) as unknown as { values(): AsyncIterable<FileSystemFileHandle> }
    let size = 0
    for await (const f of dir.values()) size += (await f.getFile()).size
    if (size === p.size) return true
  } catch { /* not there */ }
  return await caches.has(shelf(p)) && (await (await caches.open(shelf(p))).keys()).length === p.hashes.length
}
/** The small program alone comes without asking. */
const isHere = (e: Engine) => has(PACKS[e])

/** Asks before a large download. */
async function agreed(e: Engine): Promise<boolean> {
  if (await isHere(e)) return true
  if (!confirm(`Pour écrire les notes vocales, cet appareil télécharge un modèle de ${megabytes(...packsOf(e))} Mo, une seule fois. Mieux vaut être en Wi-Fi, et garder l’app ouverte.\n\nEnsuite tout se passe ici : la voix n’est envoyée à aucun service.`)) return false
  void navigator.storage.persist?.().catch(() => false)
  return true
}

async function soundOf(id: string): Promise<Float32Array> {
  const r = await fetch(api(`files/${id}`))
  if (!r.ok) throw new Error('réseau')
  const bytes = await r.arrayBuffer()
  const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes).catch(() => { throw new Error('son') })
  return sound.getChannelData(0)
}
const WHY: Record<string, string> = {
  'réseau': 'La transcription n’a pas pu se préparer : le réseau a coupé. Réessaie.',
  son: 'Cet appareil ne sait pas lire cet enregistrement.',
  place: 'Le modèle n’a pas pu être gardé ici : navigation privée, ou plus assez de place.',
  vide: 'Aucun mot reconnu.',
  lourd: 'Le modèle précis est trop lourd pour cet appareil. Réessaie : le léger prend le relais.',
  'arrêt': 'La transcription s’est arrêtée en route. Réessaie : elle reprend là où elle en était.',
}

/** `inside`: the model this worker is for. `loaded`: the one in memory. */
let worker: Worker | undefined, inside: Engine = 'fr', loaded: Engine | '' = ''
// Out of sight, a phone closes apps for other reasons, and takes the graphics card back.
let away = false
const mark = () => note(STARTED, document.hidden ? '' : loaded)
const stop = () => { worker?.terminate(); worker = undefined; loaded = ''; mark() }

/** A locked screen would stop everything half-way. The phone forgets this whenever the app leaves the screen. */
let lit: { release(): Promise<void> } | null | undefined
async function stayLit(on: boolean) {
  const old = lit
  lit = null
  void old?.release().catch(() => { /* already */ })
  if (!on) return
  const mine = await (navigator as { wakeLock?: { request(k: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen').catch(() => null)
  if (busy && !lit) lit = mine
  else void mine?.release().catch(() => { /* already */ })
}
document.addEventListener('visibilitychange', () => {
  mark()
  if (document.hidden) away = true
  else if (busy) void stayLit(true)
})
const inSight = () => new Promise<void>((done) => {
  const look = () => { if (!document.hidden) { document.removeEventListener('visibilitychange', look); done() } }
  document.addEventListener('visibilitychange', look)
  look()
})

/** Far more than a few seconds of sound need, the model coming to memory included. */
const PATIENCE = 90_000
/** The words of a few seconds of sound. */
function hear(engine: Engine, piece: Float32Array, onModel: (done: number, of: number) => void, onLoading: () => void): Promise<string> {
  if (inside !== engine) stop()
  inside = engine
  const w = worker ??= new Worker(engine === 'fr' ? '__FR__' : pauses ? '__NANO__' : '__NANO_PLAIN__', { type: 'module' })
  let late: ReturnType<typeof setTimeout> | undefined
  return new Promise<string>((done, fail) => {
    // An engine that lost its graphics card can wait for ever.
    const wait = () => { late = setTimeout(() => fail(new Error('sans réponse')), PATIENCE) }
    w.onerror = (e) => fail(new Error(e.message || 'moteur'))
    w.onmessage = ({ data }: { data: Heard }) => {
      if (data.kind === 'said') done(data.text)
      else if (data.kind === 'failed') fail(new Error(data.why))
      // From here on, being closed means it was too much.
      else if (data.kind === 'loading') { loaded = engine; mark(); wait(); onLoading() }
      else onModel(data.done, data.of)
    }
    if (loaded) wait()
    w.postMessage(piece, [piece.buffer])
  }).finally(() => clearTimeout(late))
}

/** Not a note: only brings the model and tries it. */
const TRIAL = ''
/** Writes a note down a few seconds at a time, so its length changes nothing. An engine that falls is started again where it stopped. If it falls there twice, the light one goes on. */
async function writeOut(id: string) {
  let engine = await engineHere(), falls = 0, done = false
  const sound = id === TRIAL ? new Float32Array(0) : await soundOf(id), before = half()
  // Begun with the light one, and the precise one is wanted now: from the start.
  let { at, text, closed } = before?.id === id && before.at < sound.length && !(engine === 'nano' && before.engine === 'fr') ? before : { at: 0, text: '', closed: false }
  const save = () => { if (id !== TRIAL) keep({ id, engine, at, text, closed }) }
  const tell = () => show({ now: { id, kind: 'words', done: at, of: sound.length, text } })
  save()
  tell()
  while (!done) {
    const to = endOf(sound, at)
    away = document.hidden
    try {
      const said = await hear(engine, sound.slice(at, to), (n, of) => show({ now: { id, kind: 'model', done: n, of, text } }), tell)
      text = `${text} ${said}`.trim()
      at = to
      falls = 0
      done = at >= sound.length
      save()
      tell()
    } catch (e) {
      const why = (e as Error).message
      if (WHY[why]) throw e
      console.warn('transcription', engine, at / RATE, why)
      stop()
      if (away) { await inSight(); continue }
      stopped(engine, at, why)
      // The memory takes a moment to come back.
      if (++falls < 2) { await new Promise((r) => setTimeout(r, 1000)); continue }
      if (engine === 'fr') throw new Error(at ? 'arrêt' : 'moteur')
      giveUp('nano')
      // The others were waiting for the precise one.
      for (const other of state.waiting) tried.delete(other)
      show({ waiting: [] })
      if (id === TRIAL || !(await isHere('fr'))) throw new Error('lourd')
      engine = 'fr'
      falls = 0
      save()
    }
  }
  if (id === TRIAL) return
  keep(null)
  if (!text) throw new Error('vide')
  send({ type: 'voice.text', voiceId: id, text, engine })
}

async function run() {
  if (busy) return
  busy = true
  void stayLit(true)
  while (state.waiting.length) {
    const [id, ...waiting] = state.waiting as [string]
    show({ waiting, now: { id, kind: 'words', done: 0, of: 0, text: '' } })
    try { await writeOut(id) } catch (e) {
      const why = (e as Error).message
      console.warn('transcription', why)
      show({ failed: { ...state.failed, [id]: WHY[why] ?? 'La transcription n’a pas marché sur cet appareil.' } })
    }
  }
  // A model holds a lot of memory: nothing stays once all is written.
  if (loaded && read(HEAVY) === loaded) note(HEAVY, '')
  stop()
  busy = false
  void stayLit(false)
  show({ now: null })
}

const tried = new Set<string>()
const queue = (ids: string[]) => {
  for (const id of ids) tried.add(id)
  const { ...failed } = state.failed
  for (const id of ids) delete failed[id]
  show({ failed, waiting: [...state.waiting, ...ids.filter((id) => id !== state.now?.id && !state.waiting.includes(id))] })
  void run()
}

/** Someone asks for the words of a note. The first time, the model has to come. */
export async function writeDown(id: string): Promise<void> {
  if (!(await agreed(await engineHere()))) return
  const h = half()
  if (h) keep({ ...h, closed: false })
  queue([id])
}

/** Takes one of the two models on this device from now on, and does again with the precise one `id`, or what its owner said before. */
export async function choose(engine: Engine, data: Snapshot, id?: string): Promise<void> {
  if (engine === 'nano' && !(await agreed('nano'))) return
  note(CHOSEN, engine)
  note(HEAVY, '')
  const h = half()
  if (h) keep({ ...h, closed: false })
  show({})
  if (engine === 'fr') return
  const again = id ? [id] : data.voices.filter((v) => v.engine === 'fr' && v.author === data.me.person).map((v) => v.id)
  queue(again.length ? again : [TRIAL])
}

export interface Models { now: Engine; /** The precise one runs here. */ can: boolean; /** It did not hold. */ heavy: boolean; /** Where, and what it said. */ why: string; sizes: Record<Engine, number> }
/** Which model writes on this device. Null while it is being looked up. */
export function useModels(): Models | null {
  const at = useListening(), [seen, see] = useState<Models | null>(null)
  useEffect(() => {
    let gone = false
    void Promise.all([engineHere(), card]).then(([now, can]) => { if (!gone) see({ now, can, heavy: read(HEAVY) === 'nano', why: read(STOPPED), sizes: { fr: megabytes(...packsOf('fr')), nano: megabytes(...packsOf('nano')) } }) })
    return () => { gone = true }
  }, [at])
  return seen
}
export const trialOf = (s: State) => ({ now: s.now?.id === TRIAL ? s.now : null, why: s.failed[TRIAL] })

let looking = false
/**
 * Once the model is here, notes are written down without asking. A phone only does its own, and the one it had begun.
 * A computer does them all, and does again better what a phone wrote.
 */
export async function follow(data: Snapshot): Promise<void> {
  // Words picked for the night are never written again on their own: they would leave the night screen without anyone knowing.
  const shown = cueNow(data.cues)?.planId, begun = half()?.id
  if (begun && !data.voices.some((v) => v.id === begun)) keep(null)
  const left = (v: Voice, e: Engine) => !(v.text && v.about && v.about === shown) && !tried.has(v.id) && (v.author === data.me.person || v.id === begun || (e === 'nano' && !phone)) && (!v.text || (e === 'nano' && v.engine === 'fr'))
  if (!able || looking || read(HEAVY) === 'fr' || !data.voices.some((v) => left(v, 'nano'))) return
  looking = true
  try {
    // The one it had begun first: only one place is kept.
    const engine = await engineHere(), ids = data.voices.filter((v) => left(v, engine)).map((v) => v.id).sort((a, b) => Number(b === begun) - Number(a === begun))
    if (ids.length && await isHere(engine)) queue(ids)
  } finally { looking = false }
}
