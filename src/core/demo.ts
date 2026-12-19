import type { Channel, Session } from './types.ts'
import { emptyMeta } from './types.ts'
import { M_PER_DEG, smooth } from './signal.ts'
import { detectLaps } from './laps.ts'
import { simulate, type SimParams } from './sim.ts'

/*
 * Künstliche Messung auf einem erfundenen Kurs, erzeugt mit der eigenen Simulation.
 * Dient zum Ausprobieren und als Testfall mit bekannten Sollwerten.
 */
export const DEMO_PARAMS: SimParams = { mass: 245, power: 125, cda: 0.26, latG: 1.3, driveG: 0.95, brakeG: 1.15, crr: 0.015 }
const ORIGIN = { lat: 50, lon: 7 }
const FREQ = 100
const CORNERS: [number, number][] = [
  [0, 0], [420, 10], [760, 40], [905, 190], [800, 330], [610, 300], [500, 400], [580, 560], [480, 700],
  [300, 640], [250, 480], [90, 430], [-60, 560], [-250, 520], [-330, 330], [-240, 190], [-300, 60], [-190, -20],
]

export const demoSession = (): Session => demoData().session

/** Demo-Messung samt der wahren Zeitpunkte, zu denen Start/Ziel überfahren wird. */
export function demoData(): { session: Session; starts: number[] } {
  const path = closedPath(CORNERS, 2)
  const n = path.x.length
  const grips = [0.955, 0.985, 1, 0.978]
  const sims = grips.map((g) => simulate({ ds: path.ds, kappa: path.kappa, closed: true }, { ...DEMO_PARAMS, latG: DEMO_PARAMS.latG * g, brakeG: DEMO_PARAMS.brakeG * g }))

  // Eine halbe Runde davor und danach, damit Start/Ziel echt überfahren wird.
  const half = Math.floor(n / 2)
  const order: { lap: number; i: number }[] = []
  for (let i = half; i < n; i++) order.push({ lap: 0, i })
  grips.forEach((_, lap) => { for (let i = 0; i < n; i++) order.push({ lap, i }) })
  for (let i = 0; i < half; i++) order.push({ lap: grips.length - 1, i })

  const t = new Float64Array(order.length)
  for (let k = 1; k < order.length; k++) {
    const v = sims[order[k]!.lap]!.speed[order[k]!.i]!
    const before = sims[order[k - 1]!.lap]!.speed[order[k - 1]!.i]!
    t[k] = t[k - 1]! + (2 * path.ds) / (v + before)
  }
  const duration = t[t.length - 1]!
  const count = Math.floor(duration * FREQ)
  const col = (f: (k: number, next: number, mix: number, time: number) => number) => {
    const out = new Float64Array(count)
    let k = 0
    for (let s = 0; s < count; s++) {
      const time = s / FREQ
      while (k < t.length - 2 && t[k + 1]! <= time) k++
      out[s] = f(k, k + 1, (time - t[k]!) / (t[k + 1]! - t[k]!), time)
    }
    return out
  }
  const at = (a: ArrayLike<number>) => (k: number, next: number, mix: number) => a[order[k]!.i]! * (1 - mix) + a[order[next]!.i]! * mix
  const speed = col((k, next, mix) => {
    const a = sims[order[k]!.lap]!.speed[order[k]!.i]!
    return a + (sims[order[next]!.lap]!.speed[order[next]!.i]! - a) * mix
  })
  const accel = smooth(speed.map((v, i) => ((speed[Math.min(count - 1, i + 3)]! - speed[Math.max(0, i - 3)]!) * FREQ) / 6 + 0 * v), 8)
  const kappa = col(at(path.kappa))
  const gear = speed.map((v) => (v < 22 ? 1 : v < 33 ? 2 : v < 44 ? 3 : v < 55 ? 4 : v < 67 ? 5 : 6))
  const ratio = [0, 590, 400, 305, 246, 204, 178]
  let seed = 7
  const noise = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5
  const bump = smooth(speed.map(noise), 2)
  const throttle = smooth(accel.map((a, i) => (a < -0.6 ? 0 : Math.min(100, 18 + ((a + 0.0005 * speed[i]! ** 2) / 6) * 110))), 6)
  const brake = smooth(accel.map((a) => Math.max(0, (-a - 1.2) * 1.15)), 5)

  const mk = (name: string, unit: string, data: ArrayLike<number>, step = false, exact = false): Channel => ({
    name, unit, freq: FREQ, step, data: exact ? Float64Array.from(data) : Float32Array.from(data),
  })
  const kx = M_PER_DEG * Math.cos((ORIGIN.lat * Math.PI) / 180)
  const lapNo = col((k) => Math.floor((k + half) / n))
  const id = crypto.randomUUID()
  const s: Session = {
    id,
    name: 'Demo-Messung',
    source: 'demo',
    meta: { ...emptyMeta(), driver: 'Demo', vehicle: 'Superbike (simuliert)', venue: 'Demo-Kurs', comment: 'Künstlich erzeugte Daten' },
    duration: (count - 1) / FREQ,
    channels: [
      mk('Vehicle Speed', 'km/h', speed.map((v) => v * 3.6)),
      mk('Engine Speed', 'rpm', speed.map((v, i) => Math.max(4500, v * ratio[gear[i]!]!))),
      mk('Gear', '', gear, true),
      mk('Throttle Position', '%', throttle.map((v) => Math.max(0, v))),
      mk('Brake Pressure Front', 'bar', brake),
      mk('Lean Angle', 'deg', speed.map((v, i) => (Math.atan((v * v * kappa[i]!) / 9.80665) * 180) / Math.PI)),
      mk('Suspension Position Front', 'mm', smooth(accel.map((a, i) => 62 - a * 5.2 + bump[i]! * 22), 2)),
      mk('Suspension Position Rear', 'mm', smooth(accel.map((a, i) => 22 + a * 1.6 + bump[(i + 4) % count]! * 12), 2)),
      mk('GPS Latitude', 'deg', col(at(path.y)).map((v) => ORIGIN.lat + v / M_PER_DEG), false, true),
      mk('GPS Longitude', 'deg', col(at(path.x)).map((v) => ORIGIN.lon + v / kx), false, true),
      mk('GPS Speed', 'km/h', speed.map((v) => v * 3.6)),
      // Wie echte Logger: Rundenzähler nur mit 1 Hz Auflösung.
      // Hinterreifen mit schleichendem Druckverlust, damit das Dashboard etwas zu zeigen hat.
      mk('Tyre Pressure Front', 'bar', speed.map((v, i) => 2.32 + 0.0008 * v + bump[i]! * 0.02)),
      mk('Tyre Pressure Rear', 'bar', speed.map((v, i) => 1.68 + 0.0008 * v - (0.3 * Math.max(0, i / count - 0.45)) / 0.55 + bump[i]! * 0.02)),
      mk('Engine Oil Temperature', 'C', speed.map((_, i) => 112 - 14 * Math.exp(-i / FREQ / 90))),
      mk('Coolant Temperature', 'C', speed.map((_, i) => 84 - 10 * Math.exp(-i / FREQ / 60))),
      mk('Lap Number', '', lapNo.map((_, i) => lapNo[Math.floor(i / FREQ) * FREQ]!), true),
    ],
    opened: Date.now(),
    laps: [],
    notes: [],
  }
  s.laps = detectLaps(s)
  const starts = order.flatMap((o, k) => (o.i === 0 ? [t[k]!] : []))
  return { session: s, starts }
}

/** Geschlossene Catmull-Rom-Kurve, auf gleichen Punktabstand gebracht. */
function closedPath(p: [number, number][], ds: number) {
  const fx: number[] = []
  const fy: number[] = []
  const m = p.length
  for (let i = 0; i < m; i++) {
    const [a, b, c, d] = [p[(i - 1 + m) % m]!, p[i]!, p[(i + 1) % m]!, p[(i + 2) % m]!]
    for (let q = 0; q < 100; q++) {
      const u = q / 100
      const cr = (j: 0 | 1) => 0.5 * (2 * b[j] + (c[j] - a[j]) * u + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u * u + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u ** 3)
      fx.push(cr(0))
      fy.push(cr(1))
    }
  }
  const sx = smooth(fx, 18, true)
  const sy = smooth(fy, 18, true)
  const k = sx.length
  const cum = new Float64Array(k + 1)
  for (let i = 0; i < k; i++) cum[i + 1] = cum[i]! + Math.hypot(sx[(i + 1) % k]! - sx[i]!, sy[(i + 1) % k]! - sy[i]!)
  const n = Math.round(cum[k]! / ds)
  const step = cum[k]! / n
  const x = new Float64Array(n)
  const y = new Float64Array(n)
  for (let i = 0, j = 0; i < n; i++) {
    while (cum[j + 1]! < i * step) j++
    const f = (i * step - cum[j]!) / (cum[j + 1]! - cum[j]!)
    x[i] = sx[j]! + (sx[(j + 1) % k]! - sx[j]!) * f
    y[i] = sy[j]! + (sy[(j + 1) % k]! - sy[j]!) * f
  }
  const head = Float64Array.from({ length: n }, (_, i) => Math.atan2(x[(i + 2) % n]! - x[(i - 2 + n) % n]!, y[(i + 2) % n]! - y[(i - 2 + n) % n]!))
  const kappa = smooth(Float64Array.from({ length: n }, (_, i) => {
    const a = head[(i + 3) % n]! - head[(i - 3 + n) % n]!
    return (a - 2 * Math.PI * Math.round(a / (2 * Math.PI))) / (6 * step)
  }), 4, true)
  return { x, y, kappa, ds: step }
}
