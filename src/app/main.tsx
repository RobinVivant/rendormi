import { render, type ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { asHer, dismiss, refresh, signIn, signOut, start, useStore, words } from './store.ts'
import { Ribbon, WIDE, miniX, useBusy, useNow, useScreen } from './ui.tsx'
import { longestText } from '../shared/summary.ts'
import { RINGS, type Snapshot } from '../shared/types.ts'
import { addDays, dateOf, hm, instant, nightName, shortDate } from '../shared/time.ts'
import { agreed, answerOf } from '../shared/consent.ts'
import { Consent, MyConsent } from './consent.tsx'
import { Docs, DocsFace, Reader } from './docs.tsx'
import { yesterday } from './edit.tsx'
import { Fil, FilFace } from './fil.tsx'
import { Gear, Left, Mark } from './icons.tsx'
import { told, useNews } from './news.ts'
import { NightScreen, isNightTime } from './night.tsx'
import { Nights, NightsFace, PlanFace, PlanView, allNights } from './nights.tsx'
import { AddTile, NowTile } from './now.tsx'
import { AddPlan, PlanSheet } from './plans.tsx'
import { Pull } from './pull.tsx'
import { RelayTile } from './relay.tsx'
import { Report } from './report.tsx'
import { followPhone, turnOff, usePush } from './push.ts'
import { Review } from './review.tsx'
import { Grown, Tile, usePlace, type Place } from './tiles.tsx'
import { keepUpdated, onDay, renew, show } from './update.ts'
import { Transcription, VoiceSheet, Voices, VoicesFace } from './voice.tsx'
import { Copies, Excel } from './excel.tsx'
import { Letter } from './letter.tsx'
import { Visit } from './visit.tsx'
import { loose } from '../shared/voices.ts'
import { follow } from './listen.ts'
import { HOME, api, hers } from './place.ts'
import { PracticePage } from './practice.tsx'

/** Nobody gets up at 3 am with a computer: the night screen is for a phone, or a tablet by the bed. */
const COMPUTER = `${WIDE} and (hover: hover) and (pointer: fine)`

const count = (n: number) => `${n} réveil${n > 1 ? 's' : ''}`

function App() {
  const { link, data, waiting, kept, problem } = useStore()
  const now = useNow()
  const wide = useScreen(WIDE), computer = useScreen(COMPUTER)
  const { place, open, close } = usePlace()
  // Someone reading the day at night stays there when a new version shows.
  const [left, setLeft] = useState(() => Boolean(onDay && data && isNightTime(data, now)))
  const [date, setDate] = useState(yesterday(now))
  const [reading, read] = useState<string | null>(null)
  const parent = data?.me.role === 'parent'
  // An older server could not keep the answer, so nothing is asked until it says what it knows.
  const [look, setLook] = useState(false), yes = !data?.consents || !parent || look || agreed(data.consents, data.me.person)
  // The other parent can start the night at any moment: that never takes away what is being read or written here.
  const busy = useBusy()
  const dark = useRef(false)
  const night = dark.current = Boolean(data && parent && yes && !left && !computer && isNightTime(data, now)) && (dark.current || !(busy || place === 'bilan'))
  // On a computer the consultant's plans are always on the board, so nothing opens there.
  const full = wide, beside = full && !parent
  const { news, fresh, readPlans } = useNews(data, night || !yes || (beside && place === 'consigne') ? null : place, night || !yes ? null : reading)
  const person = data?.me.person

  // Picking the phone up again at night brings back the night screen, and in the morning the new night.
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible') { dark.current = true; setLeft(false); if (!location.hash) setDate(yesterday(Date.now())) } }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [])
  useEffect(() => { document.documentElement.classList.toggle('dark-room', night) }, [night])
  useEffect(() => { if (data && yes) void follow(data) }, [data, yes])
  // The server has let go of this phone: it must know, or it would believe it still rings. Never in the consultant's browser, where the subscription is hers.
  const withdrawn = data && parent && !hers() && answerOf(data.consents, data.me.person)?.yes === false
  useEffect(() => { if (withdrawn) void turnOff().catch(() => { /* next opening */ }) }, [withdrawn])
  useEffect(() => { if (person && yes) void followPhone(person).catch(() => { /* next opening */ }) }, [person, yes])

  if (link === 'signed-out') return <SignIn problem={problem} />
  if (!data) return <main class="sign-in"><p>{link === 'offline' ? 'Pas de réseau. L’app s’ouvrira dès qu’il revient.' : 'Ouverture…'}</p></main>
  if (!yes) return <Consent data={data} offline={link === 'offline'} onLook={() => setLook(true)} />
  if (night) return <NightScreen data={data} link={link} kept={kept} problem={problem} now={now} onLeave={() => setLeft(true)} />
  if (place === 'bilan') return <Report data={data} now={now} onClose={close} />

  const last = allNights(data, now).at(-1)!
  const pending = last.coverage === null
  // Nobody had begun to write when last night ended: nothing of it is late, and a parent is not greeted by a debt.
  const first = pending && !data.entries.some((e) => e.start < instant(addDays(last.date, 1), '06:00'))
  const title = parent
    ? first ? 'Bienvenue' : pending ? 'La nuit dernière est à relire' : last.coverage === 'partial' ? 'La nuit dernière est incomplète'
      : last.usable ? 'Tout est noté' : `Il manque l’heure ${last.asleepAt === null ? 'd’endormissement' : 'du lever'}`
    : !data.entries.length ? 'Rien de noté encore' : first ? 'Le suivi commence' : pending ? 'La nuit dernière n’est pas encore relue' : `${last.wakings.length ? count(last.wakings.length) : 'Aucun réveil'} la nuit dernière`
  const review = (night: string) => { setDate(night); open('relire') }
  const onReview = parent ? review : undefined
  const doc = data.docs.find((d) => d.id === reading)
  const plan = data.plans.find((p) => p.id === reading)
  const voice = data.voices.find((v) => v.id === reading)
  const spoken = news.filter((f) => f.kind === 'voice'), written = news.filter((f) => f.kind !== 'voice')
  const toWritten = () => {
    if (written.length === 1 && (written[0]!.kind === 'reply' || written[0]!.asks)) return read(written[0]!.id)
    open('consigne')
  }
  const views: Record<Place, () => ComponentChildren> = {
    relire: () => parent && <Grown id="relire" title={nightName(date)} onClose={close}><Review data={data} now={now} date={date} onDate={setDate} onRead={read} /></Grown>,
    nuits: () => !full && <Grown id="nuits" title="Jours et nuits" onClose={close}><Nights data={data} now={now} onRead={read} onReport={() => open('bilan')} onReview={onReview} /></Grown>,
    fil: () => !full && <Grown id="fil" title="Le fil" onClose={close}><Fil data={data} now={now} onRead={read} /></Grown>,
    consigne: () => !beside && <Grown id="consigne" title="Consignes" onClose={close}><PlanView data={data} now={now} fresh={fresh} onRead={read} /></Grown>,
    voix: () => <Grown id="voix" title="Notes vocales" onClose={close}><Voices data={data} /></Grown>,
    documents: () => <Grown id="documents" title="Documents" onClose={close}><Docs data={data} onRead={read} /></Grown>,
    bilan: () => null,
    reglages: () => <Grown id="reglages" title="Réglages" onClose={close}><Settings data={data} waiting={waiting} /></Grown>,
  }

  return (
    <>
      <header class="top">
        {parent ? <Mark /> : <a class="back" href="/" aria-label="Toutes les familles"><Left /><Mark /></a>}<h1>{!parent && data.child && <small>{data.child}</small>}{title}</h1>
        {link === 'offline' && <p class="net" role="status">{waiting ? `${waiting} saisie${waiting > 1 ? 's' : ''} en attente de réseau` : 'Hors ligne'}</p>}
        <button type="button" class="round" aria-label="Réglages" onClick={() => open('reglages')}><Gear /></button>
      </header>
      {parent && hers() && <p class="notice" role="status"><span>Tu vois ce que voit <b>{person}</b>.</span> <button type="button" class="pill" onClick={() => void asHer()}>Revenir à ma vue</button></p>}
      {!kept && <p class="notice" role="alert">Ce téléphone ne peut pas garder les saisies : laisse l’app ouverte jusqu’à leur envoi.</p>}
      {problem && <p class="notice" role="alert">{problem} <button type="button" class="pill" onClick={dismiss}>Vu</button></p>}
      {/* On a computer, the plans are on the board, with what is new at the top. */}
      {written.length > 0 && !beside && place !== 'consigne' && <p class={written.some((f) => f.kind === 'plan' && !f.asks) ? 'notice is-plan' : 'notice'} role="status">{told(written)} <button type="button" class="pill" onClick={toWritten}>Lire</button></p>}
      {spoken.length > 0 && place !== 'voix' && <p class="notice" role="status">{told(spoken)} <button type="button" class="pill" onClick={() => open('voix')}>Écouter</button></p>}
      <main class={`board ${parent ? 'for-parent' : 'for-coach'} ${full ? 'full' : ''} ${data.entries.length ? '' : 'blank'}`}>
        {!parent && <Visit data={data} now={now} onRead={read} />}
        {parent && <>
          <NowTile data={data} now={now} first={first} />
          <AddTile data={data} now={now} />
          <RelayTile data={data} now={now} />
          {first ? <Tile id="relire" title="La nuit dernière" sub="facultatif" onOpen={() => review(yesterday(now))}><p class="empty">Si tu t’en souviens, tu peux la noter aussi.</p></Tile> : <Tile id="relire" title={pending ? 'À relire' : 'La nuit dernière'} tone={pending ? 'ask' : undefined} onOpen={() => review(yesterday(now))}
            sub={last.wakings.length ? <><b>{count(last.wakings.length)}</b>{pending ? ', à vérifier' : last.coverage === 'partial' ? ', il en manque' : last.longest ? `, ${longestText(last)} d’affilée` : ''}</> : last.coverage === 'complete' ? 'aucun réveil' : 'aucun réveil noté'}>
            <Ribbon night={last} entries={data.entries} mode="settle" now={now} mini />
            {last.asleepAt !== null && <p class="ends">
              <span style={{ left: `${miniX(last.date, last.asleepAt)}%` }}>{hm(last.asleepAt)}</span>
              {last.upAt === null ? <span class="to" style={{ left: '100%' }}>lever ?</span> : <span class="to" style={{ left: `${miniX(last.date, last.upAt)}%` }}>{hm(last.upAt)}</span>}</p>}
          </Tile>}
        </>}
        {full
          ? <section class="tile t-fil"><header class="head"><h2>Le fil</h2></header><div class="in"><Fil data={data} now={now} onRead={read} /></div></section>
          : <Tile id="fil" title="Le fil" sub={shortDate(dateOf(now))} onOpen={() => open('fil')}><FilFace data={data} now={now} count={parent ? 4 : 6} /></Tile>}
        {full
          ? <section class="tile t-nuits"><header class="head"><h2>Jours et nuits</h2></header><div class="in"><Nights data={data} now={now} onRead={read} onReport={() => open('bilan')} onReview={onReview} /></div></section>
          : <Tile id="nuits" title="Jours et nuits" onOpen={() => open('nuits')}><NightsFace data={data} now={now} hours={!parent} /></Tile>}
        {beside
          ? <section class="tile t-consigne"><header class="head"><h2>Consigne</h2></header><div class="in"><PlanView data={data} now={now} fresh={fresh} onRead={read} onSeen={readPlans} /></div></section>
          : <Tile id="consigne" title="Consigne" onOpen={() => open('consigne')}><PlanFace data={data} now={now} />{!parent && <AddPlan data={data} now={now} />}</Tile>}
        <Tile id="voix" title="Notes vocales" onOpen={() => open('voix')}
          sub={loose(data).length > 2 ? `${loose(data).length} en tout` : undefined}><VoicesFace data={data} count={full ? 1 : 2} /></Tile>
        <Tile id="documents" title="Documents" onOpen={() => open('documents')}
          sub={data.docs.length > 3 ? `${data.docs.length} en tout` : undefined}><DocsFace docs={data.docs} onRead={read} /></Tile>
      </main>
      {place && views[place]()}
      {doc && <Reader key={doc.id} doc={doc} mine={parent || doc.author === person} onClose={() => read(null)} />}
      {voice && <VoiceSheet key={voice.id} voice={voice} onClose={() => read(null)} />}
      {plan && <PlanSheet key={plan.id} data={data} plan={plan} answered={written.some((f) => f.id === plan.id && f.kind === 'reply')} onClose={() => read(null)} />}
    </>
  )
}

function SignIn({ problem }: { problem: string | null }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState(problem ?? '')
  const [busy, setBusy] = useState(false)
  return (
    <main class="sign-in">
      <Mark /><h1>Rendormi</h1>
      <p>Colle le lien que ta conseillère t’a envoyé. Une seule fois par appareil.</p>
      <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError((await signIn(value)) ?? ''); setBusy(false) }}>
        <label class="field wide"><span>Ton lien</span>
          <input type="text" autocomplete="off" autocapitalize="off" spellcheck={false} required value={value} onInput={(e) => setValue(e.currentTarget.value)} /></label>
        <p class="error" role="alert">{error}</p>
        <button type="submit" class="act" disabled={busy}>{busy ? 'Vérification…' : 'Ouvrir'}</button>
      </form>
    </main>
  )
}

const typed = <K extends string, V>(o: Record<K, V>) => Object.entries(o) as [K, V][]
function Notifications({ person, parent }: { person: string; parent: boolean }) {
  const { state, said, busy, ready, on, off, mutes, ring } = usePush(person)
  return (
    <section>
      <h2>Notifications</h2>
      <p>Quand quelqu’un d’autre ajoute quelque chose dans le fil, ou modifie une consigne, une notification arrive sur cet appareil. Jamais pour ce que tu fais toi-même, et d’office pas pour les saisies de la nuit : elles réveilleraient celui qui dort.</p>
      {state === 'absent' && <p class="hint">Mets d’abord l’app sur l’écran d’accueil, puis ouvre-la depuis son icône et reviens ici.</p>}
      {state === 'refused' && <p class="hint">Elles sont refusées pour l’instant. Réglages de l’iPhone, Notifications, Rendormi : autorise-les, puis reviens ici.</p>}
      {state === 'off' && <button type="button" class="pill wide" disabled={busy || !ready} onClick={on}>{busy ? 'Activation…' : 'Activer les notifications'}</button>}
      {state === 'on' && <>
        <p>Activées sur cet appareil, pour :</p>
        {typed(RINGS).filter(([k]) => k !== 'relue' || !parent).map(([k, name]) => <label key={k} class="check"><input type="checkbox" checked={!mutes.includes(k)} onChange={(e) => ring(k, e.currentTarget.checked)} /> {name}</label>)}
        <button type="button" class="pill" disabled={busy} onClick={off}>Désactiver</button></>}
      <p class="hint" aria-live="polite">{said}</p>
    </section>
  )
}

/** Asked for by the parent, and shown once: only its fingerprint is kept. */
function ShortcutCode() {
  const [code, setCode] = useState(''), [error, setError] = useState('')
  return <>
    {code ? <p>Ton code raccourci, affiché une seule fois : <code class="code">{code}</code></p>
      : <button type="button" class="pill" onClick={() => {
        setError('')
        void fetch(api('shortcut'), { method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(15_000) }).then(async (r) => { if (!r.ok) throw new Error(); setCode((await r.json() as { code: string }).code) }).catch(() => setError('Ça n’a pas marché. Vérifie le réseau, puis réessaie.'))
      }}>Créer mon code raccourci</button>}
    {!code && <p class="hint">Un nouveau code remplace l’ancien.</p>}
    <p class="error" role="alert">{error}</p>
  </>
}

function Settings({ data, waiting }: { data: Snapshot; waiting: number }) {
  const { fem } = words(), { person } = data.me, parent = data.me.role === 'parent'
  return (
    <>
      <section>
        <h2>Sur l’écran d’accueil</h2>
        {!parent && <p>Pour y avoir toutes tes familles, reviens d’abord à ta <a href="/">liste de familles</a>.</p>}
        <p>Dans Safari, touche les trois points à côté de l’adresse, puis « Partager », descends et choisis « Sur l’écran d’accueil ». Si le bouton Partager est déjà à l’écran, commence par lui.</p>
        <p>{parent ? 'À la première ouverture, l’app redemande ton lien personnel : garde-le sous la main.' : 'À la première ouverture, touche « Se connecter » : ta clé suffit.'}</p>
      </section>
      <Notifications person={person} parent={parent} />
      <Transcription />
      {parent && <section>
        <h2>Le raccourci de nuit</h2>
        <p>Un appui note « réveillé{fem} », le suivant « rendormi{fem} », sans ouvrir l’app.</p>
        <ShortcutCode />
        <ol>
          <li>App Raccourcis : nouveau raccourci, action « Obtenir le contenu de l’URL ».</li>
          <li>URL : <code>{location.origin}{HOME}api/tap</code></li>
          <li>Méthode (Method) : POST.</li>
          <li>En-têtes (Headers) : <b>une seule ligne</b>. À gauche, dans Clé (Key) : <code>Authorization</code>. À droite, dans Texte (Text) : <code>Bearer</code>, une espace, puis ton code raccourci.</li>
          <li>Pour une confirmation, ajoute « Afficher la notification » avec « Contenu de l’URL ».</li>
          <li>Réglages de l’iPhone, Bouton Action : choisis ce raccourci. Sans bouton Action, ajoute-le à l’écran verrouillé.</li>
        </ol>
        <p class="hint">Le code raccourci sait seulement poser un repère : il ne permet pas de lire le journal. Sans réseau, le raccourci échoue ; l’écran de nuit de l’app, lui, garde la saisie.</p>
      </section>}
      <Excel parent={parent} />
      {parent ? <MyConsent data={data} /> : <Copies />}
      <Letter to={api('letter')} parent={parent} title="h2" />
      <section>
        <h2>Cet appareil</h2>
        <p>Connecté en tant que {person}.</p>
        {/* Signed out of one family only, she would face a page that asks for a parent's link, with the others still open. */}
        {!parent ? <a class="pill" href="/">Gérer mes appareils</a> : <button type="button" class="pill danger" onClick={() => {
          if (!waiting || confirm(`${waiting} saisie(s) pas encore envoyée(s) seront perdues. Se déconnecter ?`)) void turnOff().catch(() => undefined).then(signOut)
        }}>Se déconnecter</button>}
        <p class="hint"><a href="/licences.txt" target="_blank" rel="noopener">Les logiciels utilisés et leurs licences</a></p>
      </section>
    </>
  )
}

if (HOME === '/') render(<PracticePage />, document.getElementById('app')!)
else {
  start()
  render(<><App /><Pull refresh={async () => {
    const [ok] = await Promise.all([refresh(), renew().catch(() => { /* no network */ })])
    if (ok) await show()
    return ok
  }} /></>, document.getElementById('app')!)
}
keepUpdated()
