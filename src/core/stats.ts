import type { Channel, Lap } from './types.ts'
import { slice } from './signal.ts'

export interface Summary {
  min: number
  max: number
  mean: number
  std: number
  start: number
  end: number
}

export function summarize(c: Channel, lap: Lap): Summary | null {
  const v = slice(c, lap.t0, lap.t1)
  let n = 0
  let min = Infinity
  let max = -Infinity
  let mean = 0
  let m2 = 0
  for (let i = 0; i < v.length; i++) {
    const x = v[i]!
    if (!Number.isFinite(x)) continue
    n++
    if (x < min) min = x
    if (x > max) max = x
    const d = x - mean
    mean += d / n
    m2 += d * (x - mean)
  }
  if (n === 0) return null
  return { min, max, mean, std: Math.sqrt(m2 / n), start: v[0]!, end: v[v.length - 1]! }
}

/** Zeitanteil je Klasse in Prozent; die Grenzen gelten für alle verglichenen Runden. */
export function histogram(c: Channel, lap: Lap, lo: number, hi: number, bins: number): Float64Array {
  const out = new Float64Array(bins)
  const v = slice(c, lap.t0, lap.t1)
  const w = (hi - lo) / bins
  let n = 0
  for (let i = 0; i < v.length; i++) {
    const x = v[i]!
    if (!Number.isFinite(x)) continue
    n++
    const b = Math.floor((x - lo) / w)
    if (b >= 0 && b < bins) out[b]!++
    else if (x === hi) out[bins - 1]!++
  }
  if (n > 0) for (let b = 0; b < bins; b++) out[b] = (out[b]! / n) * 100
  return out
}

export interface Spectrum {
  freq: Float64Array
  amp: Float64Array
}

/** Amplitudenspektrum, gemittelt über halb überlappende Hann-Fenster (Welch). */
export function spectrum(c: Channel, lap: Lap, size = 1024): Spectrum | null {
  const v = slice(c, lap.t0, lap.t1)
  let n = size
  while (n > v.length) n /= 2
  if (n < 32) return null
  const amp = new Float64Array(n / 2)
  let blocks = 0
  for (let at = 0; at + n <= v.length; at += n / 2) {
    const re = new Float64Array(n)
    const im = new Float64Array(n)
    let mean = 0
    for (let i = 0; i < n; i++) mean += (v[at + i]! || 0) / n
    for (let i = 0; i < n; i++) re[i] = ((v[at + i]! || 0) - mean) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n))
    fft(re, im)
    // Faktor 4/n: zweiseitig auf einseitig (2) und Mittelwert des Hann-Fensters (0,5).
    for (let k = 0; k < n / 2; k++) amp[k]! += ((re[k]! ** 2 + im[k]! ** 2) * 16) / n ** 2
    blocks++
  }
  for (let k = 0; k < n / 2; k++) amp[k] = Math.sqrt(amp[k]! / blocks)
  return { freq: Float64Array.from({ length: n / 2 }, (_, k) => (k * c.freq) / n), amp }
}

/** Iterative Radix-2-FFT; die Länge muss eine Zweierpotenz sein. */
export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j]!, re[i]!]
      ;[im[i], im[j]] = [im[j]!, im[i]!]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k)
        const wi = Math.sin(ang * k)
        const a = i + k
        const b = a + len / 2
        const xr = re[b]! * wr - im[b]! * wi
        const xi = re[b]! * wi + im[b]! * wr
        re[b] = re[a]! - xr
        im[b] = im[a]! - xi
        re[a]! += xr
        im[a]! += xi
      }
    }
  }
}
