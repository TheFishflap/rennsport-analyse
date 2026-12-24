import type { Entry } from '../core/setup.ts'
import type { Session } from '../core/types.ts'
import { fromBase64, mergeSettings, packJson, packSession, readEntry, readSettingsFrom, toBase64, unpackJson, unpackSession, type Stamped } from '../core/archive.ts'
import { loadArchive, loadLocal, putLocal, readSettings, syncState, writeSettings } from './storage.ts'

/*
 * Abgleich mit dem Online-Archiv. Jedes Gerät arbeitet mit seiner eigenen Kopie weiter, auch ohne Netz.
 * Vom Server kommt zuerst nur das Verzeichnis; Messwerte lädt erst das Öffnen (`fetchSession`).
 * Das Archiv ist offen: Löscht dort jemand eine Messung, bleibt die Kopie auf diesem Gerät. Änderungen werden
 * übernommen, wenn sie lesbar sind, denn sie können auch vom eigenen zweiten Gerät stammen.
 */
interface Row { id: string; rev: number; upload: string; parts: number; head: string; deleted: number }
const SETTINGS = 'einstellungen'
const PART = 1_000_000
const OFF = 'archiv-aus'

/** Beim Entwickeln gibt es keinen Server dahinter. */
export const isOn = () => !import.meta.env.DEV && !localStorage.getItem(OFF)
export const turn = (on: boolean) => (on ? localStorage.removeItem(OFF) : localStorage.setItem(OFF, '1'))

let rows = new Map<string, Row>()
class Refused extends Error { status: number; constructor(status: number, text: string) { super(text); this.status = status } }
async function call(path: string, init: RequestInit = {}): Promise<Response> {
  let r: Response
  try { r = await fetch(`/api/archiv${path}`, init) } catch { throw new Error('Keine Verbindung zum Online-Archiv.') }
  if (r.ok) return r
  const text = await r.json().then((x: { error?: string }) => x.error, () => undefined)
  throw new Refused(r.status, text ?? `Das Online-Archiv antwortet nicht richtig (${r.status}).`)
}

async function list(): Promise<Row[]> {
  const { items } = await (await call('')).json() as { items: Row[] }
  rows = new Map(items.map((r) => [r.id, r]))
  return items
}
async function download(r: Row): Promise<Uint8Array<ArrayBuffer>> {
  const out: Uint8Array[] = []
  for (let n = 0; n < r.parts; n += 4) {
    out.push(...await Promise.all(Array.from({ length: Math.min(4, r.parts - n) }, async (_, i) =>
      new Uint8Array(await (await call(`/${r.id}/${r.upload}/${n + i}`)).arrayBuffer()))))
  }
  const all = new Uint8Array(out.reduce((a, p) => a + p.length, 0))
  let at = 0
  for (const p of out) { all.set(p, at); at += p.length }
  return all
}
async function upload(id: string, data: Uint8Array<ArrayBuffer>, head: unknown, base: number): Promise<number> {
  const name = crypto.randomUUID()
  const parts = Math.max(1, Math.ceil(data.length / PART))
  for (let n = 0; n < parts; n += 4) {
    await Promise.all(Array.from({ length: Math.min(4, parts - n) }, async (_, i) =>
      call(`/${id}/${name}/${n + i}`, { method: 'PUT', body: data.slice((n + i) * PART, (n + i + 1) * PART) })))
  }
  const r = await call(`/${id}`, { method: 'POST', body: JSON.stringify({ upload: name, parts, head: toBase64(await packJson(head)), base }) })
  return (await r.json() as { rev: number }).rev
}

/** Online gelöscht, hier vielleicht noch vorhanden. */
export const isGone = (id: string) => isOn() && !!rows.get(id)?.deleted

/** Messung von diesem Gerät, sonst aus dem Online-Archiv; dann bleibt eine Kopie hier. */
export async function fetchSession(id: string): Promise<Session | undefined> {
  const local = await loadLocal(id)
  if (!isOn()) return local
  const st = syncState.get(id)
  if (local && (st?.dirty || !rows.has(id) || rows.get(id)!.deleted || rows.get(id)!.rev === st?.rev)) return local
  try {
    const r = rows.get(id) ?? (await list()).find((x) => x.id === id)
    if (!r || r.deleted) return local
    const s = await unpackSession(await download(r), id)
    // Ist hier kein Platz, wird die Messung trotzdem gezeigt.
    try { await putLocal(s); syncState.set(id, { rev: r.rev }) } catch { /* bleibt nur online */ }
    return s
  } catch (e) {
    if (local) return local
    throw e
  }
}

async function syncSettings(row: Row | undefined): Promise<boolean> {
  for (let tries = 0; ; tries++) {
    const there = row && !row.deleted ? await download(row).then(unpackJson).then((x) => readSettingsFrom(x, Date.now()), (e) => { if (e instanceof Refused) throw e; return {} }) : {}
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
  const local = await loadArchive()
  const have = new Set(local.map((e) => e.id))
  const missing = [...rows.values()].filter((r) => r.id !== SETTINGS && !r.deleted && !have.has(r.id) && !syncState.get(r.id)?.gone)
  // Was nicht lesbar ist, bleibt draußen; ein kaputter Eintrag darf das Archiv nicht aufhalten.
  const heads = (await Promise.all(missing.map(async (r) => { try { return readEntry(await unpackJson(fromBase64(r.head)), r.id) } catch { return null } }))).filter((e) => e !== null)
  return { archive: [...local, ...heads], remote: new Set(heads.map((e) => e.id)), settings }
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
      if (r.deleted) { if (st?.gone) syncState.set(r.id, null); continue }
      if (st?.gone) { await call(`/${r.id}`, { method: 'DELETE' }); rows.delete(r.id); syncState.set(r.id, null) }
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
