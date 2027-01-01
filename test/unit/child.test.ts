import { expect, test } from 'bun:test'
import { HE, wordsFor } from '../../src/shared/child.ts'
import { project } from '../../src/shared/project.ts'
import { newPoints, nightPoint } from '../../src/shared/timeline.ts'
import { inNight } from '../../src/shared/time.ts'
import { applyTap } from '../../src/shared/tap.ts'
import type { Entry, Snapshot, TapAction } from '../../src/shared/types.ts'

const N = '2027-01-05', t = (h: string) => inNight(N, h), she = wordsFor(true)
const base = { author: 'Papa', updatedAt: 0 }
const night: Entry[] = [
  { ...base, id: 'n', kind: 'sleep', start: t('19:40'), end: t('06:50'), data: { type: 'nuit', how: ['seul'] } },
  { ...base, id: 'w', kind: 'wake', start: t('02:00'), end: t('02:20'), data: { how: ['seul'] } },
]

test('until the consultant has chosen, everyone reads « il »', () => {
  expect([wordsFor(), wordsFor(false)]).toEqual([HE, HE])
  expect(newPoints([], night)[0]).toMatchObject({ what: 'Endormi pour la nuit', detail: expect.stringMatching(/, seul$/) })
})

test('what a notification says agrees too', () => {
  expect(newPoints([], night, she).map((p) => p.what)).toEqual(['Endormie pour la nuit', 'Réveil'])
  expect(newPoints([], night, she).map((p) => p.detail)).toEqual([expect.stringMatching(/, seule$/), '20 min, seule'])
  expect(newPoints([{ ...night[0]!, end: null } as Entry], night, she).map((p) => p.what)).toContain('Levée')
  expect(nightPoint(N, night, 'complete', t('08:00'), she).detail).toBe('Nuit de mardi à mercredi, 1 réveil, sans aide, 20 min éveillée')
})

test('every answer to a press agrees', () => {
  const say = (entries: Entry[], action: TapAction, h: string) => applyTap(entries, action, t(h), 'x', 'Papa', undefined, she).message
  const open = [{ ...night[0]!, end: null } as Entry], awake = [...open, { ...night[1]!, end: null } as Entry]
  expect([say([], 'down', '19:40'), say(open, 'awake', '02:00'), say(awake, 'asleep', '02:20'), say(open, 'asleep', '02:20'), say(open, 'up', '06:50'), say(night, 'up', '07:00'), say(open, 'down', '19:41'), say(awake, 'awake', '02:01'), say([], 'up', '09:00')])
    .toEqual(['Noté 19:40, endormie', 'Noté 02:00, réveillée', 'Noté 02:20, rendormie', 'Noté 02:20, rendormie, heure du réveil à compléter', 'Noté 06:50, levée', 'Déjà noté, levée à 06:50', 'Déjà noté, endormie à 19:40', 'Déjà noté, réveillée à 02:00', 'Noté 09:00, levée, à préciser'])
})

test('a press waiting for the network forgets neither the name nor how she is called', () => {
  const seen: Snapshot = { me: { person: 'Papa', role: 'parent' }, child: 'Léa', girl: true, entries: [], days: [], plans: [], docs: [], voices: [], cues: [], needs: [] }
  expect(project(seen, [{ id: 'x', at: t('09:00'), type: 'tap', action: 'up' }])).toMatchObject({ child: 'Léa', girl: true, entries: [{ data: { text: 'Repère « levée », sans sommeil noté à ce moment' } }] })
})
