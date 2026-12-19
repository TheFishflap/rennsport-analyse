import { useMemo, useState } from 'react'
import type { Channel, Session } from '../core/types.ts'
import { evaluate, FUNCTION_NAMES, type Formula } from '../core/formula.ts'
import { findChannel, findRole, lapTrack, linspace, sampleAt } from '../core/signal.ts'
import { formatLap, lapTime, sectorTimes } from '../core/laps.ts'
import { histogram, spectrum, summarize } from '../core/stats.ts'
import { buildTrack, calibrate, fitToLap, simulate, speedError, type SimParams } from '../core/sim.ts'
import { Legend, Strip, type Line } from './Strip.tsx'
import { Scatter, ticks } from './Scatter.tsx'
import { TrackMap } from './TrackMap.tsx'
import { axisFor, gridFor, number, seriesFor, signed, timesFor, type Axis, type Pick } from './model.ts'

export interface ViewProps {
  picks: Pick[]
  axis: Axis
  range: [number, number]
  onZoom: (r: [number, number] | null) => void
  shown: string[]
  setShown: (c: string[]) => void
  theme: string
}

export const lapName = (p: Pick, all: Pick[]) => (new Set(all.map((x) => x.session.id)).size > 1 && all.filter((x) => x.lap.label === p.lap.label).length > 1 ? `${p.lap.label} · ${p.session.name}` : p.lap.label)
const color = (p: Pick) => `--lap-${p.slot}`
const axisText = (a: Axis) => (a.mode === 'dist' ? { xLabel: 'Weg', xUnit: 'm' } : { xLabel: 'Zeit', xUnit: 's' })

export function ChannelSelect({ session, value, onChange, label, none }: { session: Session; value: string; onChange: (v: string) => void; label: string; none?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {none ? <option value="">{none}</option> : !findChannel(session, value) && <option value={value}>{value || 'Kanal wählen'}</option>}
        {session.channels.map((c) => <option key={c.name} value={c.name}>{c.name}{c.unit && ` (${c.unit})`}</option>)}
      </select>
    </label>
  )
}

// ------------------------------------------------------------------- Verlauf
export function TraceView({ picks, axis, range, onZoom, shown, setShown, theme }: ViewProps) {
  const x = useMemo(() => gridFor(range), [range])
  const times = useMemo(() => picks.map((p) => timesFor(p, axis, x)), [picks, axis, x])
  const [mapChannel, setMapChannel] = useState<string | null>(null)
  const ref = picks[0]!
  // Beim Vergleich zählen zuerst die Linien, bei einer einzelnen Runde das Tempo.
  const mapCh = mapChannel === null ? (picks.length > 1 ? undefined : findRole(ref.session, 'speed')) : findChannel(ref.session, mapChannel)

  const strips = useMemo(() => shown.map((name) => {
    const unit = picks.map((p) => findChannel(p.session, name)?.unit).find((u) => u) ?? ''
    return { name, unit, lines: picks.map((p, i): Line => ({ label: lapName(p, picks), color: color(p), y: seriesFor(p, x, times[i]!, findChannel(p.session, name)) })) }
  }), [shown, picks, axis, x, times])

  const delta = useMemo((): Line[] | null => {
    if (axis.mode !== 'dist' || picks.length < 2) return null
    return picks.slice(1).map((p, k) => ({
      label: lapName(p, picks),
      color: color(p),
      y: Array.from(x, (_, i) => times[k + 1]![i]! - p.lap.t0 - (times[0]![i]! - ref.lap.t0)),
    }))
  }, [axis, picks, times, x, ref])

  const { xLabel, xUnit } = axisText(axis)
  const last = strips.length - 1
  return (
    <div className="trace">
      <div className="strips">
        {delta && <Strip title="Zeitdifferenz" unit="s" x={x} lines={delta} height={110} theme={theme} xUnit={xUnit} zeroLine onZoom={onZoom} note={`zu ${lapName(ref, picks)}, über null = langsamer`} />}
        {strips.map((s, i) => (
          <Strip key={s.name} title={s.name} unit={s.unit} x={x} lines={s.lines} height={i === last ? 154 : 130} theme={theme} xUnit={xUnit} xLabel={i === last ? xLabel : undefined} onZoom={onZoom}
            actions={<button className="quiet" onClick={() => setShown(shown.filter((n) => n !== s.name))} aria-label={`${s.name} ausblenden`}>×</button>} />
        ))}
        {strips.length === 0 && <p className="empty">Wähle links Kanäle aus, um sie hier übereinander zu sehen.</p>}
      </div>
      <aside>
        <TrackMap picks={picks} axis={axis} range={range} channel={mapCh} theme={theme} />
        <ChannelSelect session={ref.session} value={mapCh?.name ?? ''} onChange={setMapChannel} label="Karte färben nach" none="Fahrlinien der Runden" />
      </aside>
    </div>
  )
}

// -------------------------------------------------------------------- Runden
export function LapsView({ sessions, picks }: { sessions: Session[]; picks: Pick[] }) {
  const [count, setCount] = useState(3)
  const venue = picks[0]?.session.meta.venue
  const rows = useMemo(() => sessions
    .filter((s) => s.meta.venue === venue)
    .flatMap((s) => s.laps.map((lap) => {
      const v = findRole(s, 'speed')
      return { s, lap, sectors: sectorTimes(s, lap, count), top: v ? summarize(v, lap)?.max : undefined, unit: v?.unit }
    }))
    .filter((r) => r.sectors && lapTrack(r.s, r.lap)), [sessions, venue, count])
  if (rows.length === 0) return <p className="empty">Für diese Strecke gibt es noch keine vollständige Runde. Setze in der Ansicht „Verlauf“ den Cursor auf Start/Ziel und wähle „Start/Ziel hier“.</p>
  const best = Math.min(...rows.map((r) => lapTime(r.lap)))
  const bestSectors = Array.from({ length: count }, (_, i) => Math.min(...rows.map((r) => r.sectors![i]!)))
  const ideal = bestSectors.reduce((a, b) => a + b, 0)
  return (
    <div className="panel">
      <div className="row">
        <label className="field"><span>Sektoren (gleich lang)</span>
          <input type="number" min={2} max={12} value={count} onChange={(e) => setCount(Math.min(12, Math.max(2, Math.round(Number(e.target.value)) || 3)))} />
        </label>
        <dl className="figures">
          <div><dt>Beste Runde</dt><dd>{formatLap(best)}</dd></div>
          <div><dt>Idealzeit aus besten Sektoren</dt><dd>{formatLap(ideal)}</dd></div>
          <div><dt>Reserve</dt><dd>{number(best - ideal, 3)} s</dd></div>
        </dl>
      </div>
      <div className="scroll">
        <table>
          <thead><tr><th>Runde</th><th>Messung</th><th className="n">Zeit</th><th className="n">Abstand</th>{bestSectors.map((_, i) => <th key={i} className="n">S{i + 1}</th>)}<th className="n">Höchsttempo</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.lap.id}>
                <td>{r.lap.label}</td><td className="dim">{r.s.name}</td>
                <td className={`n ${lapTime(r.lap) === best ? 'best' : ''}`}>{formatLap(lapTime(r.lap))}</td>
                <td className="n">{lapTime(r.lap) === best ? '–' : signed(lapTime(r.lap) - best, 3)}</td>
                {r.sectors!.map((t, i) => <td key={i} className={`n ${t === bestSectors[i] ? 'best' : ''}`}>{number(t, 3)}</td>)}
                <td className="n">{number(r.top, 1)} {r.unit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">Bestwerte sind fett und mit ★ markiert.</p>
    </div>
  )
}

// ----------------------------------------------------------------- Kennwerte
export function StatsView({ picks, shown }: ViewProps) {
  const [all, setAll] = useState(false)
  const ref = picks[0]!
  const names = all ? ref.session.channels.map((c) => c.name) : shown
  const rows = useMemo(() => names.map((name) => ({
    name,
    unit: findChannel(ref.session, name)?.unit ?? '',
    laps: picks.map((p) => {
      const c = findChannel(p.session, name)
      return c ? summarize(c, p.lap) : null
    }),
  })), [names.join('|'), picks])
  return (
    <div className="panel">
      <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Alle {ref.session.channels.length} Kanäle</label>
      <div className="scroll">
        <table>
          <thead>
            <tr><th rowSpan={2}>Kanal</th>{picks.map((p) => <th key={p.lap.id} colSpan={4} className="group"><i className="key" style={{ background: `var(${color(p)})` }} />{lapName(p, picks)}</th>)}</tr>
            <tr>{picks.flatMap((p) => ['Min', 'Max', 'Mittel', 'Streuung'].map((h, i) => <th key={p.lap.id + h} className={`n ${i === 0 ? 'group' : ''}`}>{h}</th>))}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}><td>{r.name} <span className="unit">{r.unit}</span></td>
                {r.laps.flatMap((s, i) => [s?.min, s?.max, s?.mean, s?.std].map((v, k) => <td key={`${i}-${k}`} className={`n ${k === 0 ? 'group' : ''}`}>{number(v)}</td>))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------------ XY
export function XyView({ picks, axis, range, theme }: ViewProps) {
  const s = picks[0]!.session
  const [x, setX] = useState(() => (findRole(s, 'lean') ?? findRole(s, 'speed') ?? s.channels[0]!).name)
  const [y, setY] = useState(() => (findRole(s, 'speed') ?? s.channels[0]!).name)
  const clouds = useMemo(() => {
    const xs = linspace(range[0], range[1], 5000)
    return picks.map((p) => {
      const t = timesFor(p, axis, xs)
      return { label: lapName(p, picks), color: color(p), x: seriesFor(p, xs, t, findChannel(p.session, x)), y: seriesFor(p, xs, t, findChannel(p.session, y)) }
    })
  }, [picks, axis, range, x, y])
  const label = (n: string) => { const u = findChannel(s, n)?.unit; return u ? `${n} (${u})` : n }
  return (
    <div className="panel">
      <div className="row"><ChannelSelect session={s} value={x} onChange={setX} label="X-Achse" /><ChannelSelect session={s} value={y} onChange={setY} label="Y-Achse" /></div>
      <Scatter clouds={clouds} xLabel={label(x)} yLabel={label(y)} theme={theme} />
    </div>
  )
}

// ---------------------------------------------------------------- Histogramm
export function HistogramView({ picks }: ViewProps) {
  const s = picks[0]!.session
  const [name, setName] = useState(() => (s.channels.find((c) => /suspension.*front/i.test(c.name) && c.unit === 'mm') ?? findRole(s, 'speed') ?? s.channels[0]!).name)
  const [bins, setBins] = useState(20)
  const [hover, setHover] = useState<number | null>(null)
  const data = useMemo(() => {
    const used = picks.flatMap((p) => { const c = findChannel(p.session, name); const m = c && summarize(c, p.lap); return c && m ? [{ p, c, m }] : [] })
    if (used.length === 0) return null
    const lo = Math.min(...used.map((u) => u.m.min))
    const hi = Math.max(...used.map((u) => u.m.max))
    return { lo, hi: hi > lo ? hi : lo + 1, unit: used[0]!.c.unit, laps: used.map((u) => ({ p: u.p, h: histogram(u.c, u.p.lap, lo, hi > lo ? hi : lo + 1, bins) })) }
  }, [picks, name, bins])
  const top = data ? Math.max(...data.laps.flatMap((l) => [...l.h]), 0.001) : 1
  const yTicks = ticks(0, top, 4)
  const yMax = yTicks[yTicks.length - 1]!
  const edge = (b: number) => data!.lo + ((data!.hi - data!.lo) * b) / bins
  return (
    <div className="panel">
      <div className="row">
        <ChannelSelect session={s} value={name} onChange={setName} label="Kanal" />
        <label className="field"><span>Klassen</span><input type="number" min={5} max={60} value={bins} onChange={(e) => setBins(Math.min(60, Math.max(5, Math.round(Number(e.target.value)) || 20)))} /></label>
      </div>
      {!data ? <p className="empty">Dieser Kanal enthält in den gewählten Runden keine Werte.</p> : (
        <section className="strip">
          <header><h3>Zeitanteil <span className="unit">%</span></h3><Legend lines={data.laps.map((l) => ({ label: lapName(l.p, picks), color: color(l.p) }))} />
            <span className="hint" aria-live="polite">{hover !== null && `${number(edge(hover), 1)} bis ${number(edge(hover + 1), 1)} ${data.unit}: ${data.laps.map((l) => `${lapName(l.p, picks)} ${number(l.h[hover], 1)} %`).join(', ')}`}</span>
          </header>
          <div className="histo">
            <div className="ygrid">{yTicks.map((v) => <div key={v} style={{ bottom: `${(v / yMax) * 100}%` }}><span>{v.toLocaleString('de-DE')}</span></div>)}</div>
            <div className="bars" onPointerLeave={() => setHover(null)}>
              {Array.from({ length: bins }, (_, b) => (
                <div key={b} className={hover === b ? 'bin on' : 'bin'} onPointerEnter={() => setHover(b)}>
                  {data.laps.map((l) => <i key={l.p.lap.id} style={{ height: `${(l.h[b]! / yMax) * 100}%`, background: `var(${color(l.p)})` }} />)}
                </div>
              ))}
            </div>
            <div className="xscale">{Array.from({ length: 6 }, (_, i) => <span key={i}>{number(data.lo + ((data.hi - data.lo) * i) / 5, 1)}</span>)}</div>
            <p className="xname">{name} {data.unit && `(${data.unit})`}</p>
          </div>
        </section>
      )}
    </div>
  )
}

// ----------------------------------------------------------------- Frequenzen
export function SpectrumView({ picks, theme }: ViewProps) {
  const s = picks[0]!.session
  const [name, setName] = useState(() => (s.channels.find((c) => /suspension.*front/i.test(c.name) && c.unit === 'mm') ?? findRole(s, 'speed') ?? s.channels[0]!).name)
  const c0 = findChannel(s, name)
  const [limit, setLimit] = useState(30)
  // Unter 1 Hz steckt die Fahrbewegung (Bremsen, Beschleunigen), sie überdeckt sonst die Schwingungen.
  const [from, setFrom] = useState(1)
  const data = useMemo(() => {
    const sp = picks.flatMap((p) => { const c = findChannel(p.session, name); const r = c && spectrum(c, p.lap, 2048); return r ? [{ p, r }] : [] })
    const first = sp[0]
    if (!first) return null
    const max = Math.min(limit, first.r.freq[first.r.freq.length - 1]!)
    if (from >= max) return null
    const x = linspace(from, max, 1200)
    const lines = sp.map(({ p, r }): Line => {
      const ch: Channel = { name, unit: '', step: false, freq: 1 / (r.freq[1]! || 1), data: r.amp }
      return { label: lapName(p, picks), color: color(p), y: [...sampleAt(ch, x)] }
    })
    return { x, lines }
  }, [picks, name, limit, from])
  return (
    <div className="panel">
      <div className="row">
        <ChannelSelect session={s} value={name} onChange={setName} label="Kanal" />
        <label className="field"><span>Ab Frequenz (Hz)</span><input type="number" min={0} max={100} step={0.5} value={from} onChange={(e) => setFrom(Math.max(0, Number(e.target.value) || 0))} /></label>
        <label className="field"><span>Bis Frequenz (Hz)</span><input type="number" min={2} max={500} value={limit} onChange={(e) => setLimit(Math.max(2, Number(e.target.value) || 30))} /></label>
      </div>
      {data ? <Strip title="Amplitude" unit={c0?.unit ?? ''} x={data.x} lines={data.lines} height={380} theme={theme} xLabel="Frequenz" xUnit="Hz" shared={false} />
        : <p className="empty">Kein Spektrum möglich: Die Runde ist zu kurz, der Kanal leer oder der Frequenzbereich ungültig.</p>}
      {c0 && <p className="hint">Gemessen mit {number(c0.freq, 0)} Hz, auswertbar bis {number(c0.freq / 2, 0)} Hz.</p>}
    </div>
  )
}

// ---------------------------------------------------------------- Simulation
const FIELDS: { key: keyof SimParams; label: string; unit: string; step: number; min: number; max: number }[] = [
  { key: 'mass', label: 'Masse mit Fahrer', unit: 'kg', step: 1, min: 80, max: 2500 },
  { key: 'power', label: 'Leistung am Rad', unit: 'kW', step: 1, min: 10, max: 900 },
  { key: 'cda', label: 'Luftwiderstand cw·A', unit: 'm²', step: 0.005, min: 0.1, max: 2 },
  { key: 'latG', label: 'Grip quer', unit: 'g', step: 0.01, min: 0.3, max: 6 },
  { key: 'brakeG', label: 'Bremsgrenze', unit: 'g', step: 0.01, min: 0.3, max: 6 },
  { key: 'driveG', label: 'Antriebsgrenze', unit: 'g', step: 0.01, min: 0.2, max: 4 },
]

export function SimView({ picks, theme, range, onZoom }: ViewProps) {
  const ref = picks[0]!
  const [mass, setMass] = useState(245)
  const [change, setChange] = useState<Partial<SimParams>>({})
  const base = useMemo(() => {
    const track = buildTrack(ref.session, ref.lap)
    if (!track) return null
    const free = calibrate(track, { mass, power: 150, cda: 0.3, latG: 1.4, driveG: 0.9, brakeG: 1.2, crr: 0.015 })
    const raw = simulate(track, free, track.speed[0])
    const params = fitToLap(track, free, lapTime(ref.lap))
    return { track, raw, params, sim: simulate(track, params, track.speed[0]) }
  }, [ref, mass])
  const params = base && { ...base.params, ...change }
  const variant = useMemo(() => (base && params ? simulate(base.track, params, base.track.speed[0]) : null), [base, JSON.stringify(change)])
  const changed = Object.keys(change).length > 0
  const axis = axisFor([ref], 'dist')
  const zoom: [number, number] = range[1] <= axis.max ? range : [0, axis.max]
  const x = useMemo(() => gridFor(zoom), [zoom[0], zoom[1]])
  const lines = useMemo((): Line[] => {
    if (!base || !variant) return []
    const at = (v: Float64Array): (number | null)[] => [...sampleAt({ name: '', unit: '', step: false, freq: 1 / base.track.ds, data: v }, x)].map((n) => (Number.isFinite(n) ? n * 3.6 : null))
    return [
      { label: 'gemessen', color: '--lap-0', y: at(base.track.speed) },
      { label: 'Simulation', color: '--lap-1', y: at(base.sim.speed) },
      ...(changed ? [{ label: 'Variante', color: '--lap-2', y: at(variant.speed) }] : []),
    ]
  }, [base, variant, changed, x])

  if (!base || !params || !variant) return <p className="empty">Die Simulation braucht eine gefahrene Runde mit Geschwindigkeit und GPS, Schräglage oder Querbeschleunigung.</p>
  const real = lapTime(ref.lap)
  const gain = variant.lapTime - base.sim.lapTime
  return (
    <div className="panel">
      <div className="sim">
        <form onSubmit={(e) => e.preventDefault()}>
          {FIELDS.map((f) => (
            <label key={f.key} className="slider">
              <span>{f.label}</span>
              <input type="number" step={f.step} min={f.min} max={f.max} value={params[f.key]} onChange={(e) => {
                const v = Number(e.target.value)
                if (v >= f.min && v <= f.max) setChange({ ...change, [f.key]: v })
              }} />
              <em>{f.unit}</em>
              <input type="range" aria-label={`${f.label} verändern`} step={f.step} min={base.params[f.key] * 0.75} max={base.params[f.key] * 1.25} value={params[f.key]} onChange={(e) => setChange({ ...change, [f.key]: Number((Math.round(Number(e.target.value) / f.step) * f.step).toFixed(3)) })} />
            </label>
          ))}
          <div className="row">
            <button type="button" onClick={() => setChange({})} disabled={!changed}>Auf Abgleich zurücksetzen</button>
            {change.mass !== undefined && change.mass !== mass && <button type="button" className="quiet" onClick={() => { setMass(change.mass!); setChange({}) }}>Mit {change.mass} kg neu abgleichen</button>}
          </div>
        </form>
        <div>
          <dl className="figures big">
            <div><dt>{ref.lap.label}, gemessen</dt><dd>{formatLap(real)}</dd></div>
            <div><dt>{changed ? 'Variante' : 'Simulation'}</dt><dd>{formatLap(variant.lapTime)}</dd></div>
            <div><dt>Änderung</dt><dd>{changed ? `${signed(gain, 3)} s` : '–'}</dd></div>
            <div><dt>Höchsttempo</dt><dd>{number(variant.topSpeed * 3.6, 0)} km/h</dd></div>
          </dl>
          <p className="hint">
            Leistung, Luftwiderstand und Grenzwerte sind aus der Runde geschätzt. Ohne Nachjustieren lag die Simulation bei {formatLap(base.raw.lapTime)} ({signed(((base.raw.lapTime - real) / real) * 100, 1)} %, Tempo im Mittel {number(speedError(base.track, base.raw), 1)} km/h daneben).
            Danach wurde der Grip so angepasst, dass die Zeit stimmt. Verlass dich deshalb auf die Änderung, nicht auf die absolute Zeit. Gangwechsel, Steigung, Wind und Reifenzustand sind nicht enthalten.
          </p>
        </div>
      </div>
      <Strip title="Geschwindigkeit" unit="km/h" x={x} lines={lines} height={280} theme={theme} xLabel="Weg" xUnit="m" onZoom={onZoom} />
    </div>
  )
}

// ------------------------------------------------------------------- Formeln
const PRESETS: (Formula & { needs: string })[] = [
  { name: 'Federgeschwindigkeit vorn', unit: 'mm/s', expr: 'diff(smooth([Suspension Position Front], 0.02))', needs: 'Suspension Position Front' },
  { name: 'Federgeschwindigkeit hinten', unit: 'mm/s', expr: 'diff(smooth([Suspension Position Rear], 0.02))', needs: 'Suspension Position Rear' },
  { name: 'Längsbeschleunigung', unit: 'g', expr: 'diff(smooth([GPS Speed], 0.2)) / 3.6 / g', needs: 'GPS Speed' },
  { name: 'Querbeschleunigung aus Schräglage', unit: 'g', expr: 'tan([Lean Angle])', needs: 'Lean Angle' },
  { name: 'Schlupf hinten', unit: '%', expr: 'if([Wheel Speed Front] > 30, ([Wheel Speed Rear] / [Wheel Speed Front] - 1) * 100, 0)', needs: 'Wheel Speed Rear' },
]

export function FormulaView({ session, formulas, errors, onChange }: { session: Session; formulas: Formula[]; errors: Map<string, string>; onChange: (f: Formula[]) => void }) {
  const [draft, setDraft] = useState<Formula>({ name: '', unit: '', expr: '' })
  const [error, setError] = useState('')
  const submit = (f: Formula) => {
    try {
      const name = f.name.trim()
      if (!name) throw new Error('Der Kanal braucht einen Namen.')
      if (session.channels.some((c) => c.name === name && !c.derived)) throw new Error(`„${name}“ ist schon ein gemessener Kanal.`)
      evaluate(f, session)
      onChange([...formulas.filter((x) => x.name !== name), { ...f, name }])
      setDraft({ name: '', unit: '', expr: '' })
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const open = PRESETS.filter((p) => findChannel(session, p.needs) && !formulas.some((f) => f.name === p.name))
  return (
    <div className="panel">
      <form className="formula" onSubmit={(e) => { e.preventDefault(); submit(draft) }}>
        <label className="field"><span>Name</span><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
        <label className="field narrow"><span>Einheit</span><input value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} /></label>
        <label className="field wide"><span>Formel</span><input spellCheck={false} placeholder="diff([Suspension Position Front])" value={draft.expr} onChange={(e) => setDraft({ ...draft, expr: e.target.value })} /></label>
        <button type="submit">Kanal berechnen</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="hint">Kanäle stehen in eckigen Klammern. Winkel in Grad, Zeiten in Sekunden. Funktionen: {FUNCTION_NAMES.join(', ')}.</p>
      {open.length > 0 && <div className="row">{open.map((p) => <button key={p.name} className="quiet" onClick={() => submit({ name: p.name, unit: p.unit, expr: p.expr })}>+ {p.name}</button>)}</div>}
      {formulas.length > 0 && (
        <div className="scroll"><table>
          <thead><tr><th>Kanal</th><th>Formel</th><th /></tr></thead>
          <tbody>{formulas.map((f) => (
            <tr key={f.name}><td>{f.name} <span className="unit">{f.unit}</span></td><td><code>{f.expr}</code>{errors.has(f.name) && <span className="error"> {errors.get(f.name)}</span>}</td>
              <td className="n"><button className="quiet" onClick={() => setDraft(f)}>Bearbeiten</button><button className="quiet" onClick={() => onChange(formulas.filter((x) => x !== f))}>Löschen</button></td></tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  )
}
