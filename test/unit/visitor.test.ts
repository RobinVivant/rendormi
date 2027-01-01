import { expect, test } from 'bun:test'
import { EMAIL } from '../../src/shared/letter.ts'
import { bodyOf, visitor } from '../../src/site/visitor.ts'

test('one home counts as one visitor, however its address is written', () => {
  expect(visitor('203.0.113.7')).toBe('203.0.113.7')
  expect(visitor('')).toBe('')
  const home = visitor('2001:db8:12:3400:aaaa:bbbb:cccc:dddd')
  for (const same of ['2001:db8:12:3400::1', '2001:0DB8:0012:34ff::', '2001:db8:12:3412:1:2:3:4']) expect([same, visitor(same)]).toEqual([same, home])
  expect(visitor('2001:db8:12:3500::1')).not.toBe(home)
  // Zeros left out in the middle: the end, which anyone can change at will, does not make another visitor.
  expect(visitor('2001:db8::a:b:c:d')).toBe(visitor('2001:db8::1'))
  expect(visitor('2001:db8::a:b:c:d')).toBe(visitor('2001:db8:0:0:9:9:9:9'))
})

test('a small demand is read, and anything else is nothing', async () => {
  const sent = (body?: BodyInit) => bodyOf(new Request('http://x', { method: 'POST', body }))
  expect(await sent('{"text":"é🌙"}')).toEqual({ text: 'é🌙' })
  for (const wrong of [undefined, '', '[]', 'null', '{', '"x"']) expect(await sent(wrong)).toBeNull()
  let given = 0
  const endless = new ReadableStream({ pull(c) { given++; c.enqueue(new Uint8Array(4096).fill(32)) } })
  expect(await sent(endless)).toBeNull()
  expect(given).toBeLessThan(10)
})

test('an address that would write to someone else as well is refused', () => {
  for (const good of ['camille@exemple.fr', 'camille.du-pont+bebe@sous.exemple.fr', 'zoé@exemple.fr', "o'neil@exemple.ie"]) expect([good, EMAIL.test(good)]).toEqual([good, true])
  for (const bad of ['a,b@exemple.fr', 'a;b@exemple.fr', 'a&bcc=x@exemple.fr', 'a?cc=x@exemple.fr', 'a%2Cb@exemple.fr', 'a@b,c.fr', '<a@exemple.fr']) expect([bad, EMAIL.test(bad)]).toEqual([bad, false])
})
