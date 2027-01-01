import type { Entry, Op, Snapshot } from './types.ts'
import { merge } from './entry.ts'
import { wordsFor } from './child.ts'
import { isSaid } from './cues.ts'
import { applyTap, type Change } from './tap.ts'
import { wordsOf } from './voices.ts'

const upsert = <T extends { id: string }>(xs: T[], x: T) => [...xs.filter((y) => y.id !== x.id), x]

export function applyChanges(entries: Entry[], changes: Change[], at: number): Entry[] {
  for (const c of changes) {
    if (c.type === 'create') entries = upsert(entries, c.entry)
    else {
      const current = entries.find((e) => e.id === c.entry.id)
      if (current) entries = upsert(entries, merge(current, c.set, at).entry)
    }
  }
  return entries
}

/** What the screen shows: the last known server state plus what this phone has not sent yet. */
export function project(base: Snapshot, queue: Op[]): Snapshot {
  // The same object while nothing waits, so what was worked out from it still stands.
  if (!queue.length) return base
  let { entries, days, plans, docs, voices, cues, needs, consents } = base
  const author = base.me.person, words = wordsFor(base.girl)
  // What was said about something goes with it.
  const unsay = (...ids: string[]) => { voices = voices.filter((v) => !v.about || !ids.includes(v.about)) }
  /** The words on the night screen stop there: all of them, or only those of a plan that no longer says them. */
  const hush = (at: number, planId?: string) => { cues = cues.map((c) => c.until === null && (!planId || c.planId === planId) ? { ...c, until: Math.max(c.at, at) } : c) }
  for (const op of queue) {
    if (op.type === 'tap') entries = applyChanges(entries, applyTap(entries, op.action, op.at, op.id, author, op.as, words).changes, op.at)
    else if (op.type === 'entry.put') entries = upsert(entries, { ...op.entry, author, updatedAt: op.at } as Entry)
    else if (op.type === 'entry.patch') {
      const current = entries.find((e) => e.id === op.entryId)
      if (current) entries = upsert(entries, merge(current, op.set, op.at).entry)
    } else if (op.type === 'entry.delete') { entries = entries.filter((e) => e.id !== op.entryId); unsay(op.entryId) }
    else if (op.type === 'plan.put') {
      const { id, from, text, about } = op.plan
      const was = plans.find((p) => p.id === id)
      const asks = op.plan.asks ?? was?.asks
      if (was && (was.text !== text || asks)) hush(op.at, id)
      if (was && was.from === from && was.text === text) { plans = upsert(plans, { ...was, asks }); continue }
      plans = upsert(plans, { author, about, ...was, id, from, text, asks, log: [...(was?.log ?? []), { at: op.at, author, from, text }], replies: was?.replies ?? [] })
    }
    else if (op.type === 'plan.delete') {
      unsay(op.planId, ...(plans.find((p) => p.id === op.planId)?.replies ?? []).map((r) => r.id))
      plans = plans.filter((p) => p.id !== op.planId)
      cues = cues.filter((c) => c.planId !== op.planId)
    }
    else if (op.type === 'plan.mark') {
      const { done, until } = op
      plans = plans.map((p) => p.id !== op.planId ? p : { ...p, ...(until !== undefined && { until: until ?? undefined }), ...(done !== undefined && done !== Boolean(p.done) && { done: done ? { at: op.at, author } : undefined }) })
      if (done) hush(op.at, op.planId)
    }
    else if (op.type === 'cue.put') {
      const p = plans.find((p) => p.id === op.planId)
      if (!p || p.done || p.asks || !isSaid(op.text, wordsOf(p, voices))) continue
      hush(op.at)
      cues = [...cues, { id: op.cueId, planId: op.planId, text: op.text, author, at: op.at, until: null }]
    }
    else if (op.type === 'cue.clear') hush(op.at)
    else if (op.type === 'consent.put') consents = [...(consents ?? []), { person: author, at: op.at, yes: op.yes, said: op.said }]
    else if (op.type === 'needs.put') needs = [...needs, { id: op.id, at: op.at, author, kinds: op.kinds }]
    else if (op.type === 'reply.put') plans = plans.map((p) => p.id === op.planId ? { ...p, replies: upsert(p.replies, { id: op.replyId, at: op.at, author, text: op.text }) } : p)
    else if (op.type === 'reply.delete') { plans = plans.map((p) => p.id === op.planId ? { ...p, replies: p.replies.filter((r) => r.id !== op.replyId) } : p); unsay(op.replyId) }
    else if (op.type === 'doc.name') docs = docs.map((d) => d.id === op.docId ? { ...d, name: op.name } : d)
    else if (op.type === 'doc.delete') docs = docs.filter((d) => d.id !== op.docId)
    else if (op.type === 'voice.delete' || op.type === 'voice.text') {
      const about = voices.find((v) => v.id === op.voiceId)?.about, p = plans.find((p) => p.id === about)
      voices = op.type === 'voice.delete' ? voices.filter((v) => v.id !== op.voiceId) : voices.map((v) => v.id === op.voiceId ? { ...v, text: op.text, engine: op.engine } : v)
      if (p && cues.some((c) => c.until === null && c.planId === p.id && !isSaid(c.text, wordsOf(p, voices)))) hush(op.at, p.id)
    }
    else {
      const d = days.find((x) => x.date === op.date) ?? { date: op.date, night: null, naps: null }
      days = [...days.filter((x) => x.date !== op.date), { ...d, night: op.night ?? d.night, naps: op.naps ?? d.naps, ...(op.night && { nightAt: op.at }), ...(op.followed !== undefined && { followed: op.followed }) }]
    }
  }
  return { ...base, entries, days, plans, docs, voices, cues, needs, consents }
}
