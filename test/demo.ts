import type { Op, Settle } from '../src/shared/types.ts'
import { addDays, inNight, instant } from '../src/shared/time.ts'

/** Fictional fortnight ending with last night: four wakings a night, then a plan, then fewer. */
export function demoOps(today: string): Op[] {
  const ops: Op[] = []
  let n = 0
  type Body = Op extends infer O ? (O extends Op ? Omit<O, 'id' | 'at'> : never) : never
  const push = (o: Body, at: number) => ops.push({ ...o, id: `demo-op-${++n}`, at } as Op)
  const wakes: [string, string, Settle][][] = [
    [['21:55', '22:20', 'bras'], ['00:35', '01:00', 'lait'], ['03:05', '03:50', 'bras'], ['05:10', '05:30', 'bras']],
    [['21:35', '21:55', 'bras'], ['23:50', '00:05', 'lait'], ['02:00', '02:35', 'bras'], ['04:00', '04:25', 'bras'], ['05:25', '05:35', 'seul']],
    [['22:10', '22:30', 'bras'], ['01:05', '01:35', 'lait'], ['03:25', '04:05', 'bras'], ['05:35', '05:50', 'bras']],
    [['22:25', '22:45', 'bras'], ['01:55', '02:30', 'lait'], ['04:40', '05:00', 'bras']],
    [['21:40', '22:05', 'bras'], ['23:35', '00:00', 'bras'], ['01:50', '02:20', 'lait'], ['03:40', '04:15', 'bras']],
    [['22:00', '22:25', 'bras'], ['00:55', '01:25', 'lait'], ['03:35', '04:10', 'bras'], ['05:25', '05:40', 'seul']],
    [['22:20', '22:35', 'presence'], ['01:00', '01:30', 'lait'], ['03:50', '04:20', 'bras']],
    [['22:05', '22:40', 'presence'], ['00:50', '01:20', 'presence'], ['03:15', '03:45', 'lait'], ['05:20', '05:30', 'seul']],
    [['22:55', '23:20', 'presence'], ['02:05', '02:35', 'lait'], ['05:00', '05:20', 'seul']],
    [['23:25', '23:40', 'seul'], ['02:25', '02:55', 'lait'], ['05:05', '05:20', 'seul']],
    [['00:10', '00:35', 'presence'], ['04:05', '04:25', 'seul']],
    [['22:50', '23:05', 'presence']],
    [['00:40', '01:00', 'seul'], ['04:20', '04:40', 'presence']],
    [['01:25', '01:40', 'seul'], ['05:00', '05:10', 'seul']],
  ]
  wakes.forEach((ws, i) => {
    const d = addDays(today, i - 14)
    const at = inNight(d, '08:00')
    const base = (id: string) => ({ id: `demo-${d}-${id}` })
    if (i !== 3) for (const [j, [a, b]] of ([['09:30', '10:30'], ['14:05', '15:20']] as const).entries())
      push({ type: 'entry.put', entry: { ...base(`nap${j}`), kind: 'sleep', start: instant(d, a), end: instant(d, b), data: { type: 'sieste', place: i % 7 < 5 ? 'creche' : 'maison', text: i === 4 && j ? 'Réveillé par le bruit.' : undefined } } }, at)
    push({ type: 'entry.put', entry: { ...base('night'), kind: 'sleep', start: inNight(d, '19:45'), end: i === 11 ? null : inNight(d, i < 7 ? '06:20' : '06:45'), data: { type: 'nuit', how: [i < 7 ? 'bras' : 'presence'] } } }, at)
    ws.forEach(([a, b, how], j) => push({ type: 'entry.put', entry: { ...base(`wake${j}`), kind: 'wake', start: inNight(d, a), end: inNight(d, b), data: { how: [how] } } }, at))
    for (const [meal, h] of [['petit-dejeuner', '07:30'], ['dejeuner', '12:00'], ['gouter', '16:00'], ['diner', '18:45']] as const)
      if ((i * 5 + h.length + meal.length) % 9) push({ type: 'entry.put', entry: { ...base(meal), kind: 'food', start: instant(d, h), end: null, data: { meal, amount: (['bien', 'moyen', 'bien', 'peu', 'bien'] as const)[(i + meal.length) % 5] } } }, at)
    if (ws.some((w) => w[2] === 'lait')) push({ type: 'entry.put', entry: { ...base('milk'), kind: 'food', start: inNight(d, ws.find((w) => w[2] === 'lait')![0]), end: null, data: { meal: 'lait' } } }, at)
    if (i === 4) push({ type: 'entry.put', entry: { id: `ctx-${d}`, kind: 'note', start: instant(d, '12:00'), end: null, data: { text: 'Nez bouché depuis le matin.', tags: ['malade'] } } }, at)
    if (i < 13) push({ type: 'day.put', date: d, night: i === 11 ? 'partial' : 'complete', naps: i === 3 ? 'partial' : 'complete' }, at)
  })
  push({ type: 'plan.put', plan: { id: 'demo-plan', from: addDays(today, -7), text: 'Posé éveillé au coucher' } }, inNight(addDays(today, -8), '09:00'))
  return ops
}
