import type { BodyLog } from './formats/rsk.ts'
import { findRole, positions, smooth, valueAt } from './signal.ts'
import type { Channel, Session } from './types.ts'

/*
 * Haltung des Fahrers relativ zum Motorrad aus Bewegungssensoren an Motorrad, Rücken und Becken.
 * Achsen überall: x nach vorn, y nach links, z nach oben. Matrizen zeilenweise.
 *
 * 1. Zeitversatz und Längsachse des Motorradsensors: Seine Drehrate muss die Rollrate des Logs ergeben.
 * 2. Achsen des Fahrers: aufrecht still sitzen gibt „oben“, die Verbeugung danach die Querachse.
 * 3. Relativlage aus beiden Drehraten. Fahrer und Motorrad spüren fast dieselbe Beschleunigung; dieser
 *    gemeinsame Vektor hält die Rechnung auch in Schräglage fest.
 */
type V = [number, number, number]
type M = number[]
const DEG = Math.PI / 180
const HZ = 100
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const scale = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k]
const norm = (a: V) => Math.hypot(...a)
const unit = (a: V) => scale(a, 1 / (norm(a) || 1))
/** a ohne den Anteil entlang der Einheitsrichtung n. */
const across = (a: V, n: V): V => { const k = dot(a, n); return [a[0] - k * n[0], a[1] - k * n[1], a[2] - k * n[2]] }
const mul = (a: M, b: M): M => { const c = new Array<number>(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[3 * i + j] = a[3 * i]! * b[j]! + a[3 * i + 1]! * b[3 + j]! + a[3 * i + 2]! * b[6 + j]!; return c }
const turn = (m: M, v: V): V => [m[0]! * v[0] + m[1]! * v[1] + m[2]! * v[2], m[3]! * v[0] + m[4]! * v[1] + m[5]! * v[2], m[6]! * v[0] + m[7]! * v[1] + m[8]! * v[2]]
const flip = (m: M): M => [m[0]!, m[3]!, m[6]!, m[1]!, m[4]!, m[7]!, m[2]!, m[5]!, m[8]!]
/** Drehung um den Vektor r, Winkel = Länge. */
export function rotation(r: V): M {
  const a = norm(r)
  if (a < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1]
  const [x, y, z] = scale(r, 1 / a)
  const [s, c] = [Math.sin(a), Math.cos(a)]
  const k = 1 - c
  return [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k]
}

/** Haltung in Grad: nach vorn gebeugt, nach rechts geneigt, nach rechts gedreht. */
export interface Pose { bend: number; side: number; twist: number }
export function poseToMatrix({ bend, side, twist }: Pose): M {
  const [b, s] = [bend * DEG, side * DEG]
  const up: V = [Math.sin(b) * Math.cos(s), -Math.sin(s), Math.cos(b) * Math.cos(s)]
  return mul(swing(up), rotation([0, 0, -twist * DEG]))
}
/** Kürzeste Drehung, die die Hochachse in `up` überführt. */
const swing = (up: V) => { const n = cross([0, 0, 1], up); const l = norm(n); return rotation(l < 1e-9 ? [0, 0, 0] : scale(n, Math.atan2(l, up[2]) / l)) }
export function matrixToPose(m: M): Pose {
  const up: V = [m[2]!, m[5]!, m[8]!]
  const r = mul(flip(swing(up)), m)
  return { bend: Math.atan2(up[0], up[2]) / DEG, side: Math.asin(Math.max(-1, Math.min(1, -up[1]))) / DEG, twist: -Math.atan2(r[3]!, r[0]!) / DEG }
}

// ------------------------------------------------------------------- gemeinsames Raster
interface Grid { from: number; n: number; acc: Float64Array[]; gyro: Float64Array[]; ok: Uint8Array }
function grid(b: BodyLog, from: number, n: number): Grid {
  const acc = [0, 1, 2].map(() => new Float64Array(n))
  const gyro = [0, 1, 2].map(() => new Float64Array(n))
  const ok = new Uint8Array(n)
  let k = 0
  for (let i = 0; i < n; i++) {
    const t = from + i / HZ
    while (k < b.t.length - 2 && b.t[k + 1]! <= t) k++
    const gap = b.t[k + 1]! - b.t[k]!
    const m = Math.min(1, Math.max(0, (t - b.t[k]!) / gap))
    for (let j = 0; j < 3; j++) {
      acc[j]![i] = b.acc[3 * k + j]! * (1 - m) + b.acc[3 * k + 3 + j]! * m
      gyro[j]![i] = b.gyro[3 * k + j]! * (1 - m) + b.gyro[3 * k + 3 + j]! * m
    }
    ok[i] = gap < 0.1 ? 1 : 0
  }
  return { from, n, acc, gyro, ok }
}
const at = (c: Float64Array[], i: number): V => [c[0]![i]!, c[1]![i]!, c[2]![i]!]
const mean = (c: Float64Array[], a: number, b: number): V => { const s: V = [0, 0, 0]; for (let i = a; i < b; i++) for (let j = 0; j < 3; j++) s[j]! += c[j]![i]!; return scale(s, 1 / Math.max(1, b - a)) }

// ------------------------------------------------------------------- Zuordnung zum Log
function solve3(a: number[], b: V): V | null {
  const c = (i: number) => [a[i]!, a[3 + i]!, a[6 + i]!] as V
  const det = dot(c(0), cross(c(1), c(2)))
  if (Math.abs(det) < 1e-12) return null
  return [dot(b, cross(c(1), c(2))) / det, dot(c(0), cross(b, c(2))) / det, dot(c(0), cross(c(1), b)) / det]
}
/** Rollrate des Logs als Linearkombination der drei Drehraten samt Nullpunktfehler; `fit` ist der erklärte Anteil. */
function fitRoll(gyro: Float64Array[], rate: Float64Array, shift: number): { axis: V; fit: number } | null {
  const a = new Array<number>(9).fill(0)
  const b: V = [0, 0, 0]
  const m: V = [0, 0, 0]
  let [y1, yy] = [0, 0]
  const [lo, hi] = [Math.max(0, -shift), Math.min(rate.length, gyro[0]!.length - shift)]
  const n = hi - lo
  const [gx, gy, gz] = gyro as [Float64Array, Float64Array, Float64Array]
  for (let i = lo; i < hi; i++) {
    const y = rate[i]!
    const [p, q, r] = [gx[i + shift]!, gy[i + shift]!, gz[i + shift]!]
    y1 += y; yy += y * y
    m[0] += p; m[1] += q; m[2] += r
    b[0] += p * y; b[1] += q * y; b[2] += r * y
    a[0]! += p * p; a[1]! += p * q; a[2]! += p * r; a[4]! += q * q; a[5]! += q * r; a[8]! += r * r
  }
  for (let j = 0; j < 3; j++) { b[j]! -= (m[j]! * y1) / n; for (let k = j; k < 3; k++) a[3 * j + k]! -= (m[j]! * m[k]!) / n }
  yy -= (y1 * y1) / n
  a[3] = a[1]!; a[6] = a[2]!; a[7] = a[5]!
  const x = solve3(a, b)
  return x && yy > 0 ? { axis: x, fit: dot(x, b) / yy } : null
}
const thin = (v: Float64Array, step: number) => { const s = smooth(v, step); return Float64Array.from({ length: Math.floor(v.length / step) }, (_, i) => s[i * step]!) }

/** Echte Drehraten gegen die Schräglage im Log: richtige Runde 0,72–0,75, andere Runde derselben Strecke 0,45–0,48. */
const MIN_FIT = 0.6
export interface Match { /** Uhr der Sensoren minus Logzeit in Sekunden. */ offset: number; axis: V; fit: number; /** Zweitbeste Lage, mehr als 5 s entfernt. */ rival: number }
function match(bike: Grid, s: Session): Match | null {
  const lean = findRole(s, 'lean')
  if (!lean) return null
  const n = Math.floor(s.duration * HZ)
  const phi = smooth(Float64Array.from({ length: n }, (_, i) => { const x = valueAt(lean, i / HZ); return Number.isFinite(x) ? x * DEG : 0 }), 5)
  const rate = phi.map((_, i) => (i < 5 || i >= n - 5 ? 0 : ((phi[i + 5]! - phi[i - 5]!) * HZ) / 10))
  const gyro = bike.gyro.map((g) => smooth(g, 5))
  const [coarseRate, coarseGyro] = [thin(rate, 10), gyro.map((g) => thin(g, 10))]
  const [a, b] = [coarseRate.length, coarseGyro[0]!.length]
  const overlap = Math.min(300, Math.floor(Math.min(a, b) * 0.9)) // mindestens 30 s gemeinsam
  const found: { shift: number; fit: number }[] = []
  // Anteil am ganzen Log gewichten, sonst gewinnt ein kurzes zufälliges Stück.
  for (let shift = overlap - a; shift <= b - overlap; shift++) {
    const f = fitRoll(coarseGyro, coarseRate, shift)
    const share = (Math.min(a, b - shift) - Math.max(0, -shift)) / Math.min(a, b)
    if (f) found.push({ shift, fit: f.fit * Math.min(1, share) })
  }
  const best = found.reduce((p, c) => (c.fit > p.fit ? c : p), { shift: 0, fit: -1 })
  if (best.fit < MIN_FIT) return null
  const rival = found.reduce((p, c) => (Math.abs(c.shift - best.shift) > 50 && c.fit > p ? c.fit : p), 0)
  let [shift, fine] = [best.shift * 10, fitRoll(gyro, rate, best.shift * 10)!]
  for (let k = best.shift * 10 - 12; k <= best.shift * 10 + 12; k++) { const f = fitRoll(gyro, rate, k); if (f && f.fit > fine.fit) { fine = f; shift = k } }
  // Für die Achse stärker glätten: Rauschen in den Drehraten verdreht sie sonst um einige Grad.
  const calm = fitRoll(gyro.map((g) => smooth(g, 20)), smooth(rate, 20), shift) ?? fine
  return { offset: bike.from + shift / HZ, axis: calm.axis, fit: fine.fit, rival }
}

/** +1, wenn positive Schräglage im Log nach rechts zeigt. Ohne GPS wird rechts angenommen. */
export function leanSide(s: Session): 1 | -1 {
  const lean = findRole(s, 'lean')
  const t = Float64Array.from({ length: Math.floor(s.duration * 5) }, (_, i) => i / 5)
  const p = lean && positions(s, t, 1)
  if (!p) return 1
  let sum = 0
  for (let i = 5; i < t.length - 5; i++) {
    const [ax, ay, bx, by] = [p.x[i]! - p.x[i - 5]!, p.y[i]! - p.y[i - 5]!, p.x[i + 5]! - p.x[i]!, p.y[i + 5]! - p.y[i]!]
    const left = ax * by - ay * bx
    const phi = valueAt(lean, t[i]!)
    if (Math.hypot(ax, ay) > 5 && Number.isFinite(left * phi)) sum -= left * phi
  }
  return sum < 0 ? -1 : 1
}

// ------------------------------------------------------------------- Achsen des Fahrers
interface Frame { toTrunk: M; start: M; bias: V; bikeBias: V; from: number; bow: number }
/**
 * Sucht vor der Fahrt: Motorrad und Fahrer mindestens 3 s still, danach eine Verbeugung bei stehendem Motorrad.
 * `bike` ist bereits in Motorradachsen gedreht.
 */
function calibrate(bike: Grid, body: Grid, until: number): Frame | null {
  const speed = (g: Grid) => { const c = g.gyro.map((x) => smooth(x, HZ / 4)); return Float64Array.from({ length: g.n }, (_, i) => norm(at(c, i))) }
  const [a, b] = [speed(bike), speed(body)]
  const STILL = 4 * DEG
  const end = Math.min(until, bike.n)
  let best: Frame | null = null
  for (let i = 0; i < end; ) {
    if (a[i]! > STILL || b[i]! > STILL) { i++; continue }
    let j = i
    while (j < end && a[j]! <= STILL && b[j]! <= STILL) j++
    if (j - i >= 3 * HZ) {
      const [p, q] = [i + HZ / 2, j - HZ / 2]
      const bias = mean(body.gyro, p, q)
      const up = unit(mean(body.acc, p, q))
      // Verbeugung: Drehung seit dem Stillsitzen, größter Ausschlag innerhalb von 12 s.
      let m: M = [1, 0, 0, 0, 1, 0, 0, 0, 1]
      let bow = 0
      let back = false
      let axis: V = [0, 0, 0]
      for (let k = q; k < Math.min(end, j + 12 * HZ) && a[k]! <= STILL * 2; k++) {
        const w = at(body.gyro, k)
        m = mul(m, rotation([(w[0] - bias[0]) / HZ, (w[1] - bias[1]) / HZ, (w[2] - bias[2]) / HZ]))
        const now = turn(flip(m), up) // „oben“ in Sensorachsen
        const angle = Math.atan2(norm(cross(now, up)), dot(now, up)) / DEG
        if (angle > bow) { bow = angle; axis = cross(now, up) }
        else if (bow > 12 && angle < bow / 2) { back = true; break } // wieder aufgerichtet
      }
      if (back && bow < 130 && (!best || bow > best.bow)) {
        const y = unit(across(axis, up))
        const x = cross(y, up)
        // Am stehenden Motorrad kann die Hochachse schräg liegen; die Schwerkraft gilt für beide.
        const bz = unit(mean(bike.acc, p, q))
        const bx = unit(across([1, 0, 0], bz))
        const by = cross(bz, bx)
        best = { toTrunk: [...x, ...y, ...up], start: [bx[0], by[0], bz[0], bx[1], by[1], bz[1], bx[2], by[2], bz[2]], bias, bikeBias: mean(bike.gyro, p, q), from: q, bow }
      }
    }
    i = j + 1
  }
  return best
}

// ------------------------------------------------------------------- Auswertung
const NAMES = { bend: 'Vorbeugen', side: 'Seitneigung', twist: 'Drehung' } as const
export const BODY_PREFIX = 'Fahrer '
export const bodyChannel = (part: 'Rücken' | 'Becken', angle: keyof Pose) => `${BODY_PREFIX}${part} ${NAMES[angle]}`
export interface BodyResult { channels: Channel[]; match: Match; notes: string[] }
const OUT = 50

/** Rechnet die Haltung auf der Zeitachse des Logs. Wirft, wenn die Aufzeichnungen nicht zum Log gehören. */
export function ridersPose(logs: BodyLog[], s: Session): BodyResult {
  const bikeLog = logs.find((l) => l.role === 0)
  const riders = logs.filter((l) => l.role !== 0)
  if (!bikeLog || !riders.length) throw new Error('Es braucht die Datei des Motorradsensors und mindestens eine vom Fahrer.')
  const notes = logs.filter((l) => l.lost).map((l) => `${['Motorradsensor', 'Rückensensor', 'Beckensensor'][l.role]}: ${l.lost} Blöcke fehlen.`)
  const from = Math.max(...logs.map((l) => l.t[0]!))
  const n = Math.floor((Math.min(...logs.map((l) => l.t[l.t.length - 1]!)) - from) * HZ)
  if (n < 60 * HZ) throw new Error('Die Aufzeichnungen der Sensoren überschneiden sich weniger als eine Minute.')
  const raw = grid(bikeLog, from, n)
  const m = match(raw, s)
  if (!m) throw new Error(`Die Sensordaten passen nicht zu „${s.name}“.`)
  if (m.rival > m.fit - 0.03) notes.push('Mehrere Runden passen fast gleich gut. Öffne das ganze Log statt einer einzelnen Runde, dann ist die Zuordnung eindeutig.')
  if (logs.some((l) => l.role !== 0 && !l.closed)) notes.push('Der Uhrenabgleich nach der Fahrt fehlt, die Zeiten können leicht auseinanderlaufen.')

  // Motorradachsen: längs aus der Rollrate, hoch aus der mittleren Beschleunigung (zeigt beim Fahren entlang der Hochachse).
  const x = unit(scale(m.axis, leanSide(s)))
  const start = Math.max(0, Math.round((m.offset - from) * HZ))
  const z = unit(across(mean(raw.acc, start, Math.min(n, start + Math.round(s.duration * HZ))), x))
  const axes: M = [...x, ...cross(z, x), ...z]
  const rotate = (c: Float64Array[]) => { const o = [0, 1, 2].map(() => new Float64Array(n)); for (let i = 0; i < n; i++) turn(axes, at(c, i)).forEach((v, j) => { o[j]![i] = v }); return o }
  const bike: Grid = { ...raw, acc: rotate(raw.acc), gyro: rotate(raw.gyro) }

  const channels: Channel[] = []
  const size = Math.floor(s.duration * OUT) + 1
  for (const l of riders) {
    const part = l.role === 1 ? 'Rücken' : 'Becken'
    const body = grid(l, from, n)
    const f = calibrate(bike, body, n)
    if (!f) { notes.push(`${part}: Keine Nullstellung gefunden. Vor der Fahrt 5 s aufrecht still sitzen, dann einmal tief verbeugen.`); continue }
    const out = (['bend', 'side', 'twist'] as const).map((a): Channel => ({ name: bodyChannel(part, a), unit: '°', freq: OUT, step: false, data: new Float32Array(size).fill(NaN) }))
    const [fa, fb] = [bike.acc.map((c) => smooth(c, 10)), body.acc.map((c) => smooth(c, 10))]
    let r = f.start
    for (let i = f.from; i < n; i++) {
      const wb = at(bike.gyro, i)
      const wr = turn(f.toTrunk, [body.gyro[0]![i]! - f.bias[0], body.gyro[1]![i]! - f.bias[1], body.gyro[2]![i]! - f.bias[2]])
      r = mul(mul(rotation([-(wb[0] - f.bikeBias[0]) / HZ, -(wb[1] - f.bikeBias[1]) / HZ, -(wb[2] - f.bikeBias[2]) / HZ]), r), rotation(scale(wr, 1 / HZ)))
      const [p, q] = [at(fa, i), turn(r, turn(f.toTrunk, at(fb, i)))]
      const [lp, lq] = [norm(p), norm(q)]
      // Bewegt sich der Fahrer selbst schnell, unterscheiden sich die Beträge; dann nicht nachführen.
      const trust = Math.max(0, 1 - Math.abs(lp - lq) / 0.3)
      const e = cross(unit(q), unit(p))
      r = mul(rotation(scale(e, (0.4 * trust) / HZ)), r)
      const t = from + i / HZ - m.offset
      const k = Math.round(t * OUT)
      if (k < 0 || k >= size || Math.abs(t * OUT - k) > 0.26 || !bike.ok[i] || !body.ok[i]) continue
      const pose = matrixToPose(r)
      out[0]!.data[k] = pose.bend; out[1]!.data[k] = pose.side; out[2]!.data[k] = pose.twist
    }
    channels.push(...out)
  }
  if (!channels.length) throw new Error(notes.join(' '))
  return { channels, match: m, notes }
}

// ------------------------------------------------------------------- Figur und Schwerpunkt
/** Angenommene Maße des Fahrers in mm ab Aufstandspunkt hinten, ausgefedertes Motorrad. */
export const FIGURE = { hip: { x: 450, h: 850 }, torso: 500, head: 260, /** Massenanteil von Rumpf, Armen und Kopf. */ upper: 0.6, /** Schwerpunkt davon entlang des Rumpfs. */ centre: 0.6, legs: { x: 590, h: 710 } }
export interface Figure { hip: V; neck: V; head: V; /** Rechte und linke Schulter. */ shoulders: [V, V]; mass: V }
/** Punkte der Figur in Motorradachsen (x vorn, y links, h hoch). */
export function figure(p: Pose): Figure {
  const m = poseToMatrix(p)
  const { hip, torso, head, upper, centre, legs } = FIGURE
  const on = (v: V): V => { const r = turn(m, v); return [hip.x + r[0], r[1], hip.h + r[2]] }
  const c = on([0, 0, torso * centre])
  return {
    hip: [hip.x, 0, hip.h], neck: on([0, 0, torso]), head: on([60, 0, torso + head * 0.6]), shoulders: [on([0, -190, torso - 40]), on([0, 190, torso - 40])],
    mass: [upper * c[0] + (1 - upper) * legs.x, upper * c[1], upper * c[2] + (1 - upper) * legs.h],
  }
}
/** Angenommene Haltung, solange keine Sensoren gemessen haben. `lean` nach rechts positiv. */
export function assumedPose(v: { speed: number; lean: number; throttle: number; brake: boolean }): Pose {
  const tucked = v.throttle > 80 && v.speed > 180 && Math.abs(v.lean) < 20
  return { bend: tucked ? 72 : v.brake ? 38 : 52, side: Math.max(-22, Math.min(22, v.lean * 0.4)), twist: Math.max(-12, Math.min(12, v.lean * 0.2)) }
}

// ------------------------------------------------------------------- künstliche Aufzeichnung
/** Sensordateien zu einer Messung erfinden, mit bekannter Haltung. Für Tests und zum Ausprobieren. */
export function inventLogs(s: Session, truth: (part: 1 | 2, t: number) => Pose, opt: { noise?: number; lead?: number } = {}): { role: 0 | 1 | 2; t: Float64Array; acc: Float64Array; gyro: Float64Array; offsets: [number, number][] }[] {
  const { noise = 1, lead = 40 } = opt
  const F = 200
  const lean = findRole(s, 'lean')!
  const v = findRole(s, 'speed')!
  const side = leanSide(s)
  const n = Math.floor((lead + s.duration + 5) * F)
  const times = Float64Array.from({ length: n }, (_, i) => i / F - lead)
  const ride = (t: number) => Math.max(0, Math.min(1, (t + 4) / 4)) // rollt in den letzten 4 s vor dem Log an
  const inside = (t: number) => Math.min(s.duration, Math.max(0, t))
  const phi = smooth(times.map((t) => valueAt(lean, inside(t)) * DEG * side * ride(t)), 8)
  const speed = smooth(times.map((t) => (valueAt(v, inside(t)) / 3.6) * ride(t)), 8)
  let heading = 0
  const bikes = Array.from({ length: n }, (_, i) => {
    // Ausgeglichene Kurve: nach rechts geneigt heißt nach rechts abbiegen.
    const yaw = speed[i]! > 3 ? (-9.81 * Math.tan(phi[i]!)) / speed[i]! : 0
    heading += yaw / F
    const along = i > 0 && i < n - 1 ? ((speed[i + 1]! - speed[i - 1]!) * F) / 2 : 0
    return { r: mul(rotation([0, 0, heading]), rotation([phi[i]!, 0, 0])), f: turn(rotation([0, 0, heading]), [along / 9.81, (yaw * speed[i]!) / 9.81, 1]) }
  })
  let seed = 11
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5
  const bow = (t: number) => (t > -25 && t < -19 ? 45 * Math.sin(((t + 25) / 6) * Math.PI) ** 2 : 0)
  const settle = (t: number) => Math.max(0, Math.min(1, (t + 12) / 4))
  const mounts = [rotation([0.4, -0.3, 2.1]), rotation([1.3, 0.6, -0.8]), rotation([-0.9, 1.1, 0.5])]
  const clock = [[0, 0], [731.5, 12e-6], [-58.2, -15e-6]] as const
  return ([0, 1, 2] as const).map((role) => {
    const pose = (t: number): Pose => { if (role === 0) return { bend: 0, side: 0, twist: 0 }; const p = truth(role, inside(t)); const k = settle(t); return { bend: p.bend * k + bow(t) * (role === 2 ? 0.6 : 1), side: p.side * k, twist: p.twist * k } }
    const mount = mounts[role]!
    const world = bikes.map((b, i) => mul(b.r, poseToMatrix(pose(times[i]!))))
    const bias: V = [0.004 * noise, -0.006 * noise, 0.003 * noise]
    const [acc, gyro] = [new Float64Array(3 * n), new Float64Array(3 * n)]
    for (let i = 0; i < n; i++) {
      const a = turn(mount, turn(flip(world[i]!), bikes[i]!.f))
      const d = mul(flip(world[Math.max(0, i - 1)]!), world[Math.min(n - 1, i + 1)]!)
      const w = turn(mount, scale([d[7]! - d[5]!, d[2]! - d[6]!, d[3]! - d[1]!], F / 4))
      for (let j = 0; j < 3; j++) { acc[3 * i + j] = a[j]! + rnd() * 0.1 * noise * ride(times[i]!); gyro[3 * i + j] = w[j]! + bias[j]! + rnd() * 0.06 * noise }
    }
    // Eigene Uhr: versetzt und minimal schneller oder langsamer als die des Motorradsensors.
    const [offset, drift] = clock[role]!
    const own = (t: number) => (t - offset) / (1 + drift)
    const master = times.map((t) => t + lead + 100)
    return { role, t: master.map(own), acc, gyro, offsets: [own(99), own(master[n - 1]! + 2)].map((t): [number, number] => [t, offset + drift * t]) }
  })
}
