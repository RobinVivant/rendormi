import { useEffect, useState } from 'preact/hooks'
import type { Ring } from '../shared/types.ts'
import { api, keyOf } from './place.ts'

/** `absent`: this browser has none, as Safari on an iPhone before the app is on the Home Screen. */
type Status = 'absent' | 'refused' | 'off' | 'on'

/** Never waits for a background part that did not install. */
const subscription = async () => (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null
const ask = (method: string, body?: object) =>
  fetch(api('push'), { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15_000) })
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

async function status(): Promise<Status> {
  if (!supported()) return 'absent'
  if (Notification.permission === 'denied') return 'refused'
  return Notification.permission === 'granted' && known.get() && await subscription() ? 'on' : 'off'
}

/** What was last told to the server: for whom, at which address, and what stays silent. */
const KNOWN = keyOf('push')
/** Decided on this phone, so it holds without network and follows the phone when its address changes. */
const MUTES = keyOf('push.muets')
/** Until someone chooses: a waking noted by one parent must not wake the other. */
const QUIET: Ring[] = ['nuit']
const muted = (): Ring[] => { try { return (JSON.parse(localStorage.getItem(MUTES) ?? 'null') as Ring[] | null) ?? QUIET } catch { return QUIET } }
const known = { get: () => { try { return localStorage.getItem(KNOWN) } catch { return null } }, set: (v: string) => { try { localStorage.setItem(KNOWN, v) } catch { /* asked again next time */ } } }

const markOf = (person: string, sub: PushSubscription, mutes: Ring[]) => [person, sub.endpoint, ...mutes].join(' ')
/** One at a time, so the last choice made is the last one sent. */
let telling = Promise.resolve()

/** The address of a phone can change, and so can the person whose link it opens. */
export async function followPhone(person: string): Promise<void> {
  if (!supported() || Notification.permission !== 'granted') return
  const sub = await subscription()
  if (!sub) return
  const mutes = muted()
  const mark = markOf(person, sub, mutes)
  // The consultant chooses family by family: a phone that rings for one stays silent for the next until she says so.
  if (!known.get() || known.get() === mark) return
  if (!(await ask('POST', { ...sub.toJSON(), mutes })).ok) throw new Error('push')
  known.set(mark)
}

export async function turnOff(): Promise<void> {
  if (!supported()) return
  const sub = await subscription()
  if (!sub) return
  try { localStorage.removeItem(KNOWN) } catch { /* nothing stored */ }
  const others = Object.keys(localStorage).some((k) => k.startsWith('rendormi.push@'))
  if (!others) await sub.unsubscribe()
  // Without network the server finds out by itself: this address no longer answers.
  await ask('DELETE', { endpoint: sub.endpoint }).catch((e) => { if (others) throw e })
}

/** The browser's own push service can stay silent for ever. */
const within = <T,>(ms: number, p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('too long')), ms))])

export function usePush(person: string) {
  const [state, set] = useState<Status | null>(null)
  const [ready, setReady] = useState<{ key: string; phone: PushManager } | null>(null)
  const [said, say] = useState('')
  const [busy, setBusy] = useState(false)
  const [mutes, setMutes] = useState(muted)
  useEffect(() => {
    void status().then(set, () => set('absent'))
    // Prepared beforehand: the iPhone only shows its question straight from the press.
    if (supported()) void Promise.all([ask('GET'), navigator.serviceWorker.ready]).then(async ([r, { pushManager: phone }]) => { if (r.ok) setReady({ key: ((await r.json()) as { key: string }).key, phone }) }).catch(() => undefined)
  }, [])
  const doing = (what: () => Promise<void>) => () => {
    setBusy(true); say('')
    void what().catch(() => say('Ça n’a pas marché. Vérifie le réseau, puis réessaie.')).then(async () => { set(await status().catch(() => 'absent' as const)); setBusy(false) })
  }
  return {
    state, said, busy, ready: Boolean(ready), mutes,
    ring: (kind: Ring, on: boolean) => {
      const next = on ? mutes.filter((k) => k !== kind) : [...mutes, kind].sort()
      try { localStorage.setItem(MUTES, JSON.stringify(next)) } catch { return say('Ce téléphone ne peut pas garder ce choix.') }
      setMutes(next); say('')
      telling = telling.then(() => followPhone(person)).catch(() => say('Pas de réseau : ce choix partira à la prochaine ouverture de l’app.'))
    },
    on: doing(async () => {
      let sub: PushSubscription
      try { sub = await within(30_000, ready!.phone.subscribe({ userVisibleOnly: true, applicationServerKey: ready!.key })) } catch (e) {
        if (Notification.permission !== 'granted') return
        throw e
      }
      const r = await ask('POST', { ...sub.toJSON(), mutes, hello: true })
      // Nothing half done: a phone the server does not know would wait for nothing.
      if (!r.ok) { await sub.unsubscribe(); throw new Error(String(r.status)) }
      known.set(markOf(person, sub, mutes))
      say(((await r.json()) as { sent: boolean }).sent ? 'Une première notification arrive.' : 'C’est activé, mais la notification d’essai n’est pas partie.')
    }),
    off: doing(turnOff),
  }
}
