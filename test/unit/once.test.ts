import { expect, test } from 'bun:test'
import { momentAt } from '../../src/shared/moment.ts'
import { once } from '../../src/shared/once.ts'
import { project } from '../../src/shared/project.ts'
import { addDays } from '../../src/shared/time.ts'
import type { Entry } from '../../src/shared/types.ts'
import { demoOps } from '../../src/shared/demo.ts'

test('a list is worked out once, and a changed one again', () => {
  let n = 0
  const size = once((entries) => { n++; return entries.length })
  const list: Entry[] = []
  expect([size(list), size(list), size([...list])]).toEqual([0, 0, 0])
  expect(n).toBe(2)
})

test('the thread asks what he was doing at every line without reading the night again', () => {
  const today = '2027-04-10'
  const ops = Array.from({ length: 13 }, (_, i) => demoOps(addDays(today, -14 * i)).map((o) => ({ ...o, id: `${o.id}-${i}` }))).flat()
  const { entries } = project({ me: { person: 'P', role: 'parent' }, entries: [], days: [], plans: [], docs: [], voices: [], cues: [], needs: [] }, ops)
  const list = new Proxy(entries, { get: (t, k) => { if (k === 'filter') reads++; const v = Reflect.get(t, k) as unknown; return typeof v === 'function' ? v.bind(t) : v } })
  let reads = 0
  for (const e of entries) momentAt(list, e.start + 1)
  expect(entries.length).toBeGreaterThan(1000)
  expect(reads).toBeLessThan(6)
})
