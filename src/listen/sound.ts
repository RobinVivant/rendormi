import { RATE } from '../shared/engines.ts'
import { level } from './cut.ts'

/** Nobody speaks: a voice comes and goes, however low it was recorded, while the noise of a room or of a machine stays level. */
export function nobody(x: Float32Array): boolean {
  const step = RATE / 10, levels: number[] = []
  for (let i = 0; i + step <= x.length; i += step) levels.push(level(x, i, i + step))
  levels.sort((a, b) => a - b)
  return !levels.length || levels.at(-1)! <= 2.5 * levels[Math.floor(levels.length / 10)]!
}

const SIZE = 512, BINS = SIZE / 2 + 1, HOP = 160, WINDOW = 400
export const MELS = 80

/** Pitch as the ear spaces it (Slaney's scale), which is how the model was trained. */
const pitch = (hz: number) => hz < 1000 ? hz / (200 / 3) : 15 + Math.log(hz / 1000) / (Math.log(6.4) / 27)
const hertz = (m: number) => m < 15 ? m * (200 / 3) : 1000 * Math.exp((m - 15) * (Math.log(6.4) / 27))
/** For each band, its first frequency bin and the weight of the following ones. */
const bands = (() => {
  const top = pitch(RATE / 2), edges = Array.from({ length: MELS + 2 }, (_, i) => hertz(top * i / (MELS + 1)))
  return Array.from({ length: MELS }, (_, m) => {
    const [a, b, c] = edges.slice(m, m + 3) as [number, number, number]
    const all = Array.from({ length: BINS }, (_, k) => { const f = k * RATE / SIZE; return Math.max(0, Math.min((f - a) / (b - a), (c - f) / (c - b))) * 2 / (c - a) })
    const first = Math.max(0, all.findIndex((w) => w > 0))
    return { first, weights: all.slice(first, all.findLastIndex((w) => w > 0) + 1) }
  })
})()
const hann = Float64Array.from({ length: SIZE }, (_, i) => {
  const n = i - (SIZE - WINDOW) / 2
  return n < 0 || n >= WINDOW ? 0 : .5 - .5 * Math.cos(2 * Math.PI * n / (WINDOW - 1))
})
const turn = Float64Array.from({ length: SIZE }, (_, i) => i % 2 ? -Math.sin(2 * Math.PI * (i >> 1) / SIZE) : Math.cos(2 * Math.PI * (i >> 1) / SIZE))

/** Fourier transform in place. */
function fourier(re: Float64Array, im: Float64Array) {
  for (let i = 1, j = 0; i < SIZE; i++) {
    let bit = SIZE >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { const a = re[i]!, b = im[i]!; re[i] = re[j]!; im[i] = im[j]!; re[j] = a; im[j] = b }
  }
  for (let n = 2; n <= SIZE; n <<= 1) for (let i = 0; i < SIZE; i += n) for (let k = 0; k < n / 2; k++) {
    const t = k * (SIZE / n) * 2, c = turn[t]!, s = turn[t + 1]!, p = i + k, q = p + n / 2
    const a = re[q]! * c - im[q]! * s, b = re[q]! * s + im[q]! * c
    re[q] = re[p]! - a; im[q] = im[p]! - b; re[p]! += a; im[p]! += b
  }
}

/** The picture of the sound the light engine reads: a row for each band, a column every 10 ms. `real`: the columns that hold sound. */
export function melsOf(x: Float32Array): { data: Float32Array; columns: number; real: number } {
  const columns = Math.floor(x.length / HOP) + 1, real = Math.floor(x.length / HOP)
  const data = new Float32Array(MELS * columns), re = new Float64Array(SIZE), im = new Float64Array(SIZE), power = new Float64Array(BINS)
  for (let t = 0; t < real; t++) {
    const from = t * HOP - SIZE / 2
    for (let i = 0; i < SIZE; i++) {
      const at = from + i
      // High notes are raised a little, as during the training.
      re[i] = at < 0 || at >= x.length ? 0 : (x[at]! - (at ? .97 * x[at - 1]! : 0)) * hann[i]!
    }
    im.fill(0)
    fourier(re, im)
    for (let k = 0; k < BINS; k++) power[k] = re[k]! ** 2 + im[k]! ** 2
    // A plain loop: going through `entries()` here makes an object for each band every 10 ms, and WebKit never gave that memory back.
    for (let m = 0; m < MELS; m++) {
      const { first, weights } = bands[m]!
      let sum = 0
      for (let k = 0; k < weights.length; k++) sum += weights[k]! * power[first + k]!
      data[m * columns + t] = Math.log(sum + 2 ** -24)
    }
  }
  for (let m = 0; m < MELS; m++) {
    const row = data.subarray(m * columns, m * columns + real)
    const mean = row.reduce((a, b) => a + b, 0) / real
    const spread = Math.sqrt(row.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, real - 1)) + 1e-5
    for (let t = 0; t < real; t++) row[t] = (row[t]! - mean) / spread
  }
  return { data, columns, real }
}
