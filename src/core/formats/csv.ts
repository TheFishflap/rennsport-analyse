import type { Channel, Session } from '../types.ts'
import { emptyMeta } from '../types.ts'
import { uniqueNames } from './ld.ts'

/*
 * CSV-Import: MoTeC-i2-Export (Kopfblock, Kanalzeile, Einheitenzeile) und schlichte
 * Tabellen mit Zeitspalte. Zahlen werden direkt aus den Bytes gelesen, weil ein
 * Rundenexport mit 340 Kanälen und 200 Hz rund 45 MB und 7 Mio. Zellen hat.
 */
const QUOTE = 34
const LF = 10
const CR = 13

export function parseCsv(buf: ArrayBuffer, fileName: string): Session {
  const bytes = new Uint8Array(buf)
  const decode = decoderFor(bytes)
  const first = lineAt(bytes, 0)
  const head = decode(bytes.subarray(0, first.end))
  const sep = (head.match(/;/g)?.length ?? 0) > (head.match(/,/g)?.length ?? 0) ? ';' : head.includes('\t') ? '\t' : ','

  // Kopfblock lesen, bis die Zeile mit der Zeitspalte kommt.
  const info = new Map<string, string>()
  let at = 0
  let names: string[] = []
  for (let guard = 0; guard < 60 && at < bytes.length; guard++) {
    const line = lineAt(bytes, at)
    const cells = splitLine(decode(bytes.subarray(at, line.end)), sep)
    at = line.next
    if (cells.length > 1 && /^(time|zeit|t)\b/i.test(cells[0]!)) {
      names = cells
      break
    }
    for (const k of [0, 4]) if (cells[k]) info.set(cells[k]!, (cells[k + 1] ?? '').trim())
  }
  if (names.length === 0) throw new Error('In der CSV fehlt eine Kopfzeile, die mit einer Zeitspalte („Time“) beginnt.')

  // Einheitenzeile ist da, wenn die Zelle unter der Zeit keine Zahl ist.
  let units: string[] = names.map((n) => /\[(.*)\]\s*$/.exec(n)?.[1] ?? '')
  const unitLine = lineAt(bytes, at)
  const unitCells = splitLine(decode(bytes.subarray(at, unitLine.end)), sep)
  if (unitCells[0] && Number.isNaN(Number(unitCells[0].replace(',', '.')))) {
    units = unitCells
    at = unitLine.next
  }

  const cols = readNumbers(bytes, at, names.length, sep.charCodeAt(0), sep === ';' ? 44 : 46)
  const rows = cols[0]!.length
  if (rows < 2) throw new Error('Die CSV enthält keine Messwerte.')
  const { freq, resample } = timeBase(cols[0]!, /ms/i.test(units[0] ?? ''))

  const channels: Channel[] = []
  let empty = 0
  for (let c = 1; c < names.length; c++) {
    const raw = cols[c]!
    let any = false
    let whole = true
    for (let i = 0; i < raw.length; i++) {
      const v = raw[i]!
      if (Number.isNaN(v)) continue
      any = true
      if (whole && v !== Math.round(v)) whole = false
    }
    if (!any) {
      empty++
      continue
    }
    const name = names[c]!.replace(/\s*\[.*\]\s*$/, '').trim() || `Spalte ${c + 1}`
    const unit = (units[c] ?? '').trim()
    const step = whole && unit === ''
    const data = resample(raw, step)
    channels.push({ name, unit, freq, step, data: /latitude|longitude|^lat|^lon/i.test(name) ? data : Float32Array.from(data) })
  }
  const duration = ((channels[0]?.data.length ?? 1) - 1) / freq
  const range = /^lap\s+(\d+)$/i.exec(info.get('Range') ?? '')
  const id = crypto.randomUUID()
  return {
    id,
    name: fileName.replace(/\.(csv|txt)$/i, ''),
    source: 'csv',
    meta: {
      ...emptyMeta(),
      driver: info.get('Driver') ?? '',
      vehicle: info.get('Vehicle') ?? '',
      venue: info.get('Venue') ?? '',
      date: info.get('Log Date') ?? '',
      time: info.get('Log Time') ?? '',
      comment: info.get('Session') || info.get('Comment') || '',
    },
    duration,
    channels: uniqueNames(channels),
    laps: range ? [{ id: `${id}:${range[1]}`, label: `Runde ${range[1]}`, t0: 0, t1: duration }] : [],
    opened: Date.now(),
    notes: empty ? [`${empty} Kanäle ohne Messwerte ausgelassen.`] : [],
  }
}

function decoderFor(bytes: Uint8Array): (b: Uint8Array) => string {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, 65536), { stream: true })
    const d = new TextDecoder('utf-8')
    return (b) => d.decode(b)
  } catch {
    const d = new TextDecoder('windows-1252')
    return (b) => d.decode(b)
  }
}

function lineAt(bytes: Uint8Array, from: number) {
  let e = from
  while (e < bytes.length && bytes[e] !== LF) e++
  return { end: e > from && bytes[e - 1] === CR ? e - 1 : e, next: e + 1 }
}

function splitLine(line: string, sep: string): string[] {
  const out: string[] = []
  let cell = ''
  let quoted = false
  for (const ch of line) {
    if (ch === '"') quoted = !quoted
    else if (ch === sep && !quoted) {
      out.push(cell)
      cell = ''
    } else cell += ch
  }
  out.push(cell)
  return out.map((s) => s.trim())
}

function readNumbers(bytes: Uint8Array, from: number, width: number, sep: number, point: number): Float64Array[] {
  let lines = 0
  for (let i = from; i < bytes.length; i++) if (bytes[i] === LF) lines++
  const cols = Array.from({ length: width }, () => new Float64Array(lines + 1).fill(NaN))
  let row = 0
  let i = from
  while (i < bytes.length) {
    let col = 0
    let filled = false
    while (i < bytes.length && bytes[i] !== LF) {
      // Eine Zelle: [Vorzeichen] Ziffern [Punkt Ziffern] [e Exponent], sonst NaN.
      let sign = 1
      let digits = 0
      let value = 0
      let scale = 1
      let frac = false
      let ok = true
      for (; i < bytes.length; i++) {
        const b = bytes[i]!
        if (b === sep || b === LF) break
        if (b === QUOTE || b === CR || b === 32) continue
        if (b >= 48 && b <= 57) {
          value = value * 10 + (b - 48)
          if (frac) scale *= 10
          digits++
        } else if (b === point) frac = true
        else if (b === 45 && digits === 0) sign = -1
        else if (b === 43 && digits === 0) sign = 1
        else if ((b === 69 || b === 101) && digits > 0) {
          let e = ''
          for (i++; i < bytes.length && bytes[i] !== sep && bytes[i] !== LF; i++) if (bytes[i] !== QUOTE && bytes[i] !== CR) e += String.fromCharCode(bytes[i]!)
          value *= 10 ** Number(e)
          break
        } else ok = false
      }
      if (digits > 0 && ok) {
        if (col < width) cols[col]![row] = (sign * value) / scale
        filled = true
      }
      col++
      if (bytes[i] === sep) i++
    }
    i++
    if (filled) row++
  }
  return cols.map((c) => c.subarray(0, row))
}

/** Feste Abtastrate bestimmen; ungleichmäßige Zeitstempel auf ein festes Raster umrechnen. */
function timeBase(time: Float64Array, millis: boolean) {
  const t = millis ? time.map((v) => v / 1000) : time
  const n = t.length
  const steps = Array.from({ length: Math.min(n - 1, 5000) }, (_, i) => t[i + 1]! - t[i]!).filter((d) => d > 0).sort((a, b) => a - b)
  const dt = steps[Math.floor(steps.length / 2)]
  if (!dt) throw new Error('Die Zeitspalte der CSV läuft nicht vorwärts.')
  const mean = (t[n - 1]! - t[0]!) / (n - 1)
  const uniform = Math.abs(mean - dt) < dt * 0.02
  const freq = Math.round((1 / (uniform ? mean : dt)) * 1000) / 1000
  const resample = (v: Float64Array, hold: boolean): Float64Array => {
    if (uniform) return v.slice()
    const out = new Float64Array(Math.floor((t[n - 1]! - t[0]!) * freq) + 1)
    let k = 0
    for (let i = 0; i < out.length; i++) {
      const at = t[0]! + i / freq
      while (k < n - 2 && t[k + 1]! <= at) k++
      const f = (at - t[k]!) / (t[k + 1]! - t[k]! || 1)
      out[i] = hold ? v[k]! : v[k]! + (v[k + 1]! - v[k]!) * f
    }
    return out
  }
  return { freq, resample }
}
