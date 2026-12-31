import { expect, test } from 'bun:test'

type Three = [number, number, number]
/** What each kind of colour blindness makes of a colour: Machado, Oliveira and Fernandes, 2009, full strength, on linear light. */
const SIGHT: Record<string, Three[]> = {
  sans: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
}
const times = (m: Three[], v: Three) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]) as Three
/** The colour as OKLab places it, so that a distance is a difference one sees. */
const seen = (hex: string, sight: string) => {
  const light = [1, 3, 5].map((i) => { const x = parseInt(hex.slice(i, i + 2), 16) / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }) as Three
  const eye = times(SIGHT[sight]!, light).map((x) => Math.min(1, Math.max(0, x))) as Three
  const lms = times([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], eye).map(Math.cbrt) as Three
  return times([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]], lms)
}

test('sleep, awake, food and plans stay apart for every kind of colour blindness', async () => {
  const css = await Bun.file(new URL('../../src/app/styles.css', import.meta.url)).text()
  const every = (name: string) => [...css.matchAll(new RegExp(`--${name}: (#[0-9a-f]{6})`, 'g'))].map((m) => m[1]!)
  const close: string[] = []
  for (const [i, scheme] of ['clair', 'sombre'].entries()) for (const sight of Object.keys(SIGHT)) {
    const marks = ['night', 'sun', 'meal', 'ink'].map((name) => [name, seen(every(name)[i]!, sight)] as const)
    for (const [n, [a, p]] of marks.entries()) for (const [b, q] of marks.slice(n + 1)) {
      const gap = 100 * Math.hypot(...p.map((x, j) => x - q[j]!))
      if (gap < 14) close.push(`${scheme}, ${sight} : ${a} et ${b}, ${gap.toFixed(1)}`)
    }
  }
  expect(close).toEqual([])
})
