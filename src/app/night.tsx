import { useState } from 'preact/hooks'
import type { Snapshot, TapAction } from '../shared/types.ts'
import { cueNow } from '../shared/cues.ts'
import { applyTap, milkAt, nightOver, sleepAt } from '../shared/tap.ts'
import { wakingAt } from '../shared/wakings.ts'
import { hm, local } from '../shared/time.ts'
import { send, type Link } from './store.ts'
import { Bottle, Check, Eye, Moon } from './icons.tsx'
import { useSingle } from './ui.tsx'

/**
 * The only screen shown at night. No count, no duration, no chart: at 3 am
 * a number helps nobody. One press, one confirmation, and the words chosen by day.
 */
export function NightScreen({ data, link, kept, now, onLeave }: { data: Snapshot; link: Link; kept: boolean; now: number; onLeave: () => void }) {
  const [said, say] = useState('')
  const wake = wakingAt(data.entries, now)
  const night = runningNight(data, now)
  const milk = milkAt(data.entries, now)
  const cue = cueNow(data.cues)
  const single = useSingle(`${night?.id} ${wake?.start}`)
  const press = (action: TapAction) => single(() => {
    const at = Date.now()
    say(applyTap(data.entries, action, at, 'preview', data.me.person).message)
    send({ type: 'tap', action, at })
  })
  const hour = local(now).minutes / 60
  return (
    <main class="night">
      <p class="said" aria-live="assertive">{said || (night ? 'La nuit est en cours' : 'Coucher pas encore noté')}</p>
      <p class="net" role="status">{!kept ? 'Pas encore enregistré, et ce téléphone ne peut pas le garder. Laisse l’app ouverte jusqu’au retour du réseau.'
        : link === 'offline' ? 'Hors ligne : gardé sur ce téléphone, envoyé plus tard' : ''}</p>
      {cue && <p class="cue"><small>Cette nuit</small>{cue.text}</p>}
      <div class="pads">
        {!night && !wake && hour >= 18 && <button type="button" class="next" onClick={() => press('down')}><Moon />Endormi</button>}
        <button type="button" class={night && !wake ? 'next' : ''} onClick={() => press('awake')}><Eye />Réveillé</button>
        {(night || wake) && <button type="button" class={wake ? 'next' : ''} onClick={() => press('asleep')}><Moon />Rendormi</button>}
        {/* The other buttons change place or light once pressed. This one stays, so it says so itself. */}
        <button type="button" class={milk ? 'done' : ''} onClick={() => press('milk')}>{milk ? <><Check />Lait noté à {hm(milk.start)}</> : <><Bottle />Lait</>}</button>
      </div>
      <div class="exits">
        {night && hour >= 5 && hour < 12 && <button type="button" onClick={() => { press('up'); onLeave() }}>Levé pour la journée</button>}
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
