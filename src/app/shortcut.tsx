import { useEffect, useState } from 'preact/hooks'
import { NIGHT } from '../shared/device.ts'
import { SYSTEM } from './install.tsx'
import { HOME, api } from './place.ts'
import { Choice } from './ui.tsx'
import { words } from './store.ts'

/** Opened by a long press on the icon, on Android: the night screen, whatever the hour, until it is left or the phone put down. */
const called = () => {
  if (location.hash !== NIGHT) return false
  history.replaceState(null, '', HOME)
  return true
}
let first = called()
export function useNightAsked(onAsk: () => void): [boolean, () => void] {
  const [asked, set] = useState(first)
  useEffect(() => {
    first = false
    // The app was already open behind: only the end of its address changes.
    const look = () => { if (called()) { set(true); onAsk() } }
    const away = () => { if (document.visibilityState === 'hidden') set(false) }
    addEventListener('hashchange', look)
    document.addEventListener('visibilitychange', away)
    return () => { removeEventListener('hashchange', look); document.removeEventListener('visibilitychange', away) }
  }, [])
  return [asked, () => set(false)]
}

const TAP = `${location.origin}${HOME}api/tap`
const PHONES = { iphone: 'iPhone', android: 'Android' } as const
const STORE = 'https://play.google.com/store/apps/details?id=ch.rmy.android.http_shortcuts'

/** One press notes a waking, without opening the app. The code is shown once: only its fingerprint is kept. */
export function Shortcut() {
  const { fem } = words(), [on, choose] = useState<keyof typeof PHONES>(SYSTEM === 'android' ? 'android' : 'iphone')
  const [code, setCode] = useState(''), [error, setError] = useState(''), [said, say] = useState('')
  const line = `curl -X POST -H "Authorization: Bearer ${code}" ${TAP}`
  const make = () => {
    setError('')
    void fetch(api('shortcut'), { method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(15_000) }).then(async (r) => { if (!r.ok) throw new Error(); setCode((await r.json() as { code: string }).code) }).catch(() => setError('Ça n’a pas marché. Vérifie le réseau, puis réessaie.'))
  }
  const maker = <>
    {code ? <p>Ton code raccourci, affiché une seule fois : <code class="code">{code}</code></p>
      : <><button type="button" class="pill" onClick={make}>Créer mon code raccourci</button><p class="hint">Un nouveau code remplace l’ancien.</p></>}
    <p class="error" role="alert">{error}</p>
  </>
  return (
    <section>
      <h2>Le raccourci de nuit</h2>
      <Choice label="Ton téléphone" options={PHONES} value={on} onChange={choose} />
      {on === 'android' && <>
        <h3>Ouvrir l’écran de nuit</h3>
        <p>Installe d’abord l’app, comme expliqué plus haut. Puis reste appuyé sur son icône et touche « Écran de nuit ». Pour l’avoir toujours sous le doigt, fais glisser cette ligne sur l’écran d’accueil. Cela marche aussi sans réseau.</p>
        <h3>Noter sans ouvrir l’app</h3>
      </>}
      <p>Un appui note « réveillé{fem} », le suivant « rendormi{fem} », sans ouvrir l’app.</p>
      {maker}
      {on === 'iphone' ? <ol>
        <li>App Raccourcis : nouveau raccourci, action « Obtenir le contenu de l’URL ».</li>
        <li>URL : <code>{TAP}</code></li>
        <li>Méthode (Method) : POST.</li>
        <li>En-têtes (Headers) : <b>une seule ligne</b>. À gauche, dans Clé (Key) : <code>Authorization</code>. À droite, dans Texte (Text) : <code>Bearer</code>, une espace, puis ton code raccourci.</li>
        <li>Pour une confirmation, ajoute « Afficher la notification » avec « Contenu de l’URL ».</li>
        <li>Réglages de l’iPhone, Bouton Action : choisis ce raccourci. Sans bouton Action, ajoute-le à l’écran verrouillé.</li>
      </ol> : <ol>
        <li>Installe <a href={STORE} target="_blank" rel="noopener">HTTP Shortcuts</a>, une app gratuite et sans publicité.</li>
        <li>{code ? <>Copie cette ligne. Elle contient ton code : garde-la pour toi.<code class="code">{line}</code>
          <button type="button" class="pill" onClick={() => void navigator.clipboard.writeText(line).then(() => say('Copiée'), () => say('Copie impossible ici : reste appuyé sur la ligne.'))}>{said || 'Copier la ligne'}</button></> : 'Crée ton code ci-dessus : une ligne à copier apparaît ici.'}</li>
        <li>Dans HTTP Shortcuts, touche le plus, puis « Depuis la commande cURL ». Colle la ligne et touche « Importer ».</li>
        <li>Donne-lui un nom, par exemple « Nuit ». Pour que la confirmation s’efface seule, ouvre « Traitement de la réponse » et choisis « Bulle de notification ».</li>
        <li>Enregistre. Si un conseil s’affiche, touche OK, puis enregistre encore.</li>
        <li>Reste appuyé dessus, puis « Placer sur l’écran d’accueil ».</li>
      </ol>}
      <p class="hint">Le code raccourci sait seulement poser un repère : il ne permet pas de lire le journal. Sans réseau, le raccourci échoue ; l’écran de nuit de l’app, lui, garde la saisie.</p>
    </section>
  )
}
