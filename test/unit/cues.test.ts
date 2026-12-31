import { describe, expect, test } from 'bun:test'
import { apply, snapshot } from '../../src/worker/store.ts'
import { cueNow, cueOf, fits, isSaid, needWords, needed, phrase, sentences } from '../../src/shared/cues.ts'
import { buildNight } from '../../src/shared/nights.ts'
import { project } from '../../src/shared/project.ts'
import { dailyText } from '../../src/shared/summary.ts'
import { HOUR, addDays, inNight, instant } from '../../src/shared/time.ts'
import type { Cue, Op, Snapshot } from '../../src/shared/types.ts'
import { counted } from '../sqlite.ts'

const N = '2027-01-05', T = addDays(N, 1)
const cue = (id: string, at: number, until: number | null = null): Cue => ({ id, planId: 'p', text: id, author: 'C', at, until })

describe('the words one can pick', () => {
  const text = 'Le poser éveillé, puis rester à côté. Pas de biberon avant 4 h 30.\n- Volets fermés\n2. Lumière rouge ?'
  test('are the sentences of the plan, without their bullets', () => {
    expect(sentences(text)).toEqual(['Le poser éveillé, puis rester à côté.', 'Pas de biberon avant 4 h 30.', 'Volets fermés', 'Lumière rouge ?'])
    expect(sentences(' \n…\n- ')).toEqual([])
  })
  test('are cut again when nobody could read them at 3 am, without losing a word', () => {
    const spoken = 'alors cette nuit vous attendez un peu, vous posez la main sur son ventre, et s’il pleure encore au bout de quelques minutes vous le prenez, puis vous le reposez calme mais éveillé, et vous restez dans la chambre'
    const unpunctuated = 'mot '.repeat(120).trim()
    for (const long of [spoken, unpunctuated]) {
      const parts = sentences(long)
      expect(parts.length).toBeGreaterThan(1)
      expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(160)
      expect(parts.join(' ')).toBe(long)
    }
  })
  test('go together in the order of the plan, and say when something is left out', () => {
    const all = sentences(text)
    expect(phrase(all, [2, 0])).toBe('Le poser éveillé, puis rester à côté. … Volets fermés')
    expect(phrase(all, [3, 2])).toBe('Volets fermés Lumière rouge ?')
    expect(phrase(all, [])).toBe('')
    // What the server checks before anyone reads it at night.
    expect([[2, 0], [0, 1], [1, 2, 3], [3]].map((chosen) => isSaid(phrase(all, chosen), [text]))).toEqual([true, true, true, true])
    expect(['Pas de biberon', 'Pas de biberon avant 4 h 30', 'Le poser éveillé … Volets fermés', 'Volets fermés'].map((w) => isSaid(w, ['Le poser éveillé.\nPas de biberon avant 4 h 30.']))).toEqual([true, false, false, false])
    expect([fits(''), fits('x'.repeat(240)), fits('x'.repeat(241))]).toEqual([false, true, false])
  })
})

describe('the words of a night', () => {
  const at = (h: string) => inNight(N, h)
  const waking = (a: string, b: string | null) => ({ start: at(a), end: b ? at(b) : null })
  test('are the ones on the screen when he woke up, whatever was chosen since', () => {
    const cues = [cue('hier', at('12:00') - 24 * HOUR, at('17:00')), cue('ce soir', at('17:00'), at('08:00')), cue('demain', at('08:00'))]
    expect(cueOf(cues, [waking('23:00', '23:20'), waking('03:00', null)])?.id).toBe('ce soir')
    expect(cueNow(cues)?.id).toBe('demain')
    // Changed during the night, or taken away before the first waking.
    expect(cueOf([cue('a', at('19:00'), at('01:00')), cue('b', at('01:00'))], [waking('00:50', '01:10')])?.id).toBe('b')
    expect(cueOf([cue('a', at('19:00'), at('21:00'))], [waking('23:00', '23:20')])).toBeUndefined()
    expect(cueOf([cue('a', at('19:00'))], [])).toBeUndefined()
  })
  test('go into the daily message only once someone said how it went', () => {
    const entries = [{ id: 'n', kind: 'sleep' as const, start: at('19:30'), end: at('07:00'), author: 'A', updatedAt: 0, data: { type: 'nuit' as const } }]
    const night = (followed: 'autrement' | null) => buildNight(N, entries, [{ date: N, night: 'complete', naps: null, followed }])
    expect(dailyText(night('autrement'), undefined, { cue: cue('Attendre un peu.', 0) })).toContain('Prévu : « Attendre un peu. » Autrement.')
    expect(dailyText(night(null), undefined, { cue: cue('Attendre un peu.', 0) })).not.toContain('Prévu')
    // Naps nobody needs any more are not said to be missing.
    expect([dailyText(night(null)), dailyText(night(null), undefined, { spare: true })].map((t) => t.includes('Siestes : rien de noté.'))).toEqual([true, false])
  })
})

test('what is needed is everything until she says otherwise', () => {
  const need = (kinds: ('siestes' | 'repas' | 'contexte')[]) => [{ id: 'n', at: 0, author: 'C', kinds }]
  expect([needed([], 'repas'), needed(need(['siestes']), 'repas'), needed(need(['siestes']), 'siestes')]).toEqual([true, false, true])
  expect(needWords(['siestes'])).toBe('Les nuits et les siestes. Le reste est facultatif.')
  expect(needWords([])).toBe('Les nuits. Le reste est facultatif.')
  expect(needWords(['siestes', 'repas', 'contexte'])).toStartWith('Tout')
})

const all = () => true
const op = (id: string, at: number, o: object) => ({ id, at, ...o }) as Op
const plan = (id: string, at: number, text: string, more: object = {}) => op(`${id}-${at}`, at, { type: 'plan.put', plan: { id, from: N, text, ...more } })
const words = (id: string, at: number, planId: string, text = 'Attendre un peu.') => op(id, at, { type: 'cue.put', cueId: `cue-${id}`, planId, text })

/** A plan is only deleted last: nobody changes one that has left the screen. */
test('the phone shows at once what the server will answer, whatever is done to the plans', async () => {
  const start = instant(N, '10:00')
  let seed = 11
  const pick = <X,>(xs: X[]) => xs[(seed = (seed * 48271) % 2147483647) % xs.length]!
  for (let round = 0; round < 40; round++) {
    const { db, token } = await counted()
    const ops: Op[] = [plan('a', start, 'Un'), plan('b', start + 1, 'Deux')]
    for (let i = 2; i < 24; i++) {
      const at = start + i * 1000, id = pick(['a', 'b'])
      ops.push(pick([
        () => plan(id, at, pick(['Un', 'Deux', 'Trois'])), () => plan(id, at, 'Un', { asks: pick([true, false]) }), () => words(`w${i}`, at, id, pick(['Un', 'Deux'])), () => words(`w${i}`, at, id, pick(['Un', 'Deux', 'Trois'])),
        () => op(`o${i}`, at, { type: 'plan.mark', planId: id, done: pick([true, false]) }), () => op(`o${i}`, at, { type: 'plan.mark', planId: id, until: pick([T, null]) }),
        () => op(`o${i}`, at, { type: 'cue.clear' }), () => op(`o${i}`, at, { type: 'needs.put', kinds: pick([['siestes'], []]) }),
        () => op(`o${i}`, at, { type: 'day.put', date: N, followed: pick(['prevu', 'autrement', null]) }), ...(i === 23 ? [() => op(`o${i}`, at, { type: 'plan.delete', planId: id })] : []),
      ])())
    }
    const none: Snapshot = { me: { person: 'Papa', role: 'parent' }, entries: [], days: [], plans: [], docs: [], voices: [], cues: [], needs: [] }
    const mine = project(none, ops)
    const { state } = (await apply(db, token('Papa'), ops, all, start + HOUR, 'journal'))!
    const read = (s: Snapshot) => JSON.parse(JSON.stringify({ cues: s.cues, needs: s.needs, days: s.days.map((d) => d.followed ?? null), plans: s.plans.map(({ id, text, asks, done, until }) => ({ id, text, asks: Boolean(asks), done, until })).sort((a, b) => a.id.localeCompare(b.id)) }))
    expect(read(mine)).toEqual(read(state!))
    expect(state!.cues.filter((c) => c.until === null).length).toBeLessThanOrEqual(1)
  }
})

test('a choice made offline and sent late never undoes a later one', async () => {
  const { db, token } = await counted()
  const at = instant(N, '10:00')
  const send = async (who: string, ...ops: Op[]) => (await apply(db, token(who), ops, all, at + HOUR, 'journal'))!
  await send('Coach', plan('a', at, 'Attendre un peu.'), words('nouveau', at + 5000, 'a'))
  // The other phone is told: the screen it showed was not the one the night will have.
  const old = await send('Papa', words('ancien', at + 1000, 'a'))
  expect(old.state!.cues.map((c) => c.id)).toEqual(['cue-nouveau'])
  expect(old.results).toEqual([{ id: 'ancien', ok: false, message: 'La phrase de la nuit a changé entre-temps, vérifie celle qui s’affiche' }])
  expect((await send('Papa', op('x', at + 2000, { type: 'cue.clear' }))).state!.cues[0]!.until).toBeNull()
  // Finished, then taken up again on the other phone: the last one holds.
  await send('Coach', op('fin', at + 20_000, { type: 'plan.mark', planId: 'a', done: true }))
  const { state, news } = await send('Papa', op('reprise', at + 9000, { type: 'plan.mark', planId: 'a', done: false }))
  expect(state!.plans[0]!.done).toEqual({ at: at + 20_000, author: 'Coach' })
  expect(news).toEqual([])
  // The words of a plan that is over leave the night screen, and stay with the nights they were shown.
  expect(state!.cues).toMatchObject([{ id: 'cue-nouveau', until: at + 20_000 }])
  const late = await send('Papa', words('trop tard', at + 30_000, 'a'))
  expect(late.state!.cues).toHaveLength(1)
  expect(late.results).toEqual([{ id: 'trop tard', ok: false, message: 'La consigne a changé, choisis à nouveau la phrase de la nuit' }])
})

test('words that a plan no longer says never reach the night screen, whoever still sees them', async () => {
  const { db, token, sql } = await counted()
  const at = instant(N, '10:00')
  const send = async (...ops: Op[]) => (await apply(db, token('Papa'), ops, all, at + HOUR, 'journal'))!
  const now = (s: { state: Snapshot | null }) => cueNow(s.state!.cues)?.text
  // The plan changed while this phone, without network, still showed the old one.
  await send(plan('a', at, 'Un biberon à 3 h.'), plan('a', at + 1000, 'Plus de biberon la nuit.'))
  const stale = await send(words('w1', at + 2000, 'a', 'Un biberon à 3 h.'))
  expect([now(stale), stale.results[0]!.ok]).toEqual([undefined, false])
  // Said rather than written: the words stand as long as someone's recording says them.
  sql.query("INSERT INTO voices (id, type, seconds, size, author, added_at, about, text, engine) VALUES ('v', 'audio/mp4', 5, 9, 'Coach', 1, 'a', 'Donnez-lui du lait. Puis attendez.', 'fr')").run()
  const spoken = (id: string, h: number, text: string) => op(id, at + h, { type: 'voice.text', voiceId: 'v', text, engine: null })
  expect(now(await send(words('w2', at + 3000, 'a', 'Puis attendez.')))).toBe('Puis attendez.')
  expect(now(await send(spoken('t1', 4000, 'Ne donnez pas de lait. Puis attendez.')))).toBe('Puis attendez.')
  // The phone that corrects it shows the same at once.
  const before = (await send()).state!, fix = spoken('t2', 5000, 'Ne donnez pas de lait. Attendez.')
  expect(cueNow(project(before, [fix]).cues)).toBeUndefined()
  expect(now(await send(fix))).toBeUndefined()
  expect(now(await send(words('w3', at + 6000, 'a', 'Attendez.')))).toBe('Attendez.')
  const gone = op('d', at + 7000, { type: 'voice.delete', voiceId: 'v' })
  expect(cueNow(project((await send()).state!, [gone]).cues)).toBeUndefined()
  expect(now(await send(gone))).toBeUndefined()
})

test('the shortcut of the locked phone says what was planned, only when he has just woken up', async () => {
  const { db, token, trips } = await counted()
  const press = async (h: string) => (await apply(db, token('Code'), [op(`t${h}`, inNight(N, h), { type: 'tap', action: 'toggle' })], all, inNight(N, h), 'results'))!.results[0]!
  await apply(db, token('Papa'), [plan('a', instant(N, '10:00'), 'Attendre un peu.'), op('d', inNight(N, '19:30'), { type: 'tap', action: 'down' })], all, inNight(N, '19:30'), 'results')
  expect((await press('23:00')).hint).toBeUndefined()
  await press('23:10')
  await apply(db, token('Papa'), [words('w', inNight(N, '23:15'), 'a')], all, inNight(N, '23:15'), 'results')
  trips.length = 0
  expect(await press('03:00')).toMatchObject({ ok: true, message: 'Noté 03:00, réveillé', hint: 'Cette nuit : Attendre un peu.' })
  // Reading them costs no more trips than before.
  expect(trips).toHaveLength(2)
  expect((await press('03:20')).hint).toBeUndefined()
})

test('a night read again is told once, with what there is to read', async () => {
  const { db, token } = await counted()
  const send = async (...ops: Op[]) => (await apply(db, token('Papa'), ops, all, inNight(N, '08:00'), 'results'))!.news
  const entry = (id: string, kind: string, a: string, b: string, data: object) => op(id, inNight(N, '07:30'), { type: 'entry.put', entry: { id, kind, start: inNight(N, a), end: inNight(N, b), data } })
  await send(entry('n', 'sleep', '19:30', '07:00', { type: 'nuit' }), entry('w1', 'wake', '23:00', '23:20', { how: ['bras'] }), entry('w2', 'wake', '03:00', '03:15', { how: ['seul'] }), entry('w3', 'wake', '05:00', '05:05', {}))
  const [point] = await send(op('c', inNight(N, '07:40'), { type: 'day.put', date: N, night: 'complete' }))
  expect(point).toMatchObject({ what: 'Nuit relue', detail: 'Nuit de mardi à mercredi, 3 réveils, 1 avec aide, 1 à préciser, 40 min éveillé' })
  // Nothing noted is not « no waking » while the parents say that something is missing.
  const [part] = await send(op('c0', inNight(N, '07:41'), { type: 'day.put', date: addDays(N, -1), night: 'partial' }))
  expect(part!.detail).toBe('Nuit de lundi à mardi, aucun réveil noté (notée en partie)')
  expect(await send(op('c2', inNight(N, '07:45'), { type: 'day.put', date: N, night: 'partial' }), op('c3', inNight(N, '07:46'), { type: 'day.put', date: N, naps: 'complete', followed: 'prevu' }))).toEqual([])
  const s = await snapshot(db, token('Coach'), null, inNight(N, '09:00'))
  if (!s || s === 'same') throw new Error('no journal')
  expect(s.days.filter((d) => d.date === N)).toEqual([{ date: N, night: 'partial', naps: 'complete', followed: 'prevu', nightAt: inNight(N, '07:45') }])
})
