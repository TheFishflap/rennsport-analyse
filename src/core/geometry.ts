import type { Channel, Lap, Session } from './types.ts'
import { CHANGE_FIELDS, named, type LogValue, type SetupValues } from './setup.ts'
import { findRole, smooth, valueAt } from './signal.ts'

/** Grundmaße bei ganz ausgefederten Rädern (Federwegsensoren auf 0), Längen in mm, Winkel in Grad. */
export interface Geometry {
  wheelbase: number; rake: number; trail: number; offset: number; radiusFront: number; radiusRear: number
  armLength: number; armAngle: number; rearRatio: number
  mass?: number; cgHeight?: number; frontShare?: number
  /** Ritzelmitte ab Schwingenlager, Fahrtrichtung und nach oben positiv. */
  sprocketX?: number; sprocketY?: number; teethFront?: number; teethRear?: number
}
/** Änderung am Setup gegenüber den Grundmaßen. */
export interface Change { /** Gabel weiter durchgesteckt. */ fork: number; /** Heck höher, gemessen am Hinterrad. */ rear: number; tyreFront: number; tyreRear: number; teethFront: number; teethRear: number; /** Hinterachse nach hinten. */ arm: number }
export const noChange: Change = { fork: 0, rear: 0, tyreFront: 0, tyreRear: 0, teethFront: 0, teethRear: 0, arm: 0 }
export interface Cg { x: number; h: number }
export interface State {
  wheelbase: number; rake: number; trail: number; /** Nase nach unten positiv. */ pitch: number
  /** Lagen ab Aufstandspunkt hinten. */
  cg: Cg | null; pivot: Cg; sprocket: Cg | null
  /** Schwinge gegen die Straße, Achse unter dem Lager positiv. */
  armAngle: number
  /** Anstieg der Kraftlinie aus Schwinge und Kettenzug; null ohne Kettenmaße. */
  squatSlope: number | null
  /** Kettenräder und Trums, oben zuerst, von hinten nach vorn; `meet`: Schnitt von Schwinge und oberem Trum. */
  chain: { large: number; small: number; runs: [Cg, Cg][]; meet: Cg | null } | null
  radiusFront: number; radiusRear: number
}

const RAD = Math.PI / 180
const RANGE: Record<string, [number, number]> = {
  wheelbase: [1000, 2000], rake: [10, 40], trail: [20, 200], offset: [0, 120], armLength: [300, 900], armAngle: [-10, 30], pivotHeight: [200, 700], rearRatio: [0.5, 4], radiusFront: [200, 400], radiusRear: [200, 400],
  mass: [50, 400], cgHeight: [300, 900], frontShare: [30, 70], sprocketX: [0, 200], sprocketY: [-100, 100], teethFront: [8, 30], teethRear: [20, 80],
  loadFront: [20, 250], loadRear: [20, 250], raise: [50, 1000], loadRaised: [20, 300], weighFront: [0, 200], weighRear: [0, 200],
}

/** Den fehlenden Wert aus Lenkkopfwinkel, Nachlauf und Gabelversatz bestimmen. */
export function steering(radius: number, v: { rake?: number; trail?: number; offset?: number }): { rake: number; trail: number; offset: number } | null {
  const { rake, trail, offset } = v
  if (rake !== undefined && trail !== undefined) return { rake, trail, offset: radius * Math.sin(rake * RAD) - trail * Math.cos(rake * RAD) }
  if (rake !== undefined && offset !== undefined) return { rake, offset, trail: (radius * Math.sin(rake * RAD) - offset) / Math.cos(rake * RAD) }
  if (trail !== undefined && offset !== undefined) return { trail, offset, rake: (Math.asin(offset / Math.hypot(radius, trail)) + Math.atan2(trail, radius)) / RAD }
  return null
}

/**
 * Schwerpunkt aus zwei Wägungen, eben und mit angehobenem Hinterrad. Berücksichtigt ungleiche Radradien
 * und rechnet von der Federstellung beim Wiegen auf das ausgefederte Motorrad zurück.
 */
export function weigh(g: Geometry, w: { front: number; rear: number; raised: number; raise: number; travelFront: number; travelRear: number }): { mass: number; cgHeight: number; frontShare: number } | null {
  const mass = w.front + w.rear
  const p = solve(g, w.travelFront, w.travelRear)
  const x = (p.wheelbase * w.front) / mass
  const d = g.radiusFront - g.radiusRear
  const s = (w.raise - d) / Math.hypot(p.wheelbase, d)
  if (Math.abs(s) >= 1) return null
  const tilt = Math.asin(s) + Math.atan2(d, p.wheelbase)
  const up = ((w.raised / mass) * (p.wheelbase * Math.cos(tilt) + d * Math.sin(tilt)) - x * Math.cos(tilt)) / Math.sin(tilt) // über der Hinterachse
  // Zurück ins Rahmensystem: Umkehrung der Drehung in `solve`.
  const a = rearAxle(g, w.travelRear, noChange)
  const n = p.pitch * RAD
  return { mass, cgHeight: a.y + x * Math.sin(n) + up * Math.cos(n), frontShare: ((a.x + x * Math.cos(n) - up * Math.sin(n)) / g.wheelbase) * 100 }
}

export interface Resolved { /** Umbau dieser Ausfahrt. */ change: Change; geometry: Geometry | null; /** Was noch fehlt, in Worten. */ missing: string[]; /** Felder mit unmöglichen Werten. */ bad: string[]; /** Errechnet oder aus dem Log, für leere Felder. */ derived: Record<string, number>; warning: string | null }
/** Eingetragene Maße vervollständigen; Radradien und Zähne ersatzweise aus dem Log. */
export function geometryOf(v: SetupValues | undefined, log: LogValue[]): Resolved {
  const derived: Record<string, number> = {}
  const change = { ...noChange }
  for (const f of CHANGE_FIELDS) { const x = v?.[f.key]; if (typeof x === 'number' && Math.abs(x) <= f.span) change[f.of] = x }
  const logged = (key: string) => log.find((l) => l.key === key)?.value
  for (const [key, circ] of [['radiusFront', 'circFront'], ['radiusRear', 'circRear']] as const) { const c = logged(circ); if (c) derived[key] = c / (2 * Math.PI) }
  for (const [key, from] of [['teethFront', 'front'], ['teethRear', 'rear']] as const) { const c = logged(from); if (c) derived[key] = c }
  const bad = Object.keys(RANGE).filter((k) => { const x = v?.[k]; return x !== undefined && !(typeof x === 'number' && x >= RANGE[k]![0] && x <= RANGE[k]![1]) })
  const get = (k: string) => (bad.includes(k) ? undefined : ((v?.[k] as number | undefined) ?? derived[k]))
  const missing: string[] = []
  const need = (k: string, label: string) => { const x = get(k); if (x === undefined) missing.push(label); return x ?? NaN }

  const wheelbase = need('wheelbase', 'Radstand')
  const radiusFront = need('radiusFront', 'Radradius vorn')
  const radiusRear = need('radiusRear', 'Radradius hinten')
  const given = { rake: get('rake'), trail: get('trail'), offset: get('offset') }
  const head = steering(radiusFront, given)
  if (!head) missing.push('zwei Werte von Lenkkopfwinkel, Gabelversatz und Nachlauf')
  const armLength = need('armLength', 'Schwingenlänge')
  const pivot = get('pivotHeight')
  const armAngle = get('armAngle') ?? (pivot === undefined ? undefined : Math.asin((pivot - radiusRear) / armLength) / RAD)
  if (armAngle === undefined) missing.push('Höhe des Schwingenlagers oder Schwingenwinkel')
  const rearRatio = need('rearRatio', 'Radweg je mm Federwegsensor')
  // Auch bei unvollständigen Maßen zeigen, was schon feststeht.
  const note = (k: string, x: number | undefined) => { if (get(k) === undefined && x !== undefined && Number.isFinite(x)) derived[k] = x }
  note('armAngle', armAngle); note('pivotHeight', armAngle === undefined ? undefined : radiusRear + armLength * Math.sin(armAngle * RAD))
  if (head) for (const k of ['rake', 'trail', 'offset'] as const) note(k, head[k])
  if (!head || missing.length || !Number.isFinite(armAngle)) return { change, geometry: null, missing, bad, derived, warning: null }

  const g: Geometry = {
    wheelbase, ...head, radiusFront, radiusRear, armLength, armAngle: armAngle!, rearRatio,
    mass: get('mass'), cgHeight: get('cgHeight'), frontShare: get('frontShare'), sprocketX: get('sprocketX'), sprocketY: get('sprocketY'), teethFront: get('teethFront'), teethRear: get('teethRear'),
  }
  let warning = given.rake !== undefined && given.trail !== undefined && given.offset !== undefined && Math.abs(given.offset - head.offset) > 2
    ? `Lenkkopfwinkel, Nachlauf und Gabelversatz passen nicht zusammen: Zu Winkel und Nachlauf gehört ein Versatz von ${head.offset.toFixed(1).replace('.', ',')} mm. Gerechnet wird mit Winkel und Nachlauf.` : null
  const [front, rear, raise, raised] = ['loadFront', 'loadRear', 'raise', 'loadRaised'].map(get)
  if (front !== undefined && rear !== undefined && raise !== undefined && raised !== undefined) {
    const cg = weigh(g, { front, rear, raise, raised, travelFront: get('weighFront') ?? 0, travelRear: get('weighRear') ?? 0 })
    const fits = cg && cg.cgHeight >= RANGE['cgHeight']![0] && cg.cgHeight <= RANGE['cgHeight']![1]
    if (fits) { Object.assign(g, cg); Object.assign(derived, cg) }
    else warning = `Die Wägungen passen nicht zusammen${cg ? `: Sie ergeben eine Schwerpunkthöhe von ${Math.round(cg.cgHeight)} mm` : ''}. Prüfe die Anhebung und die Last am Vorderrad mit angehobenem Heck.`
  }
  return { change, geometry: g, missing, bad, derived, warning }
}

/** Nur zum Zeichnen: offene oder unmögliche Maße durch die Größenordnung eines Superbikes ersetzt. */
export function measured(v: SetupValues, log: LogValue[]): Geometry {
  const { bad, derived } = geometryOf(v, log)
  const own = Object.fromEntries(Object.entries(v).filter(([k]) => !bad.includes(k)))
  const has = (k: string) => own[k] !== undefined
  const fill: SetupValues = { wheelbase: 1440, armLength: 600, rearRatio: 2, radiusFront: derived['radiusFront'] ?? 300, radiusRear: derived['radiusRear'] ?? 330, mass: 175, cgHeight: 600, frontShare: 52 }
  if (!has('pivotHeight') && !has('armAngle')) fill['armAngle'] = 11
  // Zwei der drei Lenkungswerte müssen feststehen.
  for (const [k, x] of [['rake', 24], ['offset', 30], ['trail', 100]] as const) if (['rake', 'offset', 'trail'].filter((n) => has(n) || fill[n] !== undefined).length < 2 && !has(k)) fill[k] = x
  return geometryOf({ ...fill, ...own }, log).geometry ?? geometryOf({ ...fill, rake: 24, offset: 30, armAngle: 11 }, log).geometry!
}

/** Hinterachse im Rahmensystem (Ursprung: Aufstandspunkt hinten bei den Grundmaßen). */
function rearAxle(g: Geometry, sensor: number, c: Change) {
  const a0 = g.armAngle * RAD
  const angle = Math.asin(Math.min(1, Math.max(-1, Math.sin(a0) - (sensor * g.rearRatio - c.rear) / g.armLength)))
  const pivot = { x: g.armLength * Math.cos(a0), y: g.radiusRear + g.armLength * Math.sin(a0) }
  const length = g.armLength + c.arm
  return { x: pivot.x - length * Math.cos(angle), y: pivot.y - length * Math.sin(angle), pivot }
}

const PITCH_RADIUS = (teeth: number) => 15.875 / (2 * Math.sin(Math.PI / teeth)) // 5/8 Zoll: 520, 525 und 530

/**
 * Geometrie bei gegebenen Sensorwegen. Das Vorderrad wandert entlang des Lenkkopfwinkels, das Hinterrad
 * auf dem Schwingenbogen; danach wird das Motorrad auf beide Räder gestellt. Reifenverformung und
 * Verwindung fehlen, der Schwerpunkt gilt als fest am Rahmen.
 */
export function solve(g: Geometry, front: number, rear: number, c: Change = noChange): State {
  const e0 = g.rake * RAD
  const axle = rearAxle(g, rear, c)
  const lift = front + c.fork
  const X = g.wheelbase - lift * Math.sin(e0) - axle.x
  const Y = g.radiusFront + lift * Math.cos(e0) - axle.y
  const [rf, rr] = [g.radiusFront + c.tyreFront, g.radiusRear + c.tyreRear]
  const far = Math.hypot(X, Y)
  const tilt = Math.asin((rf - rr) / far)
  const pitch = Math.atan2(Y, X) - tilt
  const rake = e0 - pitch
  const place = (x: number, y: number): Cg => {
    const [dx, dy] = [x - axle.x, y - axle.y]
    return { x: dx * Math.cos(pitch) + dy * Math.sin(pitch), h: rr - dx * Math.sin(pitch) + dy * Math.cos(pitch) }
  }
  const pivot = place(axle.pivot.x, axle.pivot.y)
  const sprocket = g.sprocketX !== undefined && g.sprocketY !== undefined ? place(axle.pivot.x + g.sprocketX, axle.pivot.y + g.sprocketY) : null
  const drive = (): Pick<State, 'squatSlope' | 'chain'> => {
    if (!sprocket || !g.teethFront || !g.teethRear) return { squatSlope: null, chain: null }
    const [small, large] = [PITCH_RADIUS(g.teethFront + c.teethFront), PITCH_RADIUS(g.teethRear + c.teethRear)]
    const [dx, dy] = [sprocket.x, sprocket.h - rr]
    const spread = Math.asin((large - small) / Math.hypot(dx, dy))
    const runs = ([1, -1] as const).map((side): [Cg, Cg] => {
      const a = Math.atan2(dy, dx) - side * spread
      const n = { x: -side * Math.sin(a), h: side * Math.cos(a) }
      return [{ x: large * n.x, h: rr + large * n.h }, { x: sprocket.x + small * n.x, h: sprocket.h + small * n.h }]
    })
    const [p, q] = runs[0]!
    const [arm, top] = [(pivot.h - rr) / pivot.x, (q.h - p.h) / (q.x - p.x)]
    const x = (p.h - top * p.x - rr) / (arm - top)
    return { squatSlope: squat(pivot, sprocket, rr, small, large), chain: { small, large, runs, meet: Number.isFinite(x) ? { x, h: rr + arm * x } : null } }
  }
  return {
    wheelbase: far * Math.cos(tilt), rake: rake / RAD, trail: (rf * Math.sin(rake) - g.offset) / Math.cos(rake), pitch: pitch / RAD,
    cg: g.cgHeight !== undefined && g.frontShare !== undefined ? place((g.wheelbase * g.frontShare) / 100, g.cgHeight) : null,
    pivot, sprocket, armAngle: Math.atan2(pivot.h - rr, pivot.x) / RAD, radiusFront: rf, radiusRear: rr, ...drive(),
  }
}

/** Lage eines rahmenfesten Punkts, angegeben für das ausgefederte Motorrad. */
export const onFrame = (g: Geometry, front: number, rear: number, c: Change, x: number, h: number): Cg => solve({ ...g, cgHeight: h, frontShare: (x / g.wheelbase) * 100 }, front, rear, c).cg!

/** Anstieg der Linie vom Aufstandspunkt hinten durch den Schnitt von Schwinge und oberem Kettentrum. */
function squat(pivot: Cg, sprocket: Cg, radius: number, small: number, large: number): number {
  const arm = (pivot.h - radius) / pivot.x
  const [dx, dy] = [sprocket.x, sprocket.h - radius]
  const angle = Math.atan2(dy, dx) - Math.asin((large - small) / Math.hypot(dx, dy))
  const chain = Math.tan(angle)
  const start = radius + large / Math.cos(angle) // Höhe des Kettentrums über der Hinterachse
  // Schnittpunkt x = (start − radius)/(arm − chain); Anstieg = Höhe/x, auch bei parallelen Linien endlich.
  return arm + (radius * (arm - chain)) / (start - radius)
}
/** 100 %: Kettenzug und Vortrieb gleichen das Einfedern durch die Lastverlagerung genau aus. */
export const antiSquat = (s: State, cg: Cg | null) => (s.squatSlope === null || !cg ? null : (s.squatSlope / (cg.h / s.wheelbase)) * 100)

const FRONT = 'Suspension Position Front'
const REAR = 'Suspension Position Rear'
export const hasTravel = (s: Session) => !!named(s, FRONT) && !!named(s, REAR)
export const GEOMETRY_CHANNELS = ['Geometrie Lenkkopfwinkel', 'Geometrie Nachlauf', 'Geometrie Radstand', 'Geometrie Nicken'] as const

/** Geometrie über die ganze Messung als berechnete Kanäle. */
export function geometryChannels(s: Session, g: Geometry, change: Change = noChange): Channel[] {
  const [f, r] = [named(s, FRONT), named(s, REAR)]
  if (!f || !r) return []
  const n = f.data.length
  const out = GEOMETRY_CHANNELS.map((name, i): Channel => ({ name, unit: ['°', 'mm', 'mm', '°'][i]!, freq: f.freq, step: false, derived: true, data: new Float32Array(n) }))
  for (let i = 0; i < n; i++) {
    const [a, b] = [f.data[i]!, valueAt(r, i / f.freq)]
    const x = Math.abs(a) < 400 && Math.abs(b) < 400 ? solve(g, a, b, change) : null // Füllwerte vor dem ersten Messwert
    out[0]!.data[i] = x?.rake ?? NaN
    out[1]!.data[i] = x?.trail ?? NaN
    out[2]!.data[i] = x?.wheelbase ?? NaN
    out[3]!.data[i] = x?.pitch ?? NaN
  }
  return out
}

export interface Moment { key: string; label: string; /** Sekunden ab Rundenbeginn. */ t: number; front: number; rear: number; speed: number; lean: number; /** Längsbeschleunigung in g. */ accel: number }
/** Kennzeichnende Augenblicke einer Runde. */
export function moments(s: Session, lap: Lap): Moment[] {
  // `Vehicle Speed` springt beim Wechsel zwischen den Rädern und täuscht über 1,5 g vor.
  const speed = named(s, 'GPS Speed') ?? findRole(s, 'speed')
  const [f, r, lean] = [named(s, FRONT), named(s, REAR), named(s, 'Lean Angle') ?? findRole(s, 'lean')]
  if (!speed || !f || !r) return []
  const HZ = 20
  const W = 5 // Steigung über eine halbe Sekunde
  const n = Math.floor((lap.t1 - lap.t0) * HZ)
  const grid = (c: Channel | undefined) => smooth(Float64Array.from({ length: n }, (_, i) => (c ? valueAt(c, lap.t0 + i / HZ) : 0)), 2)
  const [v, front, rear, phi] = [grid(speed), grid(f), grid(r), grid(lean)]
  const a = v.map((_, i) => (i < W || i >= n - W ? 0 : ((v[i + W]! - v[i - W]!) / 3.6 / ((2 * W) / HZ)) / 9.81))
  const find = (score: (i: number) => number) => { let m = W; for (let i = W; i < n - W; i++) if (score(i) > score(m)) m = i; return m }
  const list: [string, string, number][] = [
    ['brake', 'Stärkstes Bremsen', find((i) => -a[i]!)], ['lean', 'Größte Schräglage', find((i) => Math.abs(phi[i]!))],
    ['accel', 'Stärkstes Beschleunigen', find((i) => a[i]!)], ['speed', 'Höchste Geschwindigkeit', find((i) => v[i]!)],
  ]
  return list.map(([key, label, i]) => ({ key, label, t: i / HZ, front: front[i]!, rear: rear[i]!, speed: v[i]!, lean: phi[i]!, accel: a[i]! }))
}

// ------------------------------------------------------------------- Schwerpunkt mit Fahrer
export interface Rider { mass: number; /** Ab Aufstandspunkt hinten (mm). */ x: number; h: number; /** Zur Kurveninnenseite (mm). */ y: number }
export interface Combined { mass: number; x: number; h: number; y: number; frontShare: number; /** Grenze in g, ab der ein Rad abhebt (aufrecht, ohne Luftkräfte). */ wheelie: number; stoppie: number; /** So viel weniger Schräglage braucht dieselbe Kurve. */ leanRelief: number }
/** Angenommen, bis der Nutzer im Reiter „Fahrer“ etwas einstellt. */
export const DEFAULT_RIDER: Rider = { mass: 75, x: 560, h: 1000, y: 0 }
/** Dasselbe Motorrad mit aufgesessenem Fahrer; er gilt als fest am Rahmen. */
export function withRider(g: Geometry, rider: Rider): Geometry {
  if (!g.mass || g.cgHeight === undefined || g.frontShare === undefined) return g
  const c = combine({ mass: g.mass, x: (g.wheelbase * g.frontShare) / 100, h: g.cgHeight }, rider, g.wheelbase)
  return { ...g, mass: c.mass, cgHeight: c.h, frontShare: c.frontShare }
}
export function combine(bike: { mass: number } & Cg, rider: Rider, wheelbase: number): Combined {
  const mass = bike.mass + rider.mass
  const mix = (a: number, b: number) => (a * bike.mass + b * rider.mass) / mass
  const [x, h, y] = [mix(bike.x, rider.x), mix(bike.h, rider.h), mix(0, rider.y)]
  return { mass, x, h, y, frontShare: (x / wheelbase) * 100, wheelie: x / h, stoppie: (wheelbase - x) / h, leanRelief: Math.atan(y / h) / RAD }
}
