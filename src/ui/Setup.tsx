import { formatLap } from '../core/laps.ts'
import { best, GEOMETRY_FIELDS, hasValues, runKey, SETUP_FIELDS, type Entry, type Field, type SetupValues } from '../core/setup.ts'
import { number, signed } from './model.ts'

const ALL = [...SETUP_FIELDS.flatMap((g) => g.fields.map((f) => ({ ...f, group: g.title }))), ...GEOMETRY_FIELDS.map((f) => ({ ...f, group: 'Geometrie' }))]
const plain = (v: string | number) => (typeof v === 'number' ? v.toLocaleString('de-DE', { maximumFractionDigits: 3 }) : v)
const name = (e: Entry) => [e.meta.venue, e.meta.date, e.meta.time.slice(0, 5)].filter(Boolean).join(', ') || e.name

interface Row { key: string; label: string; unit: string; now: string; then: string; change: string; set: boolean }
/** Eingestelltes und Gemessenes beider Ausfahrten nebeneinander. */
function compare(now: Entry, then: Entry, setups: Record<string, SetupValues>): Row[] {
  const [a, b] = [setups[runKey(now)] ?? {}, setups[runKey(then)] ?? {}]
  const manual = ALL.filter((f) => a[f.key] !== undefined || b[f.key] !== undefined).map((f): Row => {
    const [x, y] = [a[f.key], b[f.key]]
    return {
      key: f.key, label: f.group === 'Reifen und Sonstiges' ? f.label : `${f.group}: ${f.label}`, unit: f.unit ?? '', now: x === undefined ? '–' : plain(x), then: y === undefined ? '–' : plain(y), set: true,
      change: x === undefined || y === undefined || x === y ? '' : typeof x === 'number' && typeof y === 'number' ? (x > y ? '+' : '−') + plain(Math.abs(x - y)) : 'geändert',
    }
  })
  const keys = [...new Set([...now.log, ...then.log].map((l) => l.key))]
  return [...manual, ...keys.map((k): Row => {
    const [x, y] = [now.log.find((l) => l.key === k), then.log.find((l) => l.key === k)]
    const l = (x ?? y)!
    const differs = !!x && !!y && x.value.toFixed(l.digits) !== y.value.toFixed(l.digits)
    return { key: k, label: l.label, unit: l.unit, now: x ? number(x.value, l.digits) : '–', then: y ? number(y.value, l.digits) : '–', set: l.set, change: differs ? signed(x.value - y.value, l.digits) : '' }
  })]
}

/** Karte auf dem Dashboard: womit beim letzten Mal gefahren wurde. */
export function LastRun({ now, then, setups, onSetup, onOpen, onTake }: { now: Entry; then: Entry | undefined; setups: Record<string, SetupValues>; onSetup: () => void; onOpen: (e: Entry) => void; onTake: () => void }) {
  const own = hasValues(setups[runKey(now)])
  if (!then) return (
    <section className="box last">
      <h2>Setup</h2>
      <p>Zu diesem Motorrad ist noch keine frühere Fahrt im Archiv. {own ? 'Das Setup dieser Ausfahrt ist gespeichert und erscheint beim nächsten Mal hier.' : 'Trag das Setup ein, dann siehst du es beim nächsten Mal hier.'}</p>
      <div className="row"><button onClick={onSetup}>{own ? 'Setup ansehen' : 'Setup eintragen'}</button></div>
    </section>
  )
  const rows = compare(now, then, setups).filter((r) => r.then !== '–')
  const here = now.meta.venue === then.meta.venue
  const line = (r: Row) => <li key={r.key}><div><b>{r.then}{r.unit && ` ${r.unit}`}</b> <span>{r.label}{r.change && `, jetzt ${r.now}`}</span></div></li>
  const isGeometry = (r: Row) => GEOMETRY_FIELDS.some((f) => f.key === r.key)
  const set = rows.filter((r) => r.set && !isGeometry(r))
  const noted = hasValues(setups[runKey(then)])
  return (
    <section className="box last">
      <h2>{here ? 'Letztes Mal hier' : 'Letzte Fahrt'}: {name(then)}</h2>
      <p>Schnellste Runde <b>{formatLap(best(then))}</b>, heute {formatLap(best(now))} ({signed(best(now) - best(then), 2)} s).{!noted && ' Ein Setup war dazu nicht eingetragen, du siehst nur die Werte aus dem Log.'}</p>
      <div className="side-by-side">
        <div><h3>So war sie eingestellt</h3><ul className="lines">{set.slice(0, 6).map(line)}</ul></div>
        <div><h3>Das wurde gemessen</h3><ul className="lines">{rows.filter((r) => !r.set && !r.key.startsWith('circ')).slice(0, 6).map(line)}</ul></div>
      </div>
      <div className="row">
        {noted && !own && <button className="main" onClick={onTake}>Setup übernehmen</button>}
        <button onClick={onSetup}>Alle Werte vergleichen</button>
        <button onClick={() => onOpen(then)}>Messung öffnen</button>
      </div>
    </section>
  )
}

export function SetupView({ now, then, setups, onChange, onTake }: { now: Entry; then: Entry | undefined; setups: Record<string, SetupValues>; onChange: (v: SetupValues) => void; onTake: () => void }) {
  const values = setups[runKey(now)] ?? {}
  const rows = then ? compare(now, then, setups) : []
  return (
    <div className="dash">
      <header>
        <div className="head"><p><b>Setup</b> <span>{name(now)}</span></p><p className="hint">Gilt für alle Runden dieser Ausfahrt und wird sofort gespeichert. Geometriemaße trägst du im Reiter „Geometrie“ ein.</p></div>
        {then && hasValues(setups[runKey(then)]) && !hasValues(values) && <button className="main" onClick={onTake}>Setup von {name(then)} übernehmen</button>}
      </header>
      <div className="side-by-side">{SETUP_FIELDS.map((g) => (
        <section key={g.title} className="box"><h2>{g.title}</h2><Fields fields={g.fields} values={values} onChange={onChange} /></section>
      ))}
        <section className="box"><h2>Aus dem Log</h2>
          <ul className="lines">{now.log.filter((l) => l.set).map((l) => <li key={l.key}><div><b>{number(l.value, l.digits)} {l.unit}</b> <span>{l.label}</span></div></li>)}</ul>
          {!now.log.some((l) => l.set) && <p className="hint">Diese Messung enthält keine Einstellwerte.</p>}
        </section>
      </div>
      {then ? (
        <section>
          <h2>Vergleich mit {name(then)}</h2>
          <div className="scroll"><table>
            <thead><tr><th>Wert</th><th className="n">Letztes Mal</th><th className="n">Jetzt</th><th className="n">Änderung</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.key}><td>{r.label}{r.unit && <span className="dim"> {r.unit}</span>}</td><td className="n">{r.then}</td><td className="n">{r.now}</td><td className="n"><b>{r.change}</b></td></tr>)}</tbody>
          </table></div>
        </section>
      ) : <p className="quiet-box">Noch keine frühere Fahrt mit diesem Motorrad im Archiv.</p>}
    </div>
  )
}

/** Eingabefelder; Zahlen mit Komma oder Punkt, leer löscht den Wert. */
export function Fields({ fields, values, hints = {}, bad = [], onFocus, onChange }: { fields: Field[]; values: SetupValues; hints?: Record<string, string>; bad?: string[]; onFocus?: (key: string) => void; onChange: (v: SetupValues) => void }) {
  const set = (f: Field, text: string) => {
    const { [f.key]: _, ...rest } = values
    if (text.trim() === '') return onChange(rest)
    const v = f.text ? text : Number(text.replace(',', '.'))
    if (typeof v === 'string' || Number.isFinite(v)) onChange({ ...rest, [f.key]: v })
  }
  return (
    <div className="fields">{fields.map((f) => (
      <label key={f.key} className={f.text ? 'field wide' : 'field'}><span>{f.label}{f.unit && ` (${f.unit})`}</span>
        <input id={`feld-${f.key}`} onFocus={() => onFocus?.(f.key)} type="text" inputMode={f.text || f.negative ? 'text' : 'decimal'} aria-invalid={bad.includes(f.key) && values[f.key] !== undefined} defaultValue={values[f.key] === undefined ? '' : plainInput(values[f.key]!)} placeholder={hints[f.key] ?? '–'} onChange={(e) => set(f, e.target.value)} />
      </label>
    ))}</div>
  )
}
const plainInput = (v: string | number) => (typeof v === 'number' ? String(v).replace('.', ',') : v)

export function Slider({ label, unit, min, max, value, onChange }: { label: string; unit: string; min: number; max: number; value: number; onChange: (v: number) => void }) {
  return <label className="dial"><span>{label}</span><input type="range" min={min} max={max} value={value} onChange={(e) => onChange(e.target.valueAsNumber)} /><b>{number(value, 0)} {unit}</b></label>
}
