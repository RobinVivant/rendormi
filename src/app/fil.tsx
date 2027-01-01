import { useState } from 'preact/hooks'
import type { Entry, Snapshot } from '../shared/types.ts'
import { HOUR, addDays, dateOf, hm, instant, longDate } from '../shared/time.ts'
import { momentAt } from '../shared/moment.ts'
import { condense, plain } from '../shared/diff.ts'
import { cuePoint, docPoint, entryPoints, isEmptyNote, needPoint, planPoints, voicePoint, type Line, type Point } from '../shared/timeline.ts'
import { heard, loose, saidAbout } from '../shared/voices.ts'
import { LineSheet } from './edit.tsx'
import { words } from './store.ts'
import { Diff } from './plans.tsx'
import { LineVoices } from './voice.tsx'

/**
 * The thread of the day, newest first. The line itself carries the sleep:
 * blue while asleep, yellow while awake, dotted when nobody knows.
 */
function Thread({ rows, entries, now, onPick, can = () => true, onRead }: { rows: Point[]; entries: Entry[]; now?: number; onPick?: (l: Line) => void; can?: (l: Line) => boolean; onRead?: (id: string) => void }) {
  const below = (at: number, i: number) => {
    const next = rows[i]
    // The bottle he fell asleep with has the same minute, and he was not asleep yet.
    return next ? momentAt(entries, next.at === at && rows[i - 1]?.mark === 'sleep' ? at - 1 : (at + next.at) / 2).state : 'end'
  }
  const state = now === undefined ? 'unknown' : momentAt(entries, now).state, { Il, fem } = words()
  return (
    <ol class="thread">
      {now !== undefined && <li class={`now is-${state} below-${below(now, 0)}`}><div>
        <time>{hm(now)}</time><i /><b>{state === 'asleep' ? `${Il} dort` : state === 'awake' ? `Éveillé${fem}` : 'Maintenant'}</b>
      </div></li>}
      {rows.map((r, i) => {
        const { opens, line } = r
        const press = opens ? onRead && (() => onRead(opens)) : line && onPick && can(line) && (() => onPick(line))
        // The board has one short line for each: it goes straight to what changed.
        const detail = !r.parts ? r.detail : press ? <Diff parts={r.parts} /> : plain(condense(r.parts, 1))
        const body = <><time>{r.timeless ? '' : hm(r.at)}</time><i /><b>{r.what}</b><span>{detail}</span></>
        return <li key={r.key} class={`m-${r.mark} below-${below(r.at, i + 1)} ${r.quiet ? 'quiet' : ''} ${opens ? 'm-read' : ''}`}>
          {press ? <button type="button" onClick={press}>{body}</button> : <div>{body}</div>}</li>
      })}
    </ol>
  )
}

/** Nothing older than this says whether he was asleep at a given moment. */
const LOOK_BACK = 40 * HOUR
const since = (entries: Entry[], ts: number) => entries.filter((e) => e.start > ts)
const latest = (points: Point[]) => points.reverse().sort((a, b) => b.at - a.at)
/** What was written or said rather than observed: plans, documents and spoken notes. */
const written = (data: Snapshot) => [...planPoints(heard(data).plans, data.entries), ...data.cues.filter((c) => data.plans.some((p) => p.id === c.planId)).map(cuePoint), ...data.needs.map(needPoint), ...data.docs.map(docPoint), ...loose(data).map(voicePoint)]

/** The last few moments, for the board. */
export function FilFace({ data, now, count }: { data: Snapshot; now: number; count: number }) {
  const near = since(heard(data).entries, now - 2 * LOOK_BACK)
  // The server dates a document, and its clock can be a little ahead of this phone's.
  const rows = latest([...entryPoints(since(near, now - LOOK_BACK), words()), ...written(data).filter((p) => p.at > now - LOOK_BACK)]).filter((r) => r.at <= now || r.opens)
  return rows.length ? <Thread rows={rows.slice(0, count)} entries={near} now={now} /> : <p class="empty">Rien de noté pour l’instant.</p>
}

export function Fil({ data, now, onRead }: { data: Snapshot; now: number; onRead: (id: string) => void }) {
  const [days, setDays] = useState(7)
  const [picked, pick] = useState<Line | null>(null)
  const from = instant(addDays(dateOf(now), 1 - days), '00:00')
  const near = since(heard(data).entries, from - LOOK_BACK)
  const parent = data.me.role === 'parent'
  const byDay = new Map<string, Point[]>()
  const papers = written(data)
  for (const r of latest([...entryPoints(near, words()), ...papers])) {
    if (r.at < from) continue
    const d = dateOf(r.at)
    byDay.set(d, [...(byDay.get(d) ?? []), r])
  }
  const dates = [...byDay.keys()].sort().reverse()
  return (
    <>
      {!dates.length && <p class="empty">Rien de noté sur cette période.</p>}
      {dates.map((d) => (
        <section key={d}>
          <h2 class="day">{longDate(d)}</h2>
          <Thread rows={byDay.get(d)!} entries={near} now={d === dateOf(now) ? now : undefined}
            onPick={pick} can={(l) => parent || saidAbout(data.voices, l.waking?.ids ?? [l.entry!.id]).length > 0} onRead={onRead} />
        </section>
      ))}
      {(data.entries.some((e) => e.start < from && !isEmptyNote(e)) || papers.some((p) => p.at < from)) && <button type="button" class="pill wide" onClick={() => setDays(days + 14)}>Voir plus ancien</button>}
      {picked && (parent ? <LineSheet line={picked} entries={data.entries} onClose={() => pick(null)} /> : <LineVoices line={picked} onClose={() => pick(null)} />)}
    </>
  )
}
