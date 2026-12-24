import { RULES, top, type Finding, type Level, type Report, type RuleId, type Vital, type VitalKey } from './findings.ts'

/*
 * Auswertung als Text für den Link aufs Handy: gerundete Zahlen, gepackt, base64url. Der Link trägt ihn
 * hinter dem #, dieser Teil wird nie an einen Server übertragen. Beim Lesen gilt der Inhalt als fremd:
 * Alles wird auf Typ, Länge und bekannte Kennungen geprüft.
 */
const VERSION = 1
const MAX_BYTES = 200_000
const LEVELS: Level[] = ['bad', 'warn', 'info']
const STATES: Vital['state'][] = ['bad', 'warn', 'info', 'ok', 'none']
const VITALS: VitalKey[] = ['tyreFront', 'tyreRear', 'oilTemp', 'coolant', 'oilPressure', 'fuelPressure', 'lambda', 'battery']
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const GAP = '-'

const round = (v: number, digits = 4) => (Number.isFinite(v) ? Number(v.toPrecision(digits)) : null)

function packLine(l: NonNullable<Finding['line']>) {
  const ok = l.y.filter((v) => v !== null)
  const lo = Math.min(...ok)
  const hi = Math.max(...ok)
  return [l.y.map((v) => (v === null ? GAP : DIGITS[Math.round(((v - lo) / (hi - lo || 1)) * (DIGITS.length - 1))])).join(''), round(lo), round(hi), l.unit, l.limit === undefined ? null : round(l.limit)]
}

export async function encodeReport(r: Report): Promise<string> {
  const best = new Set(top(r.findings))
  const data = [
    VERSION, Math.round(r.created / 1000),
    [r.lap.label, round(r.lap.time, 6), r.lap.session, r.lap.venue, r.lap.vehicle, r.lap.date],
    r.than && [r.than.label, round(r.than.time, 6)],
    // Verlauf nur für die Top 5, sonst wird der Link für einen QR-Code zu lang.
    r.findings.map((f) => [f.rule, LEVELS.indexOf(f.level), round(f.weight, 2), f.v.map((v) => round(v, 6)), f.name ?? 0, round(f.t), f.d, round(f.span[0]), round(f.span[1]), best.has(f) && f.line?.y.some((v) => v !== null) ? packLine(f.line) : 0]),
    r.vitals.map((v) => [VITALS.indexOf(v.key), round(v.mean, 6), round(v.min, 6), round(v.max, 6), v.target ?? null, v.other === undefined ? null : round(v.other, 6), STATES.indexOf(v.state)]),
    r.losses.map((l) => l.map((v) => round(v, 6))),
    r.track ? [r.track.x.map(Math.round), r.track.y.map(Math.round), r.track.length] : 0,
    r.fuel.map((f) => f.map(Math.round)),
  ]
  const packed = await pipe(new TextEncoder().encode(JSON.stringify(data)), new CompressionStream('deflate-raw'), Infinity)
  return btoa(String.fromCharCode(...packed)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export async function decodeReport(text: string): Promise<Report> {
  try {
    if (text.length > MAX_BYTES) throw new Error()
    const bytes = Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
    const data: unknown = JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('deflate-raw'), MAX_BYTES)))
    const [version, created, lap, than, findings, vitals, losses, track, fuel] = list(data, 9)
    if (version !== VERSION) throw new Error()
    const [label, time, session, venue, vehicle, date] = list(lap, 6)
    const other = than === null ? null : list(than, 2)
    const at = num(created) * 1000
    const id = `link:${at}:${str(session)}:${str(label)}`
    return {
      id, created: at,
      lap: { id, label: str(label), time: num(time), session: str(session), venue: str(venue), vehicle: str(vehicle), date: str(date) },
      than: other && { id: '', label: str(other[0]), time: num(other[1]) },
      findings: list(findings, 0, 60).map(finding),
      vitals: list(vitals, 0, 20).map((v) => {
        const [k, mean, min, max, target, other, state] = list(v, 7)
        return { key: pick(VITALS, k), mean: num(mean), min: num(min), max: num(max), target: target === null ? undefined : num(target), other: other === null ? undefined : num(other), state: pick(STATES, state) }
      }),
      losses: list(losses, 0, 3).map((l) => list(l, 5).map(num) as Report['losses'][0]),
      track: track === 0 ? null : outline(track),
      fuel: list(fuel, 0, 16).map((f) => list(f, 4).map(num) as Report['fuel'][0]),
    }
  } catch {
    throw new Error('Dieser Link enthält keine lesbare Auswertung. Vermutlich wurde er beim Verschicken gekürzt.')
  }
}

function finding(x: unknown): Finding {
  const [rule, level, weight, v, name, t, d, a, b, line] = list(x, 10)
  if (typeof rule !== 'string' || !Object.hasOwn(RULES, rule)) throw new Error()
  return {
    rule: rule as RuleId, level: pick(LEVELS, level), weight: num(weight), v: list(v, 0, 8).map((n) => (n === null ? NaN : num(n))), name: name === 0 ? undefined : str(name),
    t: num(t), d: d === null ? null : num(d), span: [num(a), num(b)], line: line === 0 ? null : unpackLine(line),
  }
}
function unpackLine(x: unknown): Finding['line'] {
  const [y, low, high, unit, limit] = list(x, 5)
  const [lo, hi] = [num(low), num(high)]
  return {
    y: [...str(y, 400)].map((c) => {
      const i = DIGITS.indexOf(c)
      if (i < 0 && c !== GAP) throw new Error()
      return i < 0 ? null : lo + ((hi - lo) * i) / (DIGITS.length - 1)
    }),
    unit: str(unit), limit: limit === null ? undefined : num(limit),
  }
}
function outline(x: unknown): Report['track'] {
  const [a, b, length] = list(x, 3)
  const [px, py] = [a, b].map((v) => list(v, 0, 400).map(num)) as [number[], number[]]
  if (px.length !== py.length || px.length < 2) throw new Error()
  return { x: px, y: py, length: num(length) }
}

function list(x: unknown, exact: number, max = exact): unknown[] {
  if (!Array.isArray(x) || (exact ? x.length !== exact : x.length > max)) throw new Error()
  return x
}
function num(x: unknown): number {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Error()
  return x
}
function str(x: unknown, max = 120): string {
  if (typeof x !== 'string' || x.length > max) throw new Error()
  return x
}
function pick<T>(from: T[], i: unknown): T {
  const v = from[num(i)]
  if (v === undefined) throw new Error()
  return v
}

export async function pipe(bytes: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([bytes]).stream().pipeThrough(through).getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) { await reader.cancel(); throw new Error('zu groß') }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
