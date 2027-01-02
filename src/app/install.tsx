import { useLayoutEffect, useState } from 'preact/hooks'
import { browserOf, deviceOf, systemOf, type System } from '../shared/device.ts'
import { Choice } from './ui.tsx'

/** What this page runs on, as far as it says. It chooses which words come first, and the others stay one press away. */
const touch = navigator.maxTouchPoints > 1
/** Opened from its icon, and no more in a browser. */
export const ALONE = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
export const SYSTEM = systemOf(navigator.userAgent, touch)
const BROWSER = browserOf(navigator.userAgent)
/** This very device, as it will read in the consultant's list. */
export const thisDevice = () => deviceOf(navigator.userAgent, touch, ALONE)

/** Chrome and its cousins lend their own question, once, and often before anything is drawn. */
interface Offer extends Event { prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }> }
let offer: Offer | null = null, installed = false
const listeners = new Set<() => void>()
const tell = () => { for (const l of listeners) l() }
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e as Offer; installed = false; tell() })
addEventListener('appinstalled', () => { offer = null; installed = true; tell() })
function useOffer() {
  const [, draw] = useState(0)
  useLayoutEffect(() => { const l = () => draw((n) => n + 1); listeners.add(l); l(); return () => { listeners.delete(l) } }, [])
  return { offer, installed }
}
const ask = () => {
  const from = offer
  // It answers only once: after a refusal, the words below take over.
  offer = null
  void from?.prompt().catch(() => undefined).then(tell)
}

const NAMES: Record<System, string> = { iphone: 'iPhone, iPad', android: 'Android', ordinateur: 'Ordinateur' }
const ICON = 'Sur l’écran d’accueil'

/** The way there, in the words of the browser used here, or of the usual one for another device. */
function Way({ on }: { on: System }) {
  const browser = on === SYSTEM ? BROWSER : null
  if (on === 'iphone') return browser && browser !== 'Safari'
    ? <p>Dans {browser}, touche le bouton Partager, puis « {ICON} ». S’il n’y est pas, ouvre cette page dans Safari.</p>
    : <p>Dans Safari, touche les trois points à côté de l’adresse, puis « Partager », descends et choisis « {ICON} ». Si le bouton Partager est déjà à l’écran, commence par lui.</p>
  if (on === 'ordinateur') return browser === 'Safari'
    ? <p>Dans Safari, ouvre le menu Fichier, puis « Ajouter au Dock ».</p>
    : browser === 'Firefox' ? <p>Firefox ne sait pas toujours installer une app. Ouvre plutôt cette page dans Chrome ou Edge.</p>
      : <p>Dans Chrome ou Edge, clique sur l’icône d’installation au bout de la barre d’adresse. Dans Safari, sur un Mac : menu Fichier, puis « Ajouter au Dock ».</p>
  if (browser === 'une autre app') return <p>Cette page est ouverte à l’intérieur d’une autre app, qui ne sait pas l’installer. Ouvre son menu, puis « Ouvrir dans Chrome » ou « Ouvrir dans le navigateur ».</p>
  if (browser === 'Samsung Internet') return <p>Dans Samsung Internet, touche les trois traits en bas à droite, puis « Ajouter la page à », et « Écran d’accueil ».</p>
  if (browser === 'Firefox') return <p>Dans Firefox, touche les trois points, puis « Ajouter à l’écran d’accueil » ou « Installer ».</p>
  return <p>Dans Chrome, touche les trois points à côté de l’adresse, puis « Ajouter à l’écran d’accueil » ou « Installer et créer un raccourci », et enfin « Installer ».</p>
}

/** `who`: a parent comes in with a link, the consultant with her key. */
export function HomeScreen({ parent, title: Title = 'h2' }: { parent: boolean; title?: 'h2' | 'h3' }) {
  const [on, choose] = useState<System>(SYSTEM), { offer, installed } = useOffer(), here = on === SYSTEM
  const again = parent ? 'À la première ouverture, l’app redemande ton lien personnel : garde-le sous la main.' : 'À la première ouverture, touche « Se connecter » : ta clé suffit.'
  return <>
    <Title>{SYSTEM === 'ordinateur' ? 'Installer l’app' : ICON}</Title>
    <Choice label="Ton appareil" options={NAMES} value={on} onChange={choose} />
    {here && ALONE ? <p>C’est fait : tu l’as ouverte depuis son icône.</p>
      : here && installed ? <p role="status">L’app s’installe. Son icône arrive avec tes autres apps.</p>
        : <>
          {here && offer ? <button type="button" class="pill wide" onClick={ask}>Installer l’app</button> : <Way on={on} />}
          {/* An iPhone keeps the icon apart from Safari. The others share what the browser knows. */}
          <p>{on === 'iphone' ? again : 'Elle s’ouvre ensuite sans rien redemander, si tu l’as installée depuis le navigateur où ton journal est déjà ouvert.'}</p></>}
  </>
}

/** Turned off in the settings of the phone: each has its own way back. */
export const ALLOW: Record<System, string> = {
  iphone: 'Réglages de l’iPhone, Notifications, Rendormi : autorise-les, puis reviens ici.',
  android: ALONE ? 'Reste appuyé sur l’icône de Rendormi, touche « Infos sur l’appli », puis Notifications : autorise-les, puis reviens ici.' : 'Touche l’icône à gauche de l’adresse, puis Autorisations, Notifications : autorise-les, puis reviens ici.',
  ordinateur: ALONE ? 'Ouvre les réglages de notifications de l’ordinateur, autorise Rendormi, puis reviens ici.' : 'Clique sur l’icône à gauche de l’adresse, autorise les notifications, puis reviens ici.',
}
/** This browser has none. On an iPhone, only because the app is not on the Home Screen yet. */
export const NONE = SYSTEM === 'iphone' ? 'Mets d’abord l’app sur l’écran d’accueil, puis ouvre-la depuis son icône et reviens ici.' : 'Ce navigateur ne sait pas en recevoir. Ouvre l’app dans Chrome, puis reviens ici.'
