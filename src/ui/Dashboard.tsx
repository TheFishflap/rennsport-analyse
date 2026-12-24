import { useMemo, useState, type ReactNode } from 'react'
import { encode } from 'uqr'
import { formatLap } from '../core/laps.ts'
import { textOf, top, type Finding, type Level, type Limits, type Report, type Vital, type VitalKey } from '../core/findings.ts'
import { encodeReport } from '../core/report.ts'
import { number, signed } from './model.ts'

const LEVEL: Record<Level, string> = { bad: 'Kritisch', warn: 'Warnung', info: 'Hinweis' }
/** Adresse für den Link; von der lokalen Entwicklung aus erreicht das Handy nur die veröffentlichte App. */
export const APP_URL = /^(localhost|127\.)/.test(location.hostname) ? 'https://rennsport-analyse.rennsport-analyse.workers.dev/' : `${location.origin}/`
export const LINK_KEY = '#bericht='

/** Stelle in der Messung, auf die ein Eintrag verweist. */
export type Target = { title: string; finding: Finding } | { title: string; loss: Report['losses'][0] }

interface Props {
  /** Karte mit dem Setup der letzten Fahrt. */
  last: ReactNode
  report: Report
  saved: Report[]
  laps: { id: string; label: string }[]
  /** Gespeicherte Auswertung statt der gewählten Runde. */
  stored: boolean
  limits: Limits
  setLimits: (l: Limits) => void
  /** Die Rohdaten dieser Auswertung sind geöffnet, Sprünge sind möglich. */
  hasSource: boolean
  onShow: (id: string) => void
  onJump: (t: Target) => void
  onLambda: () => void
  onSave: () => void
  onRemove: (r: Report) => void
}

export function Dashboard({ last, report, saved, laps, stored, limits, setLimits, hasSource, onShow, onJump, onLambda, onSave, onRemove }: Props) {
  const [link, setLink] = useState<{ of: Report; url: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const best = useMemo(() => top(report.findings), [report])
  const rest = report.findings.filter((f) => !best.includes(f))
  const tyres = report.vitals.filter((v) => v.key === 'tyreFront' || v.key === 'tyreRear')
  const others = report.vitals.filter((v) => !tyres.includes(v))
  const share = link?.of === report ? link.url : null

  const openShare = async () => {
    setCopied(false)
    setLink(share ? null : { of: report, url: APP_URL + LINK_KEY + await encodeReport(report) })
  }
  const card = (f: Finding, i: number) => <Card key={`${report.id}${f.rule}${f.t}${f.name ?? ''}${f.v[0]}`} finding={f} rank={i} track={report.track} onJump={hasSource ? () => onJump({ title: textOf(f).title, finding: f }) : undefined} />

  return (
    <div className="dash">
      <header>
        <div className="head">
          <select aria-label="Runde oder gespeicherte Auswertung" value={report.id.startsWith('link:') ? report.id : report.lap.id} onChange={(e) => onShow(e.target.value)}>
            {laps.length > 0 && <optgroup label="Geöffnete Messungen">{laps.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</optgroup>}
            {saved.length > 0 && <optgroup label="Gespeicherte Auswertungen">{saved.map((r) => <option key={r.id} value={r.id}>{title(r)}</option>)}</optgroup>}
          </select>
          <p><b>{formatLap(report.lap.time)}</b>{report.than && <span> {signed(report.lap.time - report.than.time, 2)} s zu {report.than.label}</span>}</p>
          <p className="hint">{[report.lap.venue, report.lap.vehicle, report.lap.date].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="row">
          {!stored && <button onClick={onSave}>Sichern</button>}
          <button className="main" aria-expanded={!!share} onClick={() => void openShare()}>Aufs Handy</button>
        </div>
      </header>

      {share && (
        <section className="share">
          <QrCode text={share} />
          <div>
            <h2>Mit der Handykamera scannen</h2>
            <p>Die ganze Auswertung steckt im Link und wird nirgendwo hochgeladen. Das Handy merkt sie sich; löscht der Browser sie nach längerer Pause, öffnest du den Link einfach noch einmal. Wer den Link hat, kann sie lesen.</p>
            <div className="row">
              <button onClick={() => void navigator.clipboard.writeText(share).then(() => setCopied(true))}>{copied ? 'Link kopiert' : 'Link kopieren'}</button>
              {'share' in navigator && <button onClick={() => void navigator.share({ title: `Auswertung ${report.lap.label}`, url: share }).catch(() => {})}>Teilen</button>}
            </div>
          </div>
        </section>
      )}

      {last}

      <section className="top">
        <h2>Top 5 Auffälligkeiten</h2>
        {best.length === 0 && <p className="quiet-box">Nichts Auffälliges gefunden.</p>}
        <ol>{best.map((f, i) => card(f, i + 1))}</ol>
        {rest.length > 0 && <details><summary>{rest.length} weitere</summary><ol>{rest.map((f) => card(f, 0))}</ol></details>}
      </section>

      <div className="side-by-side">
        {tyres.length > 0 && (
          <section>
            <h2>Reifendruck</h2>
            <div className="tiles two">{tyres.map((v) => <Tile key={v.key} v={v} than={report.than?.label} />)}</div>
            {!stored && (
              <div className="row setpoints">
                <NumberField label="Soll vorn" unit="bar" step={0.01} value={limits.tyreFront} onChange={(v) => setLimits({ ...limits, tyreFront: v })} />
                <NumberField label="Soll hinten" unit="bar" step={0.01} value={limits.tyreRear} onChange={(v) => setLimits({ ...limits, tyreRear: v })} />
                <NumberField label="Toleranz ±" unit="bar" step={0.01} value={limits.tyreTolerance} onChange={(v) => v && setLimits({ ...limits, tyreTolerance: v })} />
              </div>
            )}
          </section>
        )}

        {others.length > 0 && (
          <section>
            <h2>Motor und Bordnetz</h2>
            <div className="tiles">{others.map((v) => <Tile key={v.key} v={v} />)}</div>
            {!stored && (
              <details><summary>Grenzwerte ändern</summary>
                <p className="hint">Voreingestellte Richtwerte, bitte an euer Motorrad anpassen.</p>
                <div className="row setpoints">
                  <NumberField label="Öl höchstens" unit="°C" step={1} value={limits.oilTemp} onChange={(v) => v && setLimits({ ...limits, oilTemp: v })} />
                  <NumberField label="Wasser höchstens" unit="°C" step={1} value={limits.coolant} onChange={(v) => v && setLimits({ ...limits, coolant: v })} />
                  <NumberField label="Ziel-Lambda" unit="" step={0.01} value={limits.lambda} onChange={(v) => v && setLimits({ ...limits, lambda: v })} />
                </div>
              </details>
            )}
          </section>
        )}

        {(report.losses.length > 0 || report.fuel.length > 0) && (
          <section>
            <h2>Fertige Auswertungen</h2>
            {report.losses.length > 0 && report.than && (
              <div className="box">
                <h3>Rundenvergleich mit {report.than.label}</h3>
                <ul className="lines">{report.losses.map((l) => {
                  const text = <><b>{signed(l[2], 2)} s</b> <span>{number(l[0], 0)}–{number(l[1], 0)} m</span></>
                  return <li key={l[0]}>{hasSource ? <button onClick={() => onJump({ title: 'Zeitverlust', loss: l })}>{text}<i aria-hidden="true">›</i></button> : <div>{text}</div>}</li>
                })}</ul>
              </div>
            )}
            {report.fuel.length > 0 && (
              <div className="box">
                <h3>Lambda-Abgleich, Anteil im Ziel</h3>
                <ul className="lines">{report.fuel.map(([cyl, before, after, changed]) => (
                  <li key={cyl}><div><b>{number(before, 0)} → {number(after, 0)} %</b> <span>Zylinder {cyl}, {changed} Zellen geändert</span></div></li>
                ))}</ul>
                {hasSource && <button onClick={onLambda}>Tabellen ansehen</button>}
              </div>
            )}
          </section>
        )}

        {saved.length > 0 && (
          <section>
            <h2>Gespeicherte Auswertungen</h2>
            <ul className="lines box">{saved.map((r) => (
              <li key={r.id}>
                <button onClick={() => onShow(r.id)} aria-current={r.id === report.id || undefined}><b>{r.lap.label}</b> <span>{formatLap(r.lap.time)} · {[r.lap.venue, r.lap.date].filter(Boolean).join(' · ')}</span></button>
                <button className="quiet" onClick={() => onRemove(r)} aria-label={`${title(r)} löschen`}>×</button>
              </li>
            ))}</ul>
          </section>
        )}
      </div>
    </div>
  )
}

const title = (r: Report) => [r.lap.label, r.lap.venue, r.lap.date].filter(Boolean).join(', ')

function Card({ finding: f, rank, track, onJump }: { finding: Finding; rank: number; track: Report['track']; onJump?: () => void }) {
  const [open, setOpen] = useState(false)
  const t = textOf(f)
  return (
    <li className={`card ${f.level}`}>
      <button className="main-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="rank">{rank || '·'}</span>
        <span className="what"><em>{LEVEL[f.level]}</em><b>{t.title}</b></span>
        <strong>{t.value}</strong>
        <span className="detail">{t.detail}</span>
      </button>
      {open && (
        <div className="source">
          {f.line && <Excerpt f={f} />}
          {track && f.d !== null && f.span[1] - f.span[0] < 30 && <MiniTrack track={track} at={f.d} />}
          {onJump ? <button onClick={onJump}>Zur Messstelle</button> : <p className="hint">Öffne auf diesem Gerät die Messung dazu, um in den ganzen Verlauf zu springen.</p>}
        </div>
      )}
    </li>
  )
}

/** Kleiner Ausschnitt des Quellkanals rund um die Stelle. */
function Excerpt({ f }: { f: Finding }) {
  const { y, unit, limit } = f.line!
  const ok = [...y.filter((v) => v !== null), ...(limit === undefined ? [] : [limit])]
  const lo = Math.min(...ok)
  const hi = Math.max(...ok)
  const py = (v: number) => 96 - ((v - lo) / (hi - lo || 1)) * 92
  let pen = false
  const path = y.map((v, i) => {
    if (v === null) { pen = false; return '' }
    const c = `${pen ? 'L' : 'M'}${((i + 0.5) / y.length) * 100} ${py(v)}`
    pen = true
    return c
  }).join('')
  const x = ((f.t - f.span[0]) / (f.span[1] - f.span[0] || 1)) * 100
  const wide = f.span[1] - f.span[0] >= 30
  const digits = hi - lo < 1 ? 2 : hi - lo < 20 ? 1 : 0
  return (
    <figure className="excerpt">
      <figcaption><span>{number(hi, digits)} {unit}</span></figcaption>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`Verlauf von ${number(lo, digits)} bis ${number(hi, digits)} ${unit}`}>
        {!wide && <line className="at" x1={x} x2={x} y1={0} y2={100} />}
        {limit !== undefined && <line className="limit" x1={0} x2={100} y1={py(limit)} y2={py(limit)} />}
        <path d={path} />
      </svg>
      <figcaption>
        <span>{number(lo, digits)} {unit}</span>
        {limit !== undefined && <span className="key-limit">Vergleichswert {number(limit, digits)}</span>}
        <span>{wide ? 'ganze Runde' : `${number(f.span[0], 1)}–${number(f.span[1], 1)} s`}</span>
      </figcaption>
    </figure>
  )
}

function MiniTrack({ track, at }: { track: NonNullable<Report['track']>; at: number }) {
  const i = Math.min(track.x.length - 1, Math.max(0, Math.round((at / track.length) * (track.x.length - 1))))
  return (
    <figure className="mini">
      <svg viewBox={`-6 -6 ${Math.max(...track.x) + 12} ${Math.max(...track.y) + 12}`} role="img" aria-label={`Stelle auf der Strecke bei ${number(at, 0)} Metern`}>
        <polygon points={track.x.map((x, k) => `${x},${track.y[k]}`).join(' ')} />
        <circle cx={track.x[i]} cy={track.y[i]} r={4} />
      </svg>
      <figcaption>{number(at, 0)} m nach Start/Ziel</figcaption>
    </figure>
  )
}

const VITAL: Record<VitalKey, { label: string; unit: string; digits: number; show: 'mean' | 'max' | 'min' }> = {
  tyreFront: { label: 'Vorn', unit: 'bar', digits: 2, show: 'mean' },
  tyreRear: { label: 'Hinten', unit: 'bar', digits: 2, show: 'mean' },
  oilTemp: { label: 'Öltemperatur, höchste', unit: '°C', digits: 0, show: 'max' },
  coolant: { label: 'Wassertemperatur, höchste', unit: '°C', digits: 0, show: 'max' },
  oilPressure: { label: 'Öldruck, niedrigster', unit: 'bar', digits: 1, show: 'min' },
  fuelPressure: { label: 'Kraftstoffdruck, niedrigster', unit: 'bar', digits: 1, show: 'min' },
  lambda: { label: 'Lambda unter Last', unit: '', digits: 2, show: 'mean' },
  battery: { label: 'Bordspannung, niedrigste', unit: 'V', digits: 1, show: 'min' },
}
const STATE: Record<Vital['state'], string> = { ok: 'In Ordnung', none: 'Ohne Sollwert', info: 'Hinweis', warn: 'Auffällig', bad: 'Kritisch' }

function Tile({ v, than }: { v: Vital; than?: string }) {
  const { label, unit, digits, show } = VITAL[v.key]
  const tyre = v.key === 'tyreFront' || v.key === 'tyreRear'
  return (
    <div className={`tile ${v.state}`}>
      <span>{label}</span>
      <strong>{number(v[show], digits)}{unit && <small> {unit}</small>}</strong>
      <em>{STATE[v.state]}</em>
      {tyre && <span>{v.target !== undefined ? `${signed(v.mean - v.target, 2)} zu Soll ${number(v.target, 2)}` : v.other !== undefined ? `${signed(v.mean - v.other, 2)} zu ${than}` : `${number(v.min, 2)}–${number(v.max, 2)} bar`}</span>}
    </div>
  )
}

function NumberField({ label, unit, step, value, onChange }: { label: string; unit: string; step: number; value: number | null; onChange: (v: number | null) => void }) {
  return (
    <label className="field narrow"><span>{label}{unit && ` (${unit})`}</span>
      <input type="number" inputMode="decimal" step={step} min={0} defaultValue={value ?? ''} placeholder="–" onChange={(e) => { const v = e.target.valueAsNumber; if (!e.target.validity.badInput && (e.target.value === '' || v > 0)) onChange(Number.isFinite(v) ? v : null) }} />
    </label>
  )
}

export function QrCode({ text, label = 'QR-Code mit der Auswertung' }: { text: string; label?: string }) {
  const { size, data } = useMemo(() => encode(text, { ecc: 'L', border: 4 }), [text])
  const path = data.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('')
  return <svg className="qr" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label={label}><rect width={size} height={size} fill="#fff" /><path d={path} fill="#000" /></svg>
}
