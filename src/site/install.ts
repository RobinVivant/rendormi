import { createHash, randomBytes } from 'node:crypto'
import { DurableObject } from 'cloudflare:workers'
import { PATIENCE, Stopped, giveUp, judge, place, signsOf, whole, type Account, type Placed, type Signs, type Step, type Watch } from '../installer/cloudflare.ts'
import { arrive, depart, type Trip } from '../installer/oauth.ts'
import { unpacked, type Packed } from '../installer/release.ts'
import { borrow } from '../installer/temporary.ts'
import { european } from '../worker/europe.ts'
import { REFUSED } from './book.ts'
import { clientOf, netOf, type Env } from './env.ts'

const HOUR = 3600_000
/** Asked together, so that what Cloudflare allows one passage to ask is never reached. */
const ROUNDS = 5
/** Before an authorization that could not be given back is given back again. */
const AGAIN = 60_000, LATER = 15 * 60_000, OWED = 24 * HOUR

interface Job {
  how: 'essai' | 'compte'
  origin: string
  practice?: string
  /** Where we write to her, kept in our book once the app is there. */
  email?: string
  /** What is left to do, one passage each. `loin`: she is on Cloudflare's page. */
  stage: 'loin' | 'compte' | 'pose' | 'attente' | 'fini'
  step: Step
  trip?: Trip
  granted?: string
  account?: Account
  /** The secret of her opening link. */
  code: string
  /** What tells her app from another when it passes on a problem. */
  letterKey: string
  placed?: Placed
  signs?: Signs
  watch?: Watch
  stopped?: { message: string; code: string }
  /** A trial: where she makes it hers, shown once she asks to keep it, and when it disappears. */
  keep?: string
  kept?: boolean
  until?: number
  /** When everything here is forgotten. */
  end: number
}
/** What the page shows. Only told to the browser that asked, see `hers` in `index.ts`. */
export interface Followed { step: Step; stopped?: Job['stopped']; link?: string; updated?: boolean; trial?: boolean; keep?: string; until?: number; practice?: string }

/**
 * One installation, from her first press to an app that answers. It goes on by itself, one passage after another, even if she closes the page.
 * What it is trusted with, Cloudflare's authorization first, is forgotten as soon as it ends, and the rest an hour later. It never sees a family.
 */
export class Install extends DurableObject<Env> {
  #net = netOf(this.env)
  #read = () => this.ctx.storage.get<Job>('job')
  #keep = (job: Job) => this.ctx.storage.put('job', job)
  #next = (at = Date.now()) => this.ctx.storage.setAlarm(at)
  #book = () => european(this.env.SALES, 'caisse', this.env)
  #new = (job: Pick<Job, 'how' | 'origin' | 'practice' | 'email' | 'stage' | 'trip'>): Job => ({ ...job, step: 'espace', code: randomBytes(32).toString('base64url'), letterKey: randomBytes(24).toString('base64url'), end: Date.now() + HOUR })

  async trial(origin: string, practice: string): Promise<void> {
    await this.#keep(this.#new({ how: 'essai', origin, practice, stage: 'compte' }))
    await this.#next()
  }
  /** Where she goes to authorize. Nothing starts before she comes back. */
  async leave(origin: string, state: string, practice?: string, email?: string): Promise<string | null> {
    const client = clientOf(this.env)
    if (!client) return null
    const { url, trip } = depart(client, `${origin}/retour`, state)
    await this.#keep(this.#new({ how: 'compte', origin, practice, email, stage: 'loin', trip }))
    await this.#next(Date.now() + HOUR)
    return url
  }
  /** The way back works once. */
  async back(granted: string): Promise<boolean> {
    const job = await this.#read()
    if (job?.stage !== 'loin') return false
    await this.#keep({ ...job, granted, stage: 'compte' })
    await this.#next()
    return true
  }
  async follow(): Promise<Followed | null> {
    const job = await this.#read()
    if (!job || (job.stage === 'fini' && Date.now() >= job.end)) return null
    const { step, stopped, placed, code, until, how, kept, keep } = job
    return { step, stopped, until, trial: how === 'essai', ...(kept && { keep }), ...(job.stage === 'fini' && !stopped && placed && { link: `${placed.origin}/#c=${code}`, updated: placed.updated, practice: placed.practice }) }
  }
  /** A trial becomes hers: it is in our book like any other, and the way to claim it is told. */
  async claim(): Promise<{ keep: string } | { message: string }> {
    const job = await this.#read()
    if (!job?.keep || !job.account || job.stage !== 'fini' || job.stopped) return { message: 'Cet essai est terminé. Recommencez.' }
    if (job.kept) return { keep: job.keep }
    const no = await this.#book().open(job.account.id)
    if (no) return { message: REFUSED[no] }
    await this.#told(job)
    await this.#keep({ ...job, kept: true })
    return { keep: job.keep }
  }

  /** One passage. Interrupted, it is taken up again from the same stage, and each of them can be done twice. */
  async alarm(): Promise<void> {
    const job = await this.#read()
    if (!job) return
    if (job.stage === 'fini' || job.stage === 'loin') {
      if (Date.now() >= job.end) {
        // The rest is told to nobody any more. An authorization still waits to be given back, and our desk hears of one that never could.
        if (this.#owes(job) && !await this.#free(job)) {
          if (Date.now() < job.end + OWED) return this.#next(Date.now() + LATER)
          await this.#book().stopped('autorisation-non-rendue').catch(() => console.error('book'))
        }
        return this.ctx.storage.deleteAll()
      }
      if (await this.#free(job)) await this.#keep(job)
      return this.#next(this.#owes(job) ? Math.min(job.end, Date.now() + AGAIN) : job.end)
    }
    try {
      if (await this.#pass(job)) await this.#over(job)
    } catch (e) {
      // The reason only: an error can quote an authorization.
      if (!(e instanceof Stopped)) console.error('install', job.stage, e instanceof Error ? e.name : 'unknown')
      job.stopped = e instanceof Stopped ? { message: e.message, code: e.code } : { message: 'Une erreur imprévue a tout arrêté. Réessayez.', code: `imprévu-${job.stage}` }
      await this.#over(job)
    }
    await this.#keep(job)
    await this.#next(job.stage as Job['stage'] !== 'fini' ? Date.now() : this.#owes(job) ? Date.now() + AGAIN : job.end)
  }
  /** Our own book: which practice, where, in which version. Never a word about its families. Her app is there whatever becomes of this line. */
  #told({ account, placed, email, signs, letterKey }: Job) { return this.#book().installed(account!.id, { name: placed!.practice ?? '', email, origin: placed!.origin, version: signs?.version ?? VERSION, letterKey, updated: placed!.updated }).catch(() => console.error('book')) }
  #owes = ({ stage, how, account }: Job) => stage === 'fini' && how === 'compte' && Boolean(account?.token)
  /** Gives back the authorization, and forgets it only then: nobody else could. Answers whether that changed anything. */
  async #free(job: Job): Promise<boolean> {
    const client = clientOf(this.env)
    if (!this.#owes(job) || !client || !await arrive.back(this.#net, client, job.account!.token)) return false
    job.account = { id: job.account!.id, token: '' }
    return true
  }
  /** The authorization is given back, whatever happened. */
  async #over(job: Job) {
    job.stage = 'fini'
    job.end = Math.max(job.until ?? 0, Date.now() + HOUR)
    await this.#free(job)
    if (job.stopped) await this.#book().stopped(job.stopped.code).catch(() => console.error('book'))
    if (job.how === 'essai' && job.account) job.account = { id: job.account.id, token: '' }
    job.granted = job.trip = job.signs = job.email = undefined
  }

  /** Answers whether it was the last one. */
  async #pass(job: Job): Promise<boolean> {
    if (job.stage === 'compte') {
      if (job.how === 'essai') {
        const { keep, until, ...account } = await borrow(this.#net, true)
        Object.assign(job, { account, keep, until })
      } else {
        const client = clientOf(this.env)
        // Written down at once: what she granted serves only once, and interrupted here, nobody could give it back.
        if (!job.account) {
          if (!client || !job.trip || !job.granted) throw new Stopped('Cloudflare n’a pas confirmé l’autorisation. Recommencez depuis le début.', 'retour')
          job.account = await arrive(this.#net, client, `${job.origin}/retour`, job.trip, job.granted)
          await this.#keep(job)
        }
        const no = await this.#book().open(job.account.id)
        if (no) throw new Stopped(REFUSED[no], `limite-${no}`)
      }
      job.stage = 'pose'
    } else if (job.stage === 'pose') {
      const part = async (name: string) => { const r = await this.env.ASSETS.fetch(`${job.origin}/paquet/${name}`); if (!r.ok) throw new Error(`paquet ${r.status}`); return r }
      const release = unpacked(await (await part('liste.json')).json() as Packed, new Uint8Array(await (await part('app.bin')).arrayBuffer()))
      job.placed = await place(this.#net, job.account!, {
        release, practice: job.practice, claim: createHash('sha256').update(job.code).digest('hex'), letterKey: job.letterKey,
        // An app looks for its next versions here, once this page has a real address.
        installer: job.origin.startsWith('https://') ? job.origin : undefined,
        onStep: (step) => { job.step = step; void this.#keep({ ...job }) },
      })
      Object.assign(job, { signs: signsOf(release), stage: 'attente', step: 'verification', watch: { since: 0, limit: Date.now() + (job.placed.updated ? PATIENCE.next : PATIENCE.first) } })
    } else {
      for (let i = 0; i < ROUNDS; i++) {
        const is = judge(job.watch!, await whole(this.#net, job.placed!.origin, job.signs!, job.code), this.env.STAND_IN ? 0 : PATIENCE.steady)
        if (is === 'ready') { if (job.how === 'compte') await this.#told(job); return true }
        if (is === 'failed') throw await giveUp(this.#net, job.account!, job.placed!)
        await new Promise((next) => setTimeout(next, PATIENCE.every))
      }
    }
    return false
  }
}
