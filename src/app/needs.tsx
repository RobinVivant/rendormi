import { useState } from 'preact/hooks'
import { NEEDS, type NeedKind, type Snapshot } from '../shared/types.ts'
import { needNow, needWords } from '../shared/cues.ts'
import { send } from './store.ts'
import { Chips, Sheet } from './ui.tsx'

const ALL = Object.keys(NEEDS) as NeedKind[]

/** When things go better, there is less to note, and it is hers to say. */
export function Needs({ data }: { data: Snapshot }) {
  const need = needNow(data.needs), kinds = need?.kinds ?? ALL
  const [picking, pick] = useState<NeedKind[] | null>(null)
  if (data.me.role !== 'coach' && !need) return null
  return (
    <section>
      <h2>Ce qu’il faut noter</h2>
      <p>{needWords(kinds)}</p>
      {data.me.role === 'coach' && <button type="button" class="pill wide" onClick={() => pick(kinds)}>Alléger ou compléter</button>}
      {picking && <Sheet title="Ce qu’il faut noter" onClose={() => pick(null)}>
        <p class="hint">Les nuits restent toujours. Ce que tu retires devient facultatif : les parents peuvent encore le noter, l’app ne le demande plus.</p>
        <form onSubmit={(e) => { e.preventDefault(); if (picking.join() !== kinds.join()) send({ type: 'needs.put', kinds: picking }); pick(null) }}>
          <Chips label="Ce dont j’ai besoin" options={NEEDS} value={picking} onChange={(v) => pick(ALL.filter((k) => v.includes(k)))} />
          <div class="foot"><div class="actions"><button type="submit" class="act">Enregistrer</button></div></div>
        </form>
      </Sheet>}
    </section>
  )
}
