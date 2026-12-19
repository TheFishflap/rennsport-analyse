import type { Channel, Lap, Session } from './types.ts'
import type { TrimTable } from './formats/trim.ts'
import { valueAt } from './signal.ts'

export interface TuneOptions {
  /** Lambda, das jeder Zylinder in jeder gefahrenen Zelle erreichen soll. */
  target: number
  /** Laufzeit von der Einspritzung bis zur Sonde (s). */
  delay: number
  /** Mindestens nötige Messzeit je Zelle (s). */
  minTime: number
  /** Größte Änderung je Zelle (%). */
  maxStep: number
}
export const tuneDefaults: TuneOptions = { target: 0.88, delay: 0.08, minTime: 0.05, maxStep: 10 }

/** So lange nach Schubabschaltung oder Schaltunterbrechung zeigt die Sonde noch Restsauerstoff (s). */
const SETTLE = 0.3
/** Außerhalb sind es Aussetzer oder Frischluft, kein Gemisch. */
const VALID = [0.7, 1.15] as const
/** Erlaubte Abweichung für die Angabe „im Ziel“. */
export const TOLERANCE = 0.02

type Cells = [row: number, col: number, weight: number][]
interface Sample { cells: Cells; lambda: number; loop: number; dt: number }

export interface Outcome { median: number; low: number; high: number; inTarget: number }
export interface TuneCell { time: number; lambda: number; loop: number; limited: boolean }
export interface TuneResult {
  table: TrimTable
  /** Neue Werte [Zeile][Spalte]; ohne Messwerte unverändert. */
  z: number[][]
  /** Messwerte je Zelle, null bei zu wenig Messzeit. */
  cells: (TuneCell | null)[][]
  changed: number
  /** Ausgewertete Messzeit (s). */
  time: number
  /** Lambda, wie gemessen, also mit Eingriff der Lambdaregelung. */
  measured: Outcome
  /** Errechnetes Lambda ohne Lambdaregelung mit alter und neuer Tabelle. */
  before: Outcome
  after: Outcome
  /** Mittlere Abweichung der Tabelle vom Trim im Log (Prozentpunkte); null ohne diesen Kanal. */
  mismatch: number | null
  hasLoop: boolean
}

// `.ld` trennt Namensteile mit Punkten, der CSV-Export mit Leerzeichen.
const key = (s: string) => s.toLowerCase().replace(/[.\s]+/g, ' ').trim()
const channel = (s: Session, name: string) => s.channels.find((c) => key(c.name) === key(name))
function need(s: Session, name: string): Channel {
  const c = channel(s, name)
  if (!c) throw new Error(`In „${s.name}“ fehlt der Kanal „${name}“.`)
  return c
}

/** Kanäle, die für diese Tabelle nötig sind und in der Messung fehlen. */
export const missingChannels = (t: TrimTable, s: Session) =>
  [`Exhaust Lambda Cylinder ${t.cylinder}`, t.x.name, t.y.name].filter((name) => !channel(s, name))

/** Lage eines Werts zwischen zwei Stützstellen; außerhalb gilt der Rand wie im Steuergerät. */
function locate(at: number[], v: number): [number, number] {
  const up = at[1]! > at[0]!
  let i = 0
  while (i < at.length - 2 && (up ? at[i + 1]! <= v : at[i + 1]! >= v)) i++
  return [i, Math.min(1, Math.max(0, (v - at[i]!) / (at[i + 1]! - at[i]!)))]
}
function cellsAt(t: TrimTable, x: number, y: number): Cells {
  const [c, f] = locate(t.x.at, x)
  const [r, g] = locate(t.y.at, y)
  const all: Cells = [[r, c, (1 - g) * (1 - f)], [r, c + 1, (1 - g) * f], [r + 1, c, g * (1 - f)], [r + 1, c + 1, g * f]]
  return all.filter((q) => q[2] > 0)
}
const lookup = (z: number[][], cells: Cells) => cells.reduce((a, [r, c, w]) => a + z[r]![c]! * w, 0)
const gain = (percent: number) => 1 + percent / 100

/**
 * Neue Trimtabelle eines Zylinders. Das gemessene Lambda gehört zur Einspritzung `delay` Sekunden
 * davor und enthält bereits den Eingriff der Lambdaregelung. Nötige Menge je Messpunkt, bezogen auf
 * die alte Tabelle: (1 + Regler-Trim) · Lambda / Ziel. Jede Zelle erhält das gewichtete Mittel.
 */
export function tune(table: TrimTable, laps: { session: Session; lap: Lap }[], opt: TuneOptions): TuneResult {
  const samples: Sample[] = []
  const off: number[] = []
  let hasLoop = true
  for (const { session, lap } of laps) hasLoop = collect(table, session, lap, opt.delay, samples, off) && hasLoop
  if (samples.length === 0) throw new Error(`Für Zylinder ${table.cylinder} gibt es in dieser Auswahl kein brauchbares Lambda-Signal unter Last.`)

  const zero = () => table.z.map((r) => r.map(() => 0))
  const time = zero(), weight = zero(), factor = zero(), lambda = zero(), loop = zero()
  for (const s of samples) {
    const f = (gain(s.loop) * s.lambda) / opt.target
    for (const [r, c, w] of s.cells) {
      time[r]![c]! += w * s.dt
      weight[r]![c]! += w
      factor[r]![c]! += w * f
      lambda[r]![c]! += w * s.lambda
      loop[r]![c]! += w * s.loop
    }
  }
  let changed = 0
  const cells = table.z.map((row, r) => row.map((_, c): TuneCell | null => {
    const w = weight[r]![c]!
    if (w === 0 || time[r]![c]! < opt.minTime - 1e-9) return null
    return { time: time[r]![c]!, lambda: lambda[r]![c]! / w, loop: loop[r]![c]! / w, limited: Math.abs(factor[r]![c]! / w - 1) * 100 > opt.maxStep }
  }))
  const z = table.z.map((row, r) => row.map((old, c) => {
    if (!cells[r]![c]) return old
    const f = Math.min(gain(opt.maxStep), Math.max(gain(-opt.maxStep), factor[r]![c]! / weight[r]![c]!))
    const next = Math.round((gain(old) * f - 1) * 1e4) / 100
    if (Math.abs(next - old) < 0.005) return old
    changed++
    return next
  }))
  return {
    table, z, cells, changed, hasLoop,
    time: samples.reduce((a, s) => a + s.dt, 0),
    measured: outcome(samples.map((s) => s.lambda), opt.target),
    before: expected(table, table.z, samples, opt.target),
    after: expected(table, z, samples, opt.target),
    mismatch: off.length ? quantile(off.sort((a, b) => a - b), 0.5) : null,
  }
}

/** Lambda, das diese Runden mit der Tabelle `z` statt `table` und ohne Lambdaregelung ergeben hätten. */
export function predict(table: TrimTable, z: number[][], laps: { session: Session; lap: Lap }[], opt: TuneOptions): Outcome {
  const samples: Sample[] = []
  for (const { session, lap } of laps) collect(table, session, lap, opt.delay, samples, [])
  return expected(table, z, samples, opt.target)
}
const expected = (table: TrimTable, z: number[][], samples: Sample[], target: number) =>
  outcome(samples.map((s) => (s.lambda * gain(s.loop) * gain(lookup(table.z, s.cells))) / gain(lookup(z, s.cells))), target)

/** Sammelt brauchbare Messpunkte einer Runde. Rückgabe: ob der Regler-Trim aufgezeichnet wurde. */
function collect(t: TrimTable, s: Session, lap: Lap, delay: number, out: Sample[], off: number[]): boolean {
  const n = t.cylinder
  const lambda = need(s, `Exhaust Lambda Cylinder ${n}`)
  const x = need(s, t.x.name)
  const y = need(s, t.y.name)
  const loop = channel(s, `Fuel Closed Loop Cylinder ${n} Control Trim`)
  const total = channel(s, `Fuel Cylinder ${n} Trim`)
  const overrun = channel(s, `Engine Overrun Fuel Trim Cylinder ${n}`)
  const cuts = [overrun, channel(s, 'Fuel Cut'), channel(s, 'Ignition Cut')].filter((c) => c !== undefined)
  const dt = 1 / lambda.freq
  let lastCut = -Infinity
  for (let i = Math.ceil(lap.t0 * lambda.freq); i * dt <= lap.t1 && i < lambda.data.length; i++) {
    const at = i * dt
    if (cuts.some((c) => valueAt(c, at) !== 0)) lastCut = at
    const burnt = at - delay
    const v = lambda.data[i]!
    if (burnt < lap.t0 || burnt - lastCut < SETTLE || !(v >= VALID[0] && v <= VALID[1])) continue
    const cells = cellsAt(t, valueAt(x, burnt), valueAt(y, burnt))
    const trim = loop ? valueAt(loop, burnt) : 0
    if (cells.length === 0 || !Number.isFinite(trim)) continue
    out.push({ cells, lambda: v, loop: trim, dt })
    if (total) off.push(Math.abs(valueAt(total, burnt) - lookup(t.z, cells)))
  }
  return !!loop
}

const quantile = (sorted: number[], q: number) => sorted[Math.floor(q * (sorted.length - 1))]!
function outcome(values: number[], target: number): Outcome {
  const v = values.sort((a, b) => a - b)
  return { median: quantile(v, 0.5), low: quantile(v, 0.05), high: quantile(v, 0.95), inTarget: v.filter((l) => Math.abs(l - target) <= TOLERANCE + 1e-9).length / v.length }
}
