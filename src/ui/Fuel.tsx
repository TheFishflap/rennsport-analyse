import { memo, useMemo, useState } from 'react'
import { formatLap, lapTime } from '../core/laps.ts'
import type { Session } from '../core/types.ts'
import { writeTrimTable, type TrimTable } from '../core/formats/trim.ts'
import { TOLERANCE, missingChannels, tune, tuneDefaults, type TuneOptions, type TuneResult } from '../core/fuel.ts'
import { download } from './storage.ts'
import { number, signed, type Pick } from './model.ts'

const SHOW = { next: 'Neuer Trim', delta: 'Änderung', old: 'Alter Trim', lambda: 'Gemessenes Lambda' } as const
type Show = keyof typeof SHOW
type Cell = [row: number, col: number]

/** Lambda-Abgleich: aus gemessenem Lambda und alter Trimtabelle die neue je Zylinder errechnen. */
export function FuelView({ picks: chosen, sessions, tables, onOpen, onPick, onRemove }: { picks: Pick[]; sessions: Session[]; tables: TrimTable[]; onOpen: () => void; onPick: (lapId: string) => void; onRemove: (t: TrimTable) => void }) {
  const [opt, setOpt] = useState<TuneOptions>(tuneDefaults)
  const [active, setActive] = useState(0)
  const [show, setShow] = useState<Show>('next')
  const [at, setAt] = useState<Cell | null>(null)

  // Messungen ganz ohne die nötigen Kanäle (etwa die Demo) bleiben außen vor, statt die Rechnung zu stoppen.
  const picks = useMemo(() => chosen.filter((p) => tables.some((t) => missingChannels(t, p.session).length === 0)), [chosen, tables])
  const results = useMemo(() => tables.map((t): { table: TrimTable; result?: TuneResult; error?: string } => {
    try { return { table: t, result: tune(t, picks, opt) } } catch (e) { return { table: t, error: (e as Error).message } }
  }), [tables, picks, opt])

  if (tables.length === 0) return (
    <div className="start">
      <h2>Trimtabellen der Zylinder öffnen</h2>
      <p>Exportiere in M1 Tune die Tabellen „Fuel Volume Trim Cylinder 1“ bis „4“ als CSV und öffne sie hier zusammen. Aus dem gemessenen Lambda der gewählten Runden entsteht je Zylinder eine neue Tabelle für Lambda {number(opt.target, 2)}.</p>
      <div><button className="main" onClick={onOpen}>Trimtabellen öffnen</button></div>
    </div>
  )

  if (picks.length === 0) {
    const fitting = sessions.filter((s) => tables.some((t) => missingChannels(t, s).length === 0))
    const missing = [...new Set(chosen.flatMap((p) => tables.flatMap((t) => missingChannels(t, p.session))))]
    return (
      <div className="start">
        <h2>{fitting.length ? 'Wähle eine Runde mit Lambdawerten' : 'Öffne die Messung zu den Trimtabellen'}</h2>
        <p>Die Trimtabellen sind geladen. Der gewählten Messung {[...new Set(chosen.map((p) => `„${p.session.name}“`))].join(', ')} fehlen aber nötige Kanäle{missing.length > 0 && `: ${missing.join(', ')}`}.</p>
        {fitting.length
          ? <div className="row">{fitting.flatMap((s) => s.laps.map((l) => <button key={l.id} onClick={() => onPick(l.id)}>{l.label} · {formatLap(lapTime(l))} · {s.name}</button>))}</div>
          : <><p>Öffne die MoTeC-Messung (.ld oder CSV-Export) der Fahrt mit diesen Tabellen. Beim CSV-Export müssen diese Kanäle enthalten sein.</p><div><button className="main" onClick={onOpen}>Messung öffnen</button></div></>}
      </div>
    )
  }

  const entry = results.find((r) => r.table.cylinder === active) ?? results[0]!
  const { table, result } = entry
  const done = results.flatMap((r) => r.result ?? [])
  const save = (list: TuneResult[]) => list.forEach((r, i) => {
    // Nacheinander, sonst verwerfen Browser alle Downloads bis auf einen.
    setTimeout(() => download(`${r.table.file.replace(/\.csv$/i, '')} Lambda ${opt.target.toFixed(2)}.csv`, writeTrimTable(r.table, r.z)), i * 250)
  })
  const set = (k: keyof TuneOptions, scale: number, min: number, max: number) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.valueAsNumber
    if (v >= min && v <= max) setOpt({ ...opt, [k]: v / scale })
  }
  const loopTarget = done.length ? done.reduce((a, r) => a + r.measured.median, 0) / done.length : null

  return (
    <div className="panel fuel">
      <div className="row">
        <label className="field narrow"><span>Ziel-Lambda</span><input type="number" step={0.01} min={0.7} max={1.1} defaultValue={opt.target} onChange={set('target', 1, 0.7, 1.1)} /></label>
        <label className="field narrow"><span>Sondenlaufzeit (ms)</span><input type="number" step={10} min={0} max={400} defaultValue={opt.delay * 1000} onChange={set('delay', 1000, 0, 400)} /></label>
        <label className="field narrow"><span>Messzeit je Zelle (ms)</span><input type="number" step={10} min={5} max={5000} defaultValue={opt.minTime * 1000} onChange={set('minTime', 1000, 5, 5000)} /></label>
        <label className="field narrow"><span>Größte Änderung (%)</span><input type="number" step={1} min={1} max={30} defaultValue={opt.maxStep} onChange={set('maxStep', 1, 1, 30)} /></label>
        <span className="grow" />
        <button onClick={onOpen}>Trimtabellen öffnen</button>
        <button className="main" disabled={done.length === 0} onClick={() => save(done)}>{done.length === 1 ? 'Neue Tabelle exportieren' : `Alle ${done.length} neuen Tabellen exportieren`}</button>
      </div>

      {picks.length < chosen.length && <p className="hint">Ohne Lambdakanäle und deshalb nicht eingerechnet: {chosen.filter((p) => !picks.includes(p)).map((p) => `${p.lap.label} (${p.session.name})`).join(', ')}.</p>}
      <div className="scroll">
        <table className="summary">
          <thead><tr>
            <th>Zylinder</th><th className="n">Gemessen mit Regler</th><th className="n">Alte Tabelle ohne Regler</th><th className="n">Neue Tabelle, errechnet</th>
            <th className="n">Im Ziel ±{number(TOLERANCE, 2)}</th><th className="n">Geänderte Zellen</th><th className="n">Messzeit</th><th /><th />
          </tr></thead>
          <tbody>{results.map(({ table: t, result: r, error }) => (
            <tr key={t.cylinder} className={t === table ? 'on' : undefined}>
              <td><button className="quiet" aria-pressed={t === table} onClick={() => { setActive(t.cylinder); setAt(null) }}>Zylinder {t.cylinder}</button></td>
              {r ? <>
                <td className="n">{number(r.measured.median, 3)}</td>
                <td className="n">{number(r.before.median, 3)}</td>
                <td className="n"><b>{number(r.after.median, 3)}</b></td>
                <td className="n">{number(r.before.inTarget * 100, 0)} → <b>{number(r.after.inTarget * 100, 0)} %</b></td>
                <td className="n">{r.changed} von {t.z.length * t.x.at.length}</td>
                <td className="n">{number(r.time, 1)} s</td>
                <td>{r.mismatch === null ? <span className="dim">Trim nicht im Log</span> : r.mismatch > 1 ? <span className="error">Passt nicht zum Log</span> : <span className="dim">Passt zum Log</span>}</td>
              </> : <td colSpan={7} className="error">{error}</td>}
              <td className="n">
                {r && <button onClick={() => save([r])} aria-label={`Zylinder ${t.cylinder} exportieren`}>CSV</button>}
                <button className="quiet" onClick={() => onRemove(t)} aria-label={`Tabelle Zylinder ${t.cylinder} schließen`}>×</button>
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>

      {results.some((r) => (r.result?.mismatch ?? 0) > 1) && <p className="error">Mindestens eine Tabelle war bei dieser Messung nicht im Steuergerät. Die neue Tabelle wäre dann falsch: Prüfe, ob Datei, Zylinder und Runde zusammengehören.</p>}
      {done.some((r) => !r.hasLoop) && <p className="hint">Der Trim der Lambdaregelung fehlt in der Messung. War sie aktiv, stimmt das Ergebnis nicht.</p>}
      {loopTarget !== null && done.every((r) => r.hasLoop) && Math.abs(loopTarget - opt.target) > 0.01 && (
        <p className="note"><b>Regler beachten:</b> In dieser Messung hielt die Lambdaregelung etwa {number(loopTarget, 2)}. Bleibt ihr Ziel dort, nimmt sie den neuen Trim wieder zurück.</p>
      )}

      {result && <>
        <div className="row">
          <div className="seg" role="group" aria-label="Darstellung">
            {(Object.keys(SHOW) as Show[]).map((k) => <button key={k} aria-pressed={show === k} onClick={() => setShow(k)}>{SHOW[k]}</button>)}
          </div>
          <p className="hint" aria-live="polite">{at ? describe(result, at) : 'Zeige auf eine Zelle für Einzelheiten. Blasse Zellen wurden nicht gefahren und bleiben unverändert.'}</p>
        </div>
        <Grid result={result} show={show} target={opt.target} onPoint={setAt} />
        <p className="hint">Spalten: {table.x.name} ({table.x.unit}). Zeilen: {table.y.name} ({table.y.unit}). {show === 'lambda' ? 'Blau ist fetter, Orange magerer als das Ziel.' : 'Orange ist mehr, Blau weniger Kraftstoff.'}</p>
      </>}
    </div>
  )
}

function describe(r: TuneResult, [row, col]: Cell): string {
  const { table, z } = r
  const c = r.cells[row]![col]
  const place = `${number(table.x.at[col], 0)} ${table.x.unit}, ${number(table.y.at[row], 1)} %`
  const old = table.z[row]![col]!
  if (!c) return `${place}: zu wenig Messzeit, Trim bleibt ${signed(old, 1)} %.`
  return `${place}: Lambda ${number(c.lambda, 3)}, Regler ${signed(c.loop, 1)} %, ${number(c.time, 2)} s gemessen. Trim ${signed(old, 1)} → ${signed(z[row]![col]!, 1)} %${c.limited ? ', auf die größte Änderung begrenzt' : ''}.`
}

const Grid = memo(function Grid({ result, show, target, onPoint }: { result: TuneResult; show: Show; target: number; onPoint: (c: Cell | null) => void }) {
  const { table, z, cells } = result
  return (
    <div className="scroll">
      <table className="grid26" onPointerLeave={() => onPoint(null)}>
        <thead><tr><th scope="col">{table.y.unit} \ {table.x.unit}</th>{table.x.at.map((x) => <th key={x} scope="col">{Math.round(x)}</th>)}</tr></thead>
        <tbody>{table.z.map((row, r) => (
          <tr key={table.y.at[r]}>
            <th scope="row">{number(table.y.at[r], 1)}</th>
            {row.map((old, c) => {
              const cell = cells[r]![c]
              const next = z[r]![c]!
              const value = show === 'next' ? next : show === 'old' ? old : show === 'delta' ? next - old : cell?.lambda
              const text = value === undefined || (show === 'delta' && !cell) ? '·' : show === 'lambda' ? number(value, 2) : show === 'delta' ? signed(value, 1) : number(value, 1)
              // Farbe: voller Ton bei 10 % Trim beziehungsweise 0,06 Lambda Abstand.
              const tone = value === undefined ? 0 : show === 'lambda' ? (value - target) / 0.06 : value / 10
              return (
                <td key={c} className={[cell ? 'hit' : 'miss', cell?.limited ? 'limited' : ''].join(' ')} onPointerEnter={() => onPoint([r, c])}
                  style={{ background: `color-mix(in srgb, var(--lap-${tone > 0 ? 1 : 0}) ${Math.round(Math.min(1, Math.abs(tone)) * 55)}%, var(--surface))` }}>{text}</td>
              )
            })}
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
})
