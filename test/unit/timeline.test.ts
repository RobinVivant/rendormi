import { describe, expect, test } from 'bun:test'
import type { Entry, PlanVersion } from '../../src/shared/types.ts'
import { condense, diffWords, type Part } from '../../src/shared/diff.ts'
import { MIN, inNight, instant } from '../../src/shared/time.ts'
import { newPoints, planPoint } from '../../src/shared/timeline.ts'

/** `[-out-]` and `{+in+}`, as in a word diff of git. */
const read = (parts: Part[]) => parts.map((p) => ({ same: p.text, out: `[-${p.text.trimEnd()}-]`, in: `{+${p.text.trimEnd()}+}` })[p.type]).join('|')

describe('what changed in a text', () => {
  test('word by word, what goes before what comes', () => {
    expect(read(diffWords('Pas de biberon après 4 h', 'Pas de biberon après 5 h'))).toBe('Pas de biberon après |[-4-]|{+5+}|h')
    expect(read(diffWords('Deux siestes', 'Deux siestes dans le noir'))).toBe('Deux siestes |{+dans le noir+}')
    expect(read(diffWords('Tout change', 'Rien de tel'))).toBe('[-Tout change-]|{+Rien de tel+}')
    expect(read(diffWords('La même', 'La même'))).toBe('La même')
  })
  test('both texts can be read back from it', () => {
    const words = 'le lit bras noir 4 h lait il pleure on attend'.split(' ')
    let seed = 7
    const some = () => Array.from({ length: 3 + (seed = (seed * 31) % 101) % 14 }, () => words[(seed = (seed * 31) % 101) % words.length]).join(' ')
    const without = (parts: Part[], not: Part['type']) => parts.filter((p) => p.type !== not).map((p) => p.text.trim()).join(' ')
    for (let i = 0; i < 200; i++) {
      const [a, b] = [some(), some()]
      expect([without(diffWords(a, b), 'in'), without(diffWords(a, b), 'out')]).toEqual([a, b])
    }
  })
  test('shortened, the change stays with a few words around it', () => {
    const long = (h: string) => `S’il se réveille avant six heures du matin, le bercer sans le sortir du lit, puis proposer ${h} de lait s’il pleure encore au bout de dix bonnes minutes`
    expect(read(condense(diffWords(long('90 ml'), long('60 ml'))))).toBe('… du lit, puis proposer |[-90-]|{+60+}|ml de lait s’il …')
  })
})

test('a changed plan says what is new, and from when if that moved', () => {
  const at = instant('2027-01-05', '10:00')
  const v = (text: string, from = '2027-01-05'): PlanVersion => ({ at, author: 'C', from, text })
  expect(planPoint('p', v('Deux siestes'))).toMatchObject({ what: 'Consigne', detail: 'Deux siestes', opens: 'p' })
  expect(planPoint('p', v('Deux siestes', '2027-01-09')).detail).toBe('Deux siestes (à partir du 9 janv.)')
  const changed = planPoint('p', v('Une sieste'), v('Deux siestes'))
  expect([changed.what, changed.detail]).toEqual(['Consigne modifiée', 'Une sieste'])
  expect(planPoint('p', v('Deux siestes', '2027-01-09'), v('Deux siestes')).detail).toBe('à partir du 9 janv.')
  expect(planPoint('p', v('Une sieste', '2027-01-09'), v('Deux siestes')).detail).toBe('à partir du 9 janv. · Une sieste')
})

test('a question starts from no night, and its answers are about a question', () => {
  const v = (text: string): PlanVersion => ({ at: instant('2027-01-05', '10:00'), author: 'C', from: '2027-01-09', text })
  expect(planPoint('p', v('Il dort ?'), undefined, true)).toMatchObject({ what: 'Question', detail: 'Il dort ?', asks: true })
  expect(planPoint('p', v('Il dort bien ?'), v('Il dort ?'), true).what).toBe('Question modifiée')
})

describe('what a change adds to the thread', () => {
  const N = '2027-01-05', at = (h: string) => inNight(N, h)
  const base = { author: 'Maman', updatedAt: 0 }
  const night = (end: number | null = null): Entry => ({ ...base, id: 'n', kind: 'sleep', start: at('19:30'), end, data: { type: 'nuit' } })
  const wake = (id: string, start: number, end: number | null = null, data = {}): Entry => ({ ...base, id, kind: 'wake', start, end, data })
  const whats = (before: Entry[], after: Entry[]) => newPoints(before, after).map((p) => p.what)
  test('falling asleep, waking up, getting up', () => {
    expect(whats([], [night()])).toEqual(['Endormi pour la nuit'])
    expect(whats([night()], [night(), wake('a', at('01:00'))])).toEqual(['Réveil'])
    expect(whats([night()], [night(at('07:00'))])).toEqual(['Levé'])
  })
  test('not the end of a waking, nor the same one noted by both', () => {
    const before = [night(), wake('a', at('01:00'))]
    expect(whats(before, [...before, wake('b', at('01:20'), at('01:20'), { unknownStart: true })])).toEqual([])
    expect(whats(before, [...before, wake('b', at('01:00') + 2 * MIN)])).toEqual([])
    expect(whats(before, [...before, wake('b', at('04:00'))])).toEqual(['Réveil'])
  })
  test('a nap noted afterwards is one thing, a corrected one is none', () => {
    const nap = (h: string): Entry => ({ ...base, id: 's', kind: 'sleep', start: instant(N, '13:00'), end: instant(N, h), data: { type: 'sieste' } })
    expect(whats([], [nap('14:00')])).toEqual(['Sieste'])
    expect(whats([nap('14:00')], [nap('14:30')])).toEqual([])
    expect(whats([nap('14:00')], [])).toEqual([])
  })
})
