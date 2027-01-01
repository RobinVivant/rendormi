import { useState } from 'preact/hooks'
import { MOODS, NEEDS, type Entry, type SleepEntry, type Snapshot } from '../shared/types.ts'
import { HOUR, dateOf, duration, hm, local } from '../shared/time.ts'
import { isBedtime } from '../shared/tap.ts'
import { momentAt } from '../shared/moment.ts'
import { needNow, needWords } from '../shared/cues.ts'
import { saidAbout } from '../shared/voices.ts'
import { send, words, write } from './store.ts'
import { CrecheSheet, EntrySheet, type Editing } from './edit.tsx'
import { Bowl, House, Moon, Pen } from './icons.tsx'
import { Choice, useSingle } from './ui.tsx'

/** How he woke up is asked while it is fresh. Later, it is in the thread and in the morning pass. */
const FRESH = 2 * HOUR

/** The nap under way or just over: how it went is written there and then. */
function lastNap(entries: Entry[], now: number) {
  const last = entries.filter((e) => e.kind === 'sleep' && e.start <= now).sort((a, b) => b.start - a.start)[0]
  return last?.kind === 'sleep' && last.data.type === 'sieste' ? last : undefined
}

/** From half past four to half past eight, the hour alone could take a bedtime for a nap: the button says which it starts, and the other is one press away. */
const doubtful = (now: number) => { const h = local(now).minutes / 60; return h >= 16.5 && h < 20.5 }

/** The state of the moment, and the one press that changes it. `first`: nothing was asked of this parent yet. */
export function NowTile({ data, now, first }: { data: Snapshot; now: number; first: boolean }) {
  const { state, night, since } = momentAt(data.entries, now), { il, Il, fem } = words()
  const up = night && state === 'awake'
  const single = useSingle(`${state} ${night}`)
  const [noting, note] = useState<Editing | null>(null)
  const woke = state === 'awake' && !night && since !== null && now - since < FRESH ? data.entries.find((e): e is SleepEntry => e.kind === 'sleep' && e.end === since) : undefined
  const nap = state === 'unknown' ? undefined : lastNap(data.entries, now)
  const starts = !night && state !== 'asleep', either = starts && doubtful(now), bed = isBedtime(now), begin = first && state === 'unknown'
  return (
    <><section class={`tile now-tile is-${state}`}>
      <p class="say">{state === 'asleep' ? `${Il} ${night ? 'dort' : 'fait la sieste'}` : state === 'awake' ? `Éveillé${fem}` : begin ? 'Pour commencer' : 'En ce moment'}{since !== null && <span> depuis {hm(since)}</span>}</p>
      <p class="big">{since === null ? begin ? `Quand ${il} s’endort, touche ce bouton` : 'Dernier réveil non noté' : duration(Math.max(0, now - since))}</p>
      {up && <button type="button" class="act" onClick={() => single(() => send({ type: 'tap', action: 'asleep' }))}>{Il} se rendort</button>}
      {night
        ? <button type="button" class={up ? 'quiet' : 'act'} onClick={() => single(() => send({ type: 'tap', action: 'up' }))}>Levé{fem} pour la journée</button>
        : <button type="button" class="act" onClick={() => single(() => send({ type: 'tap', action: state === 'asleep' ? 'awake' : 'down' }))}>{Il} {!starts ? 'se réveille' : !either ? 's’endort' : bed ? 's’endort pour la nuit' : 's’endort pour la sieste'}</button>}
      {either && <button type="button" class="quiet" onClick={() => single(() => send({ type: 'tap', action: 'down', as: bed ? 'sieste' : 'nuit' }))}>{bed ? 'C’est une sieste' : 'C’est pour la nuit'}</button>}
      {begin && <p class="hint">L’heure se note toute seule. Le reste peut attendre.</p>}
      {woke && <div class="woke"><p>{Il} s’est réveillé{fem} comment ?</p>
        <Choice label={`${Il} s’est réveillé${fem} comment`} options={MOODS} value={woke.data.mood ?? null} onChange={(mood) => write({ ...woke, data: { ...woke.data, mood } }, woke)} /></div>}
      {nap && <button type="button" class="quiet" onClick={() => note({ kind: 'sleep', entry: nap, date: dateOf(nap.start) })}>{nap.data.text || saidAbout(data.voices, [nap.id]).length ? 'Modifier la note de la sieste' : 'Ajouter une note à la sieste'}</button>}
    </section>
    {noting && <EntrySheet editing={noting} onClose={() => note(null)} />}</>
  )
}

export function AddTile({ data, now }: { data: Snapshot; now: number }) {
  const [editing, edit] = useState<Editing | null>(null)
  const [creche, setCreche] = useState(false)
  const date = dateOf(now), need = needNow(data.needs)
  return (
    <><section class="tile adds" aria-label="Noter">
      <button type="button" onClick={() => edit({ kind: 'food', date })}><Bowl />Repas</button>
      <button type="button" onClick={() => edit({ kind: 'note', date })}><Pen />Remarque</button>
      <button type="button" onClick={() => edit({ kind: 'sleep', date })}><Moon />Sieste</button>
      <button type="button" onClick={() => setCreche(true)}><House />Crèche</button>
      {need && need.kinds.length < Object.keys(NEEDS).length && <p class="hint">Ce qu’il faut noter : {needWords(need.kinds).replace(/^L/, 'l')}</p>}
    </section>
    {editing && <EntrySheet editing={editing} entries={data.entries} onClose={() => edit(null)} />}
    {creche && <CrecheSheet date={date} onClose={() => setCreche(false)} />}</>
  )
}
