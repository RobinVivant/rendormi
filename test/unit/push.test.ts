import { describe, expect, test } from 'bun:test'
import { b64, encrypt, messageOf, publicKey, readDevice, ringOf, signature, unb64 } from '../../src/worker/push.ts'
import { instant } from '../../src/shared/time.ts'
import { cuePoint, donePoint, needPoint, nightPoint, onWaking, planPoint, type Point } from '../../src/shared/timeline.ts'
import { pushKey } from '../push-service.ts'

test('a message is sealed exactly as in the example of RFC 8291', async () => {
  const x = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'
  const raw = unb64(x)
  const jwk = { kty: 'EC', crv: 'P-256', x: b64(raw.slice(1, 33)), y: b64(raw.slice(33)), ext: true }
  const P256 = { name: 'ECDH', namedCurve: 'P-256' }
  const own = {
    publicKey: await crypto.subtle.importKey('raw', raw, P256, true, []),
    privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, P256, true, ['deriveBits']),
  } as CryptoKeyPair
  const to = { endpoint: '', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }
  expect(b64(await encrypt(to, 'When I grow up, I want to be a watermelon', unb64('DGv6ra1nlYgDCS1FRnbzlw'), own))).toBe(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
})

test('the sender signs for one push service, for less than a day, and signs again only when needed', async () => {
  const key = await pushKey(), now = Date.now()
  const pass = await signature(key, 'https://web.push.apple.com', 'https://rendormi.example', now)
  const [, claim, sign, k] = pass.match(/^vapid t=([\w-]+\.[\w-]+)\.([\w-]+), k=([\w-]+)$/)!
  expect(k).toBe(publicKey(key))
  const reader = await crypto.subtle.importKey('raw', unb64(k!), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, reader, unb64(sign!), new TextEncoder().encode(claim))).toBe(true)
  const { aud, exp, sub } = JSON.parse(new TextDecoder().decode(unb64(claim!.split('.')[1]!)))
  expect([aud, sub]).toEqual(['https://web.push.apple.com', 'https://rendormi.example'])
  expect(exp - now / 1000).toBeLessThan(24 * 3600)
  expect(await signature(key, 'https://web.push.apple.com', 'https://rendormi.example', now + 3600e3)).toBe(pass)
  expect(await signature(key, 'https://web.push.apple.com', 'https://rendormi.example', now + 11.5 * 3600e3)).not.toBe(pass)
})

describe('a phone gives an address the server may call', () => {
  const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }
  const reads = (endpoint: unknown, k: object = keys) => readDevice({ endpoint, keys: k }) !== null
  test('the push services of the browsers', () => {
    for (const ok of ['https://web.push.apple.com/abc', 'https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc']) expect(reads(ok)).toBe(true)
  })
  test('and nothing else', () => {
    for (const no of ['http://web.push.apple.com/a', 'https://web.push.apple.com.evil.example/a', 'https://evilpush.apple.com/a', 'https://web.push.apple.com:8443/a', 'https://a@web.push.apple.com/a', 'http://localhost:1/a', 'https://10.0.0.1/', 'x', 4, undefined]) expect(reads(no)).toBe(false)
    expect(reads('https://web.push.apple.com/a', { ...keys, auth: 'short' })).toBe(false)
    expect(readDevice(null)).toBeNull()
  })
})

describe('the message says who, what and when', () => {
  const now = instant('2027-01-05', '10:00')
  const point = (what: string, h: string, detail = '', day = '2027-01-05'): Point => ({ key: what + h, what, detail, at: instant(day, h), mark: 'note' })
  const plan = (text: string, was?: string) => planPoint('p', { at: now, author: 'C', from: '2027-01-05', text }, was === undefined ? undefined : { at: 0, author: 'C', from: '2027-01-05', text: was })
  test('for something noted', () => {
    expect(messageOf([point('Dîner', '09:10', 'Bien mangé, purée')], 'fil', 'Maman', now)).toEqual({ title: 'Dîner', body: 'Maman, 09:10 : Bien mangé, purée', to: '#fil' })
    expect(messageOf([point('Réveil', '03:00', 'pas encore de fin')], 'fil', 'Maman', now).body).toBe('Maman, 03:00')
    expect(messageOf([point('Réveil', '23:50', '20 min', '2027-01-04')], 'fil', 'Maman', now).body).toBe('Maman, 4 janv. à 23:50 : 20 min')
    expect(messageOf([{ ...point('Contexte', '12:00', 'dents'), timeless: true }], 'fil', 'Maman', now).body).toBe('Maman : dents')
    expect(messageOf([point('Réveil', '03:00'), point('Lait', '03:10')], 'fil', 'Maman', now)).toEqual({ title: '2 nouveautés dans le fil', body: 'Maman : Réveil 03:00, Lait 03:10', to: '#fil' })
  })
  test('for a plan', () => {
    expect(messageOf([plan('Posé éveillé')], 'consigne', 'Coach', now)).toEqual({ title: 'Nouvelle consigne', body: 'Coach : Posé éveillé', to: '#consigne' })
    expect(messageOf([plan('Une sieste', 'Deux siestes')], 'consigne', 'Coach', now)).toEqual({ title: 'Consigne modifiée', body: 'Coach : Une sieste', to: '#consigne' })
    expect(messageOf([plan('a'), plan('b')], 'consigne', 'Coach', now).title).toBe('2 nouvelles consignes')
    expect(messageOf([plan('a'), plan('b', 'c')], 'consigne', 'Coach', now).title).toBe('2 consignes ajoutées ou modifiées')
    const { body } = messageOf([plan('mot '.repeat(120))], 'consigne', 'Papa', now)
    expect(body.length).toBeLessThan(160)
    expect(body.endsWith('mot…')).toBe(true)
  })
  test('for a question and its answers', () => {
    const ask = (text: string, was?: string): Point => ({ ...plan(text, was), what: was === undefined ? 'Question' : 'Question modifiée', asks: true })
    const reply = (asks: boolean): Point => ({ ...point('Réponse', '09:00', 'Papa : Seul'), opens: 'p', asks })
    const title = (...points: Point[]) => messageOf(points, 'consigne', 'Coach', now).title
    expect(messageOf([ask('Il dort ?')], 'consigne', 'Coach', now)).toEqual({ title: 'Nouvelle question', body: 'Coach : Il dort ?', to: '#consigne' })
    expect([title(ask('a', 'b')), title(ask('a'), ask('b')), title(ask('a'), plan('b'))]).toEqual(['Question modifiée', '2 nouvelles questions', '2 nouveautés dans les consignes'])
    expect([title(reply(true)), title(reply(false)), title(reply(true), reply(true)), title(reply(true), reply(false))]).toEqual(['Réponse à une question', 'Réponse à une consigne', '2 réponses à une question', '2 réponses'])
  })
  test('for a plan that is over, the words of the night, what to note, and a night read again', () => {
    const over = donePoint({ id: 'p', text: 'Volets fermés' }, now)
    const say = (section: 'consigne' | 'nuits', ...points: Point[]) => messageOf(points, section, 'Coach', now)
    expect(say('consigne', over)).toEqual({ title: 'Consigne terminée', body: 'Coach : Volets fermés', to: '#consigne' })
    expect(say('consigne', over, over).title).toBe('2 consignes terminées')
    expect(say('consigne', over, plan('a')).title).toBe('2 nouveautés dans les consignes')
    expect(say('consigne', cuePoint({ id: 'c', planId: 'p', text: 'Attendre un peu.', author: 'Coach', at: now, until: null }))).toEqual({ title: 'Phrase pour la nuit', body: 'Coach : Attendre un peu.', to: '#consigne' })
    expect(say('consigne', needPoint({ id: 'n', at: now, author: 'Coach', kinds: [] })).body).toBe('Coach : Les nuits. Le reste est facultatif.')
    expect(say('nuits', nightPoint('2027-01-04', [], 'partial', now))).toEqual({ title: 'Nuit relue', body: 'Coach : Nuit de lundi à mardi, aucun réveil noté (notée en partie)', to: '#nuits' })
    const asked = planPoint('p', { at: now, author: 'C', from: '2027-01-05', text: 'Rendormi comment ?' }, undefined, true, onWaking(instant('2027-01-05', '01:25')))
    expect(say('consigne', asked)).toEqual({ title: 'Nouvelle question', body: 'Coach : Réveil de 01:25 : Rendormi comment ?', to: '#consigne' })
    expect([ringOf('nuits', instant('2027-07-05', '06:30')), ringOf('fil', instant('2027-07-05', '06:30'))]).toEqual(['relue', 'nuit'])
  })
  test('the night is when the phone would ring, by the clock of the parents', () => {
    const at = (h: string) => ringOf('fil', instant('2027-07-05', h))
    expect(['21:59', '22:00', '03:00', '06:59', '07:00'].map(at)).toEqual(['jour', 'nuit', 'nuit', 'nuit', 'jour'])
    expect(ringOf('consigne', instant('2027-07-05', '23:00'))).toBe('suivi')
  })
})
