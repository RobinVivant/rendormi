import { Fragment } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { SPOKEN, type Entry, type Plan, type PlanVersion, type Reply, type Snapshot } from '../shared/types.ts'
import { cueNow } from '../shared/cues.ts'
import { diffWords, type Part } from '../shared/diff.ts'
import { changes, underWay } from '../shared/nights.ts'
import { dateOf, dayMonth, hm, longDate, nightName, nightOf } from '../shared/time.ts'
import { movedFrom, onWaking } from '../shared/timeline.ts'
import { heard, typed } from '../shared/voices.ts'
import { CueSheet } from './cue.tsx'
import { markOf } from './news.ts'
import { send, useStore, words } from './store.ts'
import { Choice, Sheet, useSingle } from './ui.tsx'
import { Said, Say, useHeld } from './voice.tsx'

/** What was taken out is struck through and what was put in is highlighted, so colour is never alone. */
export function Diff({ parts }: { parts: Part[] }) {
  return <>{parts.map((p, i) => {
    const words = p.text.trimEnd()
    const Tag = p.type === 'out' ? 'del' : 'ins'
    return <Fragment key={i}>{p.type === 'same' ? words : <Tag>{words}</Tag>}{p.text.slice(words.length) || (i < parts.length - 1 ? ' ' : '')}</Fragment>
  })}</>
}

/** Always above the plans: under a whole programme, nobody would scroll down to it. */
export function AddPlan({ data, now }: { data: Snapshot; now: number }) {
  const [adding, add] = useState<'plan' | 'question' | null>(null)
  // The night screen goes on saying the words of another plan: asked at once, or the parents would read the old ones at 3 am.
  const [added, setAdded] = useState<string | null>(null), cue = cueNow(data.cues)
  const next = cue && cue.planId !== added ? data.plans.find((p) => p.id === added) : undefined
  return <>
    <div class="adders">
      <button type="button" class="pill" onClick={() => add('plan')}>Ajouter une consigne</button>
      <button type="button" class="pill" onClick={() => add('question')}>Poser une question</button>
    </div>
    {adding && <PlanForm from={dateOf(now)} question={adding === 'question'} onAdded={setAdded} onClose={() => add(null)} />}
    {next && !adding && <CueSheet data={data} plan={next} still={cue!.text} onClose={() => setAdded(null)} />}
  </>
}

/** « On garde jusqu'à mardi, puis on en parle. » */
function untilWords(until: string): string {
  const today = dateOf(Date.now())
  return until > today ? `Jusqu’au ${longDate(until)}, puis bilan` : until === today ? 'Bilan aujourd’hui' : `Bilan prévu le ${longDate(until)}`
}
/** The waking a question is about, as long as it is there. */
const wakingOf = (p: Plan, entries: Entry[]) => entries.find((e) => e.id === p.about)

/** Written or changed since the plans were last opened. */
const newly = (p: Plan, fresh: string[]) => fresh.includes(p.id) ? 'Nouvelle' : p.log.slice(1).some((v) => fresh.includes(markOf(p.id, v.at))) ? 'Modifiée' : ''

const List = ({ plans, entries = [], fresh = [], onRead }: { plans: Plan[]; entries?: Entry[]; fresh?: string[]; onRead: (id: string) => void }) => <ul class="plans">{plans.map((p) => {
  const said = p.replies.at(-1), on = wakingOf(p, entries), tag = newly(p, fresh)
  return <li key={p.id} class={p.asks || p.done ? '' : 'is-plan'}><button type="button" onClick={() => onRead(p.id)}><time>{dayMonth(p.from)}</time><span>{tag && <em>{tag}</em>}{on && `${onWaking(on.start)} : `}{p.text}</span>
    {p.until && !p.done && <small>{untilWords(p.until)}</small>}
    {said && <small>{p.replies.length > 1 && `${p.replies.length} réponses. `}<b>{said.author}</b> : {said.text}</small>}</button></li>
})}</ul>

/** What was answered since this was last opened, in full and before all the rest: under a long plan, nobody would find it. */
export function Answers({ data, fresh, onRead, onSeen }: { data: Snapshot; fresh: string[]; onRead: (id: string) => void; /** Where nothing opens or closes, she says herself that she has read them. */ onSeen?: () => void }) {
  const said = heard(data).plans.flatMap((p) => p.replies.filter((r) => r.author !== data.me.person && fresh.includes(markOf(p.id, r.at))).map((r) => ({ p, r }))).sort((a, b) => b.r.at - a.r.at)
  return said.length ? <section><div class="with"><h2>{said.length > 1 ? 'Nouvelles réponses' : 'Nouvelle réponse'}</h2>{onSeen && <button type="button" class="quiet" onClick={onSeen}>C’est lu</button>}</div>{said.map(({ p, r }) => <Answer key={r.id} plan={p} reply={r} onRead={onRead} />)}</section> : null
}
export const Answer = ({ plan, reply, onRead }: { plan: Plan; reply: Reply; onRead: (id: string) => void }) => <button type="button" class="asked-here answer" onClick={() => onRead(plan.id)}>
  <span><b>{reply.author}</b> : {reply.text}</span><small>{plan.asks ? 'À la question' : 'Sur la consigne'} : {plan.text}</small></button>

export const Asker = ({ plan, onRead }: { plan: Plan; onRead: (id: string) => void }) => <button type="button" class="asked-here answer" onClick={() => onRead(plan.id)}><span><b>{plan.author}</b> demande : {plan.text}</span></button>

/** Asked, and nobody else has answered yet. */
export const waits = (p: Plan) => Boolean(p.asks) && !p.replies.some((r) => r.author !== p.author)

/** The ones that wait come before everything else, the others after the plans. */
export function Questions({ data, onRead, waiting = false }: { data: Snapshot; onRead: (id: string) => void; waiting?: boolean }) {
  const plans = heard(data).plans.filter((p) => p.asks && waits(p) === waiting).sort((a, b) => (b.log[0]?.at ?? 0) - (a.log[0]?.at ?? 0))
  return plans.length ? <section><h2>{waiting ? 'Questions en attente' : 'Questions'}</h2><List plans={plans} entries={data.entries} onRead={onRead} /></section> : null
}

/** What was asked about a waking, and what was answered, where the waking is read. */
export function Asked({ data, ids, onRead }: { data: Snapshot; ids: string[]; onRead: (id: string) => void }) {
  const plans = heard(data).plans.filter((p) => p.about && ids.includes(p.about))
  return <>{plans.map((p) => {
    const said = p.replies.at(-1)
    return <button key={p.id} type="button" class="asked-here" onClick={() => onRead(p.id)}><b>{p.author}</b> : {p.text}<small>{said ? <><b>{said.author}</b> : {said.text}</> : 'Pas encore de réponse'}</small></button>
  })}</>
}

/** Several plans finished in one go: after a few days, most of what is listed no longer holds. */
function Sorting({ plans, onDone }: { plans: Plan[]; onDone: () => void }) {
  const [over, set] = useState<string[]>([])
  return (
    <>
      <p class="hint">Coche celles qui ne valent plus. Elles iront dans « Terminées » avec leur historique, et peuvent être reprises.</p>
      <ul class="plans sorting">{plans.map((p) => <li key={p.id} class="is-plan"><label>
        <input type="checkbox" checked={over.includes(p.id)} onChange={(e) => set(e.currentTarget.checked ? [...over, p.id] : over.filter((id) => id !== p.id))} /><span>{p.text}</span></label></li>)}</ul>
      <div class="actions"><button type="button" class="act" disabled={!over.length} onClick={() => { send(...over.map((planId) => ({ type: 'plan.mark' as const, planId, done: true }))); onDone() }}>
        {over.length > 1 ? `Terminer ${over.length} consignes` : 'Terminer la consigne'}</button></div>
    </>
  )
}

/** Out of the way, never out of reach. */
export function Over({ data, onRead }: { data: Snapshot; onRead: (id: string) => void }) {
  const plans = changes(heard(data).plans).filter((p) => p.done).sort((a, b) => b.done!.at - a.done!.at)
  return plans.length ? <details><summary>Terminées ({plans.length})</summary><List plans={plans} onRead={onRead} /></details> : null
}

export function Plans({ data, fresh, onRead }: { data: Snapshot; fresh: string[]; onRead: (id: string) => void }) {
  const [sorting, sort] = useState(false)
  const plans = underWay(heard(data).plans).sort((a, b) => Number(Boolean(newly(b, fresh))) - Number(Boolean(newly(a, fresh))) || b.from.localeCompare(a.from))
  return (
    <section>
      <div class="with"><h2>En ce moment</h2>{plans.length > 1 && <button type="button" class="quiet" onClick={() => sort(!sorting)}>{sorting ? 'Annuler' : 'Faire le tri'}</button>}</div>
      {!plans.length ? <p class="empty">Aucune consigne. Dater chaque changement permet de comparer avant et après.</p>
        : sorting && plans.length > 1 ? <Sorting plans={plans} onDone={() => sort(false)} /> : <List plans={plans} fresh={fresh} onRead={onRead} />}
    </section>
  )
}

/** One plan in full, and everything it said before. Opened for an answer, it shows the answer, however long the plan. */
export function PlanSheet({ data, plan, answered, onClose }: { data: Snapshot; plan: Plan; answered?: boolean; onClose: () => void }) {
  const [editing, edit] = useState(false)
  const [picking, pick] = useState(false)
  // « Terminer » turns into « Reprendre » under the finger: a double press must not undo itself.
  const single = useSingle(String(Boolean(plan.done)))
  const cue = cueNow(data.cues), shown = cue?.planId === plan.id, on = wakingOf(plan, data.entries)
  const [first, ...changes] = plan.log
  const all = useRef<HTMLDivElement>(null)
  // An answer being written, or just said, is not lost to a finger beside the window.
  const [answer, setAnswer] = useState(''), held = useHeld()
  const leave = () => { if ((!answer.trim() && !held.any()) || confirm('Abandonner ta réponse ?')) onClose() }
  const finish = () => { if (plan.done || !shown || confirm('Terminer cette consigne ? Sa phrase quittera aussi l’écran de nuit des parents.')) single(() => send({ type: 'plan.mark', planId: plan.id, done: !plan.done })) }
  useEffect(() => { if (answered) all.current!.querySelector('.replies li:last-child')?.scrollIntoView({ block: 'center' }) }, [])
  return (
    <Sheet title={plan.asks ? 'Question' : 'Consigne'} onClose={leave}>
      <div ref={all} class={plan.asks ? 'plan' : 'plan is-plan'}>
        {!plan.asks && <p class="hint">À partir de la nuit du {longDate(plan.from)}</p>}
        {on && <p class="hint">{onWaking(on.start)}, {nightName(nightOf(on.start)).toLowerCase()}</p>}
        {typed(plan.text) && <p class="words">{plan.text}</p>}
        <Said about={[plan.id]} />
        {plan.done ? <p class="hint">Terminée par {plan.done.author}, {when(plan.done)}</p> : plan.until && !plan.asks && <p class="hint">{untilWords(plan.until)}</p>}
        {/* What most come for is right under the words. Whatever changes them for everyone comes after. */}
        <Replies plan={plan} person={data.me.person} text={answer} set={setAnswer} held={held} />
        {!plan.asks && !plan.done && <>
          <h3>La phrase de la nuit</h3>
          {shown && <p class="cue">{cue!.text}</p>}
          <button type="button" class="pill" onClick={() => pick(true)}>{shown ? 'Changer la phrase' : 'En choisir une dans cette consigne'}</button>
        </>}
        <h3>{plan.asks ? 'Cette question' : 'Cette consigne'}</h3>
        <div class="doing">
          <button type="button" class="pill" onClick={() => edit(true)}>Modifier</button>
          {!plan.asks && <button type="button" class="pill" onClick={finish}>{plan.done ? 'Reprendre' : 'Terminer pour tous'}</button>}
        </div>
        {first && <>
          <h3>Historique</h3>
          <ol class="log-plan">
            {changes.map((v, i) => <Change key={v.at} v={v} was={plan.log[i]!} />).reverse()}
            <li><p><b>Ajoutée par {first.author}</b> <time>{when(first)}</time></p>{changes.length > 0 && <p class="words">{first.text}</p>}</li>
          </ol>
        </>}
      </div>
      {editing && <PlanForm plan={plan} from={plan.from} shown={shown} onClose={() => edit(false)} />}
      {picking && <CueSheet data={data} plan={plan} onClose={() => pick(false)} />}
    </Sheet>
  )
}

/** Asked in a plan, answered in the same place. */
function Replies({ plan, person, text, set, held }: { plan: Plan; person: string; text: string; set: (words: string) => void; held: ReturnType<typeof useHeld> }) {
  return (
    <>
      {plan.replies.length > 0 && <><h3>Réponses</h3><ol class="log-plan replies">{plan.replies.map((r) => <li key={r.id}>
        <p><b>{r.author}</b> <time>{when(r)}</time>{r.author === person && <button type="button" class="quiet" onClick={() => {
          if (confirm('Supprimer cette réponse ?')) send({ type: 'reply.delete', planId: plan.id, replyId: r.id })
        }}>Supprimer</button>}</p>
        {typed(r.text) && <p class="words">{r.text}</p>}<Said about={[r.id]} within={typed(r.text) ? 'words' : 'alone'} /></li>)}</ol></>}
      <form class="reply" onSubmit={async (e) => {
        e.preventDefault()
        await held.finish()
        if (!text.trim() && !held.any()) return
        const replyId = crypto.randomUUID()
        send({ type: 'reply.put', planId: plan.id, replyId, text: text.trim() || SPOKEN })
        held.send(replyId)
        set('')
      }}>
        <label class="field wide"><span>Répondre</span><textarea rows={2} maxLength={2000} value={text} onInput={(e) => set(e.currentTarget.value)} /></label>
        <Say held={held} />
        <button type="submit" class="pill" disabled={!text.trim() && !held.any()}>Envoyer la réponse</button>
      </form>
    </>
  )
}

const when = (v: { at: number }) => `${dayMonth(dateOf(v.at))} à ${hm(v.at)}`
function Change({ v, was }: { v: PlanVersion; was: PlanVersion }) {
  const moved = movedFrom(was, v)
  return (
    <li><p><b>Modifiée par {v.author}</b> <time>{when(v)}</time></p>
      {moved.length > 0 && <p class="moved"><Diff parts={moved} /></p>}
      {was.text !== v.text && <p class="words"><Diff parts={diffWords(was.text, v.text)} /></p>}</li>
  )
}

/** `about`: the waking a question is asked from. `shown`: some of its words are on the night screen. */
export function PlanForm({ plan, from, question = Boolean(plan?.asks), about, shown, onAdded, onClose: close }: { plan?: Plan; from: string; question?: boolean; about?: { id: string; start: number }; shown?: boolean; /** Told of a new plan that is written. */ onAdded?: (id: string) => void; onClose: () => void }) {
  // What this person saw when they started. The plan can change under the form, and only what they changed here is theirs to send.
  const seen = useRef({ from, text: typed(plan?.text), asks: question, until: plan?.until ?? '' }).current
  const [next, set] = useState(seen)
  const thing = next.asks ? 'question' : 'consigne'
  const held = useHeld()
  const onClose = held.leave(close)
  const [sure, ask] = useState(false)
  // An empty date shows today's in grey on an iPhone, as if it were set: it is only there once wanted.
  const [dated, date] = useState(Boolean(seen.until))
  const coach = useStore().data?.me.role === 'coach', { il, fem } = words()
  return (
    <Sheet title={plan ? `Modifier la ${thing}` : about ? onWaking(about.start) : `Nouvelle ${thing}`} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault()
        await held.finish()
        const id = plan?.id ?? crypto.randomUUID()
        const text = plan && next.text === seen.text ? plan.text : next.text.trim() || (held.any() || plan?.text === SPOKEN ? SPOKEN : '')
        if (!text) return
        const from = plan && next.from === seen.from ? plan.from : next.from, asks = plan && next.asks === seen.asks ? Boolean(plan.asks) : next.asks
        if (text !== plan?.text || from !== plan.from || asks !== Boolean(plan.asks)) send({ type: 'plan.put', plan: { id, from, text, asks, about: about?.id } })
        const until = next.asks ? '' : next.until
        if (until !== seen.until) send({ type: 'plan.mark', planId: id, until: until || null })
        held.send(id)
        close()
        if (!plan && !next.asks && text !== SPOKEN) onAdded?.(id)
      }}>
        {plan && <Choice label="Consigne ou question" options={{ consigne: 'Consigne', question: 'Question' }} value={thing} onChange={(x) => set({ ...next, asks: x === 'question' })} />}
        {!next.asks && <div class="fields">
          <label class="field"><span>À partir de la nuit du</span><input type="date" required value={next.from} onInput={(e) => set({ ...next, from: e.currentTarget.value })} /></label>
          {dated ? <label class="field"><span>Bilan le (facultatif)</span><input type="date" min={next.from} value={next.until} onInput={(e) => set({ ...next, until: e.currentTarget.value })} /></label>
            : <button type="button" class="pill" onClick={() => date(true)}>Fixer un bilan</button>}
        </div>}
        <label class="field wide"><span>{next.asks ? 'Ta question' : 'Ce qui change'}</span><textarea rows={4} required={!held.any() && plan?.text !== SPOKEN} maxLength={2000} placeholder={about ? `Rendormi${fem} comment ?` : next.asks ? `Comment s’est-${il} rendormi${fem} à 3 h ?` : `Posé${fem} éveillé${fem} au coucher`} value={next.text} onInput={(e) => set({ ...next, text: e.currentTarget.value })} /></label>
        <Say about={plan && [plan.id]} held={held} />
        {shown && <p class="hint">Si le texte change, sa phrase quitte l’écran de nuit : il faudra la choisir à nouveau.</p>}
        <div class="foot">
        {sure && <p class="hint" role="alert">Elle sera effacée pour tout le monde, avec son historique, ses réponses et ses phrases de la nuit.</p>}
        <div class="actions">
          {/* As for a night: a double press on « Supprimer » lands on « Garder ». */}
          {sure ? <>
            <button key="yes" type="button" class="pill danger" onClick={() => { send({ type: 'plan.delete', planId: plan!.id }); close() }}>Oui, supprimer</button>
            <button key="keep" type="button" class="act" onClick={() => ask(false)}>Garder</button>
          </> : <>
            <button key="save" type="submit" class="act">{plan ? 'Enregistrer' : next.asks ? 'Envoyer la question' : coach ? 'Envoyer la consigne' : 'Ajouter la consigne'}</button>
            {plan && <button key="remove" type="button" class="pill danger" onClick={() => ask(true)}>Supprimer</button>}
          </>}
        </div>
        </div>
      </form>
    </Sheet>
  )
}
