import { expect, test } from 'bun:test'
import { deviceOf, handheld } from '../../src/shared/device.ts'

const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/', safari = '605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15', chrome = '537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36'
const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)', android = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0'
test('a device is called what she would call it', () => {
  for (const [ua, touch, alone, name] of [
    [`${iphone} Version/27.0 Mobile/15E148 Safari/604.1`, true, false, 'iPhone, Safari'],
    [`${iphone} CriOS/146.0 Mobile/15E148 Safari/604.1`, true, false, 'iPhone, Chrome'],
    // The icon keeps its own session: on one iPhone, that makes two lines, and they must not read the same.
    [`${iphone} Mobile/15E148`, true, true, 'iPhone, écran d’accueil'],
    [mac + safari, false, false, 'Mac, Safari'], [mac + safari, true, false, 'iPad, Safari'], [mac + chrome, false, true, 'Mac, app installée'],
    [`Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/${chrome} Edg/146.0.0.0`, false, false, 'PC Windows, Edge'],
    [`${android} Mobile Safari/537.36`, true, false, 'Téléphone Android, Chrome'], [`${android} Safari/537.36`, true, false, 'Tablette Android, Chrome'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', false, false, 'Ordinateur Linux, Firefox'], ['curl/8', false, false, 'Appareil'],
  ] as const) expect(deviceOf(ua, touch, alone)).toBe(name)
  expect(['iPhone', 'iPad', 'Téléphone Android', 'Mac', 'PC Windows', 'Appareil'].map(handheld)).toEqual([true, true, true, false, false, false])
})
