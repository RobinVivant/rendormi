import { useState } from 'preact/hooks'
import { KEPT_DAYS, SAID, agreed, answerOf } from '../shared/consent.ts'
import { dateOf, hm, longDate } from '../shared/time.ts'
import type { Snapshot } from '../shared/types.ts'
import { Mark } from './icons.tsx'
import { hers } from './place.ts'
import { asHer, send, words } from './store.ts'

/** Before anything is written about a child, each parent says yes. Change the meaning of these words and `SAID` goes up by one. */
function Terms({ data }: { data: Snapshot }) {
  const child = data.child ?? 'ton enfant'
  return (
    <ul class="terms">
      <li><b>Ce qui est noté.</b> Les nuits, les siestes, les repas et vos remarques, y compris sur sa santé, comme une maladie ou un vaccin. Les notes vocales, photos et documents que vous ajoutez.</li>
      <li><b>À quoi ça sert.</b> À vous accompagner pour que {child} dorme mieux. À rien d’autre.</li>
      <li><b>Qui le lit.</b> Toi, l’autre parent s’il est invité, et ta conseillère{data.coach && `, ${data.coach}`}. Le journal est gardé sur son compte chez Cloudflare, un hébergeur, dans l’Union européenne.</li>
      <li><b>Combien de temps.</b> Jusqu’à ce que ta conseillère efface la famille, à la fin du suivi. Ce que tu supprimes avant quitte le journal tout de suite, et ses copies de secours au bout de {KEPT_DAYS} jours. Cloudflare peut garder des traces techniques 30 jours de plus.</li>
      <li><b>Tes droits.</b> Tu peux corriger, supprimer ou exporter le journal dans l’app, demander à ta conseillère de tout effacer, et retirer ton accord dans les réglages, quand tu veux. En cas de désaccord, tu peux saisir la <a href="https://www.cnil.fr/fr/plaintes" target="_blank" rel="noopener">CNIL</a>.</li>
    </ul>
  )
}
const on = (at: number) => `${longDate(dateOf(at))} à ${hm(at)}`

/** `onLook`: in the consultant's own browser. A yes given there would not be the parent's. */
export function Consent({ data, offline, onLook }: { data: Snapshot; offline: boolean; onLook: () => void }) {
  const { person } = data.me, last = answerOf(data.consents, person), child = data.child ?? 'ton enfant'
  return (
    <main class="sign-in consent">
      <Mark /><h1>{last && !last.yes ? 'Tu as retiré ton accord' : 'Avant de commencer'}</h1>
      {last && !last.yes ? <p>C’était {on(last.at)}. Tu ne notes plus rien et tu ne reçois plus rien. Le journal, lui, existe encore : demande à ta conseillère de l’effacer. Si tu changes d’avis, voici ce que tu acceptes.</p>
        : <p>{person}, ce journal parle de {child}. Voici ce qu’il devient.</p>}
      <Terms data={data} />
      {hers() ? <>
        <p class="notice" role="status">Tu vois ce que voit <b>{person}</b>. C’est à {person} de répondre, sur son téléphone.</p>
        <button type="button" class="act" onClick={() => void asHer()}>Revenir à ma vue</button>
        <button type="button" class="pill wide" onClick={onLook}>Regarder sans répondre</button>
      </> : <>
        <p>Je suis parent de {child}, ou je décide pour {words().il === 'elle' ? 'elle' : 'lui'}, et j’accepte que ce journal soit tenu.</p>
        <button type="button" class="act" onClick={() => send({ type: 'consent.put', yes: true, said: SAID })}>Je suis d’accord</button>
        <p class="hint">{offline ? 'Pas de réseau : ta réponse partira dès qu’il revient.' : 'Sinon, ferme cette page : rien ne sera noté.'}</p>
      </>}
    </main>
  )
}

/** As easy to take back as it was to give. */
export function MyConsent({ data }: { data: Snapshot }) {
  const last = answerOf(data.consents, data.me.person), [sure, ask] = useState(false)
  if (!last || !agreed(data.consents, data.me.person)) return null
  return (
    <section class="consent">
      <h2>Ton accord</h2>
      <p>Tu as accepté que ce journal soit tenu{last.at ? `, ${on(last.at)}` : ''}.</p>
      <details><summary>Ce que tu as accepté</summary><Terms data={data} /></details>
      {hers() ? null : sure ? <>
        <p class="hint" role="alert">L’app se fermera pour toi. Les notifications et ton raccourci de nuit s’arrêteront. Le journal restera, jusqu’à ce que ta conseillère l’efface.</p>
        <div class="doing"><button key="yes" type="button" class="pill danger" onClick={() => send({ type: 'consent.put', yes: false, said: SAID })}>Oui, retirer mon accord</button>
          <button key="keep" type="button" class="pill" onClick={() => ask(false)}>Garder</button></div>
      </> : <button key="ask" type="button" class="pill danger" onClick={() => ask(true)}>Retirer mon accord</button>}
    </section>
  )
}
