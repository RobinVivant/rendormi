import { useEffect, useRef, useState } from 'preact/hooks'
import { keyOf } from './place.ts'
import type { Snapshot } from '../shared/types.ts'
import { FOLLOWED } from '../shared/types.ts'
import { MIN, addDays, dateOf, dayMonth, hm, nightName } from '../shared/time.ts'
import { nightWords } from '../shared/timeline.ts'
import { newsSince, visited, type Visits } from '../shared/visit.ts'
import { heard } from '../shared/voices.ts'
import { allNights } from './nights.tsx'
import { Answer, Asker } from './plans.tsx'
import { words } from './store.ts'

const visitOf = (person: string) => keyOf(`visite.${person}`)
/** Kept on this device only: nobody is told when she reads. */
function mark(data: Snapshot): Visits {
  const key = visitOf(data.me.person)
  let kept: Visits | null = null
  try { kept = JSON.parse(localStorage.getItem(key) ?? 'null') as Visits | null } catch { /* a first visit */ }
  const next = visited(kept, Date.now(), data)
  try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* nothing is remembered on this device */ }
  return next
}
function useLastVisit(data: Snapshot): Visits {
  const [visit, set] = useState(() => mark(data))
  const latest = useRef(data)
  latest.current = data
  useEffect(() => {
    const here = () => { if (document.visibilityState === 'visible') set(mark(latest.current)) }
    const t = setInterval(here, MIN)
    document.addEventListener('visibilitychange', here)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', here) }
  }, [])
  return visit
}

const when = (at: number, now: number) => dateOf(at) === dateOf(now) ? `aujourd’hui à ${hm(at)}` : dateOf(at) === addDays(dateOf(now), -1) ? `hier à ${hm(at)}` : `le ${dayMonth(dateOf(at))} à ${hm(at)}`
/** More than this many nights are read in the days, not here. */
const MOST = 4

/** The consultant follows several families: what changed comes before everything there is. */
export function Visit({ data, now, onRead }: { data: Snapshot; now: number; onRead: (id: string) => void }) {
  const visit = useLastVisit(data), since = visit.before, { fem, settles } = words()
  if (since === null) return null
  const { nights, said, others } = newsSince(heard(data), allNights(data, now), visit)
  if (!nights.length && !said.length && !others.length) return <p class="tile t-visite none">Rien de nouveau depuis ta dernière visite, {when(since, now)}.</p>
  return (
    <section class="tile t-visite">
      <header class="head"><h2>Depuis ta dernière visite</h2><p>{when(since, now)}</p></header>
      {nights.length > 0 && <ul>{nights.slice(0, MOST).map((n) => <li key={n.date}><b>{nightName(n.date)}</b>
        <span>{[`${n.wakings.length ? '' : 'A'}${nightWords(n, words()).slice(n.wakings.length ? 0 : 1)}`, n.asleepAt !== null && `endormi${fem} ${hm(n.asleepAt)}${n.how.length ? ` (${n.how.map((h) => settles[h].toLowerCase()).join(', ')})` : ''}`, n.followed && `consigne : ${FOLLOWED[n.followed].toLowerCase()}`, n.coverage === 'partial' && 'notée en partie'].filter(Boolean).join(', ')}</span></li>)}</ul>}
      {nights.length > MOST && <p class="hint">Et {nights.length - MOST} autres nuits relues.</p>}
      {said.map(({ plan, reply }) => reply ? <Answer key={reply.id} plan={plan} reply={reply} onRead={onRead} /> : <Asker key={plan.id} plan={plan} onRead={onRead} />)}
      {others.length > 0 && <p class="others">{nights.length || said.length ? 'Aussi' : 'Nouveau'} : {others.join(', ')}.</p>}
    </section>
  )
}
