import { useEffect, useRef, useState } from 'preact/hooks'
import { deviceOf, handheld } from '../shared/device.ts'
import { MIN, dateOf, dayMonth, hm } from '../shared/time.ts'
import { Check, Key, Laptop, Phone, Right } from './icons.tsx'
import { Sheet } from './ui.tsx'

/** How the consultant gets into her app: her key, and the devices where it is open. */
export interface Device { id: string; name: string | null; at: number; seen: number | null; here: boolean }
export interface Pass { id: string; at: number; name: string | null }

export const ask = (path: string, method = 'GET', body?: object) =>
  fetch(`/api/${path}`, { method, credentials: 'same-origin', signal: AbortSignal.timeout(20_000), headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) })
export const FAILED = 'Ça n’a pas marché. Vérifie le réseau, puis réessaie.'
export const when = (at: number, now: number) => dateOf(at) === dateOf(now) ? `aujourd’hui à ${hm(at)}` : dateOf(at) === dateOf(now - 24 * 60 * MIN) ? `hier à ${hm(at)}` : `le ${dayMonth(dateOf(at))}`
const day = (at: number, now: number) => dateOf(at) === dateOf(now) ? 'aujourd’hui' : `le ${dayMonth(dateOf(at))}`

/** This very device, as it will read in the list. */
export const thisDevice = () => deviceOf(navigator.userAgent, navigator.maxTouchPoints > 1, matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true)
const called = (d: Device) => (d.name ?? (d.here ? thisDevice() : 'Appareil')).split(', ') as [string, string?]

export function Share({ url, what }: { url: string; what: string }) {
  const [said, say] = useState('')
  return (
    <div class="doing">
      {'share' in navigator && <button type="button" class="act" onClick={() => void navigator.share({ title: 'Rendormi', text: what, url }).catch(() => { /* closed without sending */ })}>Envoyer</button>}
      <button type="button" class="pill" onClick={() => void navigator.clipboard.writeText(url).then(() => say('Copié'), () => say('Copie impossible ici : reste appuyé sur le lien.'))}>{said || 'Copier le lien'}</button>
    </div>
  )
}

/** One more device: she points at the square, and this window tells her when it is done. */
function Adding({ site, known, onClose }: { site: string | null; known: Device[]; onClose: () => void }) {
  const [made, setMade] = useState<{ url: string; size: number; square: string } | null>(null), [error, setError] = useState(''), [come, setCome] = useState<Device | null>(null)
  const before = useRef(new Set(known.map((d) => d.id)))
  const link = () => { setError(''); void ask('device', 'POST').then(async (r) => { if (!r.ok) throw new Error(); setMade(await r.json() as { url: string; size: number; square: string }) }).catch(() => setError(FAILED)) }
  useEffect(link, [])
  useEffect(() => {
    if (!made || come) return
    const look = setInterval(() => {
      if (document.visibilityState === 'visible') void ask('devices').then(async (r) => { const d = r.ok && (await r.json() as { devices: Device[] }).devices.find((x) => x.name && !before.current.has(x.id)); if (d) setCome(d) }).catch(() => undefined)
    }, 2_000)
    return () => clearInterval(look)
  }, [made, come])
  if (come) return (
    <Sheet title="C’est fait" onClose={onClose}>
      <p class="good" role="status"><Check /><span><b>{called(come)[0]}</b> est ouvert sur ton cabinet.</span></p>
      <button type="button" class="act" onClick={onClose}>Terminé</button>
    </Sheet>
  )
  return (
    <Sheet title="Ajouter un appareil" onClose={onClose}>
      {site && <p class="tip"><Key /><span>Il utilise le même compte Apple ou Google que celui-ci ? Ta clé y est déjà : ouvre <b>{new URL(site).host}</b> dessus et touche <b>Se connecter</b>.</span></p>}
      {site && <h3>Sinon</h3>}
      <ol class="steps">
        <li>Sur l’autre téléphone, ouvre l’appareil photo.</li>
        <li>Vise ce carré.</li>
        <li>Touche le lien qui apparaît.</li>
      </ol>
      {made ? <svg class="square" viewBox={`0 0 ${made.size} ${made.size}`} role="img" aria-label="Carré à viser avec l’appareil photo"><path d={made.square} /></svg> : !error && <p class="square wait">Un instant…</p>}
      {error && <p class="error" role="alert">{error} <button type="button" class="pill" onClick={link}>Réessayer</button></p>}
      {made && <>
        <p class="hint" role="status">En attente de l’autre appareil…</p>
        <h3>C’est un ordinateur ?</h3>
        <p>Envoie-toi le lien, par e-mail par exemple, et ouvre-le là-bas.</p>
        <Share url={made.url} what="Mon lien pour ouvrir Rendormi sur un autre appareil" />
        <p class="hint">Ce lien ouvre tout ton cabinet. Garde-le pour toi. Il marche une seule fois, pendant 24 heures.</p>
      </>}
    </Sheet>
  )
}

/** What can be done with one device, or with all the others at once. */
function One({ device: d, others, keys, now, onClose, onChange, onOut }: { device: Device | null; others: number; keys: number; now: number; onClose: () => void; onChange: () => void; onOut: () => void }) {
  const [too, setToo] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [what, how] = d ? called(d) : [`Tes ${others} autres appareils`]
  const close = async () => {
    setBusy(true); setError('')
    const r = await ask('device', 'DELETE', d?.here ? undefined : { ...(d ? { id: d.id } : { others: true }), keys: too }).catch(() => null)
    setBusy(false)
    // Already closed from elsewhere: what she wanted is done.
    if (!r || !r.ok && r.status !== 404 && r.status !== 401) return setError(FAILED)
    if (d?.here) onOut(); else { onChange(); onClose() }
  }
  return (
    <Sheet title={what} onClose={onClose}>
      {d && <p class="hint">{[how, d.here ? 'l’appareil que tu utilises' : `utilisé ${when(d.seen ?? d.at, now)}`, `ajouté ${day(d.at, now)}`].filter(Boolean).join(' · ')}</p>}
      {d?.here
        ? <><p>L’app se ferme ici, et rien ne reste sur cet appareil. Tes familles ne changent pas.</p>
          <p>{keys ? 'Pour revenir : « Se connecter », avec ta clé.' : others ? 'Pour revenir, il te faudra un lien, créé depuis un autre de tes appareils.' : <b>C’est ton seul appareil, et tu n’as pas de clé. Crée-la d’abord : sans elle, il faudra repasser par Cloudflare pour revenir.</b>}</p></>
        : <><p>L’app s’y ferme tout de suite. Tes familles, les parents et l’appareil que tu utilises ne changent pas.</p>
          {keys > 0 && <><h3>Et ta clé ?</h3>
            <p>Quelqu’un qui a eu {d ? 'cet appareil' : 'l’un d’eux'} en main a pu s’en servir, ou en créer une autre. Supprime-la par prudence : tu en recréeras une ici ensuite. Tu peux la garder si {d ? 'cet appareil n’a' : 'ces appareils n’ont'} jamais quitté tes mains.</p>
            <label class="check"><input type="checkbox" checked={too} onChange={(e) => setToo(e.currentTarget.checked)} />Supprimer aussi {keys > 1 ? 'mes clés' : 'ma clé'}</label></>}</>}
      <p class="error" role="alert">{error}</p>
      <button type="button" class="pill wide danger" disabled={busy} onClick={() => void close()}>{busy ? 'Un instant…' : d?.here ? 'Me déconnecter ici' : d ? 'Déconnecter cet appareil' : 'Les déconnecter tous'}</button>
    </Sheet>
  )
}

export function Devices({ site, devices, keys, now, onChange, onOut }: { site: string | null; devices: Device[]; keys: Pass[]; now: number; onChange: () => void; onOut: () => void }) {
  const [open, setOpen] = useState<Device | 'others' | 'add' | null>(null), others = devices.filter((d) => !d.here).length
  const shut = () => setOpen(null)
  return (
    <section class="tile devices">
      <header class="head"><h2>Mes appareils</h2></header>
      <ul>{devices.map((d) => {
        const [what, how] = called(d), Shape = handheld(what) ? Phone : Laptop
        return <li key={d.id}><button type="button" onClick={() => setOpen(d)}><Shape /><span><b>{what}</b><small>{d.here ? <><em>Cet appareil</em>{how && `, ${how}`}</> : `${how ? `${how}, ` : ''}${when(d.seen ?? d.at, now)}`}</small></span><Right /></button></li>
      })}</ul>
      <button type="button" class="pill wide" onClick={() => setOpen('add')}>Ajouter un appareil</button>
      {others > 1 && <button type="button" class="quiet" onClick={() => setOpen('others')}>Déconnecter tous les autres</button>}
      {open === 'add' ? <Adding site={keys.length ? site : null} known={devices} onClose={() => { shut(); onChange() }} />
        : open && <One device={open === 'others' ? null : open} others={others} keys={keys.length} now={now} onClose={shut} onChange={onChange} onOut={onOut} />}
    </section>
  )
}

const OPENS = 'Ton visage, ton empreinte ou le code de ton appareil'
/** `made`: she just made it, and comes back from our site. */
export function MyKey({ site, keys, made, now, onMake, onSeen, onChange }: { site: string; keys: Pass[]; made: boolean; now: number; onMake: () => Promise<string>; onSeen: () => void; onChange: () => void }) {
  const [open, setOpen] = useState<Pass | null>(null), [error, setError] = useState('')
  const { host } = new URL(site)
  const make = () => void onMake().then(setError)
  if (!keys.length) return (
    <section class="tile key ask">
      <header class="head"><h2>Crée ta clé</h2></header>
      <p>{OPENS} ouvrira ton cabinet. Pas de mot de passe, pas d’adresse à retenir.</p>
      <button type="button" class="act" onClick={make}>Créer ma clé</button>
      <p class="error" role="alert">{error}</p>
    </section>
  )
  if (made) return (
    <section class="tile key ask" role="status">
      <header class="head"><h2>Ta clé est prête</h2></header>
      <p>La prochaine fois, ici ou sur un autre appareil :</p>
      <ol class="steps"><li>Va sur <b>{host}</b>.</li><li>Touche <b>Se connecter</b>.</li><li>Montre ton visage ou ton empreinte, ou tape le code de ton appareil.</li></ol>
      <button type="button" class="act" onClick={onSeen}>J’ai compris</button>
    </section>
  )
  return (
    <section class="tile devices key">
      <header class="head"><h2>{keys.length > 1 ? 'Mes clés' : 'Ma clé'}</h2></header>
      <ul>{keys.map((k) => <li key={k.id}><button type="button" onClick={() => setOpen(k)}><Key /><span><b>Visage, empreinte ou code</b><small>Créée {day(k.at, now)}{k.name && ` sur ${k.name.split(', ')[0]}`}</small></span><Right /></button></li>)}</ul>
      {open && <Sheet title="Ma clé" onClose={() => setOpen(null)}>
        <p>{OPENS} ouvre ton cabinet :</p>
        <ol class="steps"><li>Va sur <b>{host}</b>.</li><li>Touche <b>Se connecter</b>.</li></ol>
        <h3>Sur quels appareils ?</h3>
        <p>Tous ceux qui utilisent le même compte Apple ou Google que celui où tu l’as créée. Pour les autres, crée une deuxième clé depuis l’appareil en question.</p>
        <button type="button" class="pill wide" onClick={make}>Créer une clé sur cet appareil</button>
        <h3>Tu n’en veux plus ?</h3>
        <p>Elle n’ouvrira plus ton cabinet. Les appareils déjà ouverts le restent.</p>
        <p class="error" role="alert">{error}</p>
        <button type="button" class="pill wide danger" onClick={() => void ask('key', 'DELETE', { id: open.id }).then((r) => { if (!r.ok) throw new Error(); setOpen(null); onChange() }).catch(() => setError(FAILED))}>Supprimer cette clé</button>
      </Sheet>}
    </section>
  )
}
