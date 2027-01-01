import { afterAll, beforeAll, expect, test } from 'bun:test'
import { addDays, dateOf, dayMonth, hm, inNight, nightName } from '../../src/shared/time.ts'
import { makePdf } from '../pdf.ts'
import { pushKey, pushService } from '../push-service.ts'
import { startServer } from '../server.ts'

const push = pushService()
let s: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { s = await startServer({ Papa: 'parent', Maman: 'parent', Coach: 'coach', Raccourci: 'tap' }, { PUSH_KEY: await pushKey(), PUSH_TEST_ORIGIN: push.origin }) }, 60_000)
afterAll(async () => { await s.stop(); push.stop() })

const as = (who: string) => ({ cookie: `rendormi=${s.tokens[who]}` })
const ask = (who: string, method: string, body?: object) => fetch(`${s.url}/api/push`, { method, headers: as(who), body: body && JSON.stringify(body) })
const today = dateOf(Date.now())
const plan = (text: string, id: string = crypto.randomUUID()) => ({ id: crypto.randomUUID(), at: Date.now(), type: 'plan.put', plan: { id, from: today, text } })
const ops = async (who: string, ...list: object[]) => (await fetch(`${s.url}/api/ops`, { method: 'POST', headers: as(who), body: JSON.stringify({ ops: list }) })).status
/** What arrived since the last call. Sending goes on after the answer, so silence is given time too. */
async function arrived(count: number) {
  for (let i = 0; i < 40 && push.received.length < count; i++) await Bun.sleep(50)
  await Bun.sleep(300)
  return push.received.splice(0).map((r) => `${r.phone} | ${r.message.title} | ${r.message.body}`).sort()
}

const now = () => Date.now()
const op = (o: object) => ({ id: crypto.randomUUID(), at: now(), ...o })
/** Both sides of a waking, long enough ago not to touch what other tests noted. */
const earlier = now() - 9 * 3600_000
const clock = (at: number) => (dateOf(at) === dateOf(now()) ? hm(at) : `${dayMonth(dateOf(at))} à ${hm(at)}`)

test('anyone who reads the journal turns them on, with an address of a push service, and one arrives at once', async () => {
  const papa = await push.phone('papa')
  expect((await fetch(`${s.url}/api/push`)).status).toBe(401)
  expect((await ask('Raccourci', 'POST', papa)).status).toBe(401)
  expect((await ask('Papa', 'POST', { ...papa, endpoint: 'https://evil.example/x' })).status).toBe(400)
  expect(((await (await ask('Papa', 'GET')).json()) as { key: string }).key).toMatch(/^B[\w-]{86}$/)
  expect(await (await ask('Papa', 'POST', { ...papa, hello: true })).json()).toEqual({ sent: true })
  expect(await arrived(1)).toEqual(['papa | Notifications activées | Ce que les autres notent s’affichera ici.'])
  expect(await (await ask('Maman', 'POST', await push.phone('maman'))).json()).toEqual({ sent: false })
  expect(await arrived(0)).toEqual([])
  // Each one silences their own phones only, whatever address they know.
  const phones = () => s.read('SELECT endpoint FROM devices').length
  expect([(await ask('Maman', 'DELETE', { endpoint: papa.endpoint })).status, phones()]).toEqual([200, 2])
  expect([(await ask('Papa', 'DELETE', { endpoint: papa.endpoint })).status, phones()]).toEqual([200, 1])
  // Made-up addresses do not pile up, and the last ones are kept.
  for (let i = 0; i < 12; i++) await ask('Papa', 'POST', { ...papa, endpoint: `${papa.endpoint}-${i}` })
  expect([phones(), s.read("SELECT endpoint FROM devices WHERE endpoint LIKE '%-11'").length]).toEqual([11, 1])
  s.sql("DELETE FROM devices WHERE endpoint LIKE '%-_' OR endpoint LIKE '%-__'")
  await ask('Papa', 'POST', papa)
})

test('a plan added or changed tells the others, never the one who did it, and only once', async () => {
  const first = plan('Posé éveillé au coucher')
  await ops('Coach', first)
  expect(await arrived(2)).toEqual(['maman | Nouvelle consigne | Coach : Posé éveillé au coucher', 'papa | Nouvelle consigne | Coach : Posé éveillé au coucher'])
  // The same queue sent again, saved without a change, deleted: nothing new to read.
  await ops('Coach', first)
  await ops('Coach', plan('Posé éveillé au coucher', first.plan.id))
  expect(await arrived(0)).toEqual([])
  await ops('Papa', plan('Posé bien éveillé au coucher', first.plan.id))
  expect(await arrived(1)).toEqual(['maman | Consigne modifiée | Papa : Posé bien éveillé au coucher'])
  await ops('Papa', op({ type: 'plan.delete', planId: first.plan.id }))
  expect(await arrived(0)).toEqual([])
  await ops('Papa', plan('Deux siestes'), plan('Pas de biberon après 4 h'), plan('Bruits blancs'))
  expect(await arrived(1)).toEqual(['maman | 3 nouvelles consignes | Papa : Deux siestes'])
})

test('an answer and a spoken note tell the others who it is', async () => {
  const asked = plan('Comment s’est-il rendormi ?')
  await ops('Coach', { ...asked, plan: { ...asked.plan, asks: true } })
  expect(await arrived(2)).toEqual(['maman | Nouvelle question | Coach : Comment s’est-il rendormi ?', 'papa | Nouvelle question | Coach : Comment s’est-il rendormi ?'])
  await ops('Papa', op({ type: 'reply.put', planId: asked.plan.id, replyId: crypto.randomUUID(), text: 'Dans les bras' }))
  expect(await arrived(1)).toEqual(['maman | Réponse à une question | Papa : Dans les bras'])
  const bytes = new Uint8Array(64)
  bytes.set([0, 0, 0, 24, ...new TextEncoder().encode('ftypM4A ')])
  expect((await fetch(`${s.url}/api/files/${crypto.randomUUID()}?seconds=91`, { method: 'PUT', headers: as('Coach'), body: bytes })).status).toBe(200)
  expect(await arrived(2)).toEqual(['maman | Note vocale | Coach, 1:31', 'papa | Note vocale | Coach, 1:31'])
})

test('every new point of the thread tells the others, whichever way it came', async () => {
  await ask('Coach', 'POST', await push.phone('coach'))
  const to = (...lines: string[]) => lines.flatMap((l) => [`coach | Lou : ${l}`, `papa | ${l}`]).sort()
  // From the shortcut of the locked phone, which is its own person here.
  await fetch(`${s.url}/api/tap`, { method: 'POST', headers: { authorization: `Bearer ${s.tokens.Raccourci}` }, body: '{"action":"milk"}' })
  expect((await arrived(3)).map((l) => l.split(' | ').slice(0, 2).join())).toEqual(['coach,Lou : Lait', 'maman,Lait', 'papa,Lait'])

  const waking = { id: crypto.randomUUID(), kind: 'wake', start: earlier, end: null, data: {} }
  await ops('Maman', op({ type: 'entry.put', entry: waking }))
  expect(await arrived(2)).toEqual(to(`Réveil | Maman, ${clock(earlier)}`))
  // How it went and when it ended complete the same point. The other parent noting the same waking adds none.
  await ops('Maman', op({ type: 'entry.patch', entryId: waking.id, kind: 'wake', set: { end: earlier + 1200_000, data: { how: ['seul'] } } }))
  await ops('Papa', op({ type: 'entry.put', entry: { ...waking, id: crypto.randomUUID(), start: earlier + 60_000 } }))
  await ops('Maman', op({ type: 'day.put', date: today, naps: 'complete' }))
  expect(await arrived(0)).toEqual([])

  const file = `${s.url}/api/files/${crypto.randomUUID()}?name=Plan`
  for (let i = 0; i < 2; i++) await fetch(file, { method: 'PUT', headers: as('Maman'), body: makePdf(['Un']) })
  expect(await arrived(2)).toEqual(to('Nouveau document | Maman : Plan'))

  // A phone back from a night without network: one message for what was noted, one for the plan.
  const note = (text: string, at: number) => op({ type: 'entry.put', entry: { id: crypto.randomUUID(), kind: 'note', start: at, end: null, data: { text } } })
  await ops('Maman', note('Une', earlier), note('Deux', earlier + 60_000), plan('Chambre à 19 °C'))
  expect(await arrived(4)).toEqual(to(`2 nouveautés dans le fil | Maman : Remarque ${clock(earlier)}, Remarque ${clock(earlier + 60_000)}`, 'Nouvelle consigne | Maman : Chambre à 19 °C'))
}, 20_000)

test('a night read again is told to the consultant alone, and what she decides to both parents', async () => {
  const both = (...lines: string[]) => lines.flatMap((l) => [`maman | ${l}`, `papa | ${l}`]).sort()
  const date = addDays(today, -3), night = (coverage: string) => op({ type: 'day.put', date, night: coverage })
  await ops('Papa', op({ type: 'entry.put', entry: { id: crypto.randomUUID(), kind: 'sleep', start: inNight(date, '19:30'), end: inNight(date, '06:45'), data: { type: 'nuit' } } }))
  await arrived(2)
  await ops('Papa', night('complete'))
  expect(await arrived(1)).toEqual([`coach | Lou : Nuit relue | Papa : ${nightName(date)}, aucun réveil`])
  await ops('Papa', night('partial'))
  expect(await arrived(0)).toEqual([])
  const [a, b] = [plan('Volets fermés'), plan('Lumière rouge')]
  await ops('Coach', a, b)
  await arrived(2)
  await ops('Coach', op({ type: 'cue.put', cueId: crypto.randomUUID(), planId: a.plan.id, text: 'Volets fermés' }))
  expect(await arrived(2)).toEqual(both('Phrase de la nuit | Coach : Volets fermés'))
  await ops('Coach', ...[a, b].map((p) => op({ type: 'plan.mark', planId: p.plan.id, done: true })))
  expect(await arrived(2)).toEqual(both('2 consignes terminées | Coach : Volets fermés'))
  await ops('Coach', op({ type: 'plan.mark', planId: a.plan.id, done: false }), op({ type: 'cue.clear' }))
  expect(await arrived(0)).toEqual([])
  await ops('Coach', op({ type: 'needs.put', kinds: ['siestes'] }))
  expect(await arrived(2)).toEqual(both('Ce qu’il faut noter | Coach : Les nuits et les siestes. Le reste est facultatif.'))
}, 20_000)

test('a phone only rings for what it asked for', async () => {
  const phone = await push.phone('coach')
  await ask('Coach', 'POST', { ...phone, mutes: ['jour', 'nuit', 'inconnu'] })
  expect(s.read("SELECT mutes FROM devices WHERE endpoint LIKE '%/coach'")).toEqual([{ mutes: 'jour,nuit' }])
  await ops('Maman', op({ type: 'entry.put', entry: { id: crypto.randomUUID(), kind: 'note', start: earlier, end: null, data: { text: 'x' } } }), plan('Lumière éteinte'))
  expect((await arrived(3)).map((l) => l.split(' | ')[0])).toEqual(['coach', 'papa', 'papa'])
  await ask('Coach', 'DELETE', { endpoint: phone.endpoint })
})

test('a phone lent to the other parent, turned off, or gone', async () => {
  // Papa's phone now opens Maman's link.
  const lent = await push.phone('papa')
  await ask('Papa', 'POST', lent)
  await ask('Maman', 'POST', lent)
  await ops('Maman', plan('Une'))
  expect(await arrived(0)).toEqual([])
  await ask('Papa', 'POST', lent)
  await ops('Maman', plan('Deux'))
  expect(await arrived(1)).toEqual(['papa | Nouvelle consigne | Maman : Deux'])

  expect((await ask('Papa', 'DELETE', { endpoint: lent.endpoint })).status).toBe(200)
  push.remove('maman')
  // A phone that no longer answers does not stop the plan from being saved, and is forgotten.
  expect(await ops('Coach', plan('Trois'))).toBe(200)
  expect(await arrived(0)).toEqual([])
  expect(s.read('SELECT count(*) AS n FROM devices')).toEqual([{ n: 0 }])
}, 20_000)
