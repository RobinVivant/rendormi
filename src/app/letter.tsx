import { useState } from 'preact/hooks'
import { KINDS, MOST, type Kind, type Letter as Sent } from '../shared/letter.ts'
import { thisDevice } from './devices.tsx'
import { Check } from './icons.tsx'
import { trail } from './tiles.tsx'
import { Seg, Sheet } from './ui.tsx'

const WRITE = 'contact@rendormi.com'
/** What was being written, if the window is closed before it is sent. */
let draft = { id: '', kind: 'probleme' as Kind, text: '', email: '' }
const fresh = () => ({ ...draft, id: crypto.randomUUID(), text: '' })
const ASKS: Record<Kind, [string, string]> = {
  probleme: ['Que s’est-il passé ?', 'J’ai touché « Enregistrer », et rien n’a bougé.'],
  idee: ['Qu’est-ce qui te serait utile ?', 'J’aimerais un rappel avant la sieste.'],
  avis: ['Qu’est-ce que tu en penses ?', 'Le bouton de nuit est très pratique. Le bilan, je m’y perds un peu.'],
}

/** A problem, an idea or an opinion about the app, for those who make it. `to`: the server of this family, or of this practice. Not in the demo, which sends nothing. */
export function Letter({ to, parent, title: Title }: { to: string; parent: boolean; title: 'h2' | 'h3' }) {
  const [open, setOpen] = useState(false)
  if (document.documentElement.dataset.demo !== undefined) return null
  return (
    <section>
      <Title>Nous écrire</Title>
      <p>Un problème, une idée, un avis : dis-nous tout ce qui peut améliorer l’app.</p>
      <button type="button" class="pill" onClick={() => setOpen(true)}>Écrire un message</button>
      {open && <Form to={to} parent={parent} onClose={() => setOpen(false)} />}
    </section>
  )
}

function Form({ to, parent, onClose }: { to: string; parent: boolean; onClose: () => void }) {
  if (!draft.id) draft = fresh()
  const [kind, setKind] = useState(draft.kind), [text, setText] = useState(draft.text), [email, setEmail] = useState(draft.email)
  const [state, setState] = useState<'writing' | 'busy' | 'sent'>('writing'), [error, setError] = useState('')
  const keep = (more: Partial<typeof draft>) => { draft = { ...draft, ...more } }
  const send = async () => {
    setState('busy'); setError('')
    const what: Sent = { id: draft.id, kind, text: text.trim(), email: email.trim() || null, device: thisDevice(), agent: navigator.userAgent, trail: trail.slice(-3).join(', ') }
    const status = await fetch(to, { method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(20_000), headers: { 'content-type': 'application/json' }, body: JSON.stringify(what) }).then((r) => r.status, () => 0)
    if (status === 200) { keep({ id: '', text: '' }); return setState('sent') }
    setState('writing')
    setError(status === 400 ? 'Vérifie ton e-mail : il n’a pas l’air complet.' : status === 503 ? `Cette app ne peut pas encore nous écrire. Envoie ton message à ${WRITE}.`
      : `Ton message n’est pas parti. Il reste écrit ici : réessaie dans un instant, ou écris à ${WRITE}.`)
  }
  if (state === 'sent') return (
    <Sheet title="C’est envoyé" onClose={onClose}>
      <p class="good" role="status"><Check /><span>Merci. {email.trim() ? `Notre réponse arrivera à ${email.trim()}.` : 'Ton message est bien arrivé.'}</span></p>
      <button type="button" class="act" onClick={onClose}>Terminé</button>
    </Sheet>
  )
  return (
    <Sheet title="Nous écrire" onClose={onClose}>
      <p>{parent ? <>Ton message va à ceux qui fabriquent l’app, pas à ta conseillère. Pour une question sur le sommeil, écris-lui plutôt dans <b>Consignes</b>.</> : 'Ton message va à ceux qui fabriquent l’app.'}</p>
      <form onSubmit={(e) => { e.preventDefault(); void send() }}>
        <Seg label="Ton message" options={KINDS} value={kind} onChange={(k) => { setKind(k); keep({ kind: k }) }} />
        <label class="field wide"><span>{ASKS[kind][0]}</span><textarea rows={5} maxLength={MOST} required value={text} placeholder={ASKS[kind][1]} onInput={(e) => { setText(e.currentTarget.value); keep({ text: e.currentTarget.value }) }} /></label>
        <label class="field wide"><span>Ton e-mail, si tu veux une réponse</span><input type="email" autocomplete="email" maxLength={120} value={email} onInput={(e) => { setEmail(e.currentTarget.value); keep({ email: e.currentTarget.value }) }} /></label>
        <p class="hint">Nous recevons aussi {parent ? 'le nom du cabinet de ta conseillère' : 'le nom de ton cabinet'}, la version de l’app, le type d’appareil et les derniers écrans ouverts. Rien du journal n’est joint : évite d’écrire le prénom {parent ? 'de ton enfant' : 'd’un enfant'}.</p>
        <div class="foot"><p class="error" role="alert">{error}</p><button type="submit" class="act" disabled={state === 'busy' || !text.trim()}>{state === 'busy' ? 'Envoi…' : 'Envoyer'}</button></div>
      </form>
    </Sheet>
  )
}
