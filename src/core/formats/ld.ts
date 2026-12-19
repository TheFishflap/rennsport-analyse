import type { Channel, Samples, Session } from '../types.ts'
import { emptyMeta } from '../types.ts'

/*
 * MoTeC .ld: Kopf mit Zeigern, danach eine verkettete Liste von Kanal-Datensätzen.
 * Zwei Varianten kommen vor:
 *  - klassisch (ADL, i2): Kurzname bei +64, Einheit bei +72
 *  - M1: Einheit bei +64; Namen über 32 Zeichen stehen vollständig im Anhang des Datensatzes
 */
const HEAD = 124
const latin1 = new TextDecoder('windows-1252')

export function isLd(buf: ArrayBuffer): boolean {
  return buf.byteLength > 0x200 && new DataView(buf).getUint32(0, true) === 0x40
}

export function parseLd(buf: ArrayBuffer, fileName: string): Session {
  if (!isLd(buf)) throw new Error('Keine MoTeC-.ld-Datei (Kennung fehlt).')
  const view = new DataView(buf)
  const bytes = new Uint8Array(buf)
  const text = (at: number, max: number): string => {
    const end = Math.min(at + max, bytes.length)
    let n = at
    while (n < end && bytes[n] !== 0) n++
    return latin1.decode(bytes.subarray(at, n)).trim()
  }

  const heads: number[] = []
  const seen = new Set<number>()
  for (let p = view.getUint32(8, true); p !== 0 && !seen.has(p); p = view.getUint32(p + 4, true)) {
    if (p + HEAD > buf.byteLength) throw new Error('Die .ld-Datei ist unvollständig (Kanalliste bricht ab).')
    seen.add(p)
    heads.push(p)
  }
  // Mehrheit statt Einzelfall: M1-Einheiten wie „M800 DBW P“ ragen über Byte 72 hinaus.
  const filled = (at: number) => heads.filter((p) => text(p + at, 8) !== '').length
  const classic = filled(72) * 2 > filled(64)

  const channels: Channel[] = []
  const notes: string[] = []
  let duration = 0
  heads.forEach((p, i) => {
    let name = text(p + 32, 32)
    const count = view.getUint32(p + 12, true)
    const freq = view.getUint16(p + 22, true)
    if (!name || count === 0 || freq === 0) return
    if (!classic) {
      if (name.length === 32) name = longName(bytes, name, p + HEAD, heads[i + 1] ?? p + 400, text)
      name = name.replaceAll('.', ' ')
    }
    const kind = view.getUint16(p + 18, true)
    const size = view.getUint16(p + 20, true)
    const at = view.getUint32(p + 8, true)
    const raw = readSamples(view, at, count, kind, size)
    if (!raw) {
      notes.push(`Kanal „${name}“ übersprungen: Datentyp ${kind}/${size} unbekannt oder Daten unvollständig.`)
      return
    }
    applyScaling(raw, view, p + 24)
    const isFloat = kind === 7 || kind === 8
    channels.push({ name, unit: classic ? text(p + 72, 12) : text(p + 64, 20), freq, data: raw, step: !isFloat })
    duration = Math.max(duration, (count - 1) / freq)
  })
  if (channels.length === 0) throw new Error('Die .ld-Datei enthält keine lesbaren Kanäle.')

  const event = view.getUint32(0x24, true)
  return {
    id: crypto.randomUUID(),
    name: fileName.replace(/\.ld$/i, ''),
    source: 'ld',
    meta: {
      ...emptyMeta(),
      date: text(0x5e, 16),
      time: text(0x7e, 16),
      driver: text(0x9e, 64),
      vehicle: text(0xde, 64),
      venue: text(0x15e, 64),
      comment: event ? text(event, 64) : '',
    },
    duration,
    channels: uniqueNames(channels),
    opened: Date.now(),
    laps: [],
    notes,
  }
}

function longName(bytes: Uint8Array, short: string, from: number, to: number, text: (a: number, n: number) => string) {
  const key = [...short].map((c) => c.charCodeAt(0))
  for (let a = from; a + key.length <= Math.min(to, bytes.length); a++) {
    if (key.every((c, k) => bytes[a + k] === c)) return text(a, 200)
  }
  return short
}

function readSamples(view: DataView, at: number, n: number, kind: number, size: number): Samples | null {
  if (at + n * size > view.byteLength) return null
  const read: ((o: number) => number) | null =
    kind === 7 && size === 4 ? (o) => view.getFloat32(o, true)
    : kind === 7 && size === 2 ? (o) => half(view.getUint16(o, true))
    : kind === 8 && size === 8 ? (o) => view.getFloat64(o, true)
    : kind === 6 && size === 4 ? (o) => view.getUint32(o, true)
    : kind === 6 && size === 2 ? (o) => view.getUint16(o, true)
    : [0, 3, 5].includes(kind) && size === 4 ? (o) => view.getInt32(o, true)
    : [0, 3, 5].includes(kind) && size === 2 ? (o) => view.getInt16(o, true)
    : null
  if (!read) return null
  // Float32 verliert bei 32-Bit-Ganzzahlen und GPS-Grad Stellen.
  const out: Samples = size === 2 || (kind === 7 && size === 4) ? new Float32Array(n) : new Float64Array(n)
  for (let i = 0; i < n; i++) out[i] = read(at + i * size)
  return out
}

function applyScaling(data: Samples, view: DataView, at: number) {
  const shift = view.getInt16(at, true)
  const mul = view.getInt16(at + 2, true)
  const scale = view.getInt16(at + 4, true) || 1
  const dec = view.getInt16(at + 6, true)
  if (shift === 0 && mul === 1 && scale === 1 && dec === 0) return
  const factor = 10 ** -dec / scale
  for (let i = 0; i < data.length; i++) data[i] = (data[i]! * factor + shift) * mul
}

function half(h: number): number {
  const sign = h & 0x8000 ? -1 : 1
  const exp = (h >> 10) & 0x1f
  const frac = h & 0x3ff
  if (exp === 0) return sign * 2 ** -14 * (frac / 1024)
  if (exp === 31) return frac ? NaN : sign * Infinity
  return sign * 2 ** (exp - 15) * (1 + frac / 1024)
}

export function uniqueNames(channels: Channel[]): Channel[] {
  const used = new Map<string, number>()
  for (const c of channels) {
    const n = (used.get(c.name) ?? 0) + 1
    used.set(c.name, n)
    if (n > 1) c.name = `${c.name} (${n})`
  }
  return channels
}
