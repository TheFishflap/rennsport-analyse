import { pipe } from './report.ts'
import type { Entry } from './setup.ts'
import type { Channel, Lap, Session } from './types.ts'

/*
 * Inhalte des offenen Online-Archivs: packen, lesen, zusammenführen. Dort darf jeder schreiben, deshalb gilt
 * alles Gelesene als fremd und wird auf Form und Größe geprüft, bevor die App es benutzt.
 */
type Bytes = Uint8Array<ArrayBuffer>
type Obj = Record<string, unknown>
const text = new TextEncoder()
const MAX_JSON = 20e6
const MAX_SESSION = 600e6

export const toBase64 = (b: Uint8Array) => {
  let s = ''
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192))
  return btoa(s)
}
export const fromBase64 = (s: string): Bytes => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
export const packJson = (x: unknown) => pipe(text.encode(JSON.stringify(x)), new CompressionStream('gzip'), Infinity)
export const unpackJson = async (b: Bytes): Promise<unknown> => JSON.parse(new TextDecoder().decode(await pipe(b, new DecompressionStream('gzip'), MAX_JSON)))

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)
const isStr = (x: unknown): x is string => typeof x === 'string' && x.length <= 2000
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const every = (x: unknown, ok: (v: unknown) => boolean, max = 10_000) => Array.isArray(x) && x.length <= max && x.every(ok)
const META = ['driver', 'vehicle', 'venue', 'date', 'time', 'comment']
const isLap = (x: unknown): x is Lap => isObj(x) && isStr(x.id) && isStr(x.label) && isNum(x.t0) && isNum(x.t1) && x.t1 > x.t0
const isBase = (x: unknown, id: string): x is Obj => isObj(x) && x.id === id && isStr(x.name) && (x.source === 'ld' || x.source === 'csv') &&
  isObj(x.meta) && META.every((k) => isStr((x.meta as Obj)[k])) && isNum(x.duration) && x.duration > 0 && isNum(x.opened) && every(x.laps, isLap) && (x.laps as unknown[]).length > 0

export function readEntry(x: unknown, id: string): Entry | null {
  const ok = isBase(x, id) && isNum(x.channels) && isNum(x.size) && typeof x.driven === 'boolean' &&
    every(x.log, (l) => isObj(l) && isStr(l.key) && isStr(l.label) && isStr(l.unit) && isNum(l.digits) && l.digits >= 0 && l.digits <= 6 && isNum(l.value) && typeof l.set === 'boolean', 200)
  return ok ? x as unknown as Entry : null
}

/** Kopf als JSON, dahinter die Messwerte. Gleichrangige Bytes stehen zusammen, das packt sich deutlich kleiner. */
export async function packSession(s: Session): Promise<Bytes> {
  const channels = s.channels.filter((c) => !c.derived)
  const head = text.encode(JSON.stringify({ ...s, channels: channels.map(({ data, ...c }) => ({ ...c, wide: data.BYTES_PER_ELEMENT, count: data.length })) }))
  const raw = new Uint8Array(4 + head.length + channels.reduce((a, c) => a + c.data.byteLength, 0))
  new DataView(raw.buffer).setUint32(0, head.length)
  raw.set(head, 4)
  let at = 4 + head.length
  for (const { data } of channels) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    const w = data.BYTES_PER_ELEMENT
    for (let p = 0; p < w; p++) for (let i = p; i < bytes.length; i += w) raw[at++] = bytes[i]!
  }
  return pipe(raw, new CompressionStream('gzip'), Infinity)
}
export async function unpackSession(packed: Bytes, id: string): Promise<Session> {
  try {
    const raw = await pipe(packed, new DecompressionStream('gzip'), MAX_SESSION)
    const size = new DataView(raw.buffer, raw.byteOffset).getUint32(0)
    const head: unknown = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + size)))
    if (!isBase(head, id) || !every(head.notes, isStr) ||
      !every(head.channels, (c) => isObj(c) && isStr(c.name) && isStr(c.unit) && isNum(c.freq) && c.freq > 0 && typeof c.step === 'boolean' && (c.wide === 4 || c.wide === 8) && Number.isInteger(c.count) && (c.count as number) > 0)) throw new Error()
    const list = head.channels as (Omit<Channel, 'data'> & { wide: number; count: number })[]
    let at = 4 + size
    if (at + list.reduce((a, c) => a + c.wide * c.count, 0) !== raw.length) throw new Error()
    const channels = list.map(({ name, unit, freq, step, wide, count }): Channel => {
      const bytes = new Uint8Array(wide * count)
      for (let p = 0; p < wide; p++) for (let i = p; i < bytes.length; i += wide) bytes[i] = raw[at++]!
      return { name, unit, freq, step, data: wide === 8 ? new Float64Array(bytes.buffer) : new Float32Array(bytes.buffer) }
    })
    return { ...head, channels } as unknown as Session
  } catch { throw new Error('Diese Messung ist im Online-Archiv beschädigt.') }
}

/** Einstellungen eines Geräts mit Änderungszeit; 0 heißt: stammt aus der Zeit vor dem Online-Archiv. */
export type Stamped = Record<string, { v: unknown; t: number }>
const numbers = (keys: string[], empty = false) => (v: unknown) => isObj(v) && Object.entries(v).every(([k, x]) => keys.includes(k) && (isNum(x) || (empty && x === null)))
const FORM: Record<string, (v: unknown) => boolean> = {
  formeln: (v) => every(v, (f) => isObj(f) && isStr(f.name) && isStr(f.unit) && isStr(f.expr), 200),
  grenzwerte: (v) => numbers(['tyreFront', 'tyreRear', 'tyreTolerance', 'oilTemp', 'coolant', 'lambda'], true)(v) && !['tyreTolerance', 'oilTemp', 'coolant', 'lambda'].some((k) => (v as Obj)[k] === null),
  trimtabellen: (v) => every(v, (t) => isObj(t) && isStr(t.file) && typeof t.text === 'string' && t.text.length < 200_000, 20),
  auswertungen: (v) => every(v, (r) => typeof r === 'string' && r.length < 20_000, 1000),
  fahrer: (v) => numbers(['mass', 'x', 'h', 'y'])(v) && Object.keys(v as Obj).length === 4 && (v as Obj).mass as number > 0,
}
/** So weit dürfen die Uhren zweier Geräte auseinanderliegen. */
const SKEW = 300_000
/** Lässt nur durch, was die App versteht. Zeiten aus der Zukunft gelten als uralt, sonst überstimmten sie jede spätere Eingabe. */
export function readSettingsFrom(x: unknown, now: number): Stamped {
  if (!isObj(x)) return {}
  const setup = (v: unknown) => isObj(v) && Object.values(v).every((y) => isNum(y) || isStr(y))
  return Object.fromEntries(Object.entries(x).slice(0, 5000).flatMap(([k, e]) => {
    if (!isObj(e) || !isNum(e.t) || e.t < 0 || k.length > 500) return []
    return (k.startsWith('setups/') ? setup : FORM[k] ?? (() => false))(e.v) ? [[k, { v: e.v, t: e.t > now + SKEW ? 1 : e.t }]] : []
  }))
}

const nameIn = (x: unknown) => { const o = x as { name?: string; file?: string }; return typeof x === 'object' && x ? o.name ?? o.file ?? JSON.stringify(x) : JSON.stringify(x) }
/** Je Eintrag gewinnt die jüngere Änderung. Listen von vor dem Online-Archiv werden vereinigt, damit nichts verschwindet. */
export function mergeSettings(here: Stamped, there: Stamped, now: number): Stamped {
  const out: Stamped = { ...there }
  for (const [k, a] of Object.entries(here)) {
    const b = there[k]
    if (!b || a.t > b.t) out[k] = a
    if (b && a.t === 0 && Array.isArray(a.v) && Array.isArray(b.v)) {
      const known = new Set(b.v.map(nameIn))
      const extra = a.v.filter((x) => !known.has(nameIn(x)))
      if (extra.length) out[k] = { v: [...b.v, ...extra], t: now }
    }
  }
  return out
}
