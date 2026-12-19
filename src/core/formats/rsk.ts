/*
 * Aufzeichnung der Bewegungssensoren (firmware/): Blöcke zu 512 Byte, little endian, jeder mit Prüfsumme.
 *   0 u32 „RSK1“ · 4 u32 Nummer · 8 i64 Zeit des ersten Werts (µs, eigene Uhr) · 16 u8 Rolle · 17 u8 Art
 *   18 u8 Anzahl · 19 u8 Version · 20 u32 Aufnahme · 24 u32 Spanne (µs) · 28 40×6 i16 Messwerte · 508 u32 CRC-32
 * Art 1 enthält statt Messwerten ab 28 einen i64: Uhr des Motorradsensors minus eigene Uhr (µs).
 */
const MAGIC = 0x314b5352
const SIZE = 512
const MAX = 40
const G_SCALE = 16 / 32768
const RATE_SCALE = ((2000 / 32768) * Math.PI) / 180
export const ROLES = ['Motorrad', 'Rücken', 'Becken'] as const
export type Role = 0 | 1 | 2

export interface BodyLog {
  role: Role
  session: number
  /** Sekunden in der Uhr des Motorradsensors. */
  t: Float64Array
  /** Beschleunigung in g und Drehrate in rad/s, je Messwert x, y, z. */
  acc: Float32Array
  gyro: Float32Array
  /** Beschädigte oder fehlende Blöcke. */
  lost: number
  /** Es gab nach der Fahrt einen zweiten Uhrenabgleich. */
  closed: boolean
}

let table: Uint32Array | undefined
export function crc32(b: Uint8Array): number {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n })
  let c = 0xffffffff
  for (const x of b) c = table[(c ^ x) & 255]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
export const isRsk = (b: ArrayBuffer) => b.byteLength >= 4 && new DataView(b).getUint32(0, true) === MAGIC

export function parseRsk(buf: ArrayBuffer, name = 'Datei'): BodyLog {
  const v = new DataView(buf)
  const sync: [number, number][] = []
  const blocks: { at: number; t: number; span: number; count: number }[] = []
  let [role, session, lost, next] = [-1, 0, 0, 0]
  for (let at = 0; at + SIZE <= buf.byteLength; at += SIZE) {
    if (v.getUint32(at, true) !== MAGIC || v.getUint32(at + 508, true) !== crc32(new Uint8Array(buf, at, 508))) { lost++; next++; continue }
    const seq = v.getUint32(at + 4, true)
    if (seq > next) lost += seq - next
    next = seq + 1
    role = v.getUint8(at + 16)
    session = v.getUint32(at + 20, true)
    const t = Number(v.getBigInt64(at + 8, true)) / 1e6
    if (v.getUint8(at + 17) === 1) sync.push([t, Number(v.getBigInt64(at + 28, true)) / 1e6])
    else blocks.push({ at, t, span: v.getUint32(at + 24, true) / 1e6, count: Math.min(MAX, v.getUint8(at + 18)) })
  }
  if (role < 0 || role > 2 || !blocks.length) throw new Error(`${name} enthält keine lesbaren Sensordaten.`)
  if (!sync.length) throw new Error(`${name} enthält keinen Uhrenabgleich und lässt sich dem Log nicht zuordnen.`)
  const [a, b] = [sync[0]!, sync[sync.length - 1]!]
  const drift = b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0
  if (Math.abs(drift) > 2e-4) throw new Error(`${name}: Die Uhren vor und nach der Fahrt passen nicht zusammen.`)
  const n = blocks.reduce((s, x) => s + x.count, 0)
  const out: BodyLog = { role: role as Role, session, t: new Float64Array(n), acc: new Float32Array(3 * n), gyro: new Float32Array(3 * n), lost, closed: sync.length > 1 }
  let i = 0
  for (const x of blocks) for (let k = 0; k < x.count; k++, i++) {
    const t = x.t + (x.count > 1 ? (x.span * k) / (x.count - 1) : 0)
    out.t[i] = t + a[1] + drift * (t - a[0])
    for (let j = 0; j < 3; j++) {
      out.acc[3 * i + j] = v.getInt16(x.at + 28 + 12 * k + 2 * j, true) * G_SCALE
      out.gyro[3 * i + j] = v.getInt16(x.at + 34 + 12 * k + 2 * j, true) * RATE_SCALE
    }
  }
  return out
}

/** Gegenstück für Tests und Demo; `t` in der eigenen Uhr, `offsets` als Paare Zeit, Uhrendifferenz. */
export function writeRsk(role: Role, session: number, t: ArrayLike<number>, acc: ArrayLike<number>, gyro: ArrayLike<number>, offsets: [number, number][]): ArrayBuffer {
  const data = Math.ceil(t.length / MAX)
  const buf = new ArrayBuffer(SIZE * (data + offsets.length))
  const v = new DataView(buf)
  let seq = 0
  const block = (kind: number, count: number, time: number, span: number, fill: (at: number) => void) => {
    const at = SIZE * seq
    v.setUint32(at, MAGIC, true); v.setUint32(at + 4, seq++, true); v.setBigInt64(at + 8, BigInt(Math.round(time * 1e6)), true)
    v.setUint8(at + 16, role); v.setUint8(at + 17, kind); v.setUint8(at + 18, count); v.setUint8(at + 19, 1)
    v.setUint32(at + 20, session, true); v.setUint32(at + 24, Math.round(span * 1e6), true)
    fill(at + 28)
    v.setUint32(at + 508, crc32(new Uint8Array(buf, at, 508)), true)
  }
  const sync = ([time, off]: [number, number]) => block(1, 0, time, 0, (at) => v.setBigInt64(at, BigInt(Math.round(off * 1e6)), true))
  const raw = (x: number) => Math.max(-32768, Math.min(32767, Math.round(x)))
  if (offsets[0]) sync(offsets[0])
  for (let b = 0; b < data; b++) {
    const [from, to] = [b * MAX, Math.min(t.length, (b + 1) * MAX)]
    block(0, to - from, t[from]!, t[to - 1]! - t[from]!, (at) => {
      for (let i = from; i < to; i++) for (let j = 0; j < 3; j++) {
        v.setInt16(at + 12 * (i - from) + 2 * j, raw(acc[3 * i + j]! / G_SCALE), true)
        v.setInt16(at + 12 * (i - from) + 6 + 2 * j, raw(gyro[3 * i + j]! / RATE_SCALE), true)
      }
    })
  }
  offsets.slice(1).forEach(sync)
  return buf
}
