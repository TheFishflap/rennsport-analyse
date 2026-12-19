import type { Lap, Session } from './types.ts'
import { lapTrack, linspace, positions, smooth, timesAtDistance, type LapTrack } from './signal.ts'

/*
 * Örtlicher Abgleich zweier Runden: Für jeden Punkt der Referenzlinie der Zeitpunkt, zu dem
 * die andere Runde dessen Querlinie passiert. Ein Abgleich nur über die Weglänge erzeugt in
 * langsamen Kurven Scheinverluste, weil eine weitere Linie mehr Meter hat.
 */
const STEP = 4
const WINDOW = 80
const MAX_OFFSET = 30

export interface Aligned extends LapTrack {
  /** Fester GPS-Versatz dieser Runde gegenüber der Referenz in Metern (Ost, Nord). */
  drift: { x: number; y: number }
}

const cache = new WeakMap<Lap, WeakMap<Lap, Aligned | null>>()

/** Wegachse der Runde in Metern der Referenzrunde; null ohne GPS oder bei anderer Strecke. */
export function alignedTrack(refS: Session, ref: Lap, s: Session, lap: Lap): Aligned | null {
  let m = cache.get(ref)
  if (!m) cache.set(ref, (m = new WeakMap()))
  const hit = m.get(lap)
  if (hit !== undefined) return hit
  const out = compute(refS, ref, s, lap)
  m.set(lap, out)
  return out
}

function compute(refS: Session, ref: Lap, s: Session, lap: Lap): Aligned | null {
  const a = lapTrack(refS, ref)
  const b = lapTrack(s, lap)
  if (!a || !b) return null
  const n = Math.round(a.length / STEP) + 1
  const dRef = linspace(0, a.length, n)
  const p = positions(refS, timesAtDistance(a, dRef), 2)
  if (!p) return null
  // Vergleichsrunde doppelt so fein abtasten, damit der Schnittpunkt sauber interpoliert.
  const m = n * 2
  const tB = timesAtDistance(b, linspace(0, b.length, m))
  const q = positions(s, tB, 4, p.origin)
  if (!q) return null

  const drift = estimateDrift(p, q, n, m)
  for (let j = 0; j < m; j++) { q.x[j]! -= drift.x; q.y[j]! -= drift.y }

  const found: { i: number; t: number }[] = []
  let from = 0
  let misses = 0
  for (let i = 1; i < n - 1; i++) {
    const hx = p.x[i + 1]! - p.x[i - 1]!
    const hy = p.y[i + 1]! - p.y[i - 1]!
    const len = Math.hypot(hx, hy) || 1
    const along = (j: number) => ((q.x[j]! - p.x[i]!) * hx + (q.y[j]! - p.y[i]!) * hy) / len
    const guess = (i / (n - 1)) * (m - 1)
    const half = WINDOW / (b.length / m)
    let best = -1
    let bestAt = 0
    let bestOff = MAX_OFFSET
    for (let j = Math.max(from, Math.floor(guess - half)); j < Math.min(m - 1, guess + half); j++) {
      const u = along(j)
      const v = along(j + 1)
      if (u > 0 || v <= 0) continue
      const f = -u / (v - u)
      const off = Math.hypot(q.x[j]! + (q.x[j + 1]! - q.x[j]!) * f - p.x[i]!, q.y[j]! + (q.y[j + 1]! - q.y[j]!) * f - p.y[i]!)
      if (off < bestOff) { bestOff = off; best = j; bestAt = f }
    }
    if (best < 0) { misses++; continue }
    from = best
    found.push({ i, t: tB[best]! + (tB[best + 1]! - tB[best]!) * bestAt })
  }
  if (misses > n * 0.1) return null

  // Anfang und Ende sind die Start/Ziel-Überfahrt; dazwischen Lücken linear schließen.
  const t = new Float64Array(n)
  const marks = [{ i: 0, t: lap.t0 }, ...found, { i: n - 1, t: lap.t1 }]
  for (let k = 1; k < marks.length; k++) {
    const u = marks[k - 1]!
    const v = marks[k]!
    for (let i = u.i; i <= v.i; i++) t[i] = u.t + ((v.t - u.t) * (i - u.i)) / (v.i - u.i)
  }
  // Nur die Abweichung zur Referenz glätten, nicht die Zeit selbst.
  const base = timesAtDistance(a, dRef)
  const diff = smooth(t.map((x, i) => x - base[i]!), 2)
  diff[0] = lap.t0 - ref.t0
  diff[n - 1] = lap.t1 - ref.t1
  const out = base.map((x, i) => x + diff[i]!)
  for (let i = 1; i < n; i++) out[i] = Math.max(out[i]!, out[i - 1]!)
  return { t: out, d: dRef, length: a.length, drift }
}

/**
 * GPS driftet zwischen zwei Runden um ein, zwei Meter. Vor und nach einer Kehre wirkt das
 * entgegengesetzt und sieht wie Zeitverlust und -gewinn aus. Der Versatz folgt aus den
 * Abständen quer zur Strecke (kleinste Quadrate): Längs steckt die echte Zeitdifferenz,
 * quer mitteln sich unterschiedliche Linien über eine ganze Runde weitgehend heraus.
 */
function estimateDrift(p: { x: Float64Array; y: Float64Array }, q: { x: Float64Array; y: Float64Array }, n: number, m: number) {
  const drift = { x: 0, y: 0 }
  for (let round = 0; round < 4; round++) {
    let xx = 1e-6, yy = 1e-6, xy = 0, xb = 0, yb = 0
    for (let i = 2; i < n - 2; i += 2) {
      const hx = p.x[i + 1]! - p.x[i - 1]!
      const hy = p.y[i + 1]! - p.y[i - 1]!
      const len = Math.hypot(hx, hy) || 1
      const guess = Math.round((i / (n - 1)) * (m - 1))
      let off = NaN
      let near = 6 + MAX_OFFSET / (round + 1)
      for (let j = Math.max(0, guess - 40); j < Math.min(m, guess + 40); j++) {
        const dx = q.x[j]! - drift.x - p.x[i]!
        const dy = q.y[j]! - drift.y - p.y[i]!
        const d = Math.hypot(dx, dy)
        if (d < near) { near = d; off = (dx * hy - dy * hx) / len }
      }
      if (Number.isNaN(off)) continue
      const nx = hy / len
      const ny = -hx / len
      xx += nx * nx; yy += ny * ny; xy += nx * ny; xb += nx * off; yb += ny * off
    }
    const det = xx * yy - xy * xy
    // Fast gerade Strecke: quer zur einzigen Richtung lässt sich kein Versatz bestimmen.
    if (det < 1e-3 * (xx + yy) ** 2) return { x: 0, y: 0 }
    drift.x += (xb * yy - yb * xy) / det
    drift.y += (yb * xx - xb * xy) / det
  }
  return Math.hypot(drift.x, drift.y) < 15 ? drift : { x: 0, y: 0 }
}
