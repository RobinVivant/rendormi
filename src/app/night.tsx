import { useState } from 'preact/hooks'
import type { Snapshot, TapAction } from '../shared/types.ts'
import { cueNow } from '../shared/cues.ts'
import { applyTap, milkAt, nightOver, sleepAt } from '../shared/tap.ts'
import { wakingAt } from '../shared/wakings.ts'
import { MIN, hm, local } from '../shared/time.ts'
import { send, words, type Link } from './store.ts'
import { Bottle, Check, Eye, Moon } from './icons.tsx'
import { useSingle } from './ui.tsx'

/** What the last press here said. `id`: what it created, which only this phone takes back. */
interface Said { text: string; at: number; id?: string; undo?: string }
const undoOf = (fem: string): Partial<Record<TapAction, string>> => ({ down: 'Annuler ce coucher', awake: 'Annuler ce réveil', asleep: `Annuler « Rendormi${fem} »`, milk: 'Annuler ce lait' })
/** Past this, the screen says how things stand and no more what was pressed: the other parent may have been up since. */
const SHOWN = 5 * MIN

/**
 * The only screen shown at night. No count, no duration, no chart: at 3 am
 * a number helps nobody. One press, one confirmation, and the words chosen by day.
 */
export function NightScreen({ data, link, kept, problem, now, onLeave }: { data: Snapshot; link: Link; kept: boolean; problem: string | null; now: number; onLeave: () => void }) {
  const [last, say] = useState<Said | null>(null)
  const { fem } = words()
  const wake = wakingAt(data.entries, now)
  const night = runningNight(data, now)
  const milk = milkAt(data.entries, now)
  const cue = cueNow(data.cues)
  const single = useSingle(`${night?.id} ${wake?.start}`)
  const press = (action: TapAction) => single(() => {
    const at = Date.now()
    const { message, changes, target } = applyTap(data.entries, action, at, 'preview', data.me.person, undefined, words())
    const [id] = send({ type: 'tap', action, at })
    // Pressed again, « Déjà noté » still leaves the way back.
    say({ text: message, at, ...(changes[0]?.type === 'create' ? { id, undo: undoOf(fem)[action] } : target && target === last?.id && { id: target, undo: last.undo }) })
  })
  // What anyone has noted since this press makes it old news.
  const said = last && now - last.at < SHOWN && !data.entries.some((e) => e.kind !== 'note' && e.id !== last.id && [e.start, e.end ?? 0].some((t) => t > last.at && t <= now)) ? last : null
  const mine = said?.undo && data.entries.some((e) => e.id === said.id) ? said : null
  const hour = local(now).minutes / 60
  return (
    <main class="night">
      <p class="said" aria-live="assertive">{said?.text ?? (wake ? `Réveil noté à ${hm(wake.start)}` : night ? 'La nuit est en cours' : 'Endormissement pas noté')}</p>
      <p class="net" role="status">{!kept ? 'Pas encore enregistré, et ce téléphone ne peut pas le garder. Laisse l’app ouverte jusqu’au retour du réseau.'
        : problem ?? (link === 'offline' ? 'Hors ligne : gardé sur ce téléphone, envoyé plus tard' : '')}</p>
      {cue && <p class="cue"><small>Cette nuit</small>{cue.text}</p>}
      {/* A false alarm is taken back in the dark, and only what this phone has just noted. */}
      {mine && <button type="button" class="undo" onClick={() => single(() => { send({ type: 'entry.delete', entryId: mine.id! }); say({ text: 'Annulé', at: Date.now() }) })}>{mine.undo}</button>}
      <div class="pads">
        {!night && !wake && hour >= 18 && <button type="button" class="next" onClick={() => press('down')}><Moon />Endormi{fem}</button>}
        <button type="button" class={night && !wake ? 'next' : ''} onClick={() => press('awake')}><Eye />Réveillé{fem}</button>
        {(night || wake) && <button type="button" class={wake ? 'next' : ''} onClick={() => press('asleep')}><Moon />Rendormi{fem}</button>}
        {/* The other buttons change place or light once pressed. This one stays, so it says so itself. */}
        <button type="button" class={milk ? 'done' : ''} onClick={() => press('milk')}>{milk ? <><Check />Lait noté à {hm(milk.start)}</> : <><Bottle />Lait</>}</button>
      </div>
      <div class="exits">
        {night && hour >= 5 && hour < 12 && <button type="button" onClick={() => { press('up'); onLeave() }}>Levé{fem} pour la journée</button>}
        <button type="button" onClick={onLeave}>Voir la journée</button>
      </div>
    </main>
  )
}

export function runningNight(data: Snapshot, now: number) {
  const s = sleepAt(data.entries, now)
  return s?.end === null && s.data.type === 'nuit' ? s : undefined
}

export function isNightTime(data: Snapshot, now: number): boolean {
  const hour = local(now).minutes / 60
  return hour >= 22 || (hour < 6 && !nightOver(data.entries, now)) || (Boolean(runningNight(data, now)) && (hour >= 18 || hour < 9))
}
