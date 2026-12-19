import type { Session } from '../core/types.ts'
import type { Formula } from '../core/formula.ts'
import type { ImportReply } from '../core/import.worker.ts'
import { defaultLimits, type Limits, type Report } from '../core/findings.ts'
import { decodeReport, encodeReport } from '../core/report.ts'
import { entryOf, type Entry, type SetupValues } from '../core/setup.ts'
import type { Rider } from '../core/geometry.ts'
import { parseTrimTable, type TrimTable } from '../core/formats/trim.ts'

export function importFile(file: File): Promise<Session> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../core/import.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<ImportReply>) => {
      w.terminate()
      if (e.data.ok) resolve(e.data.session)
      else reject(new Error(e.data.error))
    }
    w.onerror = (e) => {
      w.terminate()
      reject(new Error(e.message || 'Der Import ist abgebrochen.'))
    }
    w.postMessage(file)
  })
}

// Messungen bleiben in der IndexedDB dieses Browsers; es gibt keinen Upload. `sessions` hält die Messwerte,
// `index` nur das Verzeichnis, damit ein großes Archiv beim Start nicht in den Arbeitsspeicher muss.
function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('rennsport-analyse', 2)
    r.onupgradeneeded = (e) => {
      if (e.oldVersion < 1) r.result.createObjectStore('sessions', { keyPath: 'id' })
      const index = r.result.createObjectStore('index', { keyPath: 'id' })
      const all = r.transaction!.objectStore('sessions').openCursor()
      all.onsuccess = () => {
        if (!all.result) return
        index.put(entryOf(all.result.value as Session))
        all.result.continue()
      }
    }
    r.onsuccess = () => {
      r.result.onversionchange = () => r.result.close()
      resolve(r.result)
    }
    r.onerror = () => reject(r.error)
    r.onblocked = () => reject(new Error('Die App ist in einem zweiten Tab noch in alter Version offen. Schließe ihn und lade neu.'))
  })
}

async function run<T>(mode: IDBTransactionMode, f: (t: IDBTransaction) => IDBRequest<T>): Promise<T> {
  const d = await db()
  return new Promise<T>((resolve, reject) => {
    const tx = d.transaction(['sessions', 'index'], mode)
    const r = f(tx)
    tx.oncomplete = () => { d.close(); resolve(r.result) }
    tx.onerror = tx.onabort = () => { d.close(); reject(tx.error ?? new Error('Speichern abgebrochen.')) }
  })
}

export const loadArchive = () => run<Entry[]>('readonly', (t) => t.objectStore('index').getAll())
export const loadSession = (id: string) => run<Session | undefined>('readonly', (t) => t.objectStore('sessions').get(id))
export const removeSession = (id: string) => run('readwrite', (t) => { t.objectStore('index').delete(id); return t.objectStore('sessions').delete(id) })
/** Speichert Messung und Verzeichniseintrag zusammen und bittet den Browser, nichts von selbst zu löschen. */
export async function saveSession(x: Session): Promise<Entry> {
  void navigator.storage?.persist?.().catch(() => false)
  const entry = entryOf(x)
  await run('readwrite', (t) => { t.objectStore('index').put(entry); return t.objectStore('sessions').put({ ...x, channels: x.channels.filter((c) => !c.derived) }) })
  return entry
}
export async function storageState(): Promise<{ kept: boolean; free: number | null }> {
  const [kept, e] = await Promise.all([navigator.storage?.persisted?.() ?? false, navigator.storage?.estimate?.()])
  return { kept, free: e?.quota ? e.quota - (e.usage ?? 0) : null }
}

const read = <T,>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback
  } catch {
    return fallback
  }
}
const write = (key: string, v: unknown) => localStorage.setItem(key, JSON.stringify(v))

export function download(name: string, ...parts: string[]) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(parts, { type: 'text/csv;charset=utf-8' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}

export const loadTables = (): TrimTable[] => read<{ file: string; text: string }[]>('trimtabellen', []).flatMap((t) => {
  try { return [parseTrimTable(t.text, t.file)] } catch { return [] }
})
export const saveTables = (t: TrimTable[]) => write('trimtabellen', t.map(({ file, text }) => ({ file, text })))
export const loadLimits = (): Limits => ({ ...defaultLimits, ...read<Partial<Limits>>('grenzwerte', {}) })
export const saveLimits = (l: Limits) => write('grenzwerte', l)

/** Gespeicherte Auswertungen liegen in derselben kompakten Form vor wie im Link. */
export const loadReports = async (): Promise<Report[]> => {
  const all = await Promise.allSettled(read<string[]>('auswertungen', []).map(decodeReport))
  return all.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
}
export const saveReports = async (r: Report[]) => write('auswertungen', await Promise.all(r.map(encodeReport)))

export const loadFormulas = () => read<Formula[]>('formeln', [])
export const saveFormulas = (f: Formula[]) => write('formeln', f)
export const loadShown = () => read<string[] | null>('kanaele', null)
export const saveShown = (c: string[]) => write('kanaele', c)
export const loadTheme = () => read<'light' | 'dark' | null>('thema', null)
export const saveTheme = (t: 'light' | 'dark') => write('thema', t)
/** Zuletzt geöffnete Messungen; null vor dem ersten Start mit Archiv. */
export const loadOpen = () => read<string[] | null>('offen', null)
export const saveOpen = (ids: string[]) => write('offen', ids)
export const loadSetups = () => read<Record<string, SetupValues>>('setups', {})
export const saveSetups = (s: Record<string, SetupValues>) => write('setups', s)
export const loadRider = () => read<Rider | null>('fahrer', null)
export const saveRider = (r: Rider) => write('fahrer', r)
