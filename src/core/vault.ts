import { pipe } from './report.ts'
import type { Channel, Session } from './types.ts'

/*
 * Online-Archiv: Alles wird vor dem Hochladen gepackt und verschlüsselt. Das Geheimnis steht nur im Archiv-Link
 * hinter dem #. Daraus entstehen zwei Werte: der Ausweis für den Server und der Schlüssel, den er nie sieht.
 */
export interface Vault { token: string; key: CryptoKey }
type Bytes = Uint8Array<ArrayBuffer>

const text = new TextEncoder()
export const toBase64 = (b: Uint8Array) => {
  let s = ''
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192))
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
export const fromBase64 = (s: string): Bytes => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))

export const newSecret = () => toBase64(crypto.getRandomValues(new Uint8Array(32)))
export const isSecret = (s: string) => /^[\w-]{43}$/.test(s)

export async function openVault(secret: string): Promise<Vault> {
  if (!isSecret(secret)) throw new Error('Der Archiv-Link ist unvollständig. Kopiere ihn noch einmal ganz.')
  const base = await crypto.subtle.importKey('raw', fromBase64(secret), 'HKDF', false, ['deriveBits', 'deriveKey'])
  const how = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: text.encode(info) })
  return {
    token: toBase64(new Uint8Array(await crypto.subtle.deriveBits(how('rennsport ausweis'), base, 256))),
    key: await crypto.subtle.deriveKey(how('rennsport inhalt'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
  }
}
/** Diesen Wert kennt der Server; der Ausweis lässt sich daraus nicht zurückrechnen. */
export const fingerprint = async (token: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(token)))].map((b) => b.toString(16).padStart(2, '0')).join('')

/** `label` bindet den Block an seinen Platz: Vertauschte oder fehlende Blöcke fallen beim Öffnen auf. */
export async function seal(v: Vault, label: string, data: Bytes): Promise<Bytes> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(label) }, v.key, data))
  const out = new Uint8Array(12 + body.length)
  out.set(iv)
  out.set(body, 12)
  return out
}
export async function unseal(v: Vault, label: string, data: Bytes): Promise<Bytes> {
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12), additionalData: text.encode(label) }, v.key, data.subarray(12)))
  } catch { throw new Error('Daten aus dem Online-Archiv sind beschädigt.') }
}

export const packJson = (x: unknown) => pipe(text.encode(JSON.stringify(x)), new CompressionStream('gzip'), Infinity)
export const unpackJson = async <T,>(b: Bytes): Promise<T> => JSON.parse(new TextDecoder().decode(await pipe(b, new DecompressionStream('gzip'), Infinity))) as T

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
export async function unpackSession(packed: Bytes): Promise<Session> {
  const raw = await pipe(packed, new DecompressionStream('gzip'), Infinity)
  const size = new DataView(raw.buffer, raw.byteOffset).getUint32(0)
  const head = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + size))) as Omit<Session, 'channels'> & { channels: (Omit<Channel, 'data'> & { wide: number; count: number })[] }
  let at = 4 + size
  const channels = head.channels.map(({ wide, count, ...c }): Channel => {
    const bytes = new Uint8Array(wide * count)
    for (let p = 0; p < wide; p++) for (let i = p; i < bytes.length; i += wide) bytes[i] = raw[at++]!
    return { ...c, data: wide === 8 ? new Float64Array(bytes.buffer) : new Float32Array(bytes.buffer) }
  })
  return { ...head, channels }
}

/** Einstellungen eines Geräts mit Änderungszeit; 0 heißt: stammt aus der Zeit vor dem Online-Archiv. */
export type Stamped = Record<string, { v: unknown; t: number }>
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
