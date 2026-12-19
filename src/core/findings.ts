import type { Channel, Lap, Session } from './types.ts'
import { alignedTrack } from './align.ts'
import { distanceAtTime, findRole, lapTrack, linspace, positions, smooth, timesAtDistance, valueAt } from './signal.ts'

/** Sollwerte und Grenzen; null heißt: kein Sollwert bekannt. */
export interface Limits {
  tyreFront: number | null
  tyreRear: number | null
  tyreTolerance: number
  oilTemp: number
  coolant: number
  lambda: number
}
export const defaultLimits: Limits = { tyreFront: null, tyreRear: null, tyreTolerance: 0.05, oilTemp: 130, coolant: 95, lambda: 0.88 }

export type Level = 'bad' | 'warn' | 'info'
export type RuleId = keyof typeof RULES

export interface Finding {
  rule: RuleId
  level: Level
  /** Rang innerhalb der Stufe, 0 bis 1. */
  weight: number
  /** Zahlen für den Text, Bedeutung je Regel. */
  v: number[]
  /** Kanal- oder Rundenname, falls der Text einen braucht. */
  name?: string
  /** Zeitpunkt ab Rundenbeginn (s) und Weg (m). */
  t: number
  d: number | null
  /** Ausschnitt der Messung rund um die Stelle, ab Rundenbeginn (s). */
  span: [number, number]
  line: { y: (number | null)[]; unit: string; limit?: number } | null
}

export interface Vital { key: VitalKey; mean: number; min: number; max: number; target?: number; /** Mittel der Vergleichsrunde. */ other?: number; state: Level | 'ok' | 'none' }
export type VitalKey = 'tyreFront' | 'tyreRear' | 'oilTemp' | 'coolant' | 'oilPressure' | 'fuelPressure' | 'lambda' | 'battery'

export interface Report {
  id: string
  created: number
  lap: { id: string; label: string; time: number; session: string; venue: string; vehicle: string; date: string }
  than: { id: string; label: string; time: number } | null
  findings: Finding[]
  vitals: Vital[]
  /** Größte Zeitverluste gegenüber der Vergleichsrunde: von, bis (m), Verlust (s), Beginn und Ende (s). */
  losses: [from: number, to: number, dt: number, t0: number, t1: number][]
  /** Streckenform für die kleine Karte, 0 bis 100, gleichmäßig über den Weg. */
  track: { x: number[]; y: number[]; length: number } | null
  /** Lambda-Abgleich je Zylinder: Zylinder, Anteil im Ziel alt/neu (%), geänderte Zellen. */
  fuel: [cylinder: number, before: number, after: number, changed: number][]
}

const n = (v: number, digits = 0) => (Number(v.toFixed(digits)) + 0).toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })
const plus = (v: number, digits: number) => (v < 0 ? '−' : '+') + n(Math.abs(v), digits)
const axle = (rear: number) => (rear ? 'hinten' : 'vorn')
interface Text { title: string; value: string; detail: string }
interface Rule { group: string; channels: (f: Finding) => string[]; tab?: 'Lambda'; text: (v: number[], name: string) => Text }

/** Wortlaut und Quellkanäle je Regel. `group`: In den Top 5 steht je Thema nur der wichtigste Treffer. */
export const RULES = {
  tyre: { group: 'tyre', channels: (f) => [f.v[0] ? 'Tyre Pressure Rear' : 'Tyre Pressure Front'],
    text: ([rear, mean, target, peak]) => ({ title: `Reifendruck ${axle(rear!)} zu ${mean! > target! ? 'hoch' : 'niedrig'}`, value: `${plus(mean! - target!, 2)} bar`, detail: `Im Mittel ${n(mean!, 2)} bar, Soll ${n(target!, 2)} bar. Am weitesten daneben: ${n(peak!, 2)} bar.` }) },
  tyreLoss: { group: 'tyre', channels: (f) => [f.v[0] ? 'Tyre Pressure Rear' : 'Tyre Pressure Front'],
    text: ([rear, from, to]) => ({ title: `Reifen ${axle(rear!)} verliert Druck`, value: `${plus(to! - from!, 2)} bar`, detail: `Vom Rundenbeginn bis zum Ende von ${n(from!, 2)} auf ${n(to!, 2)} bar gefallen.` }) },
  tyreChange: { group: 'tyre', channels: (f) => [f.v[0] ? 'Tyre Pressure Rear' : 'Tyre Pressure Front'],
    text: ([rear, mean, other], name) => ({ title: `Reifendruck ${axle(rear!)} anders als in ${name}`, value: `${plus(mean! - other!, 2)} bar`, detail: `Im Mittel ${n(mean!, 2)} statt ${n(other!, 2)} bar.` }) },
  tyreTemp: { group: 'sensor', channels: (f) => [f.v[0] ? 'Tyre Temperature Rear' : 'Tyre Temperature Front', 'Tyre Temperature Rear'],
    text: ([rear, value, other]) => ({ title: `Reifentemperatur ${axle(rear!)} unglaubwürdig`, value: `${n(value!)} °C`, detail: `${Number.isFinite(other) ? `Am anderen Rad sind es ${n(other!)} °C. ` : ''}Vermutlich Sensor oder Umrechnung, Wert nicht verwenden.` }) },
  fuelPressure: { group: 'fuelPressure', channels: () => ['Fuel Pressure', 'Engine Speed', 'Throttle Position'],
    text: ([from, to, rpm]) => ({ title: 'Kraftstoffdruck fällt unter Volllast', value: `${plus((to! / from! - 1) * 100, 0)} %`, detail: `Von ${n(from!, 1)} auf ${n(to!, 1)} bar, am tiefsten bei ${n(rpm!)} rpm. Pumpe, Filter und Regler prüfen.` }) },
  oilPressure: { group: 'oil', channels: () => ['Engine Oil Pressure', 'Engine Speed', 'Lean Angle'],
    text: ([value, usual, rpm]) => ({ title: 'Öldruck bricht kurz ein', value: `${n(value!, 1)} bar`, detail: `Bei ${n(rpm!)} rpm sind sonst ${n(usual!, 1)} bar üblich.` }) },
  oilTemp: { group: 'temperature', channels: () => ['Engine Oil Temperature'],
    text: ([value, limit, sec]) => ({ title: 'Öltemperatur über der Grenze', value: `${n(value!)} °C`, detail: `Grenze ${n(limit!)} °C, ${n(sec!)} s darüber.` }) },
  coolant: { group: 'temperature', channels: () => ['Coolant Temperature'],
    text: ([value, limit, sec]) => ({ title: 'Wassertemperatur über der Grenze', value: `${n(value!)} °C`, detail: `Grenze ${n(limit!)} °C, ${n(sec!)} s darüber.` }) },
  battery: { group: 'battery', channels: () => ['ECU Battery Voltage'],
    text: ([value]) => ({ title: 'Bordspannung zu niedrig', value: `${n(value!, 1)} V`, detail: 'Unter 12,5 V bei laufendem Motor. Lichtmaschine und Batterie prüfen.' }) },
  lean: { group: 'lambda', tab: 'Lambda', channels: (f) => [`Exhaust Lambda Cylinder ${f.v[0]}`, `Fuel Closed Loop Cylinder ${f.v[0]} Control Trim`, `Throttle Position Cylinder ${f.v[0]}`],
    text: ([cyl, peak, sec, places, cylinders]) => ({ title: `Zylinder ${cyl} unter Last zu mager`, value: `λ ${n(peak!, 2)}`, detail: `${n(sec!, 2)} s lang über 0,95. Insgesamt ${places} ${places === 1 ? 'Stelle' : 'Stellen'} an ${cylinders} ${cylinders === 1 ? 'Zylinder' : 'Zylindern'}.` }) },
  lambda: { group: 'lambda', tab: 'Lambda', channels: () => [1, 2, 3, 4].map((c) => `Exhaust Lambda Cylinder ${c}`),
    text: ([mean, target]) => ({ title: `Lambda ${mean! > target! ? 'magerer' : 'fetter'} als das Ziel`, value: `λ ${n(mean!, 2)}`, detail: `Im Mittel aller Zylinder unter Last, Ziel ${n(target!, 2)}. Neue Tabellen errechnet der Reiter „Lambda“.` }) },
  loop: { group: 'lambda', tab: 'Lambda', channels: (f) => [`Fuel Closed Loop Cylinder ${f.v[0]} Control Trim`, `Exhaust Lambda Cylinder ${f.v[0]}`],
    text: ([cyl, sec]) => ({ title: `Lambdaregelung am Anschlag, Zylinder ${cyl}`, value: `${n(sec!, 1)} s`, detail: 'So lange konnte der Regler das Gemisch nicht weiter nachstellen.' }) },
  overRev: { group: 'rpm', channels: () => ['Engine Speed', 'Gear', 'Throttle Position', 'Wheel Speed Rear'],
    text: ([rpm, limit, sec]) => ({ title: 'Drehzahl über dem Limit', value: `${n(rpm!)} rpm`, detail: `Limit ${n(limit!)} rpm, ${n(sec!, 2)} s darüber.` }) },
  spin: { group: 'slip', channels: () => ['Wheel Speed Rear', 'Wheel Speed Front', 'Throttle Position', 'Suspension Position Front'],
    text: ([slip, sec, places]) => ({ title: 'Hoher Schlupf am Hinterrad', value: `${n(slip!)} %`, detail: `${n(sec!, 2)} s lang über 15 % schneller als das Vorderrad, Gabel belastet. ${places} ${places === 1 ? 'Stelle' : 'Stellen'}.` }) },
  lean2: { group: 'sensor', channels: (f) => [f.name!, 'Lean Angle'],
    text: ([value], name) => ({ title: 'Schräglagenkanal unglaubwürdig', value: `${n(value!)}°`, detail: `„${name}“ zeigt unmögliche Winkel. Für Auswertungen „Lean Angle“ verwenden.` }) },
  diagnostic: { group: 'diagnostic', channels: (f) => [f.name!],
    text: ([code], name) => ({ title: 'Steuergerät meldet Diagnosecode', value: `Code ${n(code!)}`, detail: `„${name}“ steht dauerhaft auf ${n(code!)}, üblich ist 1. Bedeutung in M1 Tune nachsehen.` }) },
  time: { group: 'time', channels: () => ['Vehicle Speed', 'Throttle Position', 'Brake Pressure Front', 'Lean Angle'],
    text: ([dt, from, to, total], name) => ({ title: 'Größter Zeitverlust', value: `${plus(dt!, 2)} s`, detail: `Zwischen ${n(from!)} und ${n(to!)} m gegenüber ${name}. Ganze Runde ${plus(total!, 2)} s.` }) },
} satisfies Record<string, Rule>

export const ruleOf = (f: Finding): Rule => RULES[f.rule]
export const textOf = (f: Finding): Text => ruleOf(f).text(f.v, f.name ?? '')

/** Die wichtigsten Treffer, je Thema höchstens einer. */
export function top(findings: Finding[], count = 5): Finding[] {
  const seen = new Set<string>()
  return findings.filter((f) => !seen.has(ruleOf(f).group) && seen.add(ruleOf(f).group)).slice(0, count)
}

// ------------------------------------------------------------------- Auswertung
const HZ = 100
const RANK: Record<Level, number> = { bad: 2, warn: 1, info: 0 }
const key = (s: string) => s.toLowerCase().replace(/[.\s]+/g, ' ').trim()
const quantile = (v: ArrayLike<number>, q: number) => {
  const s = Float64Array.from(v).filter(Number.isFinite).sort()
  return s.length ? s[Math.floor(q * (s.length - 1))]! : NaN
}
/** Schon hier gerundet, damit Original und Link dieselben Zahlen anzeigen. */
const sig = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(6)) : NaN)
const average = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length

// `.ld` enthält Drücke in kPa, der CSV-Export dieselben Kanäle in bar.
const BAR: Record<string, number> = { bar: 1, mbar: 0.001, kpa: 0.01, psi: 0.0689476 }

/** Zusammenhängende Abschnitte, in denen `on` gilt: Beginn, Ende (ausschließlich). */
function runs(length: number, on: (i: number) => boolean, min: number): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0, a = -1; i <= length; i++) {
    const hit = i < length && on(i)
    if (hit && a < 0) a = i
    if (!hit && a >= 0) { if (i - a >= min) out.push([a, i]); a = -1 }
  }
  return out
}
const longest = (r: [number, number][]) => r.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a))

export function analyse(s: Session, lap: Lap, limits: Limits, other?: { session: Session; lap: Lap }): Report {
  const length = Math.floor((lap.t1 - lap.t0) * HZ) + 1
  const index = new Map(s.channels.map((c) => [key(c.name), c]))
  const track = lapTrack(s, lap)
  const read = (c: Channel, l: Lap, count: number) => {
    const out = new Float64Array(count)
    const factor = BAR[key(c.unit)] ?? 1
    for (let i = 0; i < count; i++) {
      const v = valueAt(c, l.t0 + i / HZ)
      out[i] = Math.abs(v) < 1e7 ? v * factor : NaN // Logger füllen fehlende Werte mit riesigen Zahlen
    }
    return out
  }
  const get = (...names: string[]) => {
    for (const name of names) { const c = index.get(key(name)); if (c) return read(c, lap, length) }
    return null
  }

  const findings: Finding[] = []
  const vitals: Vital[] = []
  const place = (t: number) => (track ? Math.round(distanceAtTime(track, lap.t0 + t)) : null)
  const add = (rule: RuleId, level: Level, weight: number, v: number[], at: number, line: Float64Array | null, opt: { unit?: string; limit?: number; name?: string; from?: number; to?: number } = {}) => {
    const a = Math.max(0, opt.from ?? at - 2 * HZ)
    const b = Math.min(length - 1, opt.to ?? at + 2 * HZ)
    findings.push({
      rule, level, weight: Math.min(1, Math.max(0, weight)), v: v.map((x) => (Math.abs(x) < 1000 ? sig(x) : Math.round(x))), name: opt.name, t: at / HZ, d: place(at / HZ), span: [a / HZ, b / HZ],
      line: line && { y: excerpt(line, a, b), unit: opt.unit ?? '', limit: opt.limit },
    })
  }
  const vital = (k: VitalKey, v: ArrayLike<number> | null, state: Vital['state'], target?: number, other?: number) => {
    const ok = v ? Array.from(v).filter(Number.isFinite) : []
    if (ok.length) vitals.push({ key: k, mean: sig(average(ok)), min: sig(quantile(ok, 0.002)), max: sig(quantile(ok, 0.998)), target, other: other === undefined ? undefined : sig(other), state })
  }
  const whole = { from: 0, to: length - 1 }

  const rpm = get('Engine Speed')
  const throttle = get('Throttle Position')

  // Reifen: unter 0,5 bar sendet der Sensor noch nicht.
  const pressure = (c: Float64Array | null) => c?.map((v) => (v > 0.5 && v < 10 ? v : NaN)) ?? null
  for (const rear of [0, 1]) {
    const name = `Tyre Pressure ${rear ? 'Rear' : 'Front'}`
    const p = pressure(get(name))
    const valid = p ? Array.from(p).filter(Number.isFinite) : []
    if (p && valid.length > 5 * HZ) {
      const mean = average(valid)
      const target = rear ? limits.tyreRear : limits.tyreFront
      const opt = { unit: 'bar', limit: target ?? undefined, ...whole }
      let state: Vital['state'] = target === null ? 'none' : 'ok'
      if (target !== null && Math.abs(mean - target) > limits.tyreTolerance) {
        const off = Math.abs(mean - target) / limits.tyreTolerance
        state = off > 2 ? 'bad' : 'warn'
        const far = p.reduce((m, v, i) => (Math.abs(v - target) > Math.abs(p[m]! - target) || Number.isNaN(p[m]!) ? i : m), 0)
        add('tyre', state, off / 4, [rear, mean, target, p[far]!], far, p, opt)
      }
      const part = Math.floor(valid.length / 8)
      const [first, last] = [average(valid.slice(0, part)), average(valid.slice(-part))]
      if (first - last > 0.12) { state = 'bad'; add('tyreLoss', 'bad', (first - last) / 0.4, [rear, first, last], length - 1, p, opt) }
      const c = other?.session.channels.find((x) => key(x.name) === key(name))
      const q = c && other ? Array.from(pressure(read(c, other.lap, Math.floor((other.lap.t1 - other.lap.t0) * HZ) + 1))!).filter(Number.isFinite) : []
      if (target === null && q.length > 5 * HZ && Math.abs(mean - average(q)) >= 0.03) {
        const change = Math.abs(mean - average(q))
        add('tyreChange', change >= 0.1 ? 'warn' : 'info', 0.5 + change * 4, [rear, mean, average(q)], Math.floor(length / 2), p, { ...opt, name: other!.lap.label })
      }
      vital(rear ? 'tyreRear' : 'tyreFront', valid, state, target ?? undefined, q.length > 5 * HZ ? average(q) : undefined)
    }
    const temp = get(`Tyre Temperature ${rear ? 'Rear' : 'Front'}`)
    if (temp && quantile(temp, 0.5) > 150) {
      const there = get(`Tyre Temperature ${rear ? 'Front' : 'Rear'}`)
      add('tyreTemp', 'warn', 0.45, [rear, quantile(temp, 0.5), there ? quantile(there, 0.5) : NaN], Math.floor(length / 2), temp, { unit: '°C', ...whole })
    }
  }

  // Temperaturen und Bordnetz
  for (const [rule, name, limit] of [['oilTemp', 'Engine Oil Temperature', limits.oilTemp], ['coolant', 'Coolant Temperature', limits.coolant]] as const) {
    const c = get(name)
    if (!c) continue
    const peak = c.reduce((m, v, i) => (v > c[m]! ? i : m), 0)
    const over = c.filter((v) => v > limit).length / HZ
    const state = over < 1 ? 'ok' : c[peak]! > limit + 10 ? 'bad' : 'warn'
    if (state !== 'ok') add(rule, state, (c[peak]! - limit) / 10, [c[peak]!, limit, over], peak, c, { unit: '°C', limit, ...whole })
    vital(rule, c, state, limit)
  }
  const battery = get('ECU Battery Voltage', 'Battery Voltage')
  if (battery && rpm) {
    const low = runs(length, (i) => rpm[i]! > 3000 && battery[i]! < 12.5, HZ)
    if (low.length) add('battery', 'bad', 0.5, [quantile(battery.filter((_, i) => rpm[i]! > 3000), 0.01)], low[0]![0], battery, { unit: 'V', limit: 12.5, ...whole })
    vital('battery', battery.filter((_, i) => rpm[i]! > 3000), low.length ? 'bad' : 'ok')
  }

  // Kraftstoffdruck: Ruhewert gegen Volllast
  const fuel = get('Fuel Pressure')
  if (fuel && throttle && rpm) {
    const base = quantile(fuel.filter((_, i) => throttle[i]! < 20 && rpm[i]! > 3000), 0.5)
    const low = runs(length, (i) => throttle[i]! > 80 && fuel[i]! < base * 0.9, HZ / 5)
    let state: Vital['state'] = 'ok'
    if (low.length && base > 0) {
      const f = smooth(fuel, 5)
      let at = low[0]![0]
      for (const [a, b] of low) for (let i = a; i < b; i++) if (f[i]! < f[at]!) at = i
      const drop = 1 - f[at]! / base
      state = drop > 0.3 ? 'bad' : 'warn'
      add('fuelPressure', state, drop * 4, [base, f[at]!, rpm[at]!], at, fuel, { unit: 'bar', limit: base, from: at - 5 * HZ, to: at + 3 * HZ })
    }
    vital('fuelPressure', fuel, state)
  }

  // Öldruck: Einbruch gegenüber dem sonst bei dieser Drehzahl üblichen Wert
  const oil = get('Engine Oil Pressure')
  if (oil && rpm) {
    const bins = new Map<number, number[]>()
    const bin = (i: number) => Math.round(rpm[i]! / 500)
    for (let i = 0; i < length; i++) if (rpm[i]! > 4000) (bins.get(bin(i)) ?? bins.set(bin(i), []).get(bin(i))!).push(oil[i]!)
    const usual = new Map([...bins].map(([b, v]) => [b, quantile(v, 0.5)]))
    const low = runs(length, (i) => rpm[i]! > 4000 && oil[i]! < 0.55 * usual.get(bin(i))!, HZ / 10)
    if (low.length) {
      let at = low[0]![0]
      for (const [a, b] of low) for (let i = a; i < b; i++) if (oil[i]! < oil[at]!) at = i
      add('oilPressure', 'bad', 0.9, [oil[at]!, usual.get(bin(at))!, rpm[at]!], at, oil, { unit: 'bar' })
    }
    if (usual.size) vital('oilPressure', oil.filter((_, i) => rpm[i]! > 4000), low.length ? 'bad' : 'ok')
  }

  // Lambda unter Last, erst wenn Schubabschaltung und Schaltunterbrechung abgeklungen sind
  const cut = [get('Fuel Cut'), get('Ignition Cut')].filter((c) => c !== null)
  const loaded: number[] = []
  let lean: { cyl: number; run: [number, number]; l: Float64Array } | null = null
  let leanPlaces = 0
  const leanCylinders = new Set<number>()
  let stuck: { cyl: number; sec: number; at: number; c: Float64Array } | null = null
  let firstLambda: Float64Array | null = null
  for (let cyl = 1; cyl <= 8; cyl++) {
    const l = get(`Exhaust Lambda Cylinder ${cyl}`)
    const tps = get(`Throttle Position Cylinder ${cyl}`, 'Throttle Position')
    if (!l || !tps) continue
    firstLambda ??= l
    const over = get(`Engine Overrun Fuel Trim Cylinder ${cyl}`)
    const load = new Uint8Array(length)
    for (let i = 0, clean = 0; i < length; i++) {
      clean = (over && over[i] !== 0) || cut.some((c) => c[i] !== 0) ? 0 : clean + 1
      load[i] = clean > 0.4 * HZ && tps[i]! > 30 && l[i]! > 0.6 && l[i]! < 1.5 ? 1 : 0
      if (load[i]) loaded.push(l[i]!)
    }
    const found = runs(length, (i) => !!load[i] && l[i]! > 0.95, HZ / 10)
    if (found.length) {
      leanPlaces += found.length
      leanCylinders.add(cyl)
      const run = longest(found)
      if (!lean || run[1] - run[0] > lean.run[1] - lean.run[0]) lean = { cyl, run, l }
    }
    const c = get(`Fuel Closed Loop Cylinder ${cyl} Control Trim`)
    if (c) {
      const limit = Math.max(quantile(c, 1), -quantile(c, 0))
      const rail = runs(length, (i) => Math.abs(c[i]!) >= limit - 0.05, 2)
      const sec = rail.reduce((a, [x, y]) => a + y - x, 0) / HZ
      if (limit >= 5 && sec > 0.5 && (!stuck || sec > stuck.sec)) stuck = { cyl, sec, at: longest(rail)[0], c }
    }
  }
  if (loaded.length > HZ) {
    const mean = quantile(loaded, 0.5)
    const far = Math.abs(mean - limits.lambda)
    const state = far <= 0.02 ? 'ok' : far > 0.06 ? 'bad' : 'warn'
    if (state !== 'ok') add('lambda', state, far * 8, [mean, limits.lambda], Math.floor(length / 2), firstLambda?.map((v) => (v < 1.2 ? v : NaN)) ?? null, { unit: 'λ', limit: limits.lambda, ...whole })
    vital('lambda', loaded, lean && state === 'ok' ? 'warn' : state, limits.lambda)
  }
  if (lean) {
    const { cyl, run: [a, b], l } = lean
    let at = a
    for (let i = a; i < b; i++) if (l[i]! > l[at]!) at = i
    const sec = (b - a) / HZ
    add('lean', l[at]! > 1.02 && sec >= 0.2 ? 'bad' : 'warn', 0.5 + sec, [cyl, l[at]!, sec, leanPlaces, leanCylinders.size], at, l.map((v) => (v < 1.3 ? v : NaN)), { unit: 'λ', limit: 0.95 })
  }
  if (stuck) add('loop', 'info', stuck.sec / 3, [stuck.cyl, stuck.sec], stuck.at, stuck.c, { unit: '%' })

  // Drehzahl über dem Limit des Steuergeräts
  const limit = get('Engine Speed Limit Maximum', 'Engine Speed Limit')
  if (rpm && limit) {
    const top = quantile(limit, 0.5)
    const over = runs(length, (i) => rpm[i]! > top, 1)
    const peak = quantile(rpm, 1)
    if (top > 3000 && peak > top * 1.003) {
      let at = over[0]![0]
      for (const [a, b] of over) for (let i = a; i < b; i++) if (rpm[i]! > rpm[at]!) at = i
      add('overRev', peak > top * 1.03 ? 'bad' : peak > top * 1.01 ? 'warn' : 'info', (peak / top - 1) * 20, [rpm[at]!, top, over.reduce((s, [a, b]) => s + b - a, 0) / HZ], at, rpm, { unit: 'rpm', limit: top })
    }
  }

  // Durchdrehen: Hinterrad schneller als vorn, ohne dass das Vorderrad in der Luft ist
  const front = get('Wheel Speed Front')
  const rear = get('Wheel Speed Rear')
  if (front && rear && throttle) {
    const fork = get('Suspension Position Front')
    const raw = front.map((v, i) => (v > 40 ? (rear[i]! / v - 1) * 100 : 0))
    const rolling = raw.filter((_, i) => throttle[i]! < 10 && Math.abs(raw[i]!) < 8 && front[i]! > 40)
    const offset = rolling.length > HZ ? quantile(rolling, 0.5) : 0 // Reifenumfänge
    const slip = smooth(raw.map((v) => v - offset), 2)
    const spin = runs(length, (i) => slip[i]! > 15 && throttle[i]! > 20 && (!fork || fork[i]! > 3), HZ / 5)
    if (spin.length) {
      const [a, b] = longest(spin)
      let at = a
      for (let i = a; i < b; i++) if (slip[i]! > slip[at]!) at = i
      add('spin', 'info', 0.3 + (b - a) / HZ / 2, [slip[at]!, (b - a) / HZ, spin.length], at, slip, { unit: '%', limit: 15 })
    }
  }

  // Kanäle, denen man nicht trauen darf, und dauerhafte Diagnosecodes
  for (const c of s.channels) {
    if (c.derived) continue
    if (/^lean angle/i.test(c.name) && !/voltage|rate|debug/i.test(c.name)) {
      const v = read(c, lap, length)
      const peak = v.reduce((m, x, i) => (Math.abs(x) > Math.abs(v[m]!) ? i : m), 0)
      if (Math.abs(v[peak]!) > 80) add('lean2', 'info', 0.2, [v[peak]!], peak, v, { unit: '°', name: c.name, ...whole })
    }
    if (/ diagnostic$/i.test(c.name)) {
      const v = read(c, lap, length)
      const code = quantile(v, 0.5)
      if (code > 1 && v.every((x) => x === code)) add('diagnostic', 'info', 0.4, [code], Math.floor(length / 2), null, { name: c.name, ...whole })
    }
  }

  // Zeitverlust gegenüber der Vergleichsrunde
  const losses = other && other.lap !== lap ? timeLosses(other, { session: s, lap }) : []
  const worst = losses[0]
  if (worst && other && worst[2] >= 0.05) {
    const speed = findRole(s, 'speed')
    add('time', 'info', 0.35 + worst[2], [worst[2], worst[0], worst[1], lap.t1 - lap.t0 - (other.lap.t1 - other.lap.t0)], Math.round(worst[3] * HZ), speed ? read(speed, lap, length) : null,
      { unit: speed?.unit, name: other.lap.label, from: Math.round(worst[3] * HZ), to: Math.round(worst[4] * HZ) })
  }

  findings.sort((a, b) => RANK[b.level] - RANK[a.level] || b.weight - a.weight)
  return {
    id: lap.id, created: Date.now(),
    lap: { id: lap.id, label: lap.label, time: lap.t1 - lap.t0, session: s.name, venue: s.meta.venue, vehicle: s.meta.vehicle, date: s.meta.date },
    than: other ? { id: other.lap.id, label: other.lap.label, time: other.lap.t1 - other.lap.t0 } : null,
    findings, vitals, losses, track: outline(s, lap), fuel: [],
  }
}

const POINTS = 48
/** Verlauf auf wenige Punkte verdichtet, Spitzen bleiben erhalten. */
function excerpt(v: Float64Array, a: number, b: number): (number | null)[] {
  const ref = quantile(v.subarray(a, b + 1), 0.5)
  return Array.from({ length: POINTS }, (_, k) => {
    const from = a + Math.floor(((b - a) * k) / POINTS)
    const to = Math.max(from + 1, a + Math.floor(((b - a) * (k + 1)) / POINTS))
    let out = NaN
    for (let i = from; i < to; i++) if (Number.isNaN(out) || Math.abs(v[i]! - ref) > Math.abs(out - ref)) out = v[i]!
    return Number.isFinite(out) ? out : null
  })
}

const WINDOW = 300
/** Die drei größten Zeitverluste auf je 300 m, ohne Überschneidung. */
function timeLosses(ref: { session: Session; lap: Lap }, own: { session: Session; lap: Lap }): Report['losses'] {
  const base = lapTrack(ref.session, ref.lap)
  const aligned = alignedTrack(ref.session, ref.lap, own.session, own.lap)
  const track = lapTrack(own.session, own.lap)
  if (!base || !aligned || !track) return []
  const step = 10
  const xs = linspace(0, base.length, Math.floor(base.length / step) + 1)
  const a = timesAtDistance(base, xs)
  const b = timesAtDistance(aligned, xs)
  const delta = smooth(xs.map((_, i) => b[i]! - own.lap.t0 - (a[i]! - ref.lap.t0)), 2)
  const w = WINDOW / step
  const all = Array.from({ length: Math.max(0, xs.length - w) }, (_, i) => ({ i, dt: delta[i + w]! - delta[i]! })).sort((p, q) => q.dt - p.dt)
  const out: typeof all = []
  for (const c of all) if (c.dt > 0.02 && out.length < 3 && out.every((o) => Math.abs(o.i - c.i) >= w)) out.push(c)
  return out.map(({ i, dt }) => {
    const [t0, t1] = [b[i]!, b[i + w]!]
    return [Math.round(distanceAtTime(track, t0)), Math.round(distanceAtTime(track, t1)), sig(dt), t0 - own.lap.t0, t1 - own.lap.t0]
  })
}

function outline(s: Session, lap: Lap): Report['track'] {
  const track = lapTrack(s, lap)
  const p = track && positions(s, timesAtDistance(track, linspace(0, track.length, 64)), 0)
  if (!p) return null
  const [x0, x1, y0, y1] = [Math.min(...p.x), Math.max(...p.x), Math.min(...p.y), Math.max(...p.y)]
  const k = 100 / Math.max(x1 - x0, y1 - y0, 1)
  return { x: Array.from(p.x, (v) => Math.round((v - x0) * k * 10) / 10), y: Array.from(p.y, (v) => Math.round((y1 - v) * k * 10) / 10), length: Math.round(track.length) }
}
