import { useEffect, useState } from 'preact/hooks'
import { MIN, dateOf, dayMonth, hm } from '../shared/time.ts'
import type { Visits } from '../shared/visit.ts'
import { Mark } from './icons.tsx'
import { AS_HER, keyOf, markHers } from './place.ts'

/** The consultant's first page: her families, those who wrote since her last visit first. */
interface Family { id: string; child: string; parents: string[]; at: number; last: number | null; night: boolean }
/** `latest`: a version newer than this one, if there is one. */
interface Practice { name: string; version: string; latest: string | null; installer: string | null; access: boolean; families: Family[] }
interface Link { person: string; url: string }

const ask = (path: string, method = 'GET', body?: object) =>
  fetch(`/api/${path}`, { method, credentials: 'same-origin', signal: AbortSignal.timeout(20_000), headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) })
const FAILED = 'Ça n’a pas marché. Vérifie le réseau, puis réessaie.'

/** Kept on this device by the family's own page. */
const visited = (id: string, me: string): number => {
  try { return (JSON.parse(localStorage.getItem(keyOf(`visite.${me}`, id)) ?? 'null') as Visits | null)?.last ?? 0 } catch { return 0 }
}
/** A family that left leaves nothing on this device either. */
const forget = (id: string) => { try { for (const k of Object.keys(localStorage)) if (k.startsWith('rendormi.') && k.endsWith(`@${id}`)) localStorage.removeItem(k) } catch { /* nothing stored */ } }

const when = (at: number, now: number) => dateOf(at) === dateOf(now) ? `aujourd’hui à ${hm(at)}` : dateOf(at) === dateOf(now - 24 * 60 * MIN) ? `hier à ${hm(at)}` : `le ${dayMonth(dateOf(at))}`

function Share({ url, what }: { url: string; what: string }) {
  const [said, say] = useState('')
  return (
    <div class="doing">
      {'share' in navigator && <button type="button" class="act" onClick={() => void navigator.share({ title: 'Rendormi', text: what, url }).catch(() => { /* closed without sending */ })}>Envoyer</button>}
      <button type="button" class="pill" onClick={() => void navigator.clipboard.writeText(url).then(() => say('Copié'), () => say('Copie impossible ici : reste appuyé sur le lien.'))}>{said || 'Copier le lien'}</button>
    </div>
  )
}

/** Shown once: only their fingerprints are kept. */
function Links({ child, links, onDone }: { child: string; links: Link[]; onDone: () => void }) {
  return (
    <section class="tile links" aria-live="polite">
      <header class="head"><h2>{links.length > 1 ? `Les liens pour ${child}` : `Le nouveau lien de ${links[0]!.person}`}</h2></header>
      <p>Envoie à chacun <b>le sien</b>, en message privé. Qui a le lien a le journal. Ils ne seront plus affichés ensuite.</p>
      {links.map((l) => <div key={l.person} class="link-of"><h3>{l.person}</h3><code>{l.url}</code><Share url={l.url} what={`${l.person}, voici ton lien personnel pour le journal de ${child}. Garde-le pour toi.`} /></div>)}
      <button type="button" class="pill wide" onClick={onDone}>C’est envoyé</button>
    </section>
  )
}

function Add({ first, onAdded }: { first: boolean; onAdded: (child: string, links: Link[]) => void }) {
  const [open, setOpen] = useState(false)
  const [child, setChild] = useState(''), [one, setOne] = useState(''), [two, setTwo] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const add = async (body: object, called: string) => {
    setBusy(true); setError('')
    try {
      const r = await ask('families', 'POST', body)
      const answer = await r.json() as { links: Link[]; error?: string }
      if (!r.ok) setError(r.status === 400 ? `${answer.error}.` : FAILED)
      else { setOpen(false); setChild(''); setOne(''); setTwo(''); onAdded(called, answer.links) }
    } catch { setError(FAILED) }
    setBusy(false)
  }
  if (!open) return (
    <div class="adders">
      <button type="button" class="act" disabled={busy} onClick={() => setOpen(true)}>Ajouter une famille</button>
      {first && <button type="button" class="pill" disabled={busy} onClick={() => void add({ example: true }, 'Exemple')}>{busy ? 'Un instant…' : 'Voir une famille d’exemple'}</button>}
      <p class="error" role="alert">{error}</p>
    </div>
  )
  return (
    <form class="tile" onSubmit={(e) => { e.preventDefault(); void add({ child, parents: [one, two].filter((p) => p.trim()) }, child.trim()) }}>
      <header class="head"><h2>Nouvelle famille</h2></header>
      <label class="field"><span>Prénom de l’enfant</span><input required maxLength={40} value={child} onInput={(e) => setChild(e.currentTarget.value)} /></label>
      <div class="fields two">
        <label class="field"><span>Un parent</span><input required maxLength={40} value={one} onInput={(e) => setOne(e.currentTarget.value)} /></label>
        <label class="field"><span>L’autre, si besoin</span><input maxLength={40} value={two} onInput={(e) => setTwo(e.currentTarget.value)} /></label>
      </div>
      <p class="error" role="alert">{error}</p>
      <div class="actions"><button type="submit" class="act" disabled={busy}>{busy ? 'Un instant…' : 'Créer les liens'}</button><button type="button" class="pill" onClick={() => setOpen(false)}>Annuler</button></div>
    </form>
  )
}

function Card({ family: f, me, now, onLinks, onGone }: { family: Family; me: string; now: number; onLinks: (child: string, links: Link[]) => void; onGone: () => void }) {
  const [error, setError] = useState('')
  const fresh = f.last !== null && f.last > visited(f.id, me)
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
    <li class={`tile family ${fresh ? 'ask' : ''}`}>
      <a href={`/f/${f.id}/${AS_HER}`}>
        <h2>{f.child}</h2>
        <p>{f.last === null ? 'Rien de noté encore' : `${fresh ? 'Du nouveau' : 'Dernière saisie'} ${when(f.last, now)}`}</p>
        <p class="hint">{f.last !== null && (f.night ? 'La nuit dernière est relue.' : 'La nuit dernière n’est pas encore relue.')}</p>
      </a>
      <details>
        <summary>{f.parents.join(' et ')}</summary>
        <div class="doing">{f.parents.map((p) => <button key={p} type="button" class="pill" onClick={() => void renew(p)}>Nouveau lien pour {p}</button>)}
          <button type="button" class="pill danger" onClick={() => void erase()}>Effacer cette famille</button></div>
        <p class="error" role="alert">{error}</p>
      </details>
    </li>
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
      <p>Ton visage, ton empreinte ou le code de ton appareil ouvre ton cabinet.</p>
      <p class="error" role="alert">{error}</p>
      <a class="act" href={doorOf(site)}>Se connecter</a>
      <button type="button" class="pill wide" onClick={() => { setError(''); type(true) }}>J’ai un lien d’ouverture</button>
      <p class="hint">Parent ? Ouvre plutôt le lien que ta conseillère t’a envoyé.</p>
    </main>
  )
  return (
    <main class="sign-in">
      <Mark /><h1>Rendormi</h1>
      <p>Colle ton lien d’ouverture. Il sert une seule fois : pour un autre appareil, crée-en un depuis celui qui marche déjà.</p>
      <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError((await onIn(value)) ?? ''); setBusy(false) }}>
        <label class="field wide"><span>Ton lien</span><input type="password" autocomplete="off" required value={value} onInput={(e) => setValue(e.currentTarget.value)} /></label>
        <p class="error" role="alert">{error}</p>
        <button type="submit" class="act" disabled={busy}>{busy ? 'Vérification…' : 'Ouvrir'}</button>
      </form>
      {site && <button type="button" class="pill wide" onClick={() => type(false)}>Se connecter autrement</button>}
      <p class="hint">Parent ? Ouvre plutôt le lien que ta conseillère t’a envoyé.</p>
    </main>
  )
}

export function PracticePage() {
  const [data, set] = useState<Practice | null>(null)
  const [out, setOut] = useState<string | null>(null), [offline, setOffline] = useState(false)
  const [links, setLinks] = useState<{ child: string; links: Link[] } | null>(null)
  const [device, setDevice] = useState(''), [alone, setAlone] = useState('')
  const load = async () => {
    try {
      const r = await ask('practice')
      if (r.status === 401) { markHers(false); return setOut((was) => was ?? '') }
      if (!r.ok) throw new Error()
      set(await r.json() as Practice); setOut(null); setOffline(false); markHers(true)
    } catch { setOffline(true) }
  }
  /** `c`: a link that opens one device. `p`: the access she just made on the site, kept with it. `a`: what her access answered. */
  const claim = async (link: string): Promise<string | null> => {
    const said = new URLSearchParams(link.trim().split('#').at(-1)!), proof = said.get('a')
    const r = await ask('claim', 'POST', proof ? { proof } : { code: said.get('c') ?? link.trim(), pass: said.get('p') ?? undefined }).catch(() => null)
    if (!r) return 'Pas de réseau, réessaie dans un instant.'
    if (!r.ok) return proof ? 'Cet accès n’ouvre plus ce cabinet. Recrée-le depuis un appareil déjà ouvert, ou utilise un lien d’ouverture.' : 'Ce lien a déjà servi, ou n’est pas complet.'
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
  const fresh = (f: Family) => Number(f.last !== null && f.last > visited(f.id, name))
  const sorted = [...families].sort((a, b) => fresh(b) - fresh(a) || (b.last ?? b.at) - (a.last ?? a.at))
  /** Off to the site to make her access, with a link that brings her back in once. */
  const makeAccess = () => void ask('device', 'POST').then(async (r) => {
    if (!r.ok) throw new Error()
    location.href = `${doorOf(installer!, { nom: name })}#${(await r.json() as { url: string }).url.split('#')[1]}`
  }).catch(() => setAlone(FAILED))
  const update = installer && `${installer}/?maj=${encodeURIComponent(location.origin)}`
  return (
    <>
      <header class="top"><Mark /><h1>{name}</h1>{offline && <p class="net" role="status">Hors ligne</p>}</header>
      {update && latest && <p class="notice" role="status">Une nouvelle version est prête. <a class="pill" href={update}>Mettre à jour</a></p>}
      {installer && !data.access && <p class="notice" role="status"><span>Retrouve ton app depuis rendormi.com, avec ton visage ou ton empreinte.</span> <button type="button" class="pill" onClick={makeAccess}>Créer mon accès</button></p>}
      <main class={`board practice ${families.length ? 'some' : ''}`}>
        <div>
        {links && <Links {...links} onDone={() => setLinks(null)} />}
        {!families.length && !links && <section class="tile"><h2>Bienvenue</h2><p>Ajoute ta première famille : tu obtiens un lien pour chaque parent, à lui envoyer. Rien à installer pour eux.</p></section>}
        {families.length > 0 && <ul class="families">{sorted.map((f) => <Card key={f.id} family={f} me={name} now={now} onLinks={(child, l) => { setLinks({ child, links: l }); scrollTo(0, 0) }} onGone={() => void load()} />)}</ul>}
        </div>
        <div>
        {!links && <Add first={!families.length} onAdded={(child, l) => { setLinks({ child, links: l }); void load(); scrollTo(0, 0) }} />}
        <details class="tile about">
          <summary>Mon app</summary>
          {installer && <><h3>Mon accès</h3>
            <p>{data.access ? 'Sur rendormi.com, « Se connecter » ouvre ton app avec ton visage, ton empreinte ou le code de ton appareil.' : 'Avec un accès, tu retrouves ton app depuis rendormi.com, sans garder son adresse.'}</p>
            <button type="button" class="pill" onClick={makeAccess}>{data.access ? 'En créer un autre' : 'Créer mon accès'}</button></>}
          <h3>Un autre appareil</h3>
          <p>Un lien ouvre un appareil, une seule fois, dans les 24 heures.</p>
          {device ? <><code>{device}</code><Share url={device} what="Mon lien d’ouverture Rendormi" /></>
            : <button type="button" class="pill" onClick={() => void ask('device', 'POST').then(async (r) => { if (r.ok) setDevice((await r.json() as { url: string }).url) }).catch(() => undefined)}>Créer un lien d’ouverture</button>}
          <h3>Un téléphone perdu</h3>
          <p>Ferme l’app sur tous tes appareils, sauf celui-ci. Les parents ne voient aucune différence.{data.access && ' Ton accès s’arrête aussi : recrée-le ensuite.'}</p>
          <button type="button" class="pill" onClick={() => { if (confirm('Déconnecter tous tes autres appareils ? Il leur faudra un nouveau lien d’ouverture.')) void ask('device', 'DELETE', { others: true }).then((r) => { setAlone(r.ok ? 'C’est fait : seul cet appareil est connecté.' : FAILED); if (r.ok) { setDevice(''); void load() } }, () => setAlone(FAILED)) }}>Déconnecter les autres</button>
          <p class="hint" role="status">{alone}</p>
          <h3>Version {version}</h3>
          <p>L’app et les données sont sur ton compte Cloudflare, dans l’Union européenne. Personne d’autre n’y a accès.</p>
          {update && (latest ? <a class="pill" href={update}>Mettre à jour</a> : <p>Quand une nouvelle version sort, un bouton apparaît ici.</p>)}
          <h3>Cet appareil</h3>
          <button type="button" class="pill danger" onClick={() => { if (confirm('Se déconnecter de cet appareil ? Il faudra un nouveau lien d’ouverture.')) void ask('device', 'DELETE').then((r) => { if (!r.ok && r.status !== 401) return setAlone(FAILED); for (const f of families) forget(f.id); markHers(false); setOut('') }, () => setAlone(FAILED)) }}>Se déconnecter</button>
          <p class="hint"><a href="/licences.txt" target="_blank" rel="noopener">Les logiciels et les modèles utilisés, et leurs licences</a></p>
        </details>
        </div>
      </main>
    </>
  )
}
