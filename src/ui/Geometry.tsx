import { useMemo, useState } from 'react'
import { flushSync } from 'react-dom'
import { antiSquat, DEFAULT_RIDER, geometryOf, hasTravel, moments, noChange, solve, withRider, type Change, type Moment, type State } from '../core/geometry.ts'
import { CHANGE_FIELDS, GEOMETRY_GROUPS, type Entry, type SetupValues } from '../core/setup.ts'
import { number, signed, type Pick } from './model.ts'
import { Chassis, type Extra } from './Chassis.tsx'
import { Fields, Slider } from './Setup.tsx'
import { Sketch, WeighSketch } from './Sketch.tsx'
import { loadRider } from './storage.ts'

const REST: Moment = { key: 'rest', label: 'Ausgefedert', t: 0, front: 0, rear: 0, speed: 0, lean: 0, accel: 0 }
/** Übliche Größenordnung eines Superbikes; nur Orientierung im leeren Feld. */
const TYPICAL: Record<string, string> = {
  wheelbase: 'z. B. 1440', rake: 'z. B. 24', offset: 'z. B. 30', trail: 'z. B. 100', armLength: 'z. B. 600', pivotHeight: 'z. B. 440', armAngle: 'z. B. 11', rearRatio: 'z. B. 2',
  sprocketX: 'z. B. 80', sprocketY: 'z. B. 10', loadFront: 'z. B. 91', loadRear: 'z. B. 84', raise: 'z. B. 500', loadRaised: 'z. B. 104', weighFront: '0', weighRear: '0', mass: 'z. B. 175', cgHeight: 'z. B. 600', frontShare: 'z. B. 52',
}
const DIGITS: Record<string, number> = { rake: 1, trail: 1, offset: 1, armAngle: 1, frontShare: 1, mass: 1 }
const TEETH = [{ of: 'teethFront', label: 'Ritzel', span: 3 }, { of: 'teethRear', label: 'Kettenrad', span: 6 }] as const
const EXTRAS = [{ key: 'load', label: 'Lastverlagerung' }, { key: 'squat', label: 'Kettenzug' }, { key: 'force', label: 'Kräfte beim Beschleunigen' }, { key: 'cg', label: 'Schwerpunkte' }] as const
type Size = [label: string, unit: string, digits: number, value: (s: State, squat: number | null, load: number | null) => number | null]
const RAD = Math.PI / 180
const SIZES: Size[] = [
  ['Lenkkopfwinkel', '°', 1, (s) => s.rake], ['Nachlauf', ' mm', 1, (s) => s.trail], ['Radstand', ' mm', 0, (s) => s.wheelbase], ['Schwingenwinkel', '°', 1, (s) => s.armAngle], ['Nicken', '°', 1, (s) => s.pitch],
  ['Lagerhöhe', ' mm', 0, (s) => s.pivot.h], ['Schwerpunkthöhe', ' mm', 0, (s) => s.cg && s.cg.h], ['Radlast vorn', ' %', 1, (s) => s.cg && (s.cg.x / s.wheelbase) * 100],
  ['Kettenzuglinie', '°', 1, (s) => s.squatSlope === null ? null : Math.atan(s.squatSlope) / RAD], ['Lastlinie', '°', 1, (_, __, b) => b && Math.atan(b) / RAD], ['Anti-Squat', ' %', 0, (_, q) => q],
]

export function GeometryView({ pick, entry, values, canTake, onTake, onChange, onShow }: { pick: Pick; entry: Entry; values: SetupValues; canTake: boolean; onTake: () => void; onChange: (v: SetupValues) => void; onShow: (m: Moment | null) => void }) {
  const [at, setAt] = useState('rest')
  const resolved = useMemo(() => geometryOf(values, entry.log), [values, entry])
  const { geometry: g, missing, bad, derived, warning, change } = resolved
  const [edit, setEdit] = useState(!g)
  const [active, setActive] = useState<string | null>(null)
  const jump = (key: string) => {
    flushSync(() => { setEdit(true); setActive(key) }) // Das Feld muss vor dem Fokussieren da sein.
    const field = document.getElementById(`feld-${key}`)
    field?.focus({ preventScroll: true })
    field?.scrollIntoView({ block: 'end' }) // nicht unter die angeheftete Skizze
  }
  const [trial, setTrial] = useState<Change>(change)
  const rider = useMemo(() => loadRider() ?? DEFAULT_RIDER, [])
  const list = useMemo(() => [REST, ...moments(pick.session, pick.lap)], [pick.session, pick.lap])
  const [show, setShow] = useState<readonly (Extra | 'cg')[]>(EXTRAS.map((x) => x.key))
  const [free, setFree] = useState<{ front: number; rear: number } | null>(null)
  const now: Moment = free ? { ...REST, key: 'free', label: 'Frei eingefedert', ...free } : list.find((m) => m.key === at) ?? REST
  const state = (m: Moment, c: Change) => {
    const s = solve(g!, m.front, m.rear, c)
    const both = solve(withRider(g!, rider), m.front, m.rear, c)
    return { s, both: both.cg, cells: SIZES.map(([, unit, digits, value]) => { const v = value(s, antiSquat(both, both.cg), both.cg && both.cg.h / both.wheelbase); return { v, digits, unit, text: v === null || !Number.isFinite(v) ? '–' : number(v, digits).replace('-', '−') + unit } }) }
  }
  const rows = g && list.map((m) => ({ m, ...state(m, change) }))
  const driven = g && state(now, change)
  const tried = g && state(now, trial)
  const used = SIZES.map((_, i) => !!rows?.some((r) => r.cells[i]!.text !== '–'))
  const changed = Object.keys(noChange).some((k) => trial[k as keyof Change] !== change[k as keyof Change])
  const hints = { ...TYPICAL, ...Object.fromEntries(Object.entries(derived).map(([k, v]) => [k, `= ${number(v, DIGITS[k] ?? 0)}`])) }
  const keep = () => {
    const rest = Object.fromEntries(Object.entries(values).filter(([k]) => !CHANGE_FIELDS.some((f) => f.key === k)))
    onChange({ ...rest, ...Object.fromEntries(CHANGE_FIELDS.filter((f) => trial[f.of]).map((f) => [f.key, trial[f.of]])) })
    setTrial({ ...trial, teethFront: 0, teethRear: 0 })
  }

  return (
    <div className="dash">
      <header><div className="head">
        <p><b>Geometrie</b> <span>{pick.lap.label}</span></p>
        <p className="hint">Einmal vermessen, danach nur noch Umbauten eintragen. Die Veränderung beim Fahren rechnet die App aus den Federwegen im Log.</p>
      </div>{canTake && <button className="main" onClick={onTake}>Maße vom letzten Mal übernehmen</button>}</header>

      <section className="measure">
        <div className="sketch-box box">
          <div className="spread"><h2>Motorrad vermessen</h2><button aria-expanded={edit} onClick={() => setEdit(!edit)}>{edit ? 'Eingabe schließen' : 'Maße eingeben'}</button></div>
          <Sketch values={values} log={entry.log} resolved={resolved} active={active} onPick={jump} />
          <p className="hint">{missing.length ? <>Es fehlen noch: {missing.join(', ')}.</> : 'Ganz ausgefedert, ohne Umbauten.'} „=“ ist errechnet oder aus dem Log, „?“ ist offen. Tipp auf ein Maß, um es einzutragen.</p>
        </div>
        {edit && <div className="side-by-side">{GEOMETRY_GROUPS.map((x, i) => <section key={x.title} className="box"><h3>{x.title}</h3><p className="hint">{x.hint}</p>{i === 2 && <WeighSketch values={values} log={entry.log} />}<Fields fields={x.fields} values={values} hints={hints} bad={bad} onFocus={setActive} onChange={onChange} /></section>)}</div>}
      </section>

      {g && rows && driven && tried && <>
        {warning && <p className="quiet-box">{warning}</p>}
        <section className="box">
          <h2>Umbau ausprobieren</h2>
          <div className="seg" role="group" aria-label="Augenblick der Runde">{list.map((m) => <button key={m.key} aria-pressed={m === now} onClick={() => { setAt(m.key); setFree(null) }}>{m.label}</button>)}</div>
          <dl className="readout">{SIZES.map(([label], i) => {
            const [a, b] = [driven.cells[i]!, tried.cells[i]!]
            return used[i] && <div key={label} className={a.text === b.text ? '' : 'changed'}><dt>{label}</dt><dd>{b.text}{a.text !== b.text && <small>statt {a.text}</small>}</dd></div>
          })}</dl>
          <p className="legend"><span><i className="tone-0" />Gefahren</span>{changed && <span><i className="tone-1" />Probe</span>}{EXTRAS.filter((x) => (x.key === 'squat' ? driven.s.chain : driven.both)).map((x) => <label key={x.key}><input type="checkbox" checked={show.includes(x.key)} onChange={() => setShow(show.includes(x.key) ? show.filter((k) => k !== x.key) : [...show, x.key])} /><i className={x.key} />{x.label}</label>)}</p>
          <Chassis show={show.filter((k) => k !== 'cg')} layers={[{ name: 'Gefahren', state: driven.s, front: now.front + change.fork, both: driven.both, tone: 0 }, ...(changed ? [{ name: 'Probe', state: tried.s, front: now.front + trial.fork, both: tried.both, tone: 1 as const }] : [])]}
            points={show.includes('cg') && tried.s.cg && tried.both ? [{ ...tried.s.cg, label: 'Motorrad' }, { x: rider.x, h: rider.h, label: 'Fahrer' }, { ...tried.both, label: 'Gesamt', main: true }] : []} />
          <div className="side-by-side">
            <div><h3>Einfederung</h3>
              <Slider label="Gabel eingefedert" unit="mm" min={0} max={140} value={Math.round(now.front)} onChange={(front) => setFree({ front, rear: now.rear })} />
              <Slider label="Federwegsensor hinten" unit="mm" min={0} max={60} value={Math.round(now.rear)} onChange={(rear) => setFree({ front: now.front, rear })} />
              {g.teethFront && g.teethRear && <><h3>Übersetzung</h3>{TEETH.map((f) => <Slider key={f.of} label={f.label} unit="Zähne" min={g[f.of]! - f.span} max={g[f.of]! + f.span} value={g[f.of]! + trial[f.of]} onChange={(v) => setTrial({ ...trial, [f.of]: v - g[f.of]! })} />)}</>}
            </div>
            <div><h3>Umbau</h3>{CHANGE_FIELDS.map((f) => <Slider key={f.of} label={f.label} unit={f.unit} min={-f.span} max={f.span} value={trial[f.of]} onChange={(v) => setTrial({ ...trial, [f.of]: v })} />)}</div>
          </div>
          <div className="row"><button className="main" disabled={!changed} onClick={keep}>Als gefahren speichern</button><button disabled={!changed} onClick={() => setTrial(change)}>Zurücksetzen</button>{hasTravel(pick.session) && !free && <button onClick={() => onShow(now === REST ? null : now)}>{now === REST ? 'Verlauf über die Runde' : 'Zur Messstelle'}</button>}</div>
          <p className="hint">Alle Änderungen gelten gegenüber den Grundmaßen oben. Gespeichert wird für diese Ausfahrt, Ritzel und Kettenrad bleiben dabei auf dem Wert aus dem Log oder den Grundmaßen.</p>
        </section>

        <section>
          <h2>Geometrie in der Runde</h2>
          <div className="scroll"><table>
            <thead><tr><th>Augenblick</th><th className="n">Federweg vorn</th><th className="n">Sensor hinten</th>{SIZES.map(([label], i) => used[i] && <th key={label} className="n">{label}</th>)}</tr></thead>
            <tbody>{rows.map(({ m, cells }) => (
              <tr key={m.key}><td>{m.label}{m !== REST && <span className="dim"> {number(m.speed, 0)} km/h, {signed(m.accel, 1)} g, {number(Math.abs(m.lean), 0)}°</span>}</td>
                <td className="n">{number(m.front, 0)} mm</td><td className="n">{number(m.rear, 0)} mm</td>{cells.map((c, i) => used[i] && <td key={i} className="n">{c.text}</td>)}
              </tr>
            ))}</tbody>
          </table></div>
          <p className="hint">Nicken positiv heißt Nase nach unten, Schwingenwinkel positiv heißt Achse unter dem Lager. Radlast rollend, ohne Fahrer. Reifenverformung und Rahmenverwindung fehlen. {used[7]
            ? `Anti-Squat mit ${number(rider.mass, 0)} kg Fahrer${loadRider() ? ' aus dem Reiter „Fahrer“' : ' in angenommener Haltung'}: Bei 100 % hält der Kettenzug das Heck beim Beschleunigen auf gleicher Höhe, darunter federt es ein.`
            : 'Für den Anti-Squat fehlen Ritzelmitte, Zähnezahlen oder der Schwerpunkt.'}</p>
          {!hasTravel(pick.session) && <p className="hint">Diese Messung enthält keine Federwege, deshalb siehst du nur das ausgefederte Motorrad.</p>}
        </section>
      </>}

      <p className="hint">Eine Vorspur gibt es beim Motorrad nicht, weil je Achse nur ein Rad läuft. Ihr Gegenstück, der Spurversatz des Hinterrads, steht im Reiter „Setup“.</p>
    </div>
  )
}
