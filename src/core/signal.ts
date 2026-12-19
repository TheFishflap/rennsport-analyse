import type { Channel, Lap, Samples, Session } from './types.ts'

/** Wert eines Kanals zur Zeit t (Sekunden). Außerhalb der Messung NaN. */
export function valueAt(c: Channel, t: number): number {
  const x = t * c.freq
  const last = c.data.length - 1
  if (x < -0.5 || x > last + 0.5) return NaN
  if (c.step) return c.data[Math.min(last, Math.max(0, Math.floor(x + 1e-6)))]!
  const i = Math.min(Math.max(0, Math.floor(x)), last)
  const a = c.data[i]!
  if (i === last) return a
  return a + (c.data[i + 1]! - a) * Math.max(0, x - i)
}

/**
 * Kanal an beliebigen, aufsteigenden Zeitpunkten abtasten. Liegen mehrere Messwerte
 * zwischen zwei Punkten, werden abwechselnd Minimum und Maximum übernommen, damit
 * kurze Spitzen (Federweg, Bremsdruck) beim Verdichten nicht verschwinden.
 */
export function sampleAt(c: Channel, times: Float64Array): Float64Array {
  const out = new Float64Array(times.length)
  for (let i = 0; i < times.length; i++) {
    const t = times[i]!
    const gap = ((times[Math.min(i + 1, times.length - 1)]! - times[Math.max(i - 1, 0)]!) / 2) * c.freq
    if (gap <= 1.5 || c.step) {
      out[i] = valueAt(c, t)
      continue
    }
    const even = i & ~1
    const a = Math.max(0, Math.ceil((times[even]! - gap / c.freq / 2) * c.freq))
    const b = Math.min(c.data.length - 1, Math.floor((times[Math.min(even + 1, times.length - 1)]! + gap / c.freq / 2) * c.freq))
    let lo = Infinity
    let hi = -Infinity
    for (let k = a; k <= b; k++) {
      const v = c.data[k]!
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    out[i] = lo > hi ? NaN : i & 1 ? hi : lo
  }
  return out
}

/** Messwerte innerhalb einer Runde, ohne Kopie. */
export function slice(c: Channel, t0: number, t1: number): Samples {
  const a = Math.max(0, Math.ceil(t0 * c.freq - 1e-6))
  const b = Math.min(c.data.length, Math.floor(t1 * c.freq + 1e-6) + 1)
  return c.data.subarray(a, Math.max(a, b))
}

// ---------------------------------------------------------------- Kanalrollen

const ROLES = {
  speed: ['Vehicle Speed', 'Ground Speed', 'Corr Speed', 'GPS Speed', 'Wheel Speed Front', 'Speed', 'V_GPS', 'Geschwindigkeit'],
  lat: ['GPS Latitude', 'Latitude', 'Lat'],
  lon: ['GPS Longitude', 'Longitude', 'Lon', 'Long'],
  course: ['GPS True Course', 'GPS Heading', 'GPS Course', 'Heading'],
  lean: ['Lean Angle', 'IMU E Lean Lean', 'Bank Angle', 'Schräglage'],
  latG: ['G Force Lat', 'Lateral Acceleration', 'Acceleration Y', 'GPS Lateral Acceleration'],
  throttle: ['Throttle Position', 'Throttle Pos', 'Throttle Pedal', 'Throttle Grip', 'Gas'],
  brake: ['Brake Pressure Front', 'Brake Pres Front', 'Brake Pressure', 'Brake Pos', 'Bremsdruck vorn'],
  rpm: ['Engine Speed', 'Engine RPM', 'RPM', 'Drehzahl'],
  gear: ['Gear', 'Gear Position', 'Gang'],
  lapNumber: ['Lap Number', 'Lap'],
} as const
export type Role = keyof typeof ROLES

export function findRole(s: Session, role: Role): Channel | undefined {
  for (const want of ROLES[role]) {
    const c = s.channels.find((x) => x.name.toLowerCase() === want.toLowerCase())
    if (c && c.data.length > 1) return c
  }
  return undefined
}

export const findChannel = (s: Session, name: string) => s.channels.find((c) => c.name === name)

/** Umrechnung der Kanaleinheit in m/s. */
export function speedFactor(c: Channel): number {
  const u = c.unit.toLowerCase().replaceAll(' ', '')
  return u === 'm/s' ? 1 : u === 'mph' ? 0.44704 : 1 / 3.6
}

// ---------------------------------------------------------------- Weg und Raster

export interface LapTrack {
  /** Zeit je Stützstelle, absolut in der Messung. */
  t: Float64Array
  /** Weg ab Rundenbeginn in Metern. */
  d: Float64Array
  length: number
}

const trackCache = new WeakMap<Session, Map<string, LapTrack | null>>()

/**
 * Wegachse einer Runde. Bevorzugt aus der GPS-Spur: Sie ergibt von Runde zu Runde fast
 * dieselbe Länge, während Raddrehzahlen durch Schlupf und Reifenradius streuen.
 * null, wenn weder GPS noch Geschwindigkeit eine Bewegung zeigen.
 */
export function lapTrack(s: Session, lap: Lap): LapTrack | null {
  const key = `${lap.t0}:${lap.t1}`
  let cache = trackCache.get(s)
  if (!cache) trackCache.set(s, (cache = new Map()))
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  const result = gpsTrack(s, lap) ?? speedTrack(s, lap)
  cache.set(key, result)
  return result
}

const GPS_HZ = 20
export const M_PER_DEG = 111_320

/** Positionen einer Runde in Metern (Ost/Nord) relativ zum Bezugspunkt, leicht geglättet. */
export function positions(s: Session, t: Float64Array, half: number, origin?: { lat: number; lon: number }) {
  const lat = findRole(s, 'lat')
  const lon = findRole(s, 'lon')
  if (!lat || !lon) return null
  const la = Float64Array.from(t, (x) => valueAt(lat, x))
  const lo = Float64Array.from(t, (x) => valueAt(lon, x))
  // 0/0 melden Logger ohne GPS-Empfang.
  if (la.some((v, i) => !Number.isFinite(v) || !Number.isFinite(lo[i]!) || (v === 0 && lo[i] === 0))) return null
  const o = origin ?? { lat: la[0]!, lon: lo[0]! }
  const k = M_PER_DEG * Math.cos((o.lat * Math.PI) / 180)
  return { x: smooth(lo.map((v) => (v - o.lon) * k), half), y: smooth(la.map((v) => (v - o.lat) * M_PER_DEG), half), origin: o }
}

function gpsTrack(s: Session, lap: Lap): LapTrack | null {
  const n = Math.max(2, Math.ceil((lap.t1 - lap.t0) * GPS_HZ) + 1)
  const t = linspace(lap.t0, lap.t1, n)
  const p = positions(s, t, 2)
  if (!p) return null
  const d = new Float64Array(n)
  const jitter = 1 / GPS_HZ // unter 1 m/s ist es Rauschen im Stand
  for (let i = 1; i < n; i++) {
    const step = Math.hypot(p.x[i]! - p.x[i - 1]!, p.y[i]! - p.y[i - 1]!)
    d[i] = d[i - 1]! + (step > jitter ? step : 0)
  }
  return d[n - 1]! > 300 ? { t, d, length: d[n - 1]! } : null
}

function speedTrack(s: Session, lap: Lap): LapTrack | null {
  const speed = findRole(s, 'speed')
  if (!speed) return null
  const n = Math.max(2, Math.ceil((lap.t1 - lap.t0) * Math.max(speed.freq, 20)) + 1)
  const t = linspace(lap.t0, lap.t1, n)
  const k = speedFactor(speed)
  const d = new Float64Array(n)
  let prev = (valueAt(speed, t[0]!) || 0) * k
  for (let i = 1; i < n; i++) {
    const v = (valueAt(speed, t[i]!) || 0) * k
    d[i] = d[i - 1]! + Math.max(0, (v + prev) / 2) * (t[i]! - t[i - 1]!)
    prev = v
  }
  return d[n - 1]! > 50 ? { t, d, length: d[n - 1]! } : null
}

/** Zeitpunkte zu aufsteigenden Wegpunkten; `scale` streckt die Runde auf die Referenzlänge. */
export function timesAtDistance(track: LapTrack, dist: Float64Array, scale = 1): Float64Array {
  const out = new Float64Array(dist.length)
  let k = 0
  const n = track.d.length
  for (let i = 0; i < dist.length; i++) {
    const want = dist[i]! / scale
    while (k < n - 2 && track.d[k + 1]! < want) k++
    const a = track.d[k]!
    const b = track.d[k + 1]!
    const f = b > a ? Math.min(1, Math.max(0, (want - a) / (b - a))) : 0
    out[i] = track.t[k]! + (track.t[k + 1]! - track.t[k]!) * f
  }
  return out
}

export function distanceAtTime(track: LapTrack, t: number): number {
  const n = track.t.length
  const x = ((t - track.t[0]!) / (track.t[n - 1]! - track.t[0]!)) * (n - 1)
  const i = Math.min(n - 2, Math.max(0, Math.floor(x)))
  return track.d[i]! + (track.d[i + 1]! - track.d[i]!) * Math.min(1, Math.max(0, x - i))
}

export function linspace(a: number, b: number, n: number): Float64Array {
  return Float64Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1))
}

/** Gleitender Mittelwert über ±half Werte; `wrap` für geschlossene Rundkurse. */
export function smooth(v: ArrayLike<number>, half: number, wrap = false): Float64Array {
  const n = v.length
  const out = new Float64Array(n)
  const at = (i: number) => (wrap ? v[((i % n) + n) % n]! : v[Math.min(n - 1, Math.max(0, i))]!)
  let sum = 0
  for (let i = -half; i <= half; i++) sum += at(i)
  for (let i = 0; i < n; i++) {
    out[i] = sum / (2 * half + 1)
    sum += at(i + half + 1) - at(i - half)
  }
  return out
}
