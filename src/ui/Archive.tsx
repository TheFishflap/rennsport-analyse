import { useEffect, useMemo, useState } from 'react'
import { formatLap } from '../core/laps.ts'
import { best, hasValues, runKey, startOf, type Entry, type SetupValues } from '../core/setup.ts'
import { ARCHIVE_KEY, secret } from './cloud.ts'
import { APP_URL, QrCode } from './Dashboard.tsx'
import { number } from './model.ts'
import { storageState } from './storage.ts'

interface Cloud { on: boolean; busy: string; error: string; at: number | null }

/** Stand des Online-Archivs und der Link für weitere Geräte. */
function CloudBox({ cloud, onConnect, onDisconnect, onSync }: { cloud: Cloud; onConnect: (link: string) => void; onDisconnect: () => void; onSync: () => void }) {
  const [show, setShow] = useState(false)
  const [copied, setCopied] = useState(false)
  const [link, setLink] = useState('')
  if (!cloud.on) return (
    <form className="box" onSubmit={(e) => { e.preventDefault(); onConnect(link) }}>
      <h2>Online-Archiv nicht verbunden</h2>
      <p className="hint">Öffne auf diesem Gerät einmal deinen Archiv-Link oder füge ihn hier ein. Danach siehst du alle Messungen und Setups, ohne Anmeldung.</p>
      <div className="row"><label className="field grow"><span>Archiv-Link</span><input value={link} autoComplete="off" spellCheck={false} onChange={(e) => setLink(e.target.value)} /></label><button type="submit" className="main" disabled={!link.trim()}>Verbinden</button></div>
    </form>
  )
  const url = APP_URL + ARCHIVE_KEY + secret()
  return (
    <section className="box">
      <h2>Online-Archiv</h2>
      <p className={cloud.error ? 'error' : 'hint'} role="status">{cloud.busy || cloud.error || (cloud.at ? `Abgeglichen um ${new Date(cloud.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr.` : 'Verbunden.')}</p>
      <div className="row">
        <button className="main" aria-expanded={show} onClick={() => { setShow(!show); setCopied(false) }}>Weiteres Gerät verbinden</button>
        <button onClick={onSync} disabled={!!cloud.busy}>Jetzt abgleichen</button>
        <button className="quiet" onClick={onDisconnect}>Gerät trennen</button>
      </div>
      {show && <div className="share"><QrCode text={url} label="QR-Code mit dem Archiv-Link" /><div>
        <h2>Mit der Handykamera scannen</h2>
        <p>Der Link ersetzt die Anmeldung. Wer ihn hat, kann alles sehen, ändern und löschen: Gib ihn nur ans Team weiter.</p>
        <div className="row"><button onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true))}>{copied ? 'Link kopiert' : 'Link kopieren'}</button></div>
      </div></div>}
    </section>
  )
}

/** Alle gespeicherten Messungen nach Ausfahrten; Messwerte lädt erst das Öffnen. */
export function ArchiveView({ archive, remote, cloud, open, setups, onConnect, onDisconnect, onSync, onOpen, onSetup, onDelete }: {
  archive: Entry[]; remote: Set<string>; cloud: Cloud; onConnect: (link: string) => void; onDisconnect: () => void; onSync: () => void
  open: Set<string>; setups: Record<string, SetupValues>
  onOpen: (e: Entry) => void; onSetup: (e: Entry) => void; onDelete: (e: Entry) => void
}) {
  const [filter, setFilter] = useState('')
  const [state, setState] = useState<{ kept: boolean; free: number | null } | null>(null)
  useEffect(() => { void storageState().then(setState, () => setState(null)) }, [archive])

  const runs = useMemo(() => {
    const map = new Map<string, Entry[]>()
    for (const e of archive) map.set(runKey(e), [...(map.get(runKey(e)) ?? []), e])
    const time = (e: Entry) => startOf(e.meta) ?? e.opened
    return [...map].map(([key, files]) => ({ key, files: files.sort((a, b) => best(a) - best(b)) })).sort((a, b) => time(b.files[0]!) - time(a.files[0]!))
  }, [archive])
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = runs.filter((r) => r.files.some((e) => { const t = [e.name, ...Object.values(e.meta)].join(' ').toLowerCase(); return words.every((w) => t.includes(w)) }))
  const gb = (b: number) => (b >= 1e9 ? `${number(b / 1e9, 1)} GB` : `${number(b / 1e6, 0)} MB`)

  return (
    <div className="dash archive">
      <header>
        <div className="head">
          <p><b>{runs.length}</b> {runs.length === 1 ? 'Ausfahrt' : 'Ausfahrten'}<span> · {archive.length} {archive.length === 1 ? 'Datei' : 'Dateien'}, {gb(archive.reduce((a, e) => a + e.size, 0))}{state?.free ? `, noch etwa ${gb(state.free)} frei` : ''}</span></p>
          <p className="hint">Jede geöffnete Messung bleibt hier, bis du sie löschst. {cloud.on ? 'Messungen und Setups liegen verschlüsselt online, neue Geräte laden eine Messung beim Öffnen.' : <>{state && (state.kept
            ? 'Der Browser hat zugesagt, das Archiv nicht von selbst zu löschen.'
            : 'Dieser Browser gibt dafür keine Zusage und kann das Archiv bei Platzmangel oder langer Pause löschen.')} Es liegt nur in diesem Browser.</>} Bewahre die Originaldateien auf.</p>
        </div>
        <label className="field"><span>Suchen</span><input type="search" placeholder="Strecke, Datum, Motorrad" value={filter} onChange={(e) => setFilter(e.target.value)} /></label>
      </header>
      <CloudBox cloud={cloud} onConnect={onConnect} onDisconnect={onDisconnect} onSync={onSync} />
      {runs.length === 0 && <p className="quiet-box">Noch keine Messung gespeichert.</p>}
      {runs.length > 0 && shown.length === 0 && <p className="quiet-box">Keine Ausfahrt passt zur Suche.</p>}
      <div className="side-by-side">
        {shown.map(({ key, files }) => {
          const m = files[0]!.meta
          return (
            <section key={key} className="box">
              <h2>{m.venue || files[0]!.name}</h2>
              <p className="hint">{[m.date, m.time.slice(0, 5), m.vehicle, m.driver, m.comment].filter(Boolean).join(' · ')}</p>
              <ul className="lines">{files.map((e) => (
                <li key={e.id}>
                  <button onClick={() => onOpen(e)}><b>{e.driven ? formatLap(best(e)) : 'Motorlauf'}</b> <span>{e.name}, {e.laps.length === 1 ? e.laps[0]!.label : `${e.laps.length} Runden`}{open.has(e.id) ? ', geöffnet' : remote.has(e.id) ? ', nur online' : ''}</span><i aria-hidden="true">›</i></button>
                  <button className="quiet" onClick={() => onDelete(e)} aria-label={`${e.name} aus dem Archiv löschen`}>×</button>
                </li>
              ))}</ul>
              <div className="row"><button onClick={() => onSetup(files[0]!)}>{hasValues(setups[key]) ? 'Setup ansehen' : 'Setup eintragen'}</button></div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
