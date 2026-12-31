import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { api } from './place.ts'
import { MAX_SECONDS, type Snapshot, type Voice } from '../shared/types.ts'
import { dateOf, dayMonth, hm } from '../shared/time.ts'
import { clock, type Line } from '../shared/timeline.ts'
import { loose, saidAbout } from '../shared/voices.ts'
import { forget, sendVoice, useSending } from './files.ts'
import { Mic, Pause, Play } from './icons.tsx'
import { able, choose, trialOf, useListening, useModels, writeDown } from './listen.ts'
import { send, useStore } from './store.ts'
import { Choice, Kept, Sheet } from './ui.tsx'

/** `seconds` was counted while recording: the file itself often does not say. */
export function Player({ src, seconds, label }: { src: string; seconds: number; label: string }) {
  const ref = useRef<HTMLAudioElement>(null)
  const [on, setOn] = useState(false)
  const [at, setAt] = useState(0)
  const [failed, fail] = useState(false)
  const press = () => {
    const me = ref.current!
    if (!me.paused) return me.pause()
    // Two voices at once cannot be followed.
    for (const other of document.querySelectorAll('audio')) if (other !== me) other.pause()
    fail(false)
    me.play().catch((e: Error) => { if (e.name !== 'AbortError') fail(true) })
  }
  return (
    <div class="player">
      <audio ref={ref} src={src} preload="none" onPlay={() => setOn(true)} onPause={() => setOn(false)}
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)} onEnded={() => { setOn(false); setAt(0); ref.current!.currentTime = 0 }} />
      <button type="button" class="round" aria-label={`${on ? 'Pause' : 'Écouter'}, ${label}`} onClick={press}>{on ? <Pause /> : <Play />}</button>
      <input type="range" min={0} max={seconds} step={1} value={Math.min(at, seconds)} aria-label={`Position, ${label}`} style={{ '--at': `${Math.min(1, at / seconds) * 100}%` }}
        onInput={(e) => { const to = Number(e.currentTarget.value); setAt(to); ref.current!.currentTime = to }} />
      <time>{clock(on || at ? at : seconds)}</time>
      {failed && <p class="error" role="alert">Elle ne se lit pas. Vérifie le réseau, puis réessaie.</p>}
    </div>
  )
}

const when = (ts: number) => `${dayMonth(dateOf(ts))} à ${hm(ts)}`

const coming = (s: NonNullable<ReturnType<typeof useListening>['now']>) => s.kind === 'model' ? `Le modèle arrive, ${Math.round(s.done / s.of * 100)} %. Une seule fois sur cet appareil.`
  : s.done ? `Transcription, ${Math.floor(s.done / s.of * 100)} %` : 'Transcription…'

/** The light model wrote this, and the precise one runs here. */
function Better({ id }: { id: string }) {
  const models = useModels(), { data } = useStore(), { now, waiting } = useListening()
  return models?.can && data && now?.id !== id && !waiting.includes(id) ? <button type="button" class="link" onClick={() => void choose('nano', data, id)}>Refaire en plus précis</button> : null
}

/** In the settings: which model writes on this device. */
export function Transcription() {
  const models = useModels(), listening = useListening(), { data } = useStore()
  if (!able || !models || !data) return null
  const { now, why } = trialOf(listening)
  return (
    <section>
      <h2>Notes vocales par écrit</h2>
      <p>La transcription se fait sur cet appareil. Le modèle se télécharge une seule fois, la voix n’est envoyée à aucun service.</p>
      {models.can ? <Choice label="Modèle de transcription" options={{ fr: 'Léger', nano: 'Précis' }} value={models.now} onChange={(e) => void choose(e, data)} />
        : <p class="hint">Cet appareil ne peut faire tourner que le modèle léger.</p>}
      <p class="hint">Léger : en français, {models.sizes.fr} Mo, se trompe souvent quand on parle vite.{models.can && ` Précis : bien moins d’erreurs, ${models.sizes.nano} Mo.`}</p>
      {models.heavy && <p class="hint">Le modèle précis n’a pas tenu en mémoire la dernière fois : le léger a pris le relais. Tu peux réessayer, avec les autres apps fermées.{models.why && ` Dernier arrêt : ${models.why}.`}</p>}
      {now && <p class="hint" role="status">{now.kind === 'model' ? coming(now) : 'Premier essai du modèle…'}</p>}
      {why && <p class="error" role="alert">{why}</p>}
    </section>
  )
}

/** What it says, or the way to have it written down. `whole`: with room to read and correct it. */
function Words({ voice: v, whole }: { voice: Voice; whole?: boolean }) {
  const { now, waiting, failed } = useListening()
  const [fixing, fix] = useState(false)
  const mine = now?.id === v.id ? now : null
  if (mine && !v.text) return <>
    {mine.text && <p class="said">{mine.text}…</p>}
    <p class="hint" role="status">{coming(mine)}</p>
  </>
  if (v.text) return fixing
    ? <Kept label="Texte de la note vocale" rows={5} most={20_000} value={v.text} focus onDone={() => fix(false)} onCommit={(text) => { if (text) send({ type: 'voice.text', voiceId: v.id, text, engine: null }) }} />
    : <><p class="said">{v.text}</p>
      {whole && <p class="hint">{v.engine && 'Écrit par l’appareil, à relire. '}<button type="button" class="link" onClick={() => fix(true)}>Corriger</button></p>}
      {mine && <p class="hint" role="status">{coming(mine)}</p>}{failed[v.id] && <p class="error" role="alert">{failed[v.id]}</p>}
      {whole && v.engine === 'fr' && <Better id={v.id} />}</>
  if (waiting.includes(v.id)) return <p class="hint" role="status">Transcription dans un instant…</p>
  return <>
    {failed[v.id] && <p class="error" role="alert">{failed[v.id]}</p>}
    {able && <button type="button" class="link" onClick={() => void writeDown(v.id)}>{failed[v.id] ? 'Réessayer' : 'Mettre par écrit'}</button>}
  </>
}

const Note = ({ voice, whole, signed = true }: { voice: Voice; whole?: boolean; signed?: boolean }) => <>{signed && <p class="by"><b>{voice.author}</b> <time>{when(voice.addedAt)}</time></p>}
  <Player src={api(`files/${voice.id}`)} seconds={voice.seconds} label={`note vocale de ${voice.author}, ${when(voice.addedAt)}`} />
  <Words voice={voice} whole={whole} /></>

const Remove = ({ voice }: { voice: Voice }) => <button type="button" class="quiet" onClick={() => {
  if (confirm('Supprimer cette note vocale pour tout le monde ?')) send({ type: 'voice.delete', voiceId: voice.id })
}}>Supprimer</button>

function Notes({ data, voices, within }: { data: Snapshot; voices: Voice[]; within?: 'words' | 'alone' }) {
  return <ul class="voices">{voices.map((v) => <li key={v.id}><Note voice={v} whole signed={!within} />{within !== 'alone' && (data.me.role === 'parent' || v.author === data.me.person) && <Remove voice={v} />}</li>)}</ul>
}

/** What was said about these, to listen to. `within` an answer that already says who and when, and is deleted as one when nothing else is in it. */
export function Said({ about, within }: { about: string[]; within?: 'words' | 'alone' }) {
  const { data } = useStore()
  const voices = data ? saidAbout(data.voices, about) : []
  return voices.length ? <Notes data={data!} voices={voices} within={within} /> : null
}

/** On its own button, wherever it stands. */
export function Record() {
  const [open, set] = useState(false)
  return <>
    <button type="button" class="pill wide" onClick={() => set(true)}><Mic />Enregistrer une note vocale</button>
    {open && <Recorder onClose={() => set(false)} />}
  </>
}

/** `about`: only what is leaving for these. */
function Leaving({ about }: { about?: string[] }) {
  const leaving = useSending().filter((s) => s.kind === 'voice' && (!about || about.includes(s.about ?? '')))
  return leaving.length ? <ul class="voices">{leaving.map((s) => <li key={s.id} class="leaving"><b>{s.name}</b>{s.why
    ? <><span class="error" role="alert">Pas envoyée. {s.why}</span><p>{s.retry && <button type="button" class="pill" onClick={s.retry}>Réessayer</button>} <button type="button" class={s.retry ? 'quiet' : 'pill'} onClick={() => forget(s.id)}>Abandonner</button></p></>
    : <span role="status"> Envoi…</span>}</li>)}</ul> : null
}

/** The latest ones and the button, on the board. What was said about something is there, with it. */
export function VoicesFace({ data, count }: { data: Snapshot; count: number }) {
  const own = loose(data)
  return <>
    <Leaving />
    {own.length > 0 ? <ul class="voices">{own.slice(0, count).map((v) => <li key={v.id}><Note voice={v} /></li>)}</ul>
      : <p class="empty">Aucune pour l’instant. Pour raconter ou expliquer sans écrire.</p>}
    <Record />
  </>
}

export function Voices({ data }: { data: Snapshot }) {
  const own = loose(data)
  return (
    <section>
      <Record />
      <Leaving />
      {own.length ? <Notes data={data} voices={own} /> : <p class="empty">Aucune note vocale. Tout le monde ici pourra écouter la tienne.</p>}
    </section>
  )
}

/** One of them, opened from the thread. */
export const VoiceSheet = ({ voice, onClose }: { voice: Voice; onClose: () => void }) =>
  <Sheet title="Note vocale" onClose={onClose}><div class="voices"><Note voice={voice} whole /></div></Sheet>

/** A line of the thread and what was said about it, for someone who reads without changing it. */
export const LineVoices = ({ line, onClose }: { line: Line; onClose: () => void }) =>
  <Sheet title={line.what} onClose={onClose}><p class="hint">{when(line.at)}</p><Said about={line.waking?.ids ?? [line.entry!.id]} /></Sheet>

/** The first one an iPhone reads everywhere, the last one what other browsers know. */
const TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']
const canRecord = () => 'MediaRecorder' in window && Boolean(navigator.mediaDevices?.getUserMedia)
const WHY: Record<string, string> = {
  NotAllowedError: 'Le micro est refusé. Autorise-le pour cette page dans les réglages du navigateur, puis réessaie.',
  NotFoundError: 'Aucun micro trouvé sur cet appareil.',
  NotReadableError: 'Le micro est déjà pris par une autre app.',
}

interface Clip { blob: Blob; seconds: number }
/** `kept`: what was said is handed over even when the screen closes in the middle. */
function useRecorder(onClip: (c: Clip) => void, kept = false) {
  const [phase, set] = useState<'ready' | 'asking' | 'on'>('ready')
  const [seconds, count] = useState(0)
  const [problem, say] = useState('')
  const live = useRef<{ recorder: MediaRecorder; stream: MediaStream; from: number; dropped: boolean; over: Promise<void> } | null>(null)
  const gone = useRef(false)
  const hand = useRef(onClip)
  hand.current = onClip
  const quiet = () => { live.current?.stream.getTracks().forEach((t) => t.stop()); live.current = null }
  const stop = (): Promise<void> => {
    const l = live.current
    if (l?.recorder.state === 'recording') l.recorder.stop()
    return l?.over ?? Promise.resolve()
  }
  const drop = () => { if (live.current) live.current.dropped = true; void stop() }
  useEffect(() => () => { gone.current = true; if (kept) void stop(); else quiet() }, [])
  useEffect(() => {
    if (phase !== 'on') return
    const t = setInterval(() => {
      // Once more after the end, when the screen is late.
      if (!live.current) return
      const s = (performance.now() - live.current.from) / 1000
      count(s)
      if (s >= MAX_SECONDS) void stop()
    }, 200)
    // A phone that locks its screen stops listening.
    let awake: { release(): Promise<void> } | undefined
    void (navigator as { wakeLock?: { request(k: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen').then((l) => { awake = l }, () => { /* the screen may lock */ })
    return () => { clearInterval(t); void awake?.release().catch(() => { /* already */ }) }
  }, [phase])

  const start = async () => {
    say(''); count(0); set('asking')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (gone.current) return stream.getTracks().forEach((t) => t.stop())
      const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t))
      const recorder = new MediaRecorder(stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 48_000 })
      const parts: Blob[] = []
      const from = performance.now()
      let finish = () => { /* set below */ }
      const me = live.current = { recorder, stream, from, dropped: false, over: new Promise<void>((r) => { finish = r }) }
      recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data) }
      // Also when a call or another app takes the microphone: what was said until then is kept.
      recorder.onstop = () => {
        const long = (performance.now() - from) / 1000
        quiet()
        set('ready')
        const blob = new Blob(parts, { type: recorder.mimeType.split(';')[0]! })
        if (!me.dropped && (kept || !gone.current)) {
          if (!blob.size || long < .8) say('Rien n’a été enregistré, réessaie.')
          else hand.current({ blob, seconds: Math.min(long, MAX_SECONDS) })
        }
        finish()
      }
      recorder.start(1_000)
      set('on')
    } catch (e) {
      quiet()
      set('ready')
      say(WHY[(e as Error).name] ?? 'L’enregistrement n’a pas démarré, réessaie.')
    }
  }
  return { phase, seconds, problem, start, stop, drop }
}

/** Not sent yet: it only exists on this page. */
function ClipPlayer({ clip }: { clip: Clip }) {
  const url = useMemo(() => URL.createObjectURL(clip.blob), [clip])
  useEffect(() => () => URL.revokeObjectURL(url), [url])
  return <Player src={url} seconds={clip.seconds} label="ton enregistrement" />
}

/** What was said in a form, kept there until the form is saved. */
export function useHeld() {
  const clips = useRef<Clip[]>([])
  const [, draw] = useState(0)
  /** Ends what is being recorded now. */
  const live = useRef<(() => Promise<void>) | null>(null)
  const set = (next: Clip[]) => { clips.current = next; draw((n) => n + 1) }
  const any = () => clips.current.length > 0 || live.current !== null
  return {
    clips: () => clips.current, set, any,
    recording: (stop: (() => Promise<void>) | null) => { live.current = stop; draw((n) => n + 1) },
    /** Someone who saves while still recording means to keep it. */
    finish: async () => { await live.current?.(); live.current = null },
    leave: (go: () => void) => () => { if (!any() || confirm('Abandonner la note vocale ?')) go() },
    send: (about: string) => { for (const c of clips.current) sendVoice(c.blob, c.seconds, about); set([]) },
  }
}

/** Under a field to write in: the same thing, said. Without `held`, it leaves at once, after `before`. */
export function Say({ about = [], held, before }: { about?: string[]; held?: ReturnType<typeof useHeld>; before?: () => void }) {
  const { phase, seconds, problem, start, stop, drop } = useRecorder((c) => {
    if (held) return held.set([...held.clips(), c])
    before?.()
    sendVoice(c.blob, c.seconds, about[0])
  }, !held)
  useEffect(() => held?.recording(phase === 'on' ? stop : null), [phase])
  return (
    <div class="say">
      <Said about={about} />
      <Leaving about={about} />
      {held?.clips().map((c, i) => <div key={i}><ClipPlayer clip={c} /><button type="button" class="quiet" onClick={() => held.set(held.clips().filter((x) => x !== c))}>Retirer</button></div>)}
      {phase === 'on'
        ? <div class="saying"><p role="timer"><i />{clock(seconds)}</p><button type="button" class="pill" onClick={() => void stop()}>Terminer</button><button type="button" class="quiet" onClick={drop}>Annuler</button></div>
        : canRecord() && <button type="button" class="pill" disabled={phase === 'asking'} onClick={start}><Mic />Note vocale</button>}
      {problem && <p class="error" role="alert">{problem}</p>}
    </div>
  )
}

function Recorder({ onClose }: { onClose: () => void }) {
  const [taken, take] = useState<Clip | null>(null)
  const { phase, seconds, problem, start, stop } = useRecorder(take)
  const leave = () => { if ((phase !== 'on' && !taken) || confirm('Abandonner cet enregistrement ?')) onClose() }
  return (
    <Sheet title="Note vocale" onClose={leave}>
      <div class="recorder">
        {phase === 'on' ? <>
          <p class="count" role="timer"><i />{clock(seconds)}</p>
          <button type="button" class="act" onClick={() => void stop()}>Arrêter</button>
        </> : taken ? <>
          <ClipPlayer clip={taken} />
          <button type="button" class="act" onClick={() => { sendVoice(taken.blob, taken.seconds); onClose() }}>Envoyer</button>
          <button type="button" class="pill" onClick={() => { take(null); void start() }}>Recommencer</button>
        </> : <>
          <p class="hint">Parle normalement, 10 minutes au plus. Tu pourras l’écouter avant de l’envoyer.</p>
          <button type="button" class="act" disabled={phase === 'asking' || !canRecord()} onClick={start}><Mic />Commencer</button>
        </>}
        {!canRecord() && <p class="error" role="alert">Ce navigateur ne sait pas enregistrer. Essaie avec Safari ou Chrome à jour.</p>}
        {problem && <p class="error" role="alert">{problem}</p>}
      </div>
    </Sheet>
  )
}
