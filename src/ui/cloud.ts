import type { Entry } from '../core/setup.ts'
import type { Session } from '../core/types.ts'
import { fromBase64, isSecret, mergeSettings, openVault, packJson, packSession, seal, toBase64, unpackJson, unpackSession, unseal, type Stamped, type Vault } from '../core/vault.ts'
import { dropLocal, loadArchive, loadLocal, putLocal, readSettings, syncState, writeSettings } from './storage.ts'

/*
 * Abgleich mit dem Online-Archiv. Jedes Gerät arbeitet mit seiner eigenen Kopie weiter, auch ohne Netz.
 * Vom Server kommt zuerst nur das Verzeichnis; Messwerte lädt erst das Öffnen (`fetchSession`).
 */
interface Row { id: string; rev: number; upload: string; parts: number; head: string; deleted: number }
export const ARCHIVE_KEY = '#archiv='
const SECRET = 'archiv-schluessel'
const SETTINGS = 'einstellungen'
const PART = 1_000_000

export const secret = () => localStorage.getItem(SECRET)
/** Nimmt den ganzen Link oder nur das Geheimnis. */
export function join(link: string) {
  const s = link.trim().split(ARCHIVE_KEY).at(-1)!
  if (!isSecret(s)) throw new Error('Der Archiv-Link ist unvollständig. Kopiere ihn noch einmal ganz.')
  if (s !== secret()) syncState.clear()
  localStorage.setItem(SECRET, s)
}
export function leave() {
  localStorage.removeItem(SECRET)
  syncState.clear()
}

let opened: { of: string; vault: Promise<Vault> } | null = null
let rows = new Map<string, Row>()
function vault(): Promise<Vault> {
  const s = secret()
  if (!s) throw new Error('Dieses Gerät ist nicht mit dem Online-Archiv verbunden.')
  if (opened?.of !== s) { opened = { of: s, vault: openVault(s) }; rows = new Map() }
  return opened.vault
}
class Refused extends Error { status: number; constructor(status: number, text: string) { super(text); this.status = status } }
async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const { token } = await vault()
  let r: Response
  try { r = await fetch(`/api/archiv${path}`, { ...init, headers: { authorization: `Bearer ${token}` } }) } catch { throw new Error('Keine Verbindung zum Online-Archiv.') }
  if (r.ok) return r
  const text = await r.json().then((x: { error?: string }) => x.error, () => undefined)
  throw new Refused(r.status, text ?? `Das Online-Archiv antwortet nicht richtig (${r.status}).`)
}
const label = (id: string, upload: string, n: number | string, parts: number) => `${id}/${upload}/${n}/${parts}`

async function list(): Promise<Row[]> {
  const { items } = await (await call('')).json() as { items: Row[] }
  rows = new Map(items.map((r) => [r.id, r]))
  return items
}
async function download(r: Row): Promise<Uint8Array<ArrayBuffer>> {
  const v = await vault()
  const out: Uint8Array[] = []
  for (let n = 0; n < r.parts; n += 4) {
    out.push(...await Promise.all(Array.from({ length: Math.min(4, r.parts - n) }, async (_, i) =>
      unseal(v, label(r.id, r.upload, n + i, r.parts), new Uint8Array(await (await call(`/${r.id}/${r.upload}/${n + i}`)).arrayBuffer())))))
  }
  const all = new Uint8Array(out.reduce((a, p) => a + p.length, 0))
  let at = 0
  for (const p of out) { all.set(p, at); at += p.length }
  return all
}
async function upload(id: string, data: Uint8Array<ArrayBuffer>, head: unknown, base: number): Promise<number> {
  const v = await vault()
  const name = crypto.randomUUID()
  const parts = Math.max(1, Math.ceil(data.length / PART))
  for (let n = 0; n < parts; n += 4) {
    await Promise.all(Array.from({ length: Math.min(4, parts - n) }, async (_, i) =>
      call(`/${id}/${name}/${n + i}`, { method: 'PUT', body: await seal(v, label(id, name, n + i, parts), data.slice((n + i) * PART, (n + i + 1) * PART)) })))
  }
  const sealed = toBase64(await seal(v, label(id, name, 'kopf', parts), await packJson(head)))
  const r = await call(`/${id}`, { method: 'POST', body: JSON.stringify({ upload: name, parts, head: sealed, base }) })
  return (await r.json() as { rev: number }).rev
}

/** Messung von diesem Gerät, sonst aus dem Online-Archiv; dann bleibt eine Kopie hier. */
export async function fetchSession(id: string): Promise<Session | undefined> {
  const local = await loadLocal(id)
  if (local || !secret()) return local
  await vault()
  const r = rows.get(id) ?? (await list()).find((x) => x.id === id)
  if (!r || r.deleted) return undefined
  const s = await unpackSession(await download(r))
  // Ist hier kein Platz, wird die Messung trotzdem gezeigt.
  try { await putLocal(s); syncState.set(id, { rev: r.rev }) } catch { /* bleibt nur online */ }
  return s
}

async function syncSettings(row: Row | undefined): Promise<boolean> {
  for (let tries = 0; ; tries++) {
    const there = row ? await unpackJson<Stamped>(await download(row)) : {}
    // Ab hier ohne Warten bis zum Zurückschreiben, damit keine Eingabe dazwischen verloren geht.
    const here = readSettings()
    const merged = mergeSettings(here, there, Date.now())
    const same = (a: Stamped, b: Stamped) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, x]) => b[k] && b[k].t === x.t && JSON.stringify(b[k].v) === JSON.stringify(x.v))
    const changed = !same(merged, here)
    if (changed) writeSettings(merged)
    if (same(merged, there)) return changed
    try {
      await upload(SETTINGS, await packJson(merged), null, row?.rev ?? 0)
      return changed
    } catch (e) {
      if (!(e instanceof Refused && e.status === 409) || tries > 3) throw e
      row = (await list()).find((r) => r.id === SETTINGS)
    }
  }
}

export interface Synced { /** Alles, was es hier oder online gibt. */ archive: Entry[]; /** Nur online, noch nicht auf diesem Gerät. */ remote: Set<string>; settings: boolean }

async function overview(settings: boolean): Promise<Synced> {
  const v = await vault()
  const local = await loadArchive()
  const have = new Set(local.map((e) => e.id))
  const missing = [...rows.values()].filter((r) => r.id !== SETTINGS && !r.deleted && !have.has(r.id) && !syncState.get(r.id)?.gone)
  const heads = await Promise.all(missing.map(async (r) => unpackJson<Entry>(await unseal(v, label(r.id, r.upload, 'kopf', r.parts), fromBase64(r.head)))))
  return { archive: [...local, ...heads], remote: new Set(missing.map((r) => r.id)), settings }
}

/** Gleicht alles ab. `show` bekommt das Verzeichnis schon vor den Uploads, `step` den Fortschritt. */
export function sync(show: (s: Synced) => void, step: (text: string) => void): Promise<void> {
  return navigator.locks.request('archiv-abgleich', async () => {
    const all = await list()
    const settings = await syncSettings(all.find((r) => r.id === SETTINGS))
    const local = new Set((await loadArchive()).map((e) => e.id))
    for (const r of all) {
      if (r.id === SETTINGS) continue
      const st = syncState.get(r.id)
      if (r.deleted) { if (local.has(r.id)) { await dropLocal(r.id); local.delete(r.id) } syncState.set(r.id, null) }
      else if (st?.gone) { await call(`/${r.id}`, { method: 'DELETE' }); rows.delete(r.id); syncState.set(r.id, null) }
      else if (local.has(r.id) && !st?.dirty && st?.rev !== r.rev) { await dropLocal(r.id); local.delete(r.id) } // woanders geändert, beim Öffnen neu laden
    }
    show(await overview(settings))
    const waiting = (await loadArchive()).filter((e) => local.has(e.id) && (!rows.has(e.id) || syncState.get(e.id)?.dirty))
    for (const [i, e] of waiting.entries()) {
      step(`${e.name} wird ins Online-Archiv geladen${waiting.length > 1 ? ` (${i + 1} von ${waiting.length})` : ''}`)
      const s = await loadLocal(e.id)
      const dirty = syncState.get(e.id)?.dirty
      if (!s) continue
      const rev = await upload(e.id, await packSession(s), e, rows.get(e.id)?.rev ?? 0)
      // Während des Hochladens geändert oder gelöscht: beim nächsten Abgleich noch einmal.
      const now = syncState.get(e.id)
      syncState.set(e.id, now?.gone ? now : { rev, ...(now?.dirty !== dirty ? { dirty: now?.dirty } : {}) })
    }
    if (waiting.length) { await list(); show(await overview(false)) }
  })
}
