import type { Lap, Session } from './types.ts'
import { findRole, lapTrack, linspace, positions, smooth, speedFactor, timesAtDistance, valueAt } from './signal.ts'

/*
 * Rundenzeit-Simulation als quasistationärer Massepunkt auf der gefahrenen Linie:
 *  1. Kurvengrenze je Punkt aus der Krümmung und der maximalen Querbeschleunigung
 *  2. vorwärts beschleunigen (Leistung, Haftung), rückwärts bremsen (Haftung)
 *  3. je Punkt gilt das Minimum, Längs- und Querkraft teilen sich den Kammschen Kreis
 * Nicht enthalten: Gangwechsel, Steigung, Fahrwerk, Reifentemperatur, Windschatten.
 */
const G = 9.80665
const RHO = 1.2

export interface SimParams {
  /** Fahrzeug mit Fahrer, kg */
  mass: number
  /** Leistung am Rad, kW */
  power: number
  /** Luftwiderstandsfläche, m² */
  cda: number
  /** maximale Quer-, Antriebs- und Bremsbeschleunigung, g */
  latG: number
  driveG: number
  brakeG: number
  /** Rollwiderstandsbeiwert */
  crr: number
}

export const DEFAULT_PARAMS: SimParams = { mass: 245, power: 150, cda: 0.3, latG: 1.4, driveG: 0.9, brakeG: 1.2, crr: 0.015 }

export interface TrackModel {
  ds: number
  /** Krümmung je Stützstelle, 1/m, rechts positiv. */
  kappa: Float64Array
  /** Gemessene Geschwindigkeit an denselben Stellen, m/s. */
  speed: Float64Array
  throttle: Float64Array | null
  length: number
  closed: boolean
}

export function buildTrack(s: Session, lap: Lap, ds = 2): TrackModel | null {
  const track = lapTrack(s, lap)
  // Das GPS-Tempo ist frei von Radschlupf und Reifenradius.
  const speedCh = s.channels.find((c) => c.name === 'GPS Speed') ?? findRole(s, 'speed')
  if (!track || !speedCh) return null
  const n = Math.max(20, Math.round(track.length / ds))
  const step = track.length / n
  const t = timesAtDistance(track, linspace(0, track.length - step, n))
  const thr = findRole(s, 'throttle')

  const p = positions(s, t, 4)
  let kappa: Float64Array
  let closed = false
  let speed: Float64Array
  if (p) {
    closed = Math.hypot(p.x[n - 1]! - p.x[0]!, p.y[n - 1]! - p.y[0]!) < 40
    const at = (i: number) => (closed ? (i + n) % n : Math.min(n - 1, Math.max(0, i)))
    const heading = Float64Array.from({ length: n }, (_, i) => Math.atan2(p.x[at(i + 3)]! - p.x[at(i - 3)]!, p.y[at(i + 3)]! - p.y[at(i - 3)]!))
    const raw = Float64Array.from({ length: n }, (_, i) => wrapAngle(heading[at(i + 5)]! - heading[at(i - 5)]!) / (10 * step))
    kappa = smooth(raw, 4, closed)
    // Tempo auf die Länge der GPS-Spur normieren, sonst passen Weg und Geschwindigkeit nicht zusammen.
    const measured = Float64Array.from(t, (x) => Math.max(3, (valueAt(speedCh, x) || 0) * speedFactor(speedCh)))
    const time = measured.reduce((sum, v) => sum + step / v, 0)
    const k = time / (lap.t1 - lap.t0)
    speed = measured.map((v) => v * k)
  } else {
    const lean = findRole(s, 'lean')
    const lat = findRole(s, 'latG')
    if (!lean && !lat) return null
    const k = speedFactor(speedCh)
    speed = Float64Array.from(t, (x) => Math.max(3, (valueAt(speedCh, x) || 0) * k))
    const unit = lat && /m\/s/.test(lat.unit) ? 1 : G
    kappa = smooth(Float64Array.from(t, (x, i) => {
      const ay = lean ? G * Math.tan((valueAt(lean, x) * Math.PI) / 180) : valueAt(lat!, x) * unit
      return (ay || 0) / speed[i]! ** 2
    }), 4)
    closed = Math.abs(speed[0]! - speed[n - 1]!) < 3
  }
  return { ds: step, kappa, speed, throttle: thr ? Float64Array.from(t, (x) => valueAt(thr, x)) : null, length: track.length, closed }
}

const wrapAngle = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))

/** Haftungs- und Leistungswerte aus der gemessenen Runde schätzen. Masse und Rollwiderstand sind vorgegeben. */
export function calibrate(track: TrackModel, base: SimParams = DEFAULT_PARAMS): SimParams {
  const n = track.speed.length
  const v = track.speed
  const at = (i: number) => (track.closed ? (i + n) % n : Math.min(n - 1, Math.max(0, i)))
  const ax = smooth(Float64Array.from({ length: n }, (_, i) => (v[at(i + 1)]! ** 2 - v[at(i - 1)]! ** 2) / (4 * track.ds)), 3, track.closed)
  const ay = Float64Array.from(v, (x, i) => Math.abs(x * x * track.kappa[i]!))

  // Untere Gänge: hier begrenzt die Haftung (Wheelie, Schlupf), nicht der Motor.
  const push = Float64Array.from(ax, (a, i) => a + (0.5 * RHO * base.cda * v[i]! ** 2) / base.mass + base.crr * G)
  const driveMax = quantile([...push].filter((a, i) => a > 0 && v[i]! < 45), 0.95) ?? base.driveG * G

  // Vollgas geradeaus: m·v·(a + crr·g) = P − ½·ρ·cdA·v³ ist linear in v³.
  let sx = 0, sy = 0, sxx = 0, sxy = 0, m = 0
  for (let i = 0; i < n; i++) {
    const full = track.throttle ? track.throttle[i]! > 90 : ax[i]! > 0
    if (!full || v[i]! < 45 || ay[i]! > 0.4 * G || ax[i]! < -0.5 || push[i]! > 0.9 * driveMax) continue
    const x = v[i]! ** 3
    const y = base.mass * v[i]! * (ax[i]! + base.crr * G)
    sx += x; sy += y; sxx += x * x; sxy += x * y; m++
  }
  let { power, cda } = base
  if (m > 30) {
    const slope = (m * sxy - sx * sy) / (m * sxx - sx * sx)
    const fitCda = (-2 * slope) / RHO
    cda = clamp(fitCda, 0.15, 1.5)
    power = clamp((sy / m + 0.5 * RHO * cda * (sx / m)) / 1000, 20, 900)
  }
  const drag = (x: number) => (0.5 * RHO * cda * x * x) / base.mass + base.crr * G
  const brake = [...ax].map((a, i) => -a - drag(v[i]!)).filter((a) => a > 0.3 * G)
  const corner = [...ay].filter((a) => a > 0.5 * G)
  return {
    ...base,
    power: round(power, 1),
    cda: round(cda, 3),
    latG: round(clamp((quantile(corner, 0.9) ?? base.latG * G) / G, 0.5, 5), 2),
    brakeG: round(clamp((quantile(brake, 0.9) ?? base.brakeG * G) / G, 0.4, 6), 2),
    driveG: round(clamp(driveMax / G, 0.3, 3), 2),
  }
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d
function quantile(v: number[], q: number): number | undefined {
  return v.sort((a, b) => a - b)[Math.floor((v.length - 1) * q)]
}

export interface SimResult {
  lapTime: number
  /** m/s je Stützstelle */
  speed: Float64Array
  /** Zeit ab Rundenbeginn je Stützstelle, s */
  time: Float64Array
  topSpeed: number
}

export function simulate(track: Pick<TrackModel, 'ds' | 'kappa' | 'closed'>, p: SimParams, startSpeed?: number): SimResult {
  const { ds, kappa, closed } = track
  const n = kappa.length
  const ayMax = p.latG * G
  const vTop = topSpeed(p)
  const limit = Float64Array.from(kappa, (k) => Math.min(vTop, Math.sqrt(ayMax / Math.max(Math.abs(k), 1e-5))))
  const v = limit.slice()
  if (!closed && startSpeed) v[0] = Math.min(v[0]!, startSpeed)
  const resist = (x: number) => (0.5 * RHO * p.cda * x * x) / p.mass + p.crr * G
  const grip = (x: number, i: number) => Math.sqrt(Math.max(0, 1 - ((x * x * Math.abs(kappa[i]!)) / ayMax) ** 2))

  // Auf dem Rundkurs läuft jede Richtung zweimal, damit Start und Ziel zusammenpassen.
  const rounds = closed ? 2 * n : n - 1
  for (let s = 0; s < rounds; s++) {
    const i = s % n
    const j = (i + 1) % n
    const x = v[i]!
    const a = Math.min((p.power * 1000) / (p.mass * Math.max(x, 5)), p.driveG * G * grip(x, i)) - resist(x)
    v[j] = Math.min(v[j]!, Math.sqrt(Math.max(1, x * x + 2 * a * ds)))
  }
  for (let s = 0; s < rounds; s++) {
    const j = (((n - 1 - s) % n) + n) % n
    const i = (j - 1 + n) % n
    const x = v[j]!
    const a = p.brakeG * G * grip(x, j) + resist(x)
    v[i] = Math.min(v[i]!, Math.sqrt(x * x + 2 * a * ds))
  }
  const time = new Float64Array(n)
  for (let i = 1; i < n; i++) time[i] = time[i - 1]! + (2 * ds) / (v[i]! + v[i - 1]!)
  const lapTime = time[n - 1]! + (2 * ds) / (v[n - 1]! + v[closed ? 0 : n - 1]!)
  return { lapTime, speed: v, time, topSpeed: v.reduce((a, b) => Math.max(a, b), 0) }
}

function topSpeed(p: SimParams): number {
  let lo = 5
  let hi = 200
  for (let i = 0; i < 40; i++) {
    const v = (lo + hi) / 2
    if ((p.power * 1000) / v > 0.5 * RHO * p.cda * v * v + p.crr * p.mass * G) lo = v
    else hi = v
  }
  return lo
}

/**
 * Haftung gemeinsam so skalieren, dass die Simulation die gemessene Rundenzeit trifft.
 * Danach sind Änderungen (leichter, stärker, mehr Grip) gegen diese Runde lesbar.
 */
export function fitToLap(track: TrackModel, p: SimParams, target: number): SimParams {
  const scaled = (k: number): SimParams => ({ ...p, latG: p.latG * k, brakeG: p.brakeG * k, driveG: p.driveG * k })
  let lo = 0.6
  let hi = 1.8
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (simulate(track, scaled(mid), track.speed[0]).lapTime > target) lo = mid
    else hi = mid
  }
  const out = scaled((lo + hi) / 2)
  return { ...out, latG: round(out.latG, 3), brakeG: round(out.brakeG, 3), driveG: round(out.driveG, 3) }
}

/** Mittlere Tempoabweichung zwischen Simulation und Messung, km/h. */
export function speedError(track: TrackModel, r: SimResult): number {
  let sum = 0
  for (let i = 0; i < r.speed.length; i++) sum += (r.speed[i]! - track.speed[i]!) ** 2
  return Math.sqrt(sum / r.speed.length) * 3.6
}
