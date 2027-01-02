import { Fragment } from 'preact'
import { useLayoutEffect, useState } from 'preact/hooks'
import { cueOf } from '../shared/cues.ts'
import type { Amount, Meal, Plan, Snapshot } from '../shared/types.ts'
import { buildDays, milkTotal, type Day, type Stretch } from '../shared/days.ts'
import { AMOUNTS, FOLLOWED, MEALS, MOODS, TAGS, WOKE, type Settle } from '../shared/types.ts'
import { HOUR, addDays, dateOf, dayMonth, duration, hm, nightName, nightOf, shortDate } from '../shared/time.ts'
import { METRICS, aroundPlan, buildNights, changes, median, rolling, summarize, unclear, underWay, type Metric, type Night } from '../shared/nights.ts'
import { mlOf } from '../shared/milk.ts'
import { longestText, wakingLine } from '../shared/summary.ts'
import { noteWords } from '../shared/timeline.ts'
import type { Waking } from '../shared/wakings.ts'
import { Tonight } from './cue.tsx'
import { Needs } from './needs.tsx'
import { AddPlan, Answers, Asked, Over, PlanForm, Plans, Questions, waits } from './plans.tsx'
import { Arrow } from './icons.tsx'
import { heard } from '../shared/voices.ts'
import { Hours, MiniHours, Ribbon, Seg, useWidth, type Mode } from './ui.tsx'
import { yesterday } from './edit.tsx'
import { words } from './store.ts'

const VIEWS: Record<'days' | Mode, string> = { days: 'Journées', settle: 'Nuits', naps: 'Siestes', food: 'Repas' }
const num = (x: number) => String(x).replace('.', ',')
const how = (s: Settle[]) => s.map((x) => words().settles[x].toLowerCase()).join(', ')
const plural = (n: number, w: string) => `${num(n)} ${w}${n >= 2 ? 's' : ''}`

const legendOf = (fem: string): Record<Mode, [string, string][]> => ({
  settle: [['sleep', 'Sommeil'], ['wake-aided', `Réveil, rendormi${fem} avec aide`], ['wake-alone', `Réveil, rendormi${fem} seul${fem}`], ['wake-unknown', 'Réveil, non précisé'], ['miss', 'Non noté']],
  naps: [['nap', 'Sieste'], ['dim', 'Nuit'], ['miss', 'Non noté']],
  food: [['dot meal', 'Repas'], ['dot milk', 'Lait'], ['dim', 'Sommeil'], ['miss', 'Non noté']],
})
const COLUMN: Record<Mode, string> = { settle: 'avec aide, plus long bloc', naps: 'siestes · dernier éveil', food: 'laits la nuit' }

/** The figures of a night: the one that matters, then the one under it. */
function cell(n: Night, mode: Mode): [string, string?] {
  if (mode === 'naps') return [n.napMs === null ? '–' : `${duration(n.napMs)} · ${n.lastWindow === null ? '–' : duration(n.lastWindow)}`]
  if (!n.usable) return [n.coverage === null ? 'à relire' : 'partiel']
  if (mode === 'food') return [num(n.nightMilks.length)]
  // One waking without a noted ending makes the split unknown, and the number of wakings stays.
  return [n.wakings.length ? `${METRICS.aided(n) ?? '?'} sur ${n.wakings.length}` : '0', n.longest ? `${n.longest.atLeast ? '≥ ' : ''}${duration(n.longest.ms)}` : undefined]
}

/** `onReview`: opens the morning pass on a night, for whoever may correct it. */
export function Nights({ data: noted, now, onRead, onReport, onReview }: { data: Snapshot; now: number; onRead: (id: string) => void; onReport: () => void; onReview?: (night: string) => void }) {
  const data = heard(noted)
  // Her own way of reading: a line a day. The parents look for progress first.
  const [view, setView] = useState<'days' | Mode>(data.me.role === 'coach' ? 'days' : 'settle')
  const [span, setSpan] = useState<'14' | '30' | 'tout'>('14')
  const unit = view === 'days' || view === 'naps' ? 'jours' : 'nuits', coach = data.me.role === 'coach' && data.entries.length > 0, long = allNights(data, now).length > 30
  const days = span === 'tout' ? Infinity : Number(span)
  return (
    <>
      <div class="controls">
        <Seg label="Ce qu’on regarde" options={VIEWS} value={view} onChange={setView} />
        <Seg label="Période" options={{ 14: `14 ${unit}`, 30: `30 ${unit}`, ...(long && { tout: 'Tout' }) } as Record<'14' | '30' | 'tout', string>} value={span} onChange={setSpan} />
      </div>
      {/* Hers to hand over at the end of a follow-up. For the parents, it stays under the nights. */}
      {coach && <button type="button" class="pill wide" onClick={onReport}>Bilan à imprimer, semaine par semaine</button>}
      {!data.entries.length ? <p class="empty">Les nuits apparaîtront ici dès la première saisie.</p> : view === 'days' ? <Days data={data} now={now} span={days} /> : <ByNight data={data} now={now} span={days} mode={view} onRead={onRead} onReview={onReview} />}
      {!coach && data.entries.length > 0 && <button type="button" class="pill wide" onClick={onReport}>Bilan à imprimer, semaine par semaine</button>}
    </>
  )
}

/** The first of the last `span` days, whatever was noted before. */
const since = (to: string, span: number) => span === Infinity ? '' : addDays(to, 1 - span)

const Figure = ({ of: [main, under] }: { of: [string, string?] }) => <>{main}{under && <small>{under}</small>}</>

function ByNight({ data, now, span, mode, onRead, onReview }: { data: Snapshot; now: number; span: number; mode: Mode; onRead: (id: string) => void; onReview?: (night: string) => void }) {
  const [picked, pick] = useState<string | null>(null)
  const to = yesterday(now)
  const all = allNights(data, now)
  const asked = since(to, span)
  const nights = all.filter((n) => n.date >= asked)
  const usable = nights.filter((n) => n.usable).length
  const chosen = nights.find((n) => n.date === picked)
  return (
    <>
        <Figures nights={nights} mode={mode} />
        <p class="hint">{mode === 'naps'
          ? `Une journée habituelle (médiane), sur les ${plural(nights.filter((n) => n.napMs !== null).length, 'jour')} dont toutes les siestes sont notées, parmi ${nights.length}.`
          : `Une nuit habituelle (médiane), sur ${plural(usable, 'nuit')} complète${usable >= 2 ? 's' : ''} parmi ${nights.length}. ${mode === 'settle' ? 'Chaque chiffre est calculé à part : ils ne s’additionnent pas. ' : ''}Une nuit incomplète n’est jamais comptée comme une bonne nuit.`}</p>
        <ul class="legend">{legendOf(words().fem)[mode].map(([c, t]) => <li key={c}><i class={c} />{t}</li>)}</ul>
        <div class={`acto acto-${mode}`}>
          <p class="col">{COLUMN[mode]}</p>
          {nights.map((n) => (
            <div key={n.date}>
              <PlanLine plans={changes(data.plans).filter((p) => p.from === n.date)} />
              <button type="button" class="night-row" aria-pressed={picked === n.date} aria-label={`${nightName(n.date)}, ${dayMonth(n.date)} : ${cell(n, mode).filter(Boolean).join(', ')}`}
                onClick={() => pick(picked === n.date ? null : n.date)}>
                <span class="lab">{shortDate(n.date)}</span>
                <Ribbon night={n} entries={data.entries} mode={mode} now={now} />
                <span class={n.usable || mode === 'naps' ? 'val' : 'val soft'}><Figure of={cell(n, mode)} /></span>
              </button>
              {chosen?.date === n.date && <Detail night={chosen} data={data} onRead={onRead} onReview={onReview} />}
            </div>
          ))}
          <div class="axis"><Hours mode={mode} /></div>
        </div>
        {mode === 'food' ? <MealGrid nights={nights} /> : <Trend nights={nights} plans={changes(data.plans)} mode={mode} />}
        <Table nights={nights} />
    </>
  )
}

const Awake = ({ s, last }: { s: Stretch; last?: boolean }) =>
  <td class="up" data-label={last ? 'Dernier éveil' : 'Éveil'}><b>{s.ms === null ? '?' : duration(s.ms)}</b>{s.running && <small>en cours</small>}</td>

/** Hours first, then everything he drank from one morning to the next: children even it out over a day. */
function MilkCell({ milk: { ml, missing, bottles }, nightMilk }: Day) {
  const lost = missing ? `${missing} sans quantité` : ''
  return <td data-label="Lait"><b>{!bottles ? '–' : ml ? `${ml} ml` : '?'}</b>
    {(lost || nightMilk.ml > 0) && <small>{[nightMilk.ml > 0 && `dont ${nightMilk.ml} la nuit`, lost && (ml ? `+ ${lost}` : lost)].filter(Boolean).join(', ')}</small>}</td>
}

/** The morning the day ends with: getting up, then breakfast. */
function NextCell({ next: { upAt, meal, waiting } }: Day) {
  const ml = meal && mlOf(meal)
  return <td data-label="Matin suivant"><b>{upAt !== null ? hm(upAt) : waiting ? '–' : '?'}</b>
    {meal && <small>{meal.data.meal === 'lait' ? 'lait' : 'petit déj'} {hm(meal.start)}</small>}
    {ml && <small>{ml} ml</small>}</td>
}

/** One line a day, from getting up to breakfast the next morning: a table on a computer. Where the columns do not fit, they come closer, then make a card a day: how many there are depends on the naps. */
function Days({ data, now, span }: { data: Snapshot; now: number; span: number }) {
  const today = dateOf(now)
  const all = [...allNights(data, now), ...buildNights(today, today, data.entries, data.days)]
  const asked = since(today, span)
  const from = all[0]!.date > asked ? all[0]!.date : asked
  const days = buildDays(from, today, all, data.entries, now).reverse()
  const most = Math.max(2, ...days.map((d) => d.naps.length))
  const totals = days.map((d) => milkTotal(d, now)).filter((x) => x !== null)
  const slots = [...Array(most).keys()], { fem } = words(), [box, width] = useWidth()
  useLayoutEffect(() => {
    const table = box.current!.querySelector('table')!
    for (const look of ['', 'tight', 'cards']) {
      table.className = `days ${look}`
      if (width >= 560 && table.offsetWidth <= width) break
    }
  })
  return (
    <>
      {totals.length >= 3 && <dl class="figures"><div><dt>de lait par jour</dt><dd>{Math.round(median(totals)!)} ml</dd></div></dl>}
      <p class="hint">Chaque ligne va du lever au petit-déjeuner du lendemain, ou au premier lait du matin. Le lait en 24 h s’arrête au lever. « ? » : une heure ou une quantité n’a pas été notée. En gris : siestes pas encore relues.</p>
      <div class="days-box" ref={box}><table class="days">
        <thead><tr><th>Jour</th><th>Levé{fem}</th>{slots.map((i) => <Fragment key={i}><th class="mid">Éveil</th><th class="mid">Sieste {i + 1}</th></Fragment>)}<th class="mid">Dernier éveil</th><th class="end">Endormi{fem}</th><th>Réveils</th><th>Matin suivant</th><th>Lait en 24 h</th></tr></thead>
        <tbody>{days.map((d) => (
          <tr key={d.date} class={d.sure || d.date === today ? '' : 'unsure'}>
            <th scope="row">{shortDate(d.date)}{d.date === today && <small>aujourd’hui</small>}</th>
            <td data-label={`Levé${fem}`}><b>{d.upAt === null ? '?' : hm(d.upAt)}</b>{d.upMood && <small>{MOODS[d.upMood].toLowerCase()}</small>}</td>
            {slots.map((i) => {
              const n = d.naps[i]
              return n ? <Fragment key={i}><Awake s={d.awake[i]!} />
                <td class="down" data-label={`Sieste ${i + 1}`}><b>{n.running ? 'en cours' : n.end === null ? '?' : duration(n.end - n.start)}</b><small>{hm(n.start)}{n.end !== null && ` à ${hm(n.end)}`}</small>{n.mood && <small>{MOODS[n.mood].toLowerCase()}</small>}</td></Fragment>
                : <Fragment key={i}><td class="none" /><td class="none" /></Fragment>
            })}
            <Awake s={d.awake.at(-1)!} last />
            <td data-label={`Endormi${fem}`}><b>{d.asleepAt === null ? (d.date === today ? '–' : '?') : hm(d.asleepAt)}</b>{d.how.length > 0 && <small>{how(d.how)}</small>}</td>
            <td data-label="Réveils"><b>{d.wakings ?? (d.date === today ? '–' : '?')}</b>{d.wakings === null && d.date !== today && <small>à relire</small>}
              {d.wakings !== null && d.wakings > 0 && <small>{d.awakeMs === null ? '?' : duration(d.awakeMs)} éveillé{fem}</small>}{d.followed && <small>consigne : {FOLLOWED[d.followed].toLowerCase()}</small>}</td>
            <NextCell {...d} />
            <MilkCell {...d} />
          </tr>
        ))}</tbody>
      </table></div>
    </>
  )
}

/** Where something changed. The words themselves are in the plans: a whole programme can start on one night. */
const PlanLine = ({ plans: [first, ...more] }: { plans: Plan[] }) =>
  first ? <p class="plan-line"><span>{more.length ? `${more.length + 1} consignes` : first.text}</span></p> : null

/** Several tiles read the nights at each drawing: they are rebuilt only when the data or the day changes. */
const built = new WeakMap<Snapshot, { to: string; nights: Night[] }>()
export function allNights(data: Snapshot, now: number): Night[] {
  const to = yesterday(now)
  const known = built.get(data)
  if (known?.to === to) return known.nights
  const first = data.entries.length ? dateOf(data.entries.reduce((a, e) => Math.min(a, e.start), Infinity)) : to
  const nights = buildNights(first < to ? first : to, to, data.entries, data.days)
  built.set(data, { to, nights })
  return nights
}
export const planNow = (data: Snapshot, now: number) =>
  underWay(data.plans).filter((p) => p.from <= dateOf(now)).sort((a, b) => b.from.localeCompare(a.from))[0]

/** The last week as a small picture. */
export function NightsFace({ data, now, hours }: { data: Snapshot; now: number; hours: boolean }) {
  const nights = allNights(data, now).slice(-7)
  const { value, nights: counted } = summarize(nights, METRICS.wakings)
  return (
    <>
      {value !== null ? <p class="lead"><b>{num(value)}</b><small>réveil{value >= 2 ? 's' : ''} par nuit, sur {counted} nuits</small></p>
        : <p class="empty">Le chiffre arrive après trois nuits complètes.</p>}
      <div class="mini" role="img" aria-label={`Les ${nights.length} dernières nuits`}>
        {nights.map((n) => { const strip = <Ribbon key={n.date} night={n} entries={data.entries} mode="settle" now={now} mini />; return hours ? <Fragment key={n.date}><span class="lab">{shortDate(n.date)}</span>{strip}</Fragment> : strip })}
      </div>
      {hours && <MiniHours />}
    </>
  )
}

export function PlanFace({ data, now }: { data: Snapshot; now: number }) {
  const plan = planNow(heard(data), now), left = data.plans.filter(waits).length
  const asked = left > 0 && <p class="asked">{left > 1 ? `${left} questions attendent une réponse` : 'Une question attend sa réponse'}</p>
  if (!plan) return asked || <p class="empty">Aucune pour l’instant. La dater permet de comparer avant et après.</p>
  return (
    <>
      <p class="plan-text"><span>{plan.text}</span></p>
      <Progress plan={plan} data={data} now={now} />
      {asked}
    </>
  )
}

/** Needing help comes first: he can wake as often and yet go back to sleep alone. Without enough nights to compare, only what last night was. */
function Progress({ plan, data, now }: { plan: Plan; data: Snapshot; now: number }) {
  const nights = allNights(data, now), last = nights.at(-1)!
  const c = aroundPlan(plan, underWay(data.plans), nights)
  const both = (m: Metric) => { const [a, b] = [summarize(c.before, m).value, summarize(c.after, m).value]; return a === null || b === null ? null : [a, b] as const }
  const aided = both(METRICS.aided), all = both(METRICS.wakings), left = unclear(c.after)
  const shift = ([a, b]: readonly [number, number], what: string) => <p class="shift"><span>{num(a)}</span><Arrow /><b>{num(b)}</b><small>{what}</small></p>
  const rest = left > 0 && `${left} à préciser`
  if (all) return <>{aided ? shift(aided, 'avec aide') : shift(all, 'réveils')}<p class="shift-rest">{[aided && `${num(all[0])} → ${num(all[1])} réveils notés`, rest].filter(Boolean).join(', ')}</p></>
  if (!last.usable) return <p class="empty">Depuis le {dayMonth(plan.from)}</p>
  const [w, helped, open] = [last.wakings.length, last.wakings.filter((x) => x.aided).length, unclear([last])]
  return <p class="last">{w ? <><b>{helped}</b> avec aide sur {plural(w, 'réveil')}{open > 0 && `, ${open} à préciser`}</> : <b>Aucun réveil</b>}<small>la nuit dernière</small></p>
}

export function PlanView({ data, now, fresh, onRead, onSeen }: { data: Snapshot; now: number; fresh: string[]; onRead: (id: string) => void; onSeen?: () => void }) {
  return <><Answers data={data} fresh={fresh} onRead={onRead} onSeen={onSeen} /><Questions data={data} onRead={onRead} waiting /><AddPlan data={data} now={now} /><Plans data={data} fresh={fresh} onRead={onRead} /><Tonight data={data} /><PlanEffects data={heard(data)} nights={allNights(data, now)} /><Questions data={data} onRead={onRead} /><Needs data={data} /><Over data={data} onRead={onRead} /></>
}

function Figures({ nights, mode }: { nights: Night[]; mode: Mode }) {
  const { fem } = words()
  const f = (metric: Metric, show: (x: number) => string, label: (s: string) => string): [string, string] => {
    const { value } = summarize(nights, metric)
    return [value === null ? '–' : show(value), label(value !== null && value < 2 ? '' : 's')]
  }
  const items: Record<Mode, [string, string][]> = {
    settle: [f(METRICS.aided, num, (s) => `réveil${s} avec aide`), f(METRICS.alone, num, () => `rendormi${fem} seul${fem}`), f(METRICS.wakings, num, (s) => `réveil${s} en tout`), f(METRICS.awake, duration, () => `éveillé${fem} la nuit`), f(METRICS.longest, duration, () => 'plus long bloc')],
    naps: [f(METRICS.naps, duration, () => 'de sieste par jour'), f(METRICS.lastWindow, duration, () => 'd’éveil avant la nuit')],
    food: [f(METRICS.nightMilks, num, (s) => `lait${s} par nuit`)],
  }
  return <dl class="figures">{items[mode].map(([v, l]) => <div key={l}><dt>{l}</dt><dd>{v}</dd></div>)}</dl>
}

function Detail({ night: n, data, onRead, onReview }: { night: Night; data: Snapshot; onRead: (id: string) => void; onReview?: (night: string) => void }) {
  const longest = longestText(n), cue = cueOf(data.cues, n.wakings), { fem } = words()
  const [asking, ask] = useState<Waking | null>(null)
  return (
    <div class="detail" aria-live="polite">
      <p><b>{nightName(n.date)}</b> : endormi{fem} {n.asleepAt === null ? '?' : hm(n.asleepAt)}{n.how.length > 0 && ` (${how(n.how)})`}, levé{fem} {n.upAt === null ? '?' : hm(n.upAt)}{n.mood && ` (${WOKE[n.mood]})`}{longest ? `, plus long bloc ${longest}` : ''}{n.wakings.length > 0 && `, ${n.awakeMs === null ? 'durée inconnue' : duration(n.awakeMs)} éveillé${fem}`}</p>
      {n.wakings.length > 0 && <ul>{n.wakings.map((w) => <li key={w.start}>{wakingLine(w, words())}
        {data.me.role === 'coach' && w.ids.length > 0 && <button type="button" class="link" aria-label={`Poser une question sur le réveil de ${hm(w.start)}`} onClick={() => ask(w)}>Demander</button>}
        <Asked data={data} ids={w.ids} onRead={onRead} /></li>)}</ul>}
      {cue && <p>Prévu : « {cue.text} »{n.followed ? ` ${FOLLOWED[n.followed]}.` : ''}</p>}
      {n.naps.length > 0 && <p>Siestes : {n.naps.map((x) => `${hm(x.start)}-${x.end === null ? '?' : hm(x.end)}${x.data.mood ? ` (${WOKE[x.data.mood]})` : ''}`).join(', ')}</p>}
      {n.naps.filter((x) => x.data.text).map((x) => <p key={x.id} class="quote">Sieste de {hm(x.start)} : {x.data.text}</p>)}
      {n.tags.length > 0 && <p>Contexte : {n.tags.map((t) => TAGS[t].toLowerCase()).join(', ')}</p>}
      {n.notes.filter((x) => noteWords(x)).map((x) => <p key={x.id} class="quote">{noteWords(x)}</p>)}
      {onReview && <button type="button" class="pill" onClick={() => onReview(n.date)}>{n.coverage === null ? 'Relire cette nuit' : 'Corriger cette nuit'}</button>}
      {asking && <PlanForm question about={{ id: asking.ids[0]!, start: asking.start }} from={nightOf(asking.start)} onClose={() => ask(null)} />}
    </div>
  )
}

interface Series { cls: string; metric: Metric }
const TREND: Record<Exclude<Mode, 'food'>, { title: string; bars: Series[]; line: Metric; show: (x: number) => string; step: number }> = {
  settle: { title: 'Réveils par nuit, selon l’aide', bars: [{ cls: 'wake-aided', metric: METRICS.aided }, { cls: 'wake-alone', metric: METRICS.alone }], line: METRICS.aided, show: num, step: 1 },
  naps: { title: 'Total des siestes par jour', bars: [{ cls: 'nap', metric: METRICS.naps }], line: METRICS.naps, show: (x) => `${x / HOUR} h`, step: HOUR },
}

function Trend({ nights, plans, mode }: { nights: Night[]; plans: Plan[]; mode: Exclude<Mode, 'food'> }) {
  const [ref, width] = useWidth()
  const { title, bars, line, show, step } = TREND[mode]
  const H = 150, L = 30, B = 20, T = 8
  const totals = nights.map((n) => { const xs = bars.map((b) => b.metric(n)); return xs.some((x) => x === null) ? null : (xs as number[]).reduce((a, b) => a + b, 0) })
  const top = Math.max(step * 2, Math.ceil(Math.max(0, ...totals.map((t) => t ?? 0)) / step) * step)
  const w = (width - L) / nights.length
  const y = (v: number) => T + (H - T - B) * (1 - v / top)
  const bar = Math.min(22, w * 0.62)
  const smooth = rolling(nights, line)
  let path = ''
  smooth.forEach((v, i) => { if (v !== null) path += `${path && smooth[i - 1] !== null ? 'L' : 'M'}${L + w * (i + 0.5)} ${y(v)}` })
  const every = Math.ceil(nights.length / Math.max(2, Math.floor(width / 70)))
  const ticks = [0, Math.round(top / step / 2) * step, top]
  return (
    <section class="trend">
      <h2>{title}</h2>
      <p class="hint">Trait : médiane des 7 dernières nuits{mode === 'settle' ? ', réveils avec aide' : ''}. Hachures : pas assez d’informations.</p>
      <div ref={ref}>
        {width > 0 && <svg width={width} height={H} role="img" aria-label={`${title}. Les valeurs sont dans le tableau plus bas.`}>
          {ticks.map((t) => <g key={t}><line class="grid" x1={L} x2={width} y1={y(t)} y2={y(t)} /><text x={L - 6} y={y(t) + 4} text-anchor="end">{show(t)}</text></g>)}
          <defs><pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="hatch" x1="0" y1="0" x2="0" y2="5" /></pattern></defs>
          {nights.map((n, i) => {
            const x = L + w * (i + 0.5) - bar / 2
            let base = 0
            return <g key={n.date}>
              {totals[i] === null ? <rect x={x} y={y(top)} width={bar} height={H - B - T} fill="url(#hatch)" />
                : bars.map((s) => {
                  const v = s.metric(n)!
                  const r = v > 0 && <rect key={s.cls} class={`bar ${s.cls}`} x={x} y={y(base + v) + 1} width={bar} height={Math.max(1, y(base) - y(base + v) - 2)} rx={3} />
                  base += v
                  return r
                })}
              {i % every === 0 && <text x={L + w * (i + 0.5)} y={H - 4} text-anchor="middle">{dayMonth(n.date)}</text>}
            </g>
          })}
          {plans.map((p) => { const i = nights.findIndex((n) => n.date === p.from); return i > 0 && <line key={p.id} class="plan-mark" x1={L + w * i} x2={L + w * i} y1={T} y2={H - B} /> })}
          {path && <path class="median" d={path} />}
        </svg>}
      </div>
    </section>
  )
}

const ROWS: Exclude<Meal, 'lait'>[] = ['petit-dejeuner', 'dejeuner', 'gouter', 'diner']
function MealGrid({ nights }: { nights: Night[] }) {
  return (
    <section class="trend">
      <h2>Appétit, repas par repas</h2>
      <p class="hint">À lire à côté des nuits, sans en tirer de cause : trop peu de jours pour relier un aliment à un réveil.</p>
      <div class="meals" style={{ gridTemplateColumns: `auto repeat(${nights.length}, minmax(0, 1fr))` }}>
        {ROWS.map((m) => <Fragment key={m}>
          <span class="meal-name">{MEALS[m]}</span>
          {nights.map((n) => {
            const a = n.meals[m]
            const t = a ? AMOUNTS[a] : a === null ? 'mangé, quantité non notée' : 'non noté'
            return <i key={n.date} class={`amount ${a ?? (a === null ? 'some' : 'none')}`} title={`${shortDate(n.date)}, ${MEALS[m]} : ${t}`} />
          })}
        </Fragment>)}
      </div>
      <ul class="legend">{(Object.entries(AMOUNTS) as [Amount, string][]).map(([k, t]) => <li key={k}><i class={`amount ${k}`} />{t}</li>)}<li><i class="amount none" />Non noté</li></ul>
    </section>
  )
}

function PlanEffects({ data, nights }: { data: Snapshot; nights: Night[] }) {
  const plans = underWay(data.plans)
  const plan = plans.filter((p) => p.from <= (nights.at(-1)?.date ?? '')).sort((a, b) => b.from.localeCompare(a.from))[0]
  if (!plan) return null
  const c = aroundPlan(plan, plans, nights)
  const together = plans.filter((p) => p.from === plan.from).length
  const rows: [string, Metric, (x: number) => string][] = [
    ['Avec aide', METRICS.aided, num], ['Réveils', METRICS.wakings, num], [`Éveillé${words().fem} la nuit`, METRICS.awake, duration], ['Plus long bloc', METRICS.longest, duration],
  ]
  const values = rows.map(([name, m, show]) => {
    const a = summarize(c.before, m), b = summarize(c.after, m)
    return { name, a: a.value === null ? '–' : show(a.value), b: b.value === null ? '–' : show(b.value), n: `${a.nights} et ${b.nights}` }
  })
  return (
    <section>
      <h2>Avant et depuis {together > 1 ? 'les dernières consignes' : 'la dernière consigne'}</h2>
      <p class="hint">Depuis le {dayMonth(plan.from)} : {together > 1 ? `${together} consignes` : `« ${plan.text} »`}. Une nuit habituelle (médiane) de chaque côté, sur les 7 dernières nuits complètes, à partir de 3.</p>
      <table class="compare">
        <thead><tr><th /><th>Avant</th><th>Depuis</th><th>Nuits</th></tr></thead>
        <tbody>{values.map((v) => <tr key={v.name}><th>{v.name}</th><td>{v.a}</td><td>{v.b}</td><td class="soft">{v.n}</td></tr>)}</tbody>
      </table>
      <p class="hint">Une tendance, pas une preuve.{c.tagsBefore + c.tagsAfter > 0 ? ` Nuits avec un contexte particulier (dents, maladie…) : ${c.tagsBefore} avant, ${c.tagsAfter} depuis.` : ''}</p>
    </section>
  )
}

function Table({ nights }: { nights: Night[] }) {
  const v = (x: number | null, show: (n: number) => string = num) => (x === null ? '?' : show(x)), { fem } = words()
  return (
    <details>
      <summary>Toutes les valeurs</summary>
      <div class="scroll"><table>
        <thead><tr><th>Nuit</th><th>Endormi{fem}</th><th>Comment</th><th>Levé{fem}</th><th>Réveils</th><th>Avec aide</th><th>Seul{fem}</th><th>Éveillé{fem}</th><th>Plus long bloc</th><th>Siestes</th><th>Dernier éveil</th><th>Laits</th><th>Contexte</th></tr></thead>
        <tbody>{[...nights].reverse().map((n) => <tr key={n.date}>
          <th>{shortDate(n.date)}</th><td>{v(n.asleepAt, hm)}</td><td>{how(n.how) || '?'}</td><td>{v(n.upAt, hm)}</td><td>{v(METRICS.wakings(n))}</td><td>{v(METRICS.aided(n))}</td><td>{v(METRICS.alone(n))}</td><td>{v(METRICS.awake(n), duration)}</td>
          <td>{n.usable ? longestText(n) : '?'}</td><td>{v(n.napMs, duration)}</td><td>{v(n.lastWindow, duration)}</td><td>{v(METRICS.nightMilks(n))}</td><td>{n.tags.map((t) => TAGS[t].toLowerCase()).join(', ')}</td>
        </tr>)}</tbody>
      </table></div>
    </details>
  )
}
