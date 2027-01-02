import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { agreed, answerOf } from '../shared/consent.ts'
import { dateOf, hm, longDate } from '../shared/time.ts'
import type { Consent } from '../shared/types.ts'
import type { Visits } from '../shared/visit.ts'
import { Devices, FAILED, MyKey, Share, ask, when, type Device, type Pass } from './devices.tsx'
import { Mark } from './icons.tsx'
import { HomeScreen, thisDevice } from './install.tsx'
import { AS_HER, keyOf, markHers } from './place.ts'
import { Saver, everyJournal } from './excel.tsx'
import { BringFamily, Coming, packFamily } from './move.tsx'
import { Letter } from './letter.tsx'
import { Choice, WIDE, useScreen } from './ui.tsx'

/** The consultant's first page: her families, those who wrote since her last visit first. `girl`: null until she has chosen. */
interface Family { id: string; child: string; girl: boolean | null; parents: string[]; at: number; last: number | null; night: boolean; seen: number; asks: number; asker: string | null; said: { author: string; at: number; kind: 'reply' | 'voice' } | null; consents: Consent[] }
/** `latest`: a version newer than this one, if there is one, and what it brings. */
interface Practice { name: string; version: string; latest: { version: string; title: string } | null; installer: string | null; keys: Pass[]; devices: Device[]; families: Family[]; /** From a file, and not finished. */ coming: { id: string; child: string; at: number }[] }
interface Link { person: string; url: string }

/** Kept on this device by the family's own page. */
const visited = (id: string, me: string): number => {
  try { return (JSON.parse(localStorage.getItem(keyOf(`visite.${me}`, id)) ?? 'null') as Visits | null)?.last ?? 0 } catch { return 0 }
}
/** What she has not read yet, here or on another of her devices. The invented family never calls for her. */
const EXAMPLE = 'Exemple'
function newsOf(f: Family, me: string) {
  const read = Math.max(visited(f.id, me), f.seen), example = f.child === EXAMPLE
  const said = !example && f.said && f.said.at > read ? f.said : null
  // A question waits for her until she answers it, read or not.
  const no = f.parents.filter((p) => answerOf(f.consents, p)?.yes === false)
  const waits = no.length ? `${no.join(' et ')} ${no.length > 1 ? 'ont retiré leur' : 'a retiré son'} accord` : example || !f.asks ? '' : f.asks > 1 ? `${f.asks} questions attendent ta réponse` : `${f.asker} attend ta réponse`
  return { example, fresh: !example && f.last !== null && f.last > read, calls: waits || (said ? `${said.author} ${said.kind === 'voice' ? 'a laissé une note vocale' : 'a répondu'}` : '') }
}
/** Hers to be able to show: who said yes, and when. */
function Consents({ family: f }: { family: Family }) {
  return (
    <div class="field agreed"><span>L’accord des parents</span>
      <ul>{f.parents.map((p) => { const last = answerOf(f.consents, p), at = last && `le ${longDate(dateOf(last.at))} ${dateOf(last.at).slice(0, 4)} à ${hm(last.at)}`
        return <li key={p}><b>{p}</b> {!last ? 'n’a pas encore répondu' : !last.yes ? `a retiré son accord ${at}` : agreed(f.consents, p) ? `a accepté ${at}` : 'doit relire ce qui a changé'}</li> })}</ul>
      {f.parents.some((p) => answerOf(f.consents, p)?.yes === false) && <small>Arrête de noter, et vois avec la famille s’il faut effacer le journal.</small>}</div>
  )
}
/** A family that left leaves nothing on this device either. */
const forget = (id: string) => { try { for (const k of Object.keys(localStorage)) if (k.startsWith('rendormi.') && k.endsWith(`@${id}`)) localStorage.removeItem(k) } catch { /* nothing stored */ } }

/** Shown once: only their fingerprints are kept. */
function Links({ child, links, again, onDone }: { child: string; links: Link[]; /** In place of one that was lost. */ again?: boolean; onDone: () => void }) {
  const [one] = links, several = links.length > 1
  return (
    <section class="tile links" aria-live="polite">
      <header class="head"><h2>{again ? `Un nouveau lien pour ${one!.person}` : `${child} : ${several ? 'les liens à envoyer' : 'le lien à envoyer'}`}</h2></header>
      <p>{several ? <>Envoie à chacun <b>le sien</b>, en message privé.</> : <>Envoie-le à <b>{one!.person}</b>, en message privé.</>} Qui a le lien a le journal. {several ? 'Ils ne s’affichent' : 'Il ne s’affiche'} qu’une fois, et tu pourras en refaire un depuis la fiche de l’enfant.</p>
      {links.map((l) => <div key={l.person} class="link-of"><h3>{l.person}</h3><code>{l.url}</code><Share url={l.url} what={`${l.person}, voici ton lien personnel pour le journal de ${child}. Garde-le pour toi.`} /></div>)}
      <button type="button" class="pill wide" onClick={onDone}>C’est envoyé</button>
    </section>
  )
}

/** Every screen and every message speaks of the child: only she can say how. */
const Called = ({ value, onChange, children }: { value: boolean | null; onChange: (girl: boolean) => void; children?: ComponentChildren }) => (
  <div class="field called"><span>Dans le journal, l’app dit</span>
    <Choice label="Elle ou il" options={{ elle: 'Elle s’endort', il: 'Il s’endort' }} value={value === null ? null : value ? 'elle' : 'il'} onChange={(x) => onChange(x === 'elle')} />
    {children}</div>
)

function Add({ first, me, children: known, onAdded, onStopped }: { first: boolean; me: string; children: string[]; onStopped: () => void; onAdded: (child: string, links: Link[]) => void }) {
  const [open, setOpen] = useState(false)
  const [child, setChild] = useState(''), [girl, setGirl] = useState<boolean | null>(null), [one, setOne] = useState(''), [two, setTwo] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const add = async (body: object, called: string) => {
    setBusy(true); setError('')
    try {
      const r = await ask('families', 'POST', body)
      const answer = await r.json() as { links: Link[]; error?: string }
      if (!r.ok) setError(r.status === 400 ? `${answer.error}.` : FAILED)
      else { setOpen(false); setChild(''); setGirl(null); setOne(''); setTwo(''); onAdded(called, answer.links) }
    } catch { setError(FAILED) }
    setBusy(false)
  }
  if (!open) return (
    <div class="adders">
      <button type="button" class={first ? 'act' : 'pill wide'} disabled={busy} onClick={() => setOpen(true)}>Ajouter une famille</button>
      {first && <button type="button" class="pill" disabled={busy} onClick={() => void add({ example: true }, 'Exemple')}>{busy ? 'Un instant…' : 'Voir une famille d’exemple'}</button>}
      <BringFamily me={me} known={known} onDone={onAdded} onStopped={onStopped} />
      <p class="error" role="alert">{error}</p>
    </div>
  )
  return (
    <form class="tile" onSubmit={(e) => { e.preventDefault(); if (girl === null) return setError('Choisis « Elle s’endort » ou « Il s’endort ».'); void add({ child, girl, parents: [one, two].filter((p) => p.trim()) }, child.trim()) }}>
      <header class="head"><h2>Nouvelle famille</h2></header>
      <label class="field"><span>Prénom de l’enfant</span><input required maxLength={40} value={child} onInput={(e) => setChild(e.currentTarget.value)} /></label>
      <Called value={girl} onChange={(x) => { setGirl(x); setError('') }} />
      <div class="fields two">
        <label class="field"><span>Un parent</span><input required maxLength={40} value={one} onInput={(e) => setOne(e.currentTarget.value)} /></label>
        <label class="field"><span>L’autre, si besoin</span><input maxLength={40} value={two} onInput={(e) => setTwo(e.currentTarget.value)} /></label>
      </div>
      <p class="hint">En ouvrant son lien, chaque parent lit ce que devient le journal et donne son accord.</p>
      <p class="error" role="alert">{error}</p>
      <div class="actions"><button type="submit" class="act" disabled={busy}>{busy ? 'Un instant…' : 'Créer les liens'}</button><button type="button" class="pill" onClick={() => setOpen(false)}>Annuler</button></div>
    </form>
  )
}

function Card({ family: f, me, now, version, onLinks, onChange, onGone }: { family: Family; me: string; version: string; now: number; onLinks: (child: string, links: Link[]) => void; onChange: () => void; onGone: () => void }) {
  const [error, setError] = useState('')
  const { example, fresh, calls } = newsOf(f, me), written = f.last !== null && `${fresh && !calls ? 'Du nouveau' : 'Dernière saisie'} ${when(f.last, now)}`
  const missing = f.parents.filter((p) => !answerOf(f.consents, p))
  const [moving, setMoving] = useState('')
  const call = async (girl: boolean) => {
    if (girl === f.girl) return
    const r = await ask(`families/${f.id}`, 'POST', { girl }).catch(() => null)
    setError(r?.ok ? '' : FAILED)
    if (r?.ok) onChange()
  }
  const renew = async (person: string) => {
    if (!confirm(`Créer un nouveau lien pour ${person} ? L’ancien s’arrête tout de suite, sur tous ses appareils.`)) return
    const r = await ask(`families/${f.id}/link`, 'POST', { person }).catch(() => null)
    if (r?.ok) onLinks(f.child, (await r.json() as { links: Link[] }).links); else setError(FAILED)
  }
  const erase = async () => {
    if (!confirm(`Effacer la famille de ${f.child} ? Le journal, les notes vocales et les documents disparaissent pour tout le monde. On ne peut pas revenir en arrière.`)) return
    const r = await ask(`families/${f.id}`, 'DELETE').catch(() => null)
    if (r?.ok) { forget(f.id); onGone() } else setError(FAILED)
  }
  return (
    <li class={`tile family ${calls ? 'ask' : fresh ? 'fresh' : ''}`}>
      <a href={`/f/${f.id}/${AS_HER}`}>
        <h2>{f.child}</h2>
        {example ? <p>Une famille inventée, pour essayer</p> : <>
          <p class="news">{calls || written || 'Rien de noté encore'}</p>
          {f.last !== null && <p class="hint">{calls ? written : f.night ? 'La nuit dernière est relue.' : 'La nuit dernière n’est pas encore relue.'}</p>}
          {missing.length > 0 && <p class="hint">Accord attendu : {missing.join(' et ')}.</p>}</>}
      </a>
      <details>
        <summary><span>{f.parents.join(' et ')}</span><small>Liens et réglages</small></summary>
        <Called value={f.girl} onChange={(girl) => void call(girl)}>{f.girl === null && <small>Pas encore choisi : pour l’instant, l’app dit « il ».</small>}</Called>
        {!example && <Consents family={f} />}
        <div class="doing">{f.parents.map((p) => <button key={p} type="button" class="pill" onClick={() => void renew(p)}>Nouveau lien pour {p}</button>)}
          <button type="button" class="pill danger" onClick={() => void erase()}>Effacer cette famille</button></div>
        {!example && <div class="field moving"><span>Changer de compte Cloudflare</span>
          <p class="hint">Toute la famille dans un fichier .rendormi : historique, notes vocales, photos et documents. Il s’importe dans l’app d’un autre compte.</p>
          <Saver label="Exporter la famille" failed="La famille n’est pas sortie en entier, donc rien n’est enregistré. Vérifie le réseau, puis réessaie." make={() => packFamily(f, version, setMoving).finally(() => setMoving(''))} />
          {moving && <p class="hint" role="status">{moving}</p>}
          <p class="hint">Ce fichier parle d’un enfant et n’a pas de mot de passe : ne l’envoie pas par e-mail, et efface-le après. La famille reste ici tant que tu ne l’effaces pas.</p></div>}
        <p class="error" role="alert">{error}</p>
      </details>
    </li>
  )
}

/** When this device last kept all the journals. */
const SAVED = 'rendormi.copie'
const savedOn = () => { try { return Number(localStorage.getItem(SAVED)) || null } catch { return null } }
/** The daily copies stay on her account. This one leaves it. */
function Everything({ families, now }: { families: Family[]; now: number }) {
  const [step, setStep] = useState(0), [last, setLast] = useState(savedOn), ids = families.filter((f) => f.child !== EXAMPLE).map((f) => f.id)
  if (!ids.length) return null
  return (
    <details class="tile about all">
      <summary>Garder une copie ailleurs</summary>
      <p>L’app fait déjà des copies de secours, mais sur ton compte Cloudflare. Si tu le perdais, elles partiraient avec. De temps en temps, garde {ids.length > 1 ? `tes ${ids.length} journaux` : 'ton journal'} sur ton appareil.</p>
      <Saver label={ids.length > 1 ? 'Tout télécharger' : 'Télécharger'} failed="Un journal n’a pas répondu, donc rien n’est enregistré. Vérifie le réseau, puis réessaie." make={async () => {
        try { const file = await everyJournal(ids, setStep); try { localStorage.setItem(SAVED, String(Date.now())) } catch { /* not remembered */ } setLast(Date.now()); return file } finally { setStep(0) }
      }} />
      {step > 0 && <p class="hint" role="status">Journal {step} sur {ids.length}</p>}
      <p class="hint">{last ? `La dernière depuis cet appareil : ${when(last, now)}. ` : ''}Un fichier Excel par famille, sans les photos, les PDF ni les enregistrements. Il parle d’enfants : range-le avec soin.</p>
    </details>
  )
}

/** Where she proves who she is: our site, which sends her back here with an answer only this app can check. */
const doorOf = (site: string, more: Record<string, string> = {}) => `${site}/connexion?${new URLSearchParams({ app: location.origin, ...more })}`

function Come({ said, onIn }: { said: string; onIn: (link: string) => Promise<string | null> }) {
  const [value, setValue] = useState(''), [error, setError] = useState(said), [busy, setBusy] = useState(false)
  const [site, setSite] = useState<string | null>(null), [typing, type] = useState(false)
  useEffect(() => { void fetch('/api/health').then((r) => r.json()).then((h: { site?: string | null }) => { setSite(h.site ?? null); type(!h.site) }, () => type(true)) }, [])
  if (site && !typing) return (
    <main class="sign-in">
      <Mark /><h1>Rendormi</h1>
      <p>Ta clé ouvre ton cabinet : ton visage, ton empreinte ou le code de ton appareil.</p>
      <p class="error" role="alert">{error}</p>
      <a class="act" href={doorOf(site)}>Se connecter</a>
      <button type="button" class="pill wide" onClick={() => { setError(''); type(true) }}>J’ai un lien</button>
      <p class="hint">Parent ? Ouvre plutôt le lien que ta conseillère t’a envoyé.</p>
    </main>
  )
  return (
    <main class="sign-in">
      <Mark /><h1>Rendormi</h1>
      <p>Colle ton lien. Pour en avoir un : sur un appareil déjà ouvert, touche « Ajouter un appareil ».</p>
      <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError((await onIn(value)) ?? ''); setBusy(false) }}>
        <label class="field wide"><span>Ton lien</span><input type="text" autocomplete="off" autocapitalize="off" spellcheck={false} required value={value} onInput={(e) => setValue(e.currentTarget.value)} /></label>
        <p class="error" role="alert">{error}</p>
        <button type="submit" class="act" disabled={busy}>{busy ? 'Vérification…' : 'Ouvrir'}</button>
      </form>
      {site && <button type="button" class="pill wide" onClick={() => type(false)}>Me connecter avec ma clé</button>}
      <p class="hint">Parent ? Ouvre plutôt le lien que ta conseillère t’a envoyé.</p>
    </main>
  )
}

export function PracticePage() {
  const [data, set] = useState<Practice | null>(null)
  const [out, setOut] = useState<string | null>(null), [offline, setOffline] = useState(false)
  const [links, setLinks] = useState<{ child: string; links: Link[]; again?: boolean } | null>(null)
  /** Her list with the family just added. Adding another moves once it is there, which would empty whatever she had opened in it. */
  const listed = useRef<Promise<void>>(Promise.resolve())
  const wide = useScreen(WIDE)
  const [made, setMade] = useState(false)
  const load = async () => {
    try {
      const r = await ask(`practice?on=${encodeURIComponent(thisDevice())}`)
      if (r.status === 401) { markHers(false); return setOut((was) => was ?? '') }
      if (!r.ok) throw new Error()
      set(await r.json() as Practice); setOut(null); setOffline(false); markHers(true)
    } catch { setOffline(true) }
  }
  /** `c`: a link that opens one device. `p`: the key she just made on the site, kept with it. `a`: what her key answered. */
  const claim = async (link: string): Promise<string | null> => {
    const said = new URLSearchParams(link.trim().split('#').at(-1)!), proof = said.get('a')
    const r = await ask('claim', 'POST', proof ? { proof } : { code: said.get('c') ?? link.trim(), pass: said.get('p') ?? undefined, on: thisDevice() }).catch(() => null)
    if (!r) return 'Pas de réseau, réessaie dans un instant.'
    if (!r.ok) return proof ? 'Cette clé n’ouvre plus ce cabinet. Crées-en une autre depuis un appareil déjà ouvert, ou utilise un lien.' : 'Ce lien a déjà servi, est trop ancien, ou n’est pas complet.'
    setMade(Boolean(said.get('p')))
    await load()
    return null
  }
  useEffect(() => {
    const code = location.hash.match(/^#([ca]=\S+)$/)?.[1]
    // The secret leaves the address bar and the history at once.
    if (code) history.replaceState(null, '', '/')
    // Opened again on the same device, a used link changes nothing: she is already in.
    void (code ? claim(code).then(async (e) => { if (e) { setOut(e); await load() } }) : load())
    const back = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', back)
    addEventListener('pageshow', back)
    const again = () => { if (/^#[ca]=/.test(location.hash)) location.reload() }
    addEventListener('hashchange', again)
    return () => { document.removeEventListener('visibilitychange', back); removeEventListener('pageshow', back); removeEventListener('hashchange', again) }
  }, [])

  if (out !== null) return <Come key={out} said={out} onIn={claim} />
  if (!data) return <main class="sign-in"><p>{offline ? 'Pas de réseau. La page s’ouvrira dès qu’il revient.' : 'Ouverture…'}</p></main>
  const now = Date.now(), { families, name, installer, version, latest } = data
  /** Who waits for her, then who wrote, then the others. The example is never in the way. */
  const rank = (f: Family) => { const { example, fresh, calls } = newsOf(f, name); return example ? -1 : calls ? 2 : Number(fresh) }
  const sorted = [...families].sort((a, b) => rank(b) - rank(a) || (b.last ?? b.at) - (a.last ?? a.at))
  /** Off to the site to make her key, with a link that brings her back in once. */
  const makeKey = () => ask('device', 'POST').then(async (r) => {
    if (!r.ok) return FAILED
    location.href = `${doorOf(installer!, { nom: name })}#${(await r.json() as { url: string }).url.split('#')[1]}`
    return ''
  }, () => FAILED)
  const signedOut = () => { for (const f of families) forget(f.id); markHers(false); setOut('') }
  const key = installer && <MyKey site={installer} keys={data.keys} made={made} now={now} onMake={makeKey} onSeen={() => setMade(false)} onChange={() => void load()} />
  /** Until she has seen how it works, it comes before anything else. */
  const first = !data.keys.length || made
  const add = !links && <Add first={!families.length} me={name} children={families.map((f) => f.child)} onStopped={() => void load()} onAdded={(child, l) => { setLinks({ child, links: l }); listed.current = load(); scrollTo(0, 0) }} />
  const update = installer && `${installer}/?maj=${encodeURIComponent(location.origin)}&de=${version}`
  return (
    <>
      <header class="top"><Mark /><h1>{name}</h1>{offline && <p class="net" role="status">Hors ligne</p>}</header>
      {update && latest && <p class="notice news" role="status"><span><b>Une nouvelle version est prête</b>{latest.title}</span> <a class="pill" href={update}>Découvrir</a></p>}
      <main class={`board practice ${families.length ? 'some' : ''}`}>
        <div>
        {links && <Links {...links} onDone={() => void listed.current.then(() => setLinks(null))} />}
        {!families.length && !links && <section class="tile"><h2>Bienvenue</h2><p>Ajoute ta première famille : tu obtiens un lien pour chaque parent, à lui envoyer. Rien à installer pour eux.</p></section>}
        {first && key}
        {/* Under six families, nobody would find it on a phone. */}
        {!wide && families.length > 0 && add}
        {data.coming.map((f) => <Coming key={f.id} family={f} now={now} onGone={() => void load()} />)}
        {families.length > 0 && <ul class="families">{sorted.map((f) => <Card key={f.id} family={f} me={name} version={version} now={now} onLinks={(child, l) => { setLinks({ child, links: l, again: true }); scrollTo(0, 0) }} onChange={() => void load()} onGone={() => void load()} />)}</ul>}
        </div>
        <div>
        {(wide || !families.length) && add}
        <Devices site={installer} devices={data.devices} keys={data.keys} now={now} onChange={() => void load()} onOut={signedOut} />
        {!first && key}
        <Everything families={families} now={now} />
        <details class="tile about">
          <summary>Mon app</summary>
          <h3>Version {version}</h3>
          <p>L’app et les données sont sur ton compte Cloudflare, dans l’Union européenne. Personne d’autre n’y a accès.</p>
          {update && (latest ? <><p>{latest.title}.</p><a class="pill" href={update}>Découvrir et mettre à jour</a></> : <p>Quand une nouvelle version sort, un bouton apparaît ici.</p>)}
          <HomeScreen parent={false} title="h3" />
          <Letter to="/api/letter" parent={false} title="h3" />
          <p class="hint"><a href="/licences.txt" target="_blank" rel="noopener">Les logiciels utilisés et leurs licences</a></p>
        </details>
        </div>
      </main>
    </>
  )
}
