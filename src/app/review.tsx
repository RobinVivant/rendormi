import type { ComponentChildren } from 'preact'
import { HOME } from './place.ts'
import { useState } from 'preact/hooks'
import {
  FOLLOWED, SPOKEN, TAGS, type Entry, type EntryInput, type NoteEntry, type SleepEntry, type Snapshot,
} from '../shared/types.ts'
import { addDays, dateOf, exists, hm, inNight, instant, longDate, nightOf } from '../shared/time.ts'
import { cueOf, needed } from '../shared/cues.ts'
import { buildNight } from '../shared/nights.ts'
import { dailyText } from '../shared/summary.ts'
import { send, words, write } from './store.ts'
import { EntrySheet, LineSheet, MilkField, MoodChips, NO_SUCH_TIME, WakingForm, carry, spill, wakingBottle, yesterday, type Editing } from './edit.tsx'
import { Left, Right, Up } from './icons.tsx'
import { bottleWith } from '../shared/milk.ts'
import { journalLines, type Line } from '../shared/timeline.ts'
import { heard, typed } from '../shared/voices.ts'
import { Chips, Choice, Hours, Kept, Ribbon, TimeField } from './ui.tsx'
import { Asked } from './plans.tsx'
import { Say } from './voice.tsx'

/** Once the consultant can do without it, it steps back and stays within reach. */
const Part = ({ title, optional, children }: { title: string; optional: boolean; children: ComponentChildren }) => optional
  ? <details class="optional"><summary>{title}, facultatif</summary>{children}</details>
  : <section><h2>{title}</h2>{children}</section>

/** The morning pass: complete what the night presses left open, then send it. */
export function Review({ data, now, date, onDate, onRead }: { data: Snapshot; now: number; date: string; onDate: (d: string) => void; onRead: (id: string) => void }) {
  const [editing, edit] = useState<Editing | null>(null)
  const [picked, pick] = useState<Line | null>(null)
  const [error, setError] = useState('')
  const [sent, setSent] = useState('')
  const night = buildNight(date, data.entries, data.days), { fem, settles } = words()
  const cue = cueOf(data.cues, night.wakings)
  const naps = needed(data.needs, 'siestes'), meals = needed(data.needs, 'repas')
  const sleeps = data.entries.filter((e): e is SleepEntry => e.kind === 'sleep' && e.data.type === 'nuit' && nightOf(e.start) === date).sort((a, b) => a.start - b.start)
  // A night noted in two pieces starts with the first and ends with the last.
  const sleep = sleeps[0], last = sleeps.at(-1), up = last && last.end !== null ? last : undefined
  const context = data.entries.find((e): e is NoteEntry => e.kind === 'note' && e.id === `ctx-${date}`)
  const put = (entry: EntryInput, from?: Entry) => {
    if (entry.end !== null && entry.end < entry.start) return setError('La fin est avant le début : l’heure n’a pas été changée.')
    if (Math.max(entry.start, entry.end ?? 0) > Date.now() + 60_000) return setError('Cette heure n’est pas encore passée.')
    setError('')
    write(entry, from)
    return true
  }
  /** Runs `then` with the instant of a typed time, or says why that time cannot be. */
  const timed = (then: (ts: number) => void) => (h: string) => {
    const ts = inNight(date, h)
    if (exists(ts, h)) then(ts)
    else setError(NO_SUCH_TIME)
  }
  const setSleep = (change: Partial<Pick<SleepEntry, 'start' | 'end'>>, how = sleep?.data.how) => {
    const start = change.start ?? sleep?.start
    if (start === undefined) return setError('Note d’abord l’heure d’endormissement.')
    const end = change.end ?? sleep?.end ?? null
    const from = change.end !== undefined ? last : sleep
    if (from && change.end !== undefined) return put({ ...from, end: change.end }, from)
    if (put({ id: sleep?.id ?? crypto.randomUUID(), kind: 'sleep', start, end, data: { ...sleep?.data, type: 'nuit', how } }, sleep) && sleep) carry(data.entries, [sleep.id], sleep.start, start)
  }
  // A bottle is asked about once: with what it helped, or else with the milks of the night.
  const milky = sleep?.data.how?.includes('lait')
  const bottle = sleep && milky ? bottleWith(data.entries, [sleep.id], sleep.start) : undefined
  const asked = new Set([bottle, ...night.wakings.map((w) => wakingBottle(w, data.entries))].map((m) => m?.id))
  const milks = night.nightMilks.filter((m) => !asked.has(m.id))
  const setContext = (change: Partial<NoteEntry['data']>) => {
    const next = { text: '', tags: [], ...context?.data, ...change }
    if (!context && !next.text && !next.tags?.length) return
    put({ id: `ctx-${date}`, kind: 'note', start: instant(date, '12:00'), end: null, data: next }, context)
  }

  // To read and to send: what was said is there too, in words.
  const told = heard(data), full = told === data ? night : buildNight(date, told.entries, told.days)
  const text = dailyText(full, location.origin + HOME.slice(0, -1), { cue, spare: !naps, words: words() })
  const share = async () => {
    try {
      if (navigator.share) { await navigator.share({ text }); setSent('Partagé.') }
      else { await navigator.clipboard.writeText(text); setSent('Copié, à coller dans WhatsApp.') }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setSent('Le partage a échoué : sélectionne le texte ci-dessus.')
    }
  }
  const copy = () => navigator.clipboard.writeText(text).then(() => setSent('Copié, à coller dans WhatsApp.'), () => setSent('La copie a échoué : sélectionne le texte ci-dessus.'))
  const known = Boolean(sleep || night.wakings.length)
  const day = journalLines([...full.naps, ...full.food, ...full.notes.filter((n) => n.id !== context?.id)], words())

  return (
    <>
      <div class="pager">
        <button type="button" class="round" aria-label="Nuit précédente" onClick={() => { onDate(addDays(date, -1)); setSent('') }}><Left /></button>
        <p>{longDate(date)}{night.coverage === null && known && <small>À vérifier, puis « Oui, tout y est » plus bas.</small>}</p>
        <button type="button" class="round" aria-label="Nuit suivante" disabled={date >= yesterday(now)} onClick={() => { onDate(addDays(date, 1)); setSent('') }}><Right /></button>
      </div>
      <div class="strip"><Ribbon night={night} entries={data.entries} mode="settle" now={now} /><Hours mode="settle" /></div>
      <p class="error" role="alert">{error}</p>

      <section>
        <h2>Coucher et lever</h2>
        <div class="fields">
          <TimeField label={`Endormi${fem}`} value={night.asleepAt} onCommit={timed((start) => setSleep({ start }))} />
          <TimeField label={`Levé${fem}`} value={night.upAt} onCommit={timed((end) => setSleep({ end }))} />
        </div>
        {sleep && <><h3>Endormi{fem} comment ?</h3><Chips label={`Endormi${fem} comment`} options={settles} value={sleep.data.how ?? []} onChange={(how) => { if (milky && !how.includes('lait')) spill([sleep.id]); setSleep({}, how) }} />
          {milky && <MilkField key={sleep.id} milk={bottle} goes={sleep} />}</>}
        {up && <><h3>Réveillé{fem} comment ?</h3><MoodChips label={`Réveillé${fem} comment`} value={up.data.mood ?? null} onChange={(mood) => put({ ...up, data: { ...up.data, mood: mood ?? undefined } }, up)} /></>}
      </section>

      <section>
        <h2>{night.wakings.length ? `${night.wakings.length} réveil${night.wakings.length > 1 ? 's' : ''}` : 'Réveils'}</h2>
        {!night.wakings.length && <p class="empty">Aucun réveil noté.</p>}
        {night.wakings.map((w, i) => w.ids.length ? (
          <WakingForm key={w.ids[0]} waking={w} entries={data.entries} night={date} asked={<Asked data={data} ids={w.ids} onRead={onRead} />}>
            {i === night.wakings.length - 1 && w.end === null && sleep && night.upAt === null &&
              <button type="button" class="quiet" onClick={() => setSleep({ end: w.start })}>C’était le lever</button>}
          </WakingForm>
        ) : <p class="hint" key={w.start}>De {hm(w.start)} à {hm(w.end!)} : trou entre deux morceaux de nuit, compté comme un réveil.</p>)}
        <button type="button" class="pill wide" onClick={() => edit({ kind: 'wake', date, entry: undefined })}>Ajouter un réveil</button>
      </section>

      {cue && <section>
        <h2>Pour cette nuit, vous aviez prévu :</h2>
        <p class="cue">{cue.text}</p>
        <Chips label="Comment ça s’est passé" options={FOLLOWED} value={night.followed ? [night.followed] : []} onChange={(v) => send({ type: 'day.put', date, followed: v.at(-1) ?? null })} />
        <p class="hint">Facultatif. Aucune réponse n’est meilleure qu’une autre : elle aide à lire la nuit.</p>
      </section>}

      {milks.length > 0 && <section>
        <h2>{milks.length < night.nightMilks.length ? (milks.length > 1 ? 'Les autres laits' : 'L’autre lait') : milks.length > 1 ? `${milks.length} laits` : 'Le lait'} de la nuit</h2>
        {milks.map((m) => <MilkField key={m.id} milk={m} />)}
      </section>}

      <section>
        <h2>Tout est noté pour la nuit ?</h2>
        <Choice label="Nuit complète" options={{ complete: 'Oui, tout y est', partial: 'Il manque des choses' }} value={night.coverage}
          onChange={(coverage) => { if (coverage !== night.coverage) send({ type: 'day.put', date, night: coverage }) }} />
        {night.coverage === 'complete' && !night.usable && <p class="hint">Sans l’heure {night.asleepAt === null ? 'd’endormissement' : 'du lever'}, cette nuit reste hors des calculs.</p>}
      </section>

      <Part title="La journée d’avant" optional={!naps && !meals}>
        {day.length ? <ul class="log">{day.map((l) => (
          <li key={l.key}><button type="button" onClick={() => pick(l)}><time>{hm(l.at)}</time><b>{l.what}</b><span>{l.detail}</span></button></li>
        ))}</ul> : <p class="empty">Rien de noté.</p>}
        <div class="pair">
          <button type="button" class="pill" onClick={() => edit({ kind: 'sleep', date })}>Ajouter une sieste</button>
          <button type="button" class="pill" onClick={() => edit({ kind: 'food', date })}>Ajouter un repas</button>
        </div>
        {(naps || !meals) && <><h3>Toutes les siestes sont notées ?</h3>
        <Choice label="Siestes complètes" options={{ complete: 'Oui', partial: 'Il en manque' }} value={night.napsCoverage}
          onChange={(naps) => send({ type: 'day.put', date, naps })} /></>}
      </Part>

      <Part title="Contexte" optional={!needed(data.needs, 'contexte')}>
        <Chips label="Contexte" options={TAGS} value={context?.data.tags ?? []} onChange={(tags) => setContext({ tags })} />
        <Kept key={date} label="Autre chose à dire ?" rows={3} value={typed(context?.data.text)} onCommit={(text) => setContext({ text })} />
        <Say key={`say-${date}`} about={[`ctx-${date}`]} before={() => { if (!context?.data.text) setContext({ text: SPOKEN }) }} />
      </Part>

      <section class="send">
        <h2>Le message du jour</h2>
        <pre>{text}</pre>
        <div class="actions">
          <button type="button" class="act" onClick={share}><Up />Envoyer</button>
          <button type="button" class="pill" onClick={copy}>Copier</button>
        </div>
        <p class="hint" aria-live="polite">{sent}</p>
      </section>
      {picked && <LineSheet line={picked} entries={data.entries} onClose={() => pick(null)} />}
      {editing && <EntrySheet editing={editing} entries={data.entries} onClose={() => edit(null)} />}
    </>
  )
}
