import { useState } from 'preact/hooks'
import type { Plan, Snapshot } from '../shared/types.ts'
import { cueNow, fits, phrase, sentences } from '../shared/cues.ts'
import { underWay } from '../shared/nights.ts'
import { dayMonth } from '../shared/time.ts'
import { wordsOf } from '../shared/voices.ts'
import { send } from './store.ts'
import { Sheet } from './ui.tsx'

/** Picks what the parents will read at 3 am. Word for word: nobody has to wonder whether it still says what the plan says. */
/** `still`: what the night screen goes on saying, when `plan` has just been added. */
export function CueSheet({ data, plan, still, onClose }: { data: Snapshot; plan?: Plan; still?: string; onClose: () => void }) {
  const [picked, choose] = useState<{ from: string; all: string[]; chosen: number[] }>({ from: '', all: [], chosen: [] })
  const plans = (plan ? [plan] : underWay(data.plans).sort((a, b) => b.from.localeCompare(a.from))).map((p) => ({ p, all: wordsOf(p, data.voices).flatMap(sentences) })).filter((x) => x.all.length)
  // A plan changed or finished meanwhile takes its words back: the same place in it could now say the opposite.
  const { from, all } = picked, chosen = plans.find((x) => x.p.id === from)?.all.join('\n') === all.join('\n') ? picked.chosen : []
  const words = phrase(all, chosen)
  const now = cueNow(data.cues)
  return (
    <Sheet title="La phrase de la nuit" onClose={onClose}>
      {still && <><p class="hint">Consigne ajoutée. La nuit, les parents lisent encore celle d’avant :</p><p class="cue">{still}</p></>}
      <p class="hint">{still ? 'Pour la remplacer, touche les mots de la nouvelle consigne.' : 'Touche ce qui doit guider les réveils. Ces mots s’afficheront tels quels sur l’écran de nuit des parents.'}</p>
      {plans.map(({ p, all }) => (
        <div class="picks" key={p.id}>
          {!plan && <h3>Consigne du {dayMonth(p.from)}</h3>}
          <ul>{all.map((s, n) => {
            const on = from === p.id && chosen.includes(n)
            return <li key={n}><button type="button" aria-pressed={on} onClick={() => choose({ from: p.id, all, chosen: from !== p.id ? [n] : on ? chosen.filter((x) => x !== n) : [...chosen, n] })}>{s}</button></li>
          })}</ul>
        </div>
      ))}
      {!plans.length && <p class="empty">Rien n’est encore par écrit. Si la consigne est une note vocale, mets-la d’abord par écrit.</p>}
      {plans.length > 0 && <div class="picked">
        <p class="cue">{words || 'Rien de choisi pour l’instant.'}</p>
        {words && !fits(words) && <p class="error" role="alert">C’est trop long à lire la nuit : garde moins de phrases.</p>}
        <button type="button" class="act" disabled={!fits(words)} onClick={() => { send({ type: 'cue.put', cueId: crypto.randomUUID(), planId: from, text: words }); onClose() }}>{now ? 'Remplacer la phrase' : 'Afficher la nuit'}</button>
        {still && <button type="button" class="pill" onClick={onClose}>Garder la phrase d’avant</button>}
      </div>}
    </Sheet>
  )
}

/** What the night screen shows, read and changed by day. */
export function Tonight({ data }: { data: Snapshot }) {
  const [picking, pick] = useState(false)
  const cue = cueNow(data.cues)
  if (!cue && !underWay(data.plans).length) return null
  return (
    <section>
      <h2>La phrase de la nuit</h2>
      {cue ? <>
        <p class="cue">{cue.text}</p>
        <div class="pair"><button type="button" class="pill" onClick={() => pick(true)}>Changer</button><button type="button" class="pill" onClick={() => { if (confirm('Retirer cette phrase de l’écran de nuit des parents ?')) send({ type: 'cue.clear' }) }}>Retirer</button></div>
      </> : <>
        <p class="empty">Quelques mots d’une consigne, sur l’écran de nuit des parents : rien à décider à 3 h.</p>
        <button type="button" class="pill wide" onClick={() => pick(true)}>Choisir une phrase</button>
      </>}
      {picking && <CueSheet data={data} onClose={() => pick(false)} />}
    </section>
  )
}
