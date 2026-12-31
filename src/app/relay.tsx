import type { Snapshot } from '../shared/types.ts'
import { AMOUNTS, MEALS } from '../shared/types.ts'
import { cueNow } from '../shared/cues.ts'
import { milkWords } from '../shared/milk.ts'
import { relayAt } from '../shared/relay.ts'
import { duration, hm } from '../shared/time.ts'
import { heard } from '../shared/voices.ts'

/** The evening handover: whoever puts him to bed should not have to ask. */
export function RelayTile({ data, now }: { data: Snapshot; now: number }) {
  const relay = relayAt(heard(data).entries, now)
  if (!relay) return null
  const { nap, meal, milk, said } = relay, cue = cueNow(data.cues)
  const drunk = milk && milkWords(milk)
  return (
    <section class="tile t-relais">
      <header class="head"><h2>Pour prendre le relais</h2></header>
      <dl class="relay">
        <div><dt>Dernière sieste</dt><dd>{!nap ? 'aucune notée' : nap.end === null ? `depuis ${hm(nap.start)}` : <><b>finie à {hm(nap.end)}</b>, {duration(nap.end - nap.start)}</>}</dd></div>
        <div><dt>Dernier repas</dt><dd>{!meal ? 'aucun noté' : <><b>{hm(meal.start)}</b>, {MEALS[meal.data.meal].toLowerCase()}{meal.data.amount && ` : ${AMOUNTS[meal.data.amount].toLowerCase()}`}</>}</dd></div>
        <div><dt>Dernier lait</dt><dd>{!milk ? 'aucun noté' : <><b>{hm(milk.start)}</b>{drunk!.ml !== null && `, ${drunk!.ml} ml`}</>}</dd></div>
        {said.map((n) => <div key={n.id}><dt>Crèche</dt><dd>{n.data.text}</dd></div>)}
      </dl>
      {cue && <p class="cue"><small>Cette nuit</small>{cue.text}</p>}
    </section>
  )
}
