import { expect, test } from 'bun:test'
import { buildNight } from '../../src/shared/nights.ts'
import { merge } from '../../src/shared/entry.ts'
import { editWaking } from '../../src/shared/wakings.ts'
import { applyChanges } from '../../src/shared/project.ts'
import { applyTap } from '../../src/shared/tap.ts'
import { MIN, hm, inNight } from '../../src/shared/time.ts'
import type { Entry, TapAction } from '../../src/shared/types.ts'

/** Small repeatable generator, so a failing night can be replayed from its number. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

const N = '2027-01-05'
type Press = [TapAction, number]

/**
 * A true night, noted by two phones. Each waking is noted by one parent, by both a
 * couple of minutes apart, or one notes the start and the other the end. Each phone keeps its own order, but the two queues reach
 * the server in any order, as when one of them was offline.
 */
function play(seed: number) {
  const r = random(seed)
  const between = (a: number, b: number) => a + Math.floor(r() * (b - a + 1))
  const phones: [Press[], Press[]] = [[], []]
  const truth: [number, number][] = []
  let clock = inNight(N, '20:30') + between(0, 90) * MIN
  for (let i = between(0, 6); i > 0; i--) {
    const start = clock + between(4, 80) * MIN
    const end = start + between(3, 50) * MIN
    if (end > inNight(N, '05:30')) break
    const first = between(0, 1)
    const shared = r() < 0.25
    phones[first]!.push(['awake', start])
    phones[shared ? 1 - first : first]!.push(['asleep', end])
    let last = end
    if (!shared && r() < 0.4) {
      const late = Math.min(between(0, 2), (end - start) / MIN - 1) * MIN
      const over = between(-1, 1) * MIN
      phones[1 - first]!.push(['awake', start + late], ['asleep', end + over])
      last = Math.max(end, end + over)
    }
    truth.push([start, last])
    clock = last
  }
  let entries: Entry[] = []
  let id = 0
  const press = (who: number, [action, at]: Press) => {
    const res = applyTap(entries, action, at, `p${id++}`, who ? 'B' : 'A')
    entries = applyChanges(entries, res.changes, at)
  }
  press(0, ['down', inNight(N, '19:40')])
  // Either he is up when the parent comes, or he woke at 06:20 and never went back to sleep.
  const early = r() < 0.5
  phones[between(0, 1)]!.push(...(early ? [['awake', inNight(N, '06:20')], ['up', inNight(N, '06:45')]] : [['up', inNight(N, '06:50')]]) as Press[])
  const order: string[] = []
  while (phones[0].length || phones[1].length) {
    const who = !phones[0].length ? 1 : !phones[1].length ? 0 : between(0, 1)
    const p = phones[who]!.shift()!
    order.push(`${who ? 'B' : 'A'} ${p[0]} ${hm(p[1])}`)
    press(who, p)
  }
  const read = () => buildNight(N, entries, [{ date: N, night: 'complete', naps: null }])
  const night = read()

  // The first nap, with the same shortcut.
  const [napFrom, napTo] = [inNight(N, '08:45'), inNight(N, '09:50')]
  press(between(0, 1), ['toggle', napFrom])
  press(between(0, 1), ['toggle', napTo])
  const nap = entries.some((e) => e.kind === 'sleep' && e.data.type === 'sieste' && e.start === napFrom && e.end === napTo)

  // The morning corrections: one waking gets a new start, a new end and a way of settling.
  let fixed = ''
  if (truth.length) {
    const i = between(0, truth.length - 1)
    const start = between((i ? truth[i - 1]![1] : inNight(N, '19:41')) / MIN + 1, truth[i]![1] / MIN - 1) * MIN
    const end = between(start / MIN + 1, (truth[i + 1]?.[0] ?? inNight(N, '06:10')) / MIN - 1) * MIN
    const steps: Parameters<typeof editWaking>[2][] = [{ start }, { how: ['bras'] }, { end }]
    for (const step of steps)
      for (const { entry, set } of editWaking(read().wakings[i]!, entries, step))
        entries = entries.map((e) => (e.id === entry.id ? merge(e, set, 9e15).entry : e))
    const want = truth.map((t, j) => (i === j ? [start, end] : t))
    const got = read().wakings
    if (show(got.map((w) => [w.start, w.end])) !== show(want as [number, number][]) || got[i]!.how.join() !== 'bras')
      fixed = `${show(want as [number, number][])} read as ${show(got.map((w) => [w.start, w.end]))}`
  }
  return { truth, order, entries, night, upAt: inNight(N, early ? '06:20' : '06:50'), nap, fixed }
}
const show = (xs: [number, number | null][]) => xs.map(([a, b]) => `${hm(a)}-${b === null ? '?' : hm(b)}`).join(' ')

test('two phones, any order of arrival: the night that is read is the night that happened', () => {
  const wrong: unknown[] = []
  for (let seed = 1; seed <= 20_000; seed++) {
    const { truth, order, entries, night, upAt, nap, fixed } = play(seed)
    const got = show(night.wakings.map((w) => [w.start, w.end]))
    const want = show(truth)
    const strays = entries.filter((e) => e.kind === 'note').length
    if (got !== want || strays || night.upAt !== upAt || !nap || fixed) wrong.push({ seed, want, got, strays, nap, fixed, order })
  }
  console.log(`${wrong.length} wrong of 20000`)
  expect(wrong.slice(0, 3)).toEqual([])
}, 20_000)
