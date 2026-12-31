import { expect, test } from 'bun:test'
import { endOf, LONGEST } from '../../src/listen/cut.ts'
import { melsOf, MELS, nobody } from '../../src/listen/sound.ts'
import { SPOKEN, type Entry, type Plan, type Snapshot, type Voice } from '../../src/shared/types.ts'
import { project } from '../../src/shared/project.ts'
import { heard, loose } from '../../src/shared/voices.ts'

const voice = (id: string, about: string | null, text: string | null = null, addedAt = 1): Voice => ({ id, type: 'audio/mp4', seconds: 21, author: 'Papa', addedAt, about, text, engine: text ? 'fr' : null })
const note = (id: string, text: string) => ({ id, kind: 'note', start: 1, end: null, author: 'Papa', updatedAt: 1, data: { text } }) as Entry
const plan: Plan = { id: 'p', from: '2026-12-30', text: SPOKEN, author: 'Coach', log: [{ at: 1, author: 'Coach', from: '2026-12-30', text: SPOKEN }], replies: [{ id: 'r', at: 2, author: 'Papa', text: SPOKEN }] }
const journal = (voices: Voice[]): Snapshot => ({ me: { person: 'Papa', role: 'parent' }, entries: [note('a', 'Dents'), note('b', SPOKEN)], days: [], plans: [plan], docs: [], voices, cues: [], needs: [] })
const textOf = (s: Snapshot, id: string) => (s.entries.find((e) => e.id === id)!.data as { text: string }).text

test('what was said is read where it was said, after what was written', () => {
  const data = journal([voice('v2', 'a', 'Il a pleuré.', 2), voice('v1', 'a'), voice('v3', 'b', 'Tout va bien.'), voice('v4', 'p', 'Posé éveillé.'), voice('v5', 'r')])
  const h = heard(data)
  expect(textOf(h, 'a')).toBe('Dents · note vocale de 0:21 · Il a pleuré.')
  expect(textOf(h, 'b')).toBe('Tout va bien.')
  expect([h.plans[0]!.text, h.plans[0]!.log[0]!.text, h.plans[0]!.replies[0]!.text]).toEqual(['Posé éveillé.', 'Posé éveillé.', 'Note vocale de 0:21'])
  // The journal itself is untouched: a form must not save spoken words as written ones.
  expect(textOf(data, 'a')).toBe('Dents')
  expect(heard(data)).toBe(h)
  // A view can be handed a journal that already has them: nothing is said twice.
  expect(heard(h)).toBe(h)
  const none = journal([voice('v', null)])
  expect(heard(none)).toBe(none)
})

test('a spoken note stands alone when it is about nothing, or about something that is gone', () => {
  expect(loose(journal([voice('1', null), voice('2', 'a'), voice('3', 'p'), voice('4', 'r'), voice('5', 'parti')])).map((v) => v.id)).toEqual(['1', '5'])
})

test('deleting something takes along what was said about it', () => {
  const data = journal([voice('1', null), voice('2', 'a'), voice('3', 'p'), voice('4', 'r')])
  const after = (op: object) => project(data, [{ id: 'o', at: 9, ...op } as never]).voices.map((v) => v.id)
  expect(after({ type: 'entry.delete', entryId: 'a' })).toEqual(['1', '3', '4'])
  expect(after({ type: 'plan.delete', planId: 'p' })).toEqual(['1', '2'])
  expect(after({ type: 'reply.delete', planId: 'p', replyId: 'r' })).toEqual(['1', '2', '3'])
})

const RATE = 16_000
const tone = (hz: number, seconds: number, loud = .1) => Float32Array.from({ length: seconds * RATE }, (_, i) => loud * Math.sin(2 * Math.PI * hz * i / RATE))
/** A voice, as far as loudness goes: two seconds of sound, then a pause. */
const speech = (seconds: number, loud = .1) => tone(220, seconds, loud).map((x, i) => (i / RATE) % 2.5 < 2 ? x : x / 1000)

test('a long note is cut in the pauses, and nothing is lost', () => {
  for (const seconds of [7.1, 8, 10.4, 14.2, 70, 600]) {
    const x = speech(seconds)
    let at = 0
    while (at < x.length) {
      const to = endOf(x, at), last = to === x.length
      expect(to - at).toBeLessThanOrEqual(LONGEST * RATE)
      // Alone, half a word means nothing to an engine.
      expect(to - at).toBeGreaterThan(2 * RATE)
      if (!last) expect((to / RATE) % 2.5).toBeGreaterThan(1.95)
      at = to
    }
    expect(at).toBe(x.length)
  }
  expect(endOf(speech(5), 0)).toBe(5 * RATE)
  expect(endOf(new Float32Array(0), 0)).toBe(0)
})

test('a low voice is still a voice, a steady noise is not', () => {
  expect(nobody(speech(5))).toBe(false)
  expect(nobody(speech(5, .001))).toBe(false)
  expect(nobody(tone(220, 5))).toBe(true)
  expect(nobody(new Float32Array(5 * RATE))).toBe(true)
  expect(nobody(new Float32Array(0))).toBe(true)
})

test('the picture of a sound shows its pitch, level by level', () => {
  const { data, columns, real } = melsOf(Float32Array.from([...tone(300, 1), ...tone(3000, 1)]))
  expect([columns, real]).toEqual([201, 200])
  const loudest = (t: number) => Array.from({ length: MELS }, (_, m) => data[m * columns + t]!).reduce((best, x, m, all) => x > all[best]! ? m : best, 0)
  expect(loudest(50)).toBeLessThan(15)
  expect(loudest(150)).toBeGreaterThan(40)
  for (const m of [0, 20, 79]) {
    const row = data.subarray(m * columns, m * columns + real), mean = row.reduce((a, b) => a + b, 0) / real
    expect(mean).toBeCloseTo(0, 3)
    expect(Math.sqrt(row.reduce((a, b) => a + (b - mean) ** 2, 0) / (real - 1))).toBeCloseTo(1, 2)
    // Past the end of the sound there is nothing.
    expect(data[m * columns + real]).toBe(0)
  }
})
