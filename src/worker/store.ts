import type { Consent, Cue, DayStatus, Doc, Entry, Me, Need, Op, OpResult, Plan, PlanVersion, Reply, Snapshot, Voice } from '../shared/types.ts'
import { merge, stampsOf, type Stamps } from '../shared/entry.ts'
import { wordsFor } from '../shared/child.ts'
import { applyChanges } from '../shared/project.ts'
import { applyTap } from '../shared/tap.ts'
import { cuePoint, donePoint, needPoint, newPoints, nightPoint, onWaking, planPoint, replyPoint, type Point } from '../shared/timeline.ts'
import { isSaid } from '../shared/cues.ts'
import { HOUR, nightWindow } from '../shared/time.ts'
import { typed } from '../shared/voices.ts'
import { wakingAt } from '../shared/wakings.ts'

/** What is asked of the database, whatever stands behind. */
export interface Statement {
  bind(...values: unknown[]): Statement
  first<T>(): Promise<T | null>
}
type Rows = { results: unknown[] }[]
/** A batch is one trip to the database and one transaction. Trips are what makes a request slow. */
export interface Database { prepare(sql: string): Statement; batch(statements: Statement[]): Promise<Rows> }

interface Shown { id: string; kind: Entry['kind']; start_at: number; end_at: number | null; data: string; author: string; updated_at: number }
interface Row extends Shown { deleted_at: number | null; stamps: string; rev: number }
interface PlanRow { id: string; from_date: string; text: string; asks: number; author: string; updated_at: number; deleted_at: number | null; done_at: number | null; done_set: number; until_set: number }
const toEntry = (r: Shown) => ({
  id: r.id, kind: r.kind, start: r.start_at, end: r.end_at,
  data: JSON.parse(r.data), author: r.author, updatedAt: r.updated_at,
}) as Entry

const HISTORY = 200 * 24 * HOUR

export async function sha256(s: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export const shaped = (token: string | undefined) => token && token.length >= 32 && token.length <= 128 ? token : null

export async function whoIs(db: Database, token: string | undefined): Promise<Me | null> {
  if (!shaped(token)) return null
  return db.prepare('SELECT person, role FROM access WHERE token_hash = ?').bind(await sha256(token!)).first<Me>()
}

/** A parent who took their yes back: nothing of theirs is kept any more, until they say yes again. */
export const withdrew = async (db: Database, me: Me) => me.role === 'parent' && (await db.prepare(LAST).bind(me.person).first<{ yes: number }>())?.yes === 0

/** What one parent may write in a day, in letters: fifty times a very full day. Without an end, one link could fill the journal until nobody can write in it. */
export const DAILY = 10_000_000
/** Answers whether there is room left, and counts it in the same breath: two demands at once are two. */
export async function room(db: Database, person: string, weight: number, now: number): Promise<boolean> {
  const sum = "(CAST(?3 AS INTEGER) + CASE WHEN v LIKE ?2 || ' %' THEN CAST(substr(v, length(?2) + 2) AS INTEGER) ELSE 0 END)"
  const [done] = await db.batch([db.prepare(`INSERT INTO about (k, v) VALUES (?1, ?2 || ' ' || ?3) ON CONFLICT (k) DO UPDATE SET v = ?2 || ' ' || ${sum} WHERE ${sum} <= ${DAILY} RETURNING k`)
    .bind(`écrit ${person}`, String(Math.floor(now / (24 * HOUR))), String(weight))])
  return done!.results.length > 0
}

/** Every operation adds a row to `ops`, so its last row number tells whether anything changed. The name and how the child is called are in it for the day they change. */
const GIRL = "(SELECT v FROM about WHERE k = 'girl')"
const VERSION = `ifnull((SELECT MAX(rowid) FROM ops), 0) || '.' || ifnull(${GIRL}, '') || '.' || person || '.' || role`
/** Who is asking, and what they are told about the child. */
type Asker = Me & { v: string; girl: string | null; /** What they answered last: 0 once they took their yes back. */ yes?: number | null }
const LAST = 'SELECT yes FROM consents WHERE person = ? ORDER BY at DESC, rowid DESC LIMIT 1'
const who = (db: Database, hash: string) =>
  db.prepare(`SELECT person, role, ${GIRL} AS girl, ${VERSION} AS v, (${LAST.replace('?', 'access.person')}) AS yes FROM access WHERE token_hash = ?`).bind(hash)

/** Asked together with who is asking. The tables are only read for a known link whose screen is out of date. No `hash`: the app itself, for its copy of the day. */
function journal(db: Database, hash: string | null, known: string | null, since: number): Statement[] {
  const open = hash === null ? '(SELECT 1 WHERE ?1 IS NULL AND ?2 IS NULL) CROSS JOIN' : `(SELECT 1 FROM access WHERE token_hash = ?1 AND role <> 'tap' AND ${VERSION} IS NOT ?2) CROSS JOIN`
  return [
    db.prepare(`SELECT id, kind, start_at, end_at, data, author, updated_at FROM ${open} entries
      WHERE deleted_at IS NULL AND start_at > ?3 ORDER BY start_at`).bind(hash, known, since),
    db.prepare(`SELECT date, night, naps, followed, night_at AS "nightAt" FROM ${open} days`).bind(hash, known),
    db.prepare(`SELECT id, from_date AS "from", text, author, asks, about, until_date AS until, done_at, done_by FROM ${open} plans WHERE deleted_at IS NULL ORDER BY from_date`).bind(hash, known),
    db.prepare(`SELECT id, name, type, size, author, added_at AS "addedAt" FROM ${open} docs WHERE deleted_at IS NULL ORDER BY added_at DESC`).bind(hash, known),
    db.prepare(`SELECT plan_id AS id, at, author, from_date AS "from", text FROM ${open} plan_log
      WHERE plan_id IN (SELECT id FROM plans WHERE deleted_at IS NULL) ORDER BY at, plan_log.rowid`).bind(hash, known),
    db.prepare(`SELECT plan_id AS "on", id, at, author, text FROM ${open} replies
      WHERE deleted_at IS NULL AND plan_id IN (SELECT id FROM plans WHERE deleted_at IS NULL) ORDER BY at, replies.rowid`).bind(hash, known),
    db.prepare(`SELECT id, type, seconds, author, added_at AS "addedAt", about, text, engine FROM ${open} voices WHERE deleted_at IS NULL ORDER BY added_at DESC`).bind(hash, known),
    db.prepare(`SELECT id, plan_id AS "planId", text, author, at, until FROM ${open} cues ORDER BY at, cues.rowid`).bind(hash, known),
    db.prepare(`SELECT id, at, author, kinds FROM ${open} needs ORDER BY at, needs.rowid`).bind(hash, known),
    db.prepare(`SELECT person, at, yes, said FROM ${open} consents ORDER BY at, consents.rowid`).bind(hash, known),
    hash === null ? db.prepare(`SELECT '' AS person, 'coach' AS role, ${GIRL} AS girl, '' AS v`) : who(db, hash),
  ]
}
export type Versioned = Snapshot & { v: string }
function toSnapshot(rows: Rows): Versioned {
  const [entries, days, plans, docs, log, replies, voices, cues, needs, consents, me] = rows.map((r) => r.results) as
    [Shown[], DayStatus[], (Omit<Plan, 'log' | 'replies' | 'done'> & { done_at: number | null; done_by: string })[], Doc[], (PlanVersion & { id: string })[], (Reply & { on: string })[], Voice[], Cue[], (Omit<Need, 'kinds'> & { kinds: string })[], (Omit<Consent, 'yes'> & { yes: number })[], Asker[]]
  const { v, girl, yes: _, ...self } = me[0]!
  const versions = (id: string) => log.filter((x) => x.id === id).map(({ id: _, ...version }) => version)
  const answers = (id: string) => replies.filter((x) => x.on === id).map(({ on: _, ...reply }) => reply)
  return {
    me: self, v, girl: girl === '1' || undefined, entries: entries.map(toEntry), days, docs, voices, cues,
    plans: plans.map(({ done_at, done_by, ...p }) => ({
      ...p, asks: p.asks ? true : undefined, about: p.about ?? undefined, until: p.until ?? undefined,
      done: done_at === null ? undefined : { at: done_at, author: done_by }, log: versions(p.id), replies: answers(p.id),
    })),
    needs: needs.map((n) => ({ ...n, kinds: JSON.parse(n.kinds) as Need['kinds'] })),
    consents: consents.map((c) => ({ ...c, yes: c.yes === 1 })),
  }
}

/** The journal, `same` when the phone already has it, or null for an unknown link. */
export async function snapshot(db: Database, token: string | undefined, known: string | null, now: number): Promise<Versioned | 'same' | null> {
  if (!shaped(token)) return null
  const rows = await db.batch(journal(db, await sha256(token!), known, now - HISTORY))
  const me = rows.at(-1)!.results[0] as (Me & { v: string }) | undefined
  if (!me || me.role === 'tap') return null
  return me.v === known ? 'same' : toSnapshot(rows)
}

/** All of it, from the first day, for a file to keep. Of what was deleted, she only learns the names, so that a file does not bring it back unasked. */
export async function wholeJournal(db: Database, token: string | undefined): Promise<(Versioned & { gone?: string[] }) | null> {
  if (!shaped(token)) return null
  const rows = await db.batch([...['entries', 'plans', 'replies'].map((t) => db.prepare(`SELECT id FROM ${t} WHERE deleted_at IS NOT NULL`)), ...journal(db, await sha256(token!), null, 0)])
  const me = rows.at(-1)!.results[0] as Me | undefined
  if (!me || me.role === 'tap') return null
  return { ...toSnapshot(rows.slice(3)), ...(me.role === 'coach' && { gone: rows.slice(0, 3).flatMap((r) => r.results.map((x) => (x as { id: string }).id)) }) }
}

/** All of it too, for the copy of the day: nobody is asking. */
export const everything = async (db: Database): Promise<Snapshot> => { const { v: _, ...all } = toSnapshot(await db.batch(journal(db, null, null, 0))); return all }

/** The answer to an operation that cannot be applied, told to the person who made it. */
class Refused extends Error {}

const insert = (db: Database, e: Entry, at: number) =>
  db.prepare('INSERT INTO entries (id, kind, start_at, end_at, data, author, updated_at, stamps) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(e.id, e.kind, e.start, e.end, JSON.stringify(e.data), e.author, at, JSON.stringify(stampsOf(e, at)))

/** Writes over the row that was read. If someone else wrote in between, `rev` becomes NULL and the batch fails. */
function update(db: Database, row: Row, e: Entry, stamps: Stamps) {
  if (e.end !== null && (e.end < e.start || e.end - e.start > 24 * HOUR)) throw new Refused('La fin serait avant le début')
  return db.prepare(`UPDATE entries SET start_at = ?, end_at = ?, data = ?, author = ?, updated_at = ?, stamps = ?, deleted_at = NULL,
    rev = CASE WHEN rev = ? THEN rev + 1 END WHERE id = ?`)
    .bind(e.start, e.end, JSON.stringify(e.data), e.author, e.updatedAt, JSON.stringify(stamps), row.rev, row.id)
}

/** An operation, or one that could not even be read. `by`: who had noted it, in a file that comes back. */
export type Asked = (Op & { by?: string }) | { id: string; refused: string }

/** What the outcome of an operation depends on. The answer already given comes first. */
function reads(db: Database, op: Asked): Statement[] {
  if ('refused' in op) return []
  const seen = db.prepare('SELECT message FROM ops WHERE id = ?').bind(op.id)
  const row = (id: string) => db.prepare('SELECT * FROM entries WHERE id = ?').bind(id)
  const around = (at: number) => db.prepare('SELECT * FROM entries WHERE deleted_at IS NULL AND start_at > ? AND start_at < ?').bind(at - 24 * HOUR, at + 24 * HOUR)
  switch (op.type) {
    case 'tap': return [seen, db.prepare('SELECT n FROM turn'), around(op.at), db.prepare('SELECT text FROM cues WHERE until IS NULL ORDER BY at DESC LIMIT 1')]
    // A waking can be another note of one already there, which only its neighbours tell.
    case 'entry.put': return [seen, row(op.entry.id), ...(op.entry.kind === 'wake' ? [around(op.entry.start)] : [])]
    // This phone named the entry after its press, but the press may have joined an existing one.
    case 'entry.patch': return [seen, row(op.entryId),
      db.prepare('SELECT entries.* FROM ops JOIN entries ON entries.id = ops.target WHERE ops.id = ?').bind(op.entryId)]
    case 'entry.delete': return [seen, row(op.entryId)]
    // Confirming a night tells how it went, so its entries are read too.
    case 'day.put': return op.night ? [seen, db.prepare('SELECT night, night_at FROM days WHERE date = ?').bind(op.date), around(nightWindow(op.date)[0] + 12 * HOUR)] : [seen]
    case 'plan.put': return [seen, db.prepare('SELECT * FROM plans WHERE id = ?').bind(op.plan.id), ...(op.plan.about ? [row(op.plan.about)] : [])]
    case 'plan.mark': return [seen, db.prepare('SELECT * FROM plans WHERE id = ?').bind(op.planId)]
    case 'cue.put': return [seen, db.prepare('SELECT * FROM plans WHERE id = ?').bind(op.planId), db.prepare('SELECT max(max(at, ifnull(until, 0))) AS last FROM cues'),
      db.prepare('SELECT text FROM voices WHERE about = ? AND deleted_at IS NULL AND text IS NOT NULL').bind(op.planId)]
    case 'reply.put': return [seen, db.prepare('SELECT id, asks FROM plans WHERE id = ? AND deleted_at IS NULL').bind(op.planId), db.prepare('SELECT id FROM replies WHERE id = ?').bind(op.replyId)]
    case 'reply.delete': return [seen, db.prepare('SELECT author FROM replies WHERE id = ? AND deleted_at IS NULL').bind(op.replyId)]
    case 'doc.name': case 'doc.delete': return [seen, db.prepare('SELECT author FROM docs WHERE id = ? AND deleted_at IS NULL').bind(op.docId)]
    // The words on the night screen can come from this recording: the plan and what else was said about it tell whether they still stand.
    case 'voice.delete': case 'voice.text': return [seen, db.prepare('SELECT author, text_at FROM voices WHERE id = ? AND deleted_at IS NULL').bind(op.voiceId),
      db.prepare(`SELECT cues.text, plans.id, plans.text AS plan, (SELECT json_group_array(text) FROM voices WHERE about = plans.id AND id <> ?1 AND deleted_at IS NULL AND text IS NOT NULL) AS others
        FROM voices JOIN plans ON plans.id = voices.about JOIN cues ON cues.plan_id = plans.id AND cues.until IS NULL WHERE voices.id = ?1`).bind(op.voiceId),
      ...(op.type === 'voice.delete' ? [db.prepare(`SELECT cues.id, cues.text, voices.text AS own, (SELECT json_group_array(text) FROM plan_log WHERE plan_id = cues.plan_id) AS versions,
        (SELECT json_group_array(text) FROM voices WHERE about = cues.plan_id AND id <> ?1 AND deleted_at IS NULL AND text IS NOT NULL) AS others
        FROM voices JOIN cues ON cues.plan_id = voices.about WHERE voices.id = ?1`).bind(op.voiceId)] : [])]
    default: return [seen]
  }
}

/** Recordings, bytes and words, and no more than their names left. `which`: an expression on `id` or `about`, where ?1 is `id`. */
const silence = (db: Database, at: number, which: string, id: string) => [
  db.prepare(`DELETE FROM files WHERE key IN (SELECT id FROM voices WHERE ${which})`).bind(id),
  db.prepare(`UPDATE voices SET deleted_at = ifnull(deleted_at, ?2), text = NULL, engine = NULL, author = '' WHERE ${which}`).bind(id, at)]
/** What was said about something goes with it, and so does what was said in the answers to a plan. */
const unsay = (db: Database, at: number, id: string) => silence(db, at, 'about = ?1 OR about IN (SELECT id FROM replies WHERE plan_id = ?1)', id)

/** Deleted means gone. Only the name of an entry stays, with its kind, so that a phone that was offline cannot bring it back. */
const eraseEntry = (db: Database, row: Row, at: number) => [
  db.prepare(`UPDATE entries SET start_at = 0, end_at = NULL, data = '{}', author = '', stamps = '{}', updated_at = ?1, deleted_at = ?1,
    rev = CASE WHEN rev = ?2 THEN rev + 1 END WHERE id = ?3`).bind(at, row.rev, row.id),
  // The answer to a press told its hour.
  db.prepare('UPDATE ops SET message = NULL WHERE message IS NOT NULL AND (id = ?1 OR target = ?1)').bind(row.id), ...unsay(db, at, row.id)]
/** A plan goes with its versions, its answers, the words shown at night, and all that was said about it. */
const erasePlan = (db: Database, id: string, at: number) => [...unsay(db, at, id),
  db.prepare("UPDATE plans SET from_date = '', text = '', author = '', done_by = NULL, until_date = NULL, about = NULL, deleted_at = ifnull(deleted_at, ?1) WHERE id = ?2").bind(at, id),
  db.prepare('DELETE FROM plan_log WHERE plan_id = ?').bind(id), db.prepare('DELETE FROM cues WHERE plan_id = ?').bind(id),
  db.prepare("UPDATE replies SET text = '', author = '', deleted_at = ifnull(deleted_at, ?1) WHERE plan_id = ?2").bind(at, id)]

/** Takes the words off the night screen: all of them, or only those of a plan that no longer says them. */
const hush = (db: Database, at: number, planId: string | null = null) =>
  db.prepare('UPDATE cues SET until = max(at, ?1) WHERE until IS NULL AND (?2 IS NULL OR plan_id = ?2)').bind(at, planId)

/** The words shown at night, once this recording says `text` or nothing any more. */
function unsaid(db: Database, at: number, shown: unknown, text: string | null): Statement[] {
  const cue = shown as { text: string; id: string; plan: string; others: string } | undefined
  return !cue || isSaid(cue.text, [typed(cue.plan), ...JSON.parse(cue.others) as string[], ...(text ? [text] : [])]) ? [] : [hush(db, at, cue.id)]
}

/** The words shown on past nights that only this recording had said. */
function quoted(db: Database, all: unknown[]): Statement[] {
  return (all as { id: string; text: string; own: string | null; versions: string; others: string }[])
    .filter((c) => c.own && isSaid(c.text, [c.own]) && !isSaid(c.text, [...(JSON.parse(c.versions) as string[]).map((v) => typed(v)), ...JSON.parse(c.others) as string[]]))
    .map((c) => db.prepare('DELETE FROM cues WHERE id = ?').bind(c.id))
}

interface Decision { writes: Statement[]; message?: string; hint?: string; target?: string; /** New in the thread, so worth telling the others. */ news?: Point[] }

/** Works out the writes of an operation from what was read. */
function decide(db: Database, op: Op, me: Asker, found: Rows): Decision {
  const words = wordsFor(me.girl === '1')
  const row = found[1]?.results[0] as Row | undefined
  switch (op.type) {
    case 'tap': {
      const turn = (row as unknown as { n: number }).n
      const results = found[2]!.results as Row[]
      const rows = new Map(results.map((r) => [r.id, r]))
      const before = results.map(toEntry)
      const { changes, message, target } = applyTap(before, op.action, op.at, op.id, me.person, op.as, words)
      const writes = changes.map((c) => {
        if (c.type === 'create') return insert(db, c.entry, op.at)
        const row = rows.get(c.entry.id)!
        // Worked out from the current row, so it stands even when the press is older than that row.
        const before = JSON.parse(row.stamps) as Stamps
        const { entry, stamps } = merge(toEntry(row), c.set, Math.max(op.at, ...Object.values(before)), before)
        return update(db, row, entry, stamps)
      })
      writes.push(db.prepare('UPDATE turn SET n = CASE WHEN n = ? THEN n + 1 END').bind(turn))
      const after = applyChanges(before, changes, op.at)
      const cue = found[3]!.results[0] as { text: string } | undefined
      return { writes, message, target, news: newPoints(before, after, words), hint: cue && wakingAt(after, op.at) ? `Cette nuit : ${cue.text}` : undefined }
    }
    case 'entry.put': {
      const entry = { ...op.entry, author: me.person, updatedAt: op.at } as Entry
      const others = ((found[2]?.results ?? []) as Row[]).filter((r) => r.id !== entry.id).map(toEntry)
      const news = (now: Entry) => newPoints(row && row.deleted_at === null ? [...others, toEntry(row)] : others, [...others, now], words)
      if (!row) return { writes: [insert(db, entry, op.at)], news: news(entry) }
      if (row.kind !== entry.kind) throw new Refused('Saisie déjà utilisée')
      if (row.deleted_at !== null && row.deleted_at > op.at) return { writes: [], message: 'Supprimé depuis' }
      // Created on both phones, or created again after a deletion.
      if (row.deleted_at !== null) return { writes: [update(db, row, entry, stampsOf(entry, op.at))], news: news(entry) }
      const { entry: next, stamps } = merge(toEntry(row), { start: entry.start, end: entry.end, data: { ...entry.data } }, op.at, JSON.parse(row.stamps))
      return { writes: [update(db, row, next, stamps)], news: news(next) }
    }
    case 'entry.patch': {
      const it = row ?? (found[2]!.results[0] as Row | undefined)
      if (!it || it.kind !== op.kind) throw new Refused('Saisie introuvable')
      if (it.deleted_at !== null) return { writes: [], message: 'Supprimé depuis' }
      const { entry, stamps } = merge(toEntry(it), op.set, op.at, JSON.parse(it.stamps))
      return { writes: [update(db, it, entry, stamps)], news: newPoints([toEntry(it)], [entry], words) }
    }
    case 'entry.delete':
      // A press that joined someone else's note leaves that note in place.
      if (!row || row.deleted_at !== null) return { writes: [] }
      return { writes: eraseEntry(db, row, op.at) }
    case 'day.put': {
      const writes = [db.prepare('INSERT INTO days (date) VALUES (?) ON CONFLICT (date) DO NOTHING').bind(op.date)]
      if (op.night) writes.push(db.prepare('UPDATE days SET night = ?1, night_at = ?2 WHERE date = ?3 AND night_at <= ?2').bind(op.night, op.at, op.date))
      if (op.naps) writes.push(db.prepare('UPDATE days SET naps = ?1, naps_at = ?2 WHERE date = ?3 AND naps_at <= ?2').bind(op.naps, op.at, op.date))
      if (op.followed !== undefined) writes.push(db.prepare('UPDATE days SET followed = ?1, followed_at = ?2 WHERE date = ?3 AND followed_at <= ?2').bind(op.followed, op.at, op.date))
      const was = row as unknown as { night: string | null; night_at: number } | undefined
      const first = op.night && !was?.night && op.at >= (was?.night_at ?? 0)
      return { writes, news: first ? [nightPoint(op.date, (found[2]!.results as Row[]).map(toEntry), op.night!, op.at, words)] : [] }
    }
    case 'plan.put': {
      const { id, from, text, about } = op.plan
      const was = row as unknown as PlanRow | undefined
      if (was && was.deleted_at !== null) return { writes: [], message: 'Supprimé depuis' }
      // Written before the version already there: nothing changed.
      if (was && was.updated_at > op.at) return { writes: [] }
      const asks = op.plan.asks ?? Boolean(was?.asks)
      // Saying the same. Filed as a question or as a plan, it is no news and no new version.
      if (was && was.from_date === from && was.text === text)
        return { writes: asks === Boolean(was.asks) ? [] : [db.prepare('UPDATE plans SET asks = ? WHERE id = ?').bind(Number(asks), id), ...(asks ? [hush(db, op.at, id)] : [])] }
      const version = { at: op.at, author: me.person, from, text }
      const write = was
        // As for entries: if someone else wrote in between, `updated_at` becomes NULL and the batch fails.
        ? db.prepare('UPDATE plans SET from_date = ?, text = ?, asks = ?, updated_at = CASE WHEN updated_at = ? THEN ? END WHERE id = ?').bind(from, text, Number(asks), was.updated_at, op.at, id)
        : db.prepare('INSERT INTO plans (id, from_date, text, asks, author, updated_at, about) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, from, text, Number(asks), me.person, op.at, about ?? null)
      const on = found[2]?.results[0] as Row | undefined
      return {
        writes: [write, ...(was && (was.text !== text || asks) ? [hush(db, op.at, id)] : []), db.prepare('INSERT INTO plan_log (plan_id, at, author, from_date, text) VALUES (?, ?, ?, ?, ?)').bind(id, op.at, me.person, from, text)],
        news: [planPoint(id, version, was && { at: was.updated_at, author: was.author, from: was.from_date, text: was.text }, asks, on && onWaking(on.start_at))],
      }
    }
    case 'plan.delete':
      return { writes: erasePlan(db, op.planId, op.at) }
    case 'plan.mark': {
      const was = row as unknown as PlanRow | undefined
      if (!was || was.deleted_at !== null) return { writes: [], message: 'Supprimé depuis' }
      const writes: Statement[] = [], news: Point[] = []
      if (op.until !== undefined) writes.push(db.prepare('UPDATE plans SET until_date = ?1, until_set = ?2 WHERE id = ?3 AND until_set <= ?2').bind(op.until, op.at, op.planId))
      if (op.done !== undefined && op.done !== (was.done_at !== null) && op.at >= was.done_set) {
        writes.push(db.prepare('UPDATE plans SET done_at = ?, done_by = ?, done_set = ? WHERE id = ?').bind(op.done ? op.at : null, op.done ? me.person : null, op.at, op.planId))
        if (op.done) { writes.push(hush(db, op.at, op.planId)); news.push(donePoint({ id: was.id, text: was.text }, op.at)) }
      }
      return { writes, news }
    }
    case 'cue.put': {
      const was = row as unknown as PlanRow | undefined
      // Chosen on a phone that did not know yet: these words are no longer those of a plan that holds, and whoever chose them must hear of it.
      const said = [typed(was?.text), ...(found[3]!.results as { text: string }[]).map((v) => v.text)]
      if (!was || was.deleted_at !== null || was.done_at !== null || was.asks || was.updated_at > op.at || !isSaid(op.text, said)) throw new Refused('La consigne a changé, choisis à nouveau la phrase de la nuit')
      if (((found[2]!.results[0] as { last: number | null }).last ?? 0) > op.at) throw new Refused('La phrase de la nuit a changé entre-temps, vérifie celle qui s’affiche')
      const cue = { id: op.cueId, planId: op.planId, text: op.text, author: me.person, at: op.at, until: null }
      return {
        writes: [hush(db, op.at), db.prepare('INSERT INTO cues (id, plan_id, text, author, at) VALUES (?, ?, ?, ?, ?)').bind(cue.id, cue.planId, cue.text, cue.author, cue.at)],
        news: [cuePoint(cue)],
      }
    }
    case 'cue.clear': return { writes: [db.prepare('UPDATE cues SET until = ?1 WHERE until IS NULL AND at <= ?1').bind(op.at)] }
    case 'needs.put': {
      const need = { id: op.id, at: op.at, author: me.person, kinds: op.kinds }
      return { writes: [db.prepare('INSERT INTO needs (id, at, author, kinds) VALUES (?, ?, ?, ?)').bind(need.id, need.at, need.author, JSON.stringify(need.kinds))], news: [needPoint(need)] }
    }
    case 'consent.put': {
      const writes = [db.prepare('INSERT INTO consents (id, person, at, yes, said) VALUES (?, ?, ?, ?, ?)').bind(op.id, me.person, op.at, op.yes, op.said)]
      // Nothing of theirs writes or rings any more: the shortcut of the night screen, then their phones.
      if (!op.yes) writes.push(db.prepare("DELETE FROM access WHERE person = ? AND role = 'tap'").bind(me.person),
        db.prepare("DELETE FROM devices WHERE token_hash IN (SELECT token_hash FROM access WHERE person = ? AND role = 'parent')").bind(me.person))
      return { writes }
    }
    case 'reply.put': {
      if (!row) return { writes: [], message: 'Consigne supprimée depuis' }
      if (found[2]!.results.length) return { writes: [] }
      const reply = { id: op.replyId, at: op.at, author: me.person, text: op.text }
      return {
        writes: [db.prepare('INSERT INTO replies (id, plan_id, at, author, text) VALUES (?, ?, ?, ?, ?)').bind(reply.id, op.planId, reply.at, reply.author, reply.text)],
        news: [replyPoint(op.planId, reply, Boolean((row as unknown as PlanRow).asks))],
      }
    }
    case 'reply.delete':
      if (!row) return { writes: [] }
      if (row.author !== me.person) throw new Refused('Réponse écrite par quelqu’un d’autre')
      return { writes: [db.prepare("UPDATE replies SET text = '', author = '', deleted_at = ? WHERE id = ?").bind(op.at, op.replyId), ...unsay(db, op.at, op.replyId)] }
    case 'doc.name': case 'doc.delete':
      if (!row) return { writes: [], message: 'Supprimé depuis' }
      if (me.role !== 'parent' && row.author !== me.person) throw new Refused('Document ajouté par quelqu’un d’autre')
      return { writes: op.type === 'doc.name' ? [db.prepare('UPDATE docs SET name = ? WHERE id = ?').bind(op.name, op.docId)]
        : [db.prepare('DELETE FROM files WHERE key = ?').bind(op.docId), db.prepare("UPDATE docs SET name = '', author = '', deleted_at = ? WHERE id = ?").bind(op.at, op.docId)] }
    case 'voice.delete':
      if (!row) return { writes: [], message: 'Supprimé depuis' }
      if (me.role !== 'parent' && row.author !== me.person) throw new Refused('Note vocale de quelqu’un d’autre')
      return { writes: [...silence(db, op.at, 'id = ?1', op.voiceId), ...unsaid(db, op.at, found[2]!.results[0], null), ...quoted(db, found[3]!.results)] }
    case 'voice.text':
      // Whoever hears it can write it down or correct it: the recording itself stays as it is.
      if (!row) return { writes: [], message: 'Supprimé depuis' }
      return { writes: [db.prepare('UPDATE voices SET text = ?, engine = ?, text_at = ? WHERE id = ? AND text_at <= ?').bind(op.text, op.engine, op.at, op.voiceId, op.at),
        ...((row as unknown as { text_at: number }).text_at <= op.at ? unsaid(db, op.at, found[2]!.results[0], op.text) : [])] }
  }
}

function settle(db: Database, op: Asked, me: Asker, may: May, found: Rows, now: number): { writes: Statement[]; result: OpResult; news?: Point[] } {
  if ('refused' in op) return { writes: [], result: { id: op.id, ok: false, message: op.refused } }
  if (me.role === 'parent' && me.yes === 0 && op.type !== 'consent.put') return { writes: [], result: { id: op.id, ok: false, message: 'Tu as retiré ton accord' } }
  if (!may(me, op)) return { writes: [], result: { id: op.id, ok: false, message: 'Non autorisé' } }
  const seen = found[0]!.results[0] as { message: string | null } | undefined
  if (seen) return { writes: [], result: { id: op.id, ok: true, message: seen.message ?? undefined } }
  try {
    const { writes, message, hint, target, news } = decide(db, op, op.by ? { ...me, person: op.by } : me, found)
    const mark = db.prepare('INSERT INTO ops (id, applied_at, message, target) VALUES (?, ?, ?, ?)').bind(op.id, now, message ?? null, target ?? null)
    return { writes: [mark, ...writes], result: { id: op.id, ok: true, message, hint }, news }
  } catch (e) {
    if (e instanceof Refused) return { writes: [], result: { id: op.id, ok: false, message: e.message } }
    throw e
  }
}

type May = (me: Me, op: Op) => boolean

/**
 * Applies operations one after the other. Each trip carries the writes of one and the
 * reads of the next, and the last one brings the journal back: one press takes two trips.
 */
export async function apply(db: Database, token: string | undefined, ops: Asked[], may: May, now: number, back: 'journal' | 'results'):
  Promise<{ me: Me; results: OpResult[]; news: Point[]; state: Versioned | null } | null> {
  if (!shaped(token)) return null
  const hash = await sha256(token!)
  const after = (i: number) => ops[i] ? reads(db, ops[i]) : back === 'journal' ? journal(db, hash, null, now - HISTORY) : []
  const [asker, ...first] = await db.batch([who(db, hash), ...after(0)])
  const me = asker!.results[0] as Asker | undefined
  if (!me) return null
  let found = first
  const results: OpResult[] = []
  const told: Point[] = []
  for (const [i, op] of ops.entries()) {
    for (let attempt = 0; ; attempt++) {
      const { writes, result, news } = settle(db, op, me, may, found, now)
      const trip = [...writes, ...after(i + 1)]
      try {
        // Someone else wrote in between: the whole trip is undone, so read again and work it out again.
        found = trip.length ? (await db.batch(trip)).slice(writes.length) : []
        results.push(result)
        if (result.ok && 'type' in op && op.type === 'consent.put') me.yes = Number(op.yes)
        if (news) told.push(...news)
        break
      } catch (e) {
        if (attempt >= 5) throw e
        found = await db.batch(reads(db, op))
      }
    }
  }
  return { me, results, news: told, state: back === 'journal' ? toSnapshot(found) : null }
}

/** Remembers a phone for the person whose link it uses. The same phone lent to someone else changes hands. */
export async function keepDevice(db: Database, token: string, d: { endpoint: string; p256dh: string; auth: string }, mutes: string[], now: number): Promise<void> {
  const hash = await sha256(token)
  await db.batch([db.prepare('INSERT OR REPLACE INTO devices (endpoint, p256dh, auth, token_hash, created_at, mutes) VALUES (?, ?, ?, ?, ?, ?)').bind(d.endpoint, d.p256dh, d.auth, hash, now, mutes.join()),
    // The last ten of each link: nobody has more, and made-up ones must not pile up.
    db.prepare('DELETE FROM devices WHERE token_hash = ?1 AND endpoint NOT IN (SELECT endpoint FROM devices WHERE token_hash = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 10)').bind(hash)])
}
/** One's own phones only. */
export const dropDevice = (db: Database, me: Me, endpoint: string) => db.batch([db.prepare('DELETE FROM devices WHERE endpoint = ? AND token_hash IN (SELECT token_hash FROM access WHERE person = ? AND role = ?)').bind(endpoint, me.person, me.role)])
