import { useMemo, useState } from 'react'
import { combine, DEFAULT_RIDER, geometryOf, moments, solve, type Rider } from '../core/geometry.ts'
import type { Entry, SetupValues } from '../core/setup.ts'
import { Chassis } from './Chassis.tsx'
import { Play } from './Play.tsx'
import { number, signed, type Pick } from './model.ts'
import { Slider } from './Setup.tsx'
import { loadRider, saveRider } from './storage.ts'

/** Angenommene Schwerpunktlagen des Fahrers, keine Messwerte. */
const POSES: Record<string, Pose> = {
  Sitzend: { x: DEFAULT_RIDER.x, h: DEFAULT_RIDER.h, y: DEFAULT_RIDER.y }, Geduckt: { x: 620, h: 930, y: 0 }, 'Aufgerichtet beim Bremsen': { x: 500, h: 1060, y: 0 }, 'Hang-off': { x: 570, h: 890, y: 180 },
}
interface Pose { x: number; h: number; y: number }
const PLAN = [
  ['Schwerpunkt rechnen', 'da', 'Haltung von Hand wählen und den gemeinsamen Schwerpunkt rechnen.'],
  ['Runde abspielen', 'da', 'Motorrad und Fahrer als bewegte Figur neben der Streckenkarte. Ohne Sensoren mit angenommener Haltung.'],
  ['Körperhaltung messen', 'Firmware und Einlesen da, am Motorrad noch nicht erprobt', 'Drei kleine ESP32-Sensoren: oberer Rücken, Kreuzbein und Motorrad. Nach dem Stint auslesen und hier öffnen.'],
  ['Zwei Runden vergleichen', 'geplant', 'Beide Figuren übereinander, an derselben Stelle der Strecke.'],
  ['In die Simulation', 'geplant', 'Gemeinsamen Schwerpunkt in die Rundenzeit-Simulation übernehmen, mit Grenzen für Wheelie und abhebendes Hinterrad.'],
] as const

export function RiderView({ pick, entry, values, theme, onGeometry, onTrace }: { pick: Pick; entry: Entry; values: SetupValues; theme: string; onGeometry: () => void; onTrace: () => void }) {
  const [rider, setRider] = useState<Rider>(() => loadRider() ?? DEFAULT_RIDER)
  const change = (r: Rider) => { setRider(r); saveRider(r) }
  const { geometry: g, change: rebuild } = useMemo(() => geometryOf(values, entry.log), [values, entry])
  const lean = useMemo(() => moments(pick.session, pick.lap).find((m) => m.key === 'lean'), [pick.session, pick.lap])
  const s = g && solve(g, 0, 0)
  const both = g?.mass && s?.cg ? combine({ mass: g.mass, ...s.cg }, rider, s.wheelbase) : null
  const tiles: [string, string, string][] = both && s?.cg ? [
    ['Gesamtmasse', `${number(both.mass, 0)} kg`, `Fahrer ${number((rider.mass / both.mass) * 100, 0)} %`],
    ['Schwerpunkthöhe', `${number(both.h, 0)} mm`, `${signed(both.h - s.cg.h, 0)} mm durch den Fahrer`],
    ['Radlast vorn', `${number(both.frontShare, 1)} %`, `${signed(both.frontShare - (s.cg.x / s.wheelbase) * 100, 1)} Punkte durch den Fahrer`],
    ['Vorderrad hebt ab', `${number(both.wheelie, 2)} g`, 'beim Beschleunigen'],
    ['Hinterrad hebt ab', `${number(both.stoppie, 2)} g`, 'beim Bremsen'],
    ['Schräglage durch Hang-off', `${both.leanRelief > 0.05 ? '−' : ''}${number(both.leanRelief, 1)}°`, lean ? `größte in ${pick.lap.label}: ${number(Math.abs(lean.lean), 0)}°` : 'für dieselbe Kurve'],
  ] : []

  return (
    <div className="dash">
      <header><div className="head"><p><b>Fahrer</b> <span className="beta">Beta</span></p>
        <p className="hint">Bewegung des Fahrers relativ zum Motorrad und der gemeinsame Schwerpunkt.</p></div></header>

      <Play key={pick.lap.id} pick={pick} entry={entry} values={values} change={rebuild} rider={rider} known={!!g} theme={theme} onTrace={onTrace} />

      {both && g && s ? (
        <section className="box">
          <h2>Gemeinsamer Schwerpunkt</h2>
          <Chassis layers={[{ name: 'Stand', state: s, front: 0, both: null, tone: 0 }]} points={[{ ...s.cg!, label: 'Motorrad' }, { x: rider.x, h: rider.h, label: 'Fahrer' }, { x: both.x, h: both.h, label: 'Gesamt', main: true }]} />
          <div className="tiles">{tiles.map(([a, b, c]) => <div key={a} className="tile"><span>{a}</span><strong>{b}</strong><span>{c}</span></div>)}</div>
          <p className="hint">Gerechnet für das ausgefederte, aufrechte Motorrad ohne Luftkräfte.</p>
        </section>
      ) : <div className="quiet-box"><p>Dafür braucht die App die Grundmaße und den Schwerpunkt des Motorrads, am besten aus zwei Wägungen.</p><div className="row"><button onClick={onGeometry}>Geometrie eintragen</button></div></div>}

      <section className="box">
        <h2>Haltung des Fahrers</h2>
        <div className="seg" role="group" aria-label="Haltung">{Object.entries(POSES).map(([k, p]) => <button key={k} aria-pressed={p.x === rider.x && p.h === rider.h && p.y === rider.y} onClick={() => change({ ...rider, ...p })}>{k}</button>)}</div>
        <Slider label="Fahrer mit Ausrüstung" unit="kg" min={45} max={120} value={rider.mass} onChange={(mass) => change({ ...rider, mass })} />
        <Slider label="Körperschwerpunkt vor der Hinterachse" unit="mm" min={200} max={1000} value={rider.x} onChange={(x) => change({ ...rider, x })} />
        <Slider label="Körperschwerpunkt über der Straße" unit="mm" min={600} max={1300} value={rider.h} onChange={(h) => change({ ...rider, h })} />
        <Slider label="Zur Kurveninnenseite" unit="mm" min={0} max={350} value={rider.y} onChange={(y) => change({ ...rider, y })} />
      </section>

      <section className="box"><h2>Plan</h2>
        <ol className="plan">{PLAN.map(([a, state, b], i) => <li key={a}><b>{i + 1}. {a}</b> <em>{state}</em><p>{b}</p></li>)}</ol>
      </section>
    </div>
  )
}
