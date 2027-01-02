import { expect, test } from 'bun:test'
import { version } from '../../package.json'
import { wrongWith } from '../../scripts/nouveautes.ts'
import news from '../../site/nouveautes.json'

const note = (more: object = {}) => ({ version: '1.10.0', title: 'Du neuf', points: ['Une chose.', 'Une autre.'], ...more })

test('the version about to go out says what it brings', () => expect(wrongWith(news, version)).toEqual([]))

test('a version without its notes, or with notes nobody could read, does not go out', () => {
  const old = note({ version: '1.9.0' })
  expect(wrongWith([note(), old], '1.10.0')).toEqual([])
  const bad: [unknown, string][] = [
    [null, 'vide'], [[], 'vide'], [[old], 'commence par 1.9.0'], [[null], 'commence par undefined'],
    [[note(), note()], 'la plus récente'], [[note(), note({ version: '1.11.0' })], 'la plus récente'], [[note(), note({ version: 'bientôt' })], '1.2.3'],
    [[note({ title: undefined })], 'manque le titre'], [[note({ title: '  ' })], 'manque le titre'], [[note({ title: 'a'.repeat(121) })], '121 signes'], [[note({ title: 'Du neuf.' })], 'point'],
    [[note({ points: undefined })], 'il y en a 0'], [[note({ points: [] })], 'il y en a 0'], [[note({ points: 'Une chose.' })], 'il y en a 0'], [[note({ points: ['Une chose.', ''] })], 'vide'], [[note({ points: ['Une chose.', 3] })], 'vide'],
    [[note({ points: ['Une chose.', 'a'.repeat(201)] })], '200 signes'], [[note({ points: ['Une chose.', 'Votre app change.'] })], 'ni « tu »'], [[note({ title: 'Tu vois tout' })], 'ni « tu »'],
  ]
  for (const [list, why] of bad) expect(wrongWith(list, '1.10.0').join('\n')).toContain(why)
})
