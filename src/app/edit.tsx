import type { ComponentChildren } from 'preact'
import { useRef, useState } from 'preact/hooks'
import {
  AMOUNTS, MEALS, MOODS, SPOKEN, TAGS,
  type Amount, type Entry, type EntryInput, type EntryKind, type FoodEntry, type Meal, type Mood, type Settle, type Tag,
} from '../shared/types.ts'
import { HOUR, addDays, dateOf, exists, hm, inNight, instant, local, nightOf } from '../shared/time.ts'
import { send, useStore, words, write } from './store.ts'
import { bottleOf, bottleWith, isTold, mlOf, onlyQuantity } from '../shared/milk.ts'
import { bareMilk } from '../shared/tap.ts'
import { editWaking, readWakings, type Waking } from '../shared/wakings.ts'
import type { Line } from '../shared/timeline.ts'
import { saidAbout, typed } from '../shared/voices.ts'
import { Chips, Choice, Kept, Sheet, TimeField } from './ui.tsx'
import { Say, useHeld } from './voice.tsx'

const TITLES: Record<EntryKind, string> = { sleep: 'Sommeil', wake: 'Réveil', food: 'Repas', note: 'Remarque' }
export const NO_SUCH_TIME = 'Cette heure n’existe pas : on passe à l’heure d’été cette nuit-là.'
const NOT_ML = 'La quantité est un nombre de ml, par exemple 120.'
const mlIn = (s: string) => { const n = Number(s.replace(/\s*ml\s*$/i, '')); return Number.isInteger(n) && n > 0 && n <= 1000 ? n : null }
export type Editing = { kind: EntryKind; entry?: Entry; date: string; nap?: boolean; ending?: boolean }

const mealAt = (ts: number): Meal => {
  const h = Number(hm(ts).slice(0, 2))
  return h < 10 ? 'petit-dejeuner' : h < 15 ? 'dejeuner' : h < 18 ? 'gouter' : 'diner'
}

/** `entries`: what is already noted, when the form adds something. */
export function EntrySheet({ editing, entries = [], onClose: close }: { editing: Editing; entries?: Entry[]; onClose: () => void }) {
  const { kind, entry } = editing, { Il, fem, settles } = words()
  const { data } = useStore()
  const id = useRef(entry?.id ?? crypto.randomUUID()).current
  const held = useHeld()
  const onClose = held.leave(close)
  const now = Date.now()
  const start0 = entry?.start ?? (editing.date === dateOf(now) ? now : instant(editing.date, '12:00'))
  const d = (entry?.data ?? {}) as { type?: 'nuit' | 'sieste'; how?: Settle[]; meal?: Meal; amount?: Amount; text?: string; tags?: Tag[]; place?: 'maison' | 'creche'; mood?: Mood; temp?: number; unknownStart?: boolean }
  const isNight = kind === 'wake' || (kind === 'sleep' && d.type === 'nuit')
  const isNap = kind === 'sleep' && !isNight
  const date0 = isNight ? nightOf(start0) : dateOf(start0)
  const [date, setDate] = useState(date0)
  const [start, setStart] = useState(d.unknownStart || (!entry && (kind === 'sleep' || kind === 'wake')) ? '' : hm(start0))
  const [end, setEnd] = useState(entry?.end ? hm(entry.end) : '')
  const [how, setHow] = useState<Settle[]>(d.how ?? [])
  const [meal, setMeal] = useState<Meal>(d.meal ?? mealAt(start0))
  const [amount, setAmount] = useState<Amount | null>(d.amount ?? null)
  // Quantities used to be written in the text: they move to their own field.
  const drunk = entry?.kind === 'food' ? mlOf(entry) : null
  const [ml, setMl] = useState<string | null>(null)
  const [text, setText] = useState(drunk && onlyQuantity(d.text) ? '' : typed(d.text))
  const [mood, setMood] = useState<Mood | null>(d.mood ?? null)
  const [temp, setTemp] = useState(d.temp ? String(d.temp).replace('.', ',') : '')
  const [tags, setTags] = useState<Tag[]>(d.tags ?? [])
  const [place, setPlace] = useState<'maison' | 'creche'>(d.place ?? 'maison')
  const [error, setError] = useState('')
  const [sure, ask] = useState(false)

  // A time left as it was keeps its seconds, so writing a note changes nothing else.
  const at = (h: string, was?: number | null) =>
    was && date === date0 && h === hm(was) ? was : isNight ? inNight(date, h) : instant(date, h)
  const slept = kind === 'sleep' || kind === 'wake'
  const from = start ? at(start, entry?.start) : undefined, to = end ? at(end, entry?.end) : undefined
  const asleep = kind === 'wake' ? to ?? (from && from + HOUR) : from
  const bottle = slept && asleep ? bottleWith(data?.entries ?? [], [id], asleep, kind === 'wake' ? from : undefined) : undefined
  /** The one told here, which goes with this sleep. */
  const told = bottle?.id === bottleOf(id) ? bottle : undefined
  const milky = slept ? how.includes('lait') : kind === 'food' && meal === 'lait'
  const poured = ml ?? String((slept ? bottle && mlOf(bottle) : drunk) ?? '')

  const save = () => {
    // Left blank on purpose: the parent only knows when he fell back asleep.
    const unknownStart = kind === 'wake' && !start && Boolean(end)
    if (!start && !unknownStart) return setError(kind === 'wake' ? 'Il manque au moins une heure.' : 'Il manque l’heure de début.')
    const e = end ? at(end, entry?.end) : null
    const s = start ? at(start, entry?.start) : e!
    if ((start && !exists(s, start)) || (e !== null && !exists(e, end))) return setError(NO_SUCH_TIME)
    if (e !== null && e < s) return setError('La fin est avant le début.')
    if (s > Date.now() + 60_000) return setError('Cette heure n’est pas encore passée.')
    const quantity = milky && poured.trim() ? mlIn(poured.trim()) : undefined
    if (quantity === null) return setError(NOT_ML)
    const degrees = kind === 'note' && temp.trim() ? Number(temp.trim().replace(',', '.').replace(/\s*°?\s*c?$/i, '')) : undefined
    if (degrees !== undefined && !(degrees >= 5 && degrees <= 40)) return setError('La température est un nombre, par exemple 19.')
    const said = held.any() || saidAbout(data?.voices ?? [], [id]).length > 0
    if (kind === 'note' && !text.trim() && !tags.length && !degrees && !said) return setError('La remarque est vide.')
    const base = { id, start: s, end: e }
    const next: EntryInput =
      kind === 'sleep' ? { ...base, kind, data: { type: d.type ?? 'sieste', how, mood: (e !== null && mood) || undefined, place, text: text.trim() || undefined } }
      : kind === 'wake' ? { ...base, kind, data: { how, mood: mood ?? undefined, text: text.trim() || undefined, unknownStart: unknownStart || undefined } }
      : kind === 'food' ? { ...base, end: null, kind, data: { meal, amount: amount ?? undefined, ml: quantity, text: text.trim() || undefined, place } }
      : { ...base, end: null, kind, data: { text: text.trim() || (said ? SPOKEN : ''), tags, temp: degrees, place } }
    const pressed = !entry && next.kind === 'food' && next.data.meal === 'lait' ? bareMilk(entries, s) : undefined
    // The press was made on the spot, so its time is the right one unless another was typed.
    if (pressed) write({ ...next, start: start === hm(start0) && date === date0 ? pressed.start : s }, pressed)
    else write(next, entry)
    if (slept && milky) pour(bottle, quantity, { id, start: s, was: entry?.start, place: isNight ? undefined : place })
    else if (told) send({ type: 'entry.delete', entryId: told.id })
    held.send(pressed?.id ?? id)
    close()
  }
  const night = entry?.kind === 'sleep' && isNight ? entry : undefined
  const ended = editing.ending && entry?.kind === 'sleep' && entry.end !== null ? entry : undefined
  const remove = () => {
    // « Levé » is one end of the night: taking it back must not take the whole night with it.
    if (ended) write({ ...ended, end: null, data: { ...ended.data, mood: undefined } }, ended)
    else if (night && !sure) return ask(true)
    else send(...[entry!.id, ...(told ? [told.id] : [])].map((entryId) => ({ type: 'entry.delete' as const, entryId })))
    close()
  }
  const title = kind === 'sleep' ? (d.type === 'nuit' ? 'Nuit' : 'Sieste') : TITLES[kind]
  /** An early bedtime, taken for a nap. */
  const early = entry?.kind === 'sleep' && isNap && entry.end === null && local(entry.start).minutes >= 16.5 * 60 ? entry : undefined

  return (
    <Sheet title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void held.finish().then(save) }}>
        <div class="fields">
          <label class="field"><span>{isNight ? 'Nuit du' : 'Jour'}</span>
            <input type="date" value={date} max={dateOf(now)} required onInput={(e) => setDate(e.currentTarget.value)} /></label>
          <label class="field"><span>{kind === 'sleep' ? `Endormi${fem}` : kind === 'wake' ? `Réveillé${fem}` : 'Heure'}</span>
            <input type="time" value={start} onInput={(e) => setStart(e.currentTarget.value)} /></label>
          {(kind === 'sleep' || kind === 'wake') && <label class="field"><span>{kind === 'wake' ? 'Rendormi' : isNight ? 'Levé' : 'Réveillé'}{fem}</span>
            <input type="time" value={end} onInput={(e) => setEnd(e.currentTarget.value)} /></label>}
        </div>
        {early && <button type="button" class="pill wide" onClick={() => { write({ ...early, data: { ...early.data, type: 'nuit', place: undefined } }, early); close() }}>C’est la nuit, pas une sieste</button>}
        {slept && <><h3>{kind === 'wake' ? 'Rendormi' : 'Endormi'}{fem} comment ?</h3><Chips label={`${kind === 'wake' ? 'Rendormi' : 'Endormi'}${fem} comment`} options={settles} value={how} onChange={setHow} />
          {milky && <Quantity milk={bottle} value={poured} onInput={setMl} />}</>}
        {kind === 'wake' && <><h3>{Il} était comment ?</h3><MoodChips value={mood} onChange={setMood} /></>}
        {kind === 'sleep' && end && <><h3>Réveillé{fem} comment ?</h3><MoodChips label={`Réveillé${fem} comment`} value={mood} onChange={setMood} /></>}
        {kind === 'food' && <>
          <Choice label="Repas" options={MEALS} value={meal} onChange={setMeal} />
          {meal === 'lait'
            ? <Quantity value={poured} onInput={setMl} />
            : <><h3>Appétit</h3><Choice label="Appétit" options={AMOUNTS} value={amount} onChange={setAmount} /></>}
        </>}
        {kind === 'note' && <Chips label="Contexte" options={TAGS} value={tags} onChange={setTags} />}
        {(kind !== 'sleep' || isNap) && <><label class="field wide"><span>{kind === 'food' ? (meal === 'lait' ? 'Remarque' : 'Quoi ?') : isNap ? 'Note' : kind === 'wake' ? TELL : 'Remarque'}</span>
          <textarea rows={3} maxLength={2000} placeholder={kind === 'wake' ? sample(fem) : undefined} value={text} onInput={(e) => setText(e.currentTarget.value)} /></label>
          <Say about={[id]} held={held} /></>}
        {kind === 'note' && <label class="field wide"><span>Température de la chambre, en °C (facultatif)</span><input type="text" inputMode="decimal" autocomplete="off" placeholder="19" value={temp} onInput={(e) => setTemp(e.currentTarget.value)} /></label>}
        {!isNight && <Choice label="Lieu" options={{ maison: 'Maison', creche: 'Crèche' }} value={place} onChange={setPlace} />}
        <div class="foot">
        <p class="error" role="alert">{error}</p>
        {sure && night && <p class="hint" role="alert">Toute la nuit sera effacée : le coucher de {hm(night.start)}{told && (night.end === null ? ' et son lait' : ', son lait')}{night.end !== null && ` et le lever de ${hm(night.end)}`}.</p>}
        <div class="actions">
          {/* Keys, so no button turns into another under the finger. A double press on « Supprimer » lands on « Garder ». */}
          {sure ? <>
            <button key="yes" type="button" class="pill danger" onClick={remove}>Oui, supprimer</button>
            <button key="keep" type="button" class="act" onClick={() => ask(false)}>Garder la nuit</button>
          </> : <>
            <button key="save" type="submit" class="act">Enregistrer</button>
            {entry && <button key="remove" type="button" class="pill danger" onClick={remove}>
              {ended ? (night ? 'Effacer le lever' : 'Effacer la fin') : night ? 'Supprimer la nuit' : 'Supprimer'}</button>}
          </>}
        </div>
        </div>
      </form>
    </Sheet>
  )
}

const TELL = 'Comment ça s’est passé ?', sample = (fem: string) => `Rendormi${fem} dans les bras, puis posé${fem} dans son lit`
/** One of them, or none: pressed again, it is taken back. */
export const MoodChips = ({ label = `${words().Il} était comment`, value, onChange }: { label?: string; value: Mood | null; onChange: (m: Mood | null) => void }) =>
  <Chips label={label} options={MOODS} value={value ? [value] : []} onChange={(m) => onChange(m.at(-1) ?? null)} />

/** Which bottle is asked about: one noted by itself says its time. */
const quantityOf = (milk?: FoodEntry) => milk && !isTold(milk) ? `Lait de ${hm(milk.start)}, en ml` : 'Quantité bue, en ml'
const Quantity = ({ milk, value, onInput }: { milk?: FoodEntry; value: string; onInput: (s: string) => void }) =>
  <label class="field wide"><span>{quantityOf(milk)}</span><input type="text" inputMode="numeric" autocomplete="off" placeholder="120" value={value} onInput={(e) => onInput(e.currentTarget.value)} /></label>

/** What a bottle goes with. `was`: when that began, before it was corrected. */
interface With { id: string; start: number; was?: number; place?: 'maison' | 'creche' }
/** Writes how much on the bottle already noted, or on a new one. That one is gone once its quantity is taken back. */
function pour(milk: FoodEntry | undefined, ml: number | undefined, { id, start, was, place }: With) {
  if (!milk) { if (ml) write({ id: bottleOf(id), kind: 'food', start, end: null, data: { meal: 'lait', ml, place } }) }
  else if (!ml && isTold(milk)) send({ type: 'entry.delete', entryId: milk.id })
  else if (ml !== (mlOf(milk) ?? undefined) || milk.start === was)
    write({ ...milk, start: milk.start === was ? start : milk.start, data: { ...milk.data, ml, text: onlyQuantity(milk.data.text) ? undefined : milk.data.text } }, milk)
}
/** The beginning was corrected: the bottle told with it follows. */
export function carry(entries: Entry[], ids: string[], was: number, start: number) {
  const own = entries.find((e) => ids.some((id) => e.id === bottleOf(id)))
  if (own?.start === was) write({ ...own, start }, own)
}
/** Milk is no longer said to have helped: the bottle told there goes too. A quantity still under the finger is saved first, so it cannot come back after. */
export function spill(ids: string[]) {
  (document.activeElement as HTMLElement | null)?.blur()
  send(...ids.map((id) => ({ type: 'entry.delete' as const, entryId: bottleOf(id) })))
}

/** How much was drunk: a press at night only took the time, and « Lait » only says that it helped. `goes`: where a first quantity is kept. */
export function MilkField({ milk, goes }: { milk?: FoodEntry; goes?: With }) {
  const [error, setError] = useState('')
  return <>
    <Kept label={quantityOf(milk)} value={String((milk && mlOf(milk)) ?? '')} placeholder="120" onCommit={(s) => {
      const ml = s ? mlIn(s) : undefined
      if (ml === null) return setError(NOT_ML)
      setError('')
      pour(milk, ml, goes ?? milk!)
    }} />
    {error && <p class="error" role="alert">{error}</p>}
  </>
}
/** The bottle of a waking. */
export const wakingBottle = (w: Waking, entries: Entry[]) =>
  w.how.includes('lait') ? bottleWith(entries, w.ids, w.end ?? w.start + HOUR, w.startKnown ? w.start : undefined) : undefined

/** The nursery's handover sheet, copied in one go. */
export function CrecheSheet({ date: initial, onClose: close }: { date: string; onClose: () => void }) {
  const held = useHeld()
  const onClose = held.leave(close)
  const [date, setDate] = useState(initial)
  const [naps, setNaps] = useState([{ a: '', b: '' }, { a: '', b: '' }])
  const [lunch, setLunch] = useState<Amount | null>(null)
  const [snack, setSnack] = useState<Amount | null>(null)
  const [milk, setMilk] = useState({ at: '', ml: '' })
  const [text, setText] = useState('')
  /** Until the parent says it: a sheet that only tells a meal says nothing of the naps. */
  const [said, setAll] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const set = (i: number, k: 'a' | 'b', v: string) => setNaps(naps.map((n, j) => (i === j ? { ...n, [k]: v } : n)))
  const filled = naps.filter((n) => n.a || n.b), all = said ?? filled.length > 0
  const save = () => {
    if (filled.some((n) => !n.a)) return setError('Il manque le début d’une sieste.')
    if (filled.some((n) => n.b && n.b < n.a)) return setError('Une sieste finit avant de commencer.')
    const ml = milk.ml.trim() ? mlIn(milk.ml.trim()) : undefined
    if (ml === null) return setError(NOT_ML)
    if (ml && !milk.at) return setError('Il manque l’heure du lait.')
    if (!filled.length && !lunch && !snack && !milk.at && !text.trim() && !all && !held.any()) return setError('Rien à enregistrer.')
    const base = (h: string) => ({ id: crypto.randomUUID(), start: instant(date, h), end: null })
    const entries: EntryInput[] = filled.map((n) => ({
      ...base(n.a), end: n.b ? instant(date, n.b) : null, kind: 'sleep', data: { type: 'sieste', place: 'creche' },
    }))
    if (lunch) entries.push({ ...base('12:00'), kind: 'food', data: { meal: 'dejeuner', amount: lunch, place: 'creche' } })
    if (snack) entries.push({ ...base('16:00'), kind: 'food', data: { meal: 'gouter', amount: snack, place: 'creche' } })
    if (milk.at) entries.push({ ...base(milk.at), kind: 'food', data: { meal: 'lait', ml, place: 'creche' } })
    const told = base('17:00')
    if (text.trim() || held.any()) entries.push({ ...told, kind: 'note', data: { text: text.trim() || SPOKEN, place: 'creche' } })
    send(...entries.map((entry) => ({ type: 'entry.put' as const, entry })))
    if (all) send({ type: 'day.put', date, naps: 'complete' })
    held.send(told.id)
    close()
  }
  return (
    <Sheet title="Journée à la crèche" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void held.finish().then(save) }}>
        <label class="field"><span>Jour</span><input type="date" required value={date} max={dateOf(Date.now())} onInput={(e) => setDate(e.currentTarget.value)} /></label>
        {naps.map((n, i) => (
          <div class="fields" key={i}>
            <label class="field"><span>Sieste {i + 1}, de</span><input type="time" value={n.a} onInput={(e) => set(i, 'a', e.currentTarget.value)} /></label>
            <label class="field"><span>à</span><input type="time" value={n.b} onInput={(e) => set(i, 'b', e.currentTarget.value)} /></label>
          </div>
        ))}
        <label class="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.currentTarget.checked)} /> Toutes les siestes du jour sont notées</label>
        <h3>Déjeuner</h3><Choice label="Déjeuner" options={AMOUNTS} value={lunch} onChange={setLunch} />
        <h3>Goûter</h3><Choice label="Goûter" options={AMOUNTS} value={snack} onChange={setSnack} />
        <div class="fields">
          <label class="field"><span>Lait, à</span><input type="time" value={milk.at} onInput={(e) => setMilk({ ...milk, at: e.currentTarget.value })} /></label>
          <label class="field"><span>Quantité, en ml</span><input type="text" inputMode="numeric" autocomplete="off" placeholder="120" value={milk.ml} onInput={(e) => setMilk({ ...milk, ml: e.currentTarget.value })} /></label>
        </div>
        <label class="field wide"><span>Ce qu’ils ont dit</span><textarea rows={3} maxLength={2000} value={text} onInput={(e) => setText(e.currentTarget.value)} /></label>
        <Say held={held} />
        <div class="foot"><p class="error" role="alert">{error}</p><div class="actions"><button type="submit" class="act">Enregistrer</button></div></div>
      </form>
    </Sheet>
  )
}

/** One waking, corrected in place. Used in the morning review and from the journal. */
export function WakingForm({ waking: w, entries, night, onGone, asked, children }: {
  waking: Waking; entries: Entry[]; night: string; onGone?: () => void; /** What was asked about it. */ asked?: ComponentChildren; children?: ComponentChildren
}) {
  const [error, setError] = useState(''), { Il, fem, settles } = words()
  const change = (c: Parameters<typeof editWaking>[2]) => {
    const start = c.start ?? (w.startKnown ? w.start : null)
    const end = c.end ?? w.end
    if (start !== null && end !== null && end < start) return setError('La fin est avant le début : l’heure n’a pas été changée.')
    if (Math.max(c.start ?? 0, c.end ?? 0) > Date.now() + 60_000) return setError('Cette heure n’est pas encore passée.')
    setError('')
    send(...editWaking(w, entries, c).map(({ entry, set }) => ({ type: 'entry.patch' as const, entryId: entry.id, kind: entry.kind, set })))
    if (c.start !== undefined) carry(entries, w.ids, w.start, c.start)
  }
  const milky = w.how.includes('lait')
  const timed = (field: 'start' | 'end') => (h: string) => {
    const ts = inNight(night, h)
    if (exists(ts, h)) change({ [field]: ts })
    else setError(NO_SUCH_TIME)
  }
  return (
    <article class="wake-card">
      {asked}
      <div class="fields">
        <TimeField label={`Réveillé${fem}`} value={w.startKnown ? w.start : null} onCommit={timed('start')} />
        <TimeField label={`Rendormi${fem}`} value={w.end} onCommit={timed('end')} />
      </div>
      <h3>Rendormi{fem} comment ?</h3><Chips label={`Rendormi${fem} comment`} options={settles} value={w.how} onChange={(how) => { if (milky && !how.includes('lait')) spill(w.ids); change({ how }) }} />
      {milky && <MilkField milk={wakingBottle(w, entries)} goes={{ id: w.ids[0]!, start: w.start }} />}
      <h3>{Il} était comment ?</h3><MoodChips value={w.mood ?? null} onChange={(mood) => change({ mood })} />
      <Kept label={TELL} placeholder={sample(fem)} rows={2} value={w.text ?? ''} onCommit={(text) => change({ text })} />
      <Say about={w.ids} />
      {error && <p class="error" role="alert">{error}</p>}
      <div class="row-actions">
        {children}
        <button type="button" class="quiet" onClick={() => { if (milky) spill(w.ids); send(...w.ids.map((entryId) => ({ type: 'entry.delete' as const, entryId }))); onGone?.() }}>Supprimer</button>
      </div>
    </article>
  )
}

/** Opens whichever form fits a journal line, on what was noted itself: a line also carries what was said, in words. */
export function LineSheet({ line, entries, onClose }: { line: Line; entries: Entry[]; onClose: () => void }) {
  const entry = line.entry && (entries.find((e) => e.id === line.entry!.id) ?? line.entry)
  if (entry) return <EntrySheet editing={{ kind: entry.kind, entry, date: dateOf(line.at), ending: line.ending }} onClose={onClose} />
  const waking = readWakings(entries).find((w) => w.ids.includes(line.key))
  return waking ? <Sheet title="Réveil" onClose={onClose}><WakingForm waking={waking} entries={entries} night={nightOf(waking.start)} onGone={onClose} /></Sheet> : null
}

export const yesterday = (now: number) => addDays(dateOf(now), -1)
