import { useEffect, useMemo, useState } from 'react'
import { assumedPose, bodyChannel, figure, leanSide, type Pose } from '../core/body.ts'
import { combine, measured, onFrame, solve, type Change, type Rider } from '../core/geometry.ts'
import { findChannel, findRole, valueAt } from '../core/signal.ts'
import { named, type Entry, type SetupValues } from '../core/setup.ts'
import { Chassis } from './Chassis.tsx'
import { axisFor, cursor, number, useCursor, type Pick } from './model.ts'
import { TrackMap } from './TrackMap.tsx'

interface Props { pick: Pick; entry: Entry; values: SetupValues; change: Change; rider: Rider; known: boolean; theme: string; onTrace: () => void }
const SPEEDS = [0.25, 0.5, 1] as const

/** Runde abspielen: Motorrad und Fahrer von der Seite und von hinten, gekoppelt an die Streckenkarte. */
export function Play({ pick, entry, values, change, rider, known, theme, onTrace }: Props) {
  const { session: s, lap } = pick
  const axis = useMemo(() => axisFor([pick], 'time'), [pick.session, pick.lap])
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<number>(1)
  const at = Math.min(axis.max, Math.max(0, useCursor() ?? 0))
  // Der Cursor zählt hier Sekunden, im Verlauf meist Meter; nicht dorthin mitnehmen.
  useEffect(() => { cursor.set(0); setPlaying(false); return () => cursor.set(null) }, [axis])
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let id = requestAnimationFrame(function step(now) {
      const x = (cursor.get() ?? 0) + ((now - last) / 1000) * speed
      last = now
      cursor.set(Math.min(x, axis.max))
      if (x >= axis.max) setPlaying(false)
      else id = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(id)
  }, [playing, speed, axis])

  const g = useMemo(() => measured(values, entry.log), [values, entry])
  const c = useMemo(() => ({
    side: leanSide(s), lean: findRole(s, 'lean'), v: findRole(s, 'speed'), throttle: findRole(s, 'throttle'), brake: findRole(s, 'brake'),
    front: named(s, 'Suspension Position Front'), rear: named(s, 'Suspension Position Rear'),
    back: [findChannel(s, bodyChannel('Rücken', 'bend')), findChannel(s, bodyChannel('Rücken', 'side')), findChannel(s, bodyChannel('Rücken', 'twist'))] as const,
    hip: findChannel(s, bodyChannel('Becken', 'side')),
  }), [s])
  const t = lap.t0 + at
  const read = (x: ReturnType<typeof findRole>) => { const v = x ? valueAt(x, t) : 0; return Number.isFinite(v) ? v : 0 }
  const lean = read(c.lean) * c.side
  const v = read(c.v)
  const measuredPose = c.back.every((x) => x && Number.isFinite(valueAt(x, t)))
  const pose: Pose = measuredPose ? { bend: read(c.back[0]), side: read(c.back[1]), twist: read(c.back[2]) } : assumedPose({ speed: v, lean, throttle: read(c.throttle), brake: read(c.brake) > 1 })
  const [front, rear] = [read(c.front), read(c.rear)]
  const state = solve(g, front, rear, change)
  const f = figure(pose)
  const place = (x: number, h: number) => onFrame(g, front, rear, change, x, h)
  const fixed = solve(g, 0, 0)
  const bar = { x: g.wheelbase - Math.sin(g.rake * RAD) * 590 + 10, h: g.radiusFront + Math.cos(g.rake * RAD) * 590 }
  const peg = { x: fixed.pivot.x - 70, h: fixed.pivot.h - 20 }
  const mass = place(f.mass[0], f.mass[2])
  const inner = Math.abs(lean) < 3 ? 0 : -f.mass[1] * Math.sign(lean)
  const both = known && g.mass && state.cg ? combine({ mass: g.mass, ...state.cg }, { mass: rider.mass, ...mass, y: inner }, state.wheelbase) : null

  return (
    <section className="box play">
      <div className="spread"><h2>Runde abspielen</h2><span className={measuredPose ? 'badge' : 'badge guess'}>{measuredPose ? 'Haltung gemessen' : 'Haltung angenommen'}</span></div>
      <div className="stage">
        <Chassis layers={[{ name: 'jetzt', state, front: front + change.fork, both: null, tone: 0 }]}>
          <Body points={{ hip: place(f.hip[0], f.hip[2]), neck: place(f.neck[0], f.neck[2]), head: place(f.head[0], f.head[2]), bar: place(bar.x, bar.h), peg: place(peg.x, peg.h) }} />
        </Chassis>
        <Behind lean={lean} f={f} bar={bar.h} peg={peg.h} radius={g.radiusRear} />
        <div className={playing ? 'where busy' : 'where'}><TrackMap picks={[pick]} axis={axis} range={[0, axis.max]} channel={undefined} theme={theme} /></div>
      </div>
      <div className="transport">
        <button className="main" onClick={() => { if (!playing && at >= axis.max) cursor.set(0); setPlaying(!playing) }}>{playing ? 'Anhalten' : 'Abspielen'}</button>
        <input type="range" aria-label="Zeit in der Runde" min={0} max={axis.max} step={0.01} value={at} onChange={(e) => { setPlaying(false); cursor.set(e.target.valueAsNumber) }} />
        <b>{number(at, 1)} s</b>
        <div className="seg" role="group" aria-label="Geschwindigkeit">{SPEEDS.map((x) => <button key={x} aria-pressed={x === speed} onClick={() => setSpeed(x)}>{x.toLocaleString('de-DE')}×</button>)}</div>
      </div>
      <dl className="readout">{([
        ['Tempo', `${number(v, 0)} km/h`], ['Schräglage', `${number(Math.abs(lean), 0)}° ${Math.abs(lean) < 3 ? '' : lean > 0 ? 'rechts' : 'links'}`],
        ['Vorbeugen', `${number(pose.bend, 0)}°`], ['Neigung zum Motorrad', `${number(Math.abs(pose.side), 0)}° ${Math.abs(pose.side) < 2 ? '' : pose.side > 0 ? 'rechts' : 'links'}`],
        ...(measuredPose && c.hip ? [['Becken', `${number(Math.abs(read(c.hip)), 0)}° ${Math.abs(read(c.hip)) < 2 ? '' : read(c.hip) > 0 ? 'rechts' : 'links'}`] as const] : []),
        ...(both ? [['Schwerpunkthöhe gesamt', `${number(both.h, 0)} mm`], ['Spart Schräglage', `${number(both.leanRelief, 1)}°`]] as const : []),
      ] as const).map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
      {measuredPose ? <div className="row"><button onClick={onTrace}>Haltung im Verlauf zeigen</button></div>
        : <p className="hint">Ohne Sensoren leitet die App die Haltung aus Schräglage, Gas und Bremse ab. Das zeigt nur, wie die Ansicht funktioniert. Sobald du die Dateien der Sensoren (.rsk) über „Messung öffnen“ lädst, spielt sie die gemessene Haltung ab.</p>}
      <p className="hint">Gemessen werden Winkel. Körpermaße und der Sitzpunkt sind angenommen, deshalb zeigt die Figur nicht, wie viele Zentimeter der Fahrer zur Seite rutscht.{!known && ' Die Maße des Motorrads fehlen noch, gezeichnet ist ein übliches Superbike.'}</p>
    </section>
  )
}
const RAD = Math.PI / 180
type P = { x: number; h: number }

/** Gelenk zwischen zwei Punkten bei gegebenen Längen, gebeugt zur Seite `bend`. */
function joint(a: P, b: P, la: number, lb: number, bend: 1 | -1): P {
  const d = Math.min(la + lb - 1, Math.max(Math.abs(la - lb) + 1, Math.hypot(b.x - a.x, b.h - a.h)))
  const k = (la * la - lb * lb + d * d) / (2 * d)
  const o = Math.sqrt(Math.max(0, la * la - k * k)) * bend
  const u = { x: (b.x - a.x) / d, h: (b.h - a.h) / d }
  return { x: a.x + u.x * k - u.h * o, h: a.h + u.h * k + u.x * o }
}

function Body({ points: { hip, neck, head, bar, peg } }: { points: Record<'hip' | 'neck' | 'head' | 'bar' | 'peg', P> }) {
  const G = 1180
  const q = (p: P) => `${p.x} ${G - p.h}`
  const knee = joint(hip, peg, 430, 430, 1)
  const elbow = joint(neck, bar, 300, 290, -1)
  return (
    <g className="rider"><path d={`M${q(hip)}L${q(knee)}L${q(peg)}`} /><path className="torso" d={`M${q(hip)}L${q(neck)}`} /><path d={`M${q(neck)}L${q(elbow)}L${q(bar)}`} /><circle cx={head.x} cy={G - head.h} r={125} /></g>
  )
}

/** Blick von hinten: Das Motorrad kippt um den Aufstandspunkt, der Fahrer bewegt sich dazu. */
function Behind({ lean, f, bar, peg, radius }: { lean: number; f: ReturnType<typeof figure>; bar: number; peg: number; radius: number }) {
  const q = (p: readonly number[]) => `${-p[1]!} ${-p[2]!}`
  const [right, left] = f.shoulders
  return (
    <svg className="bike behind" viewBox="-1150 -1420 2300 1530" role="img" aria-label={`Blick von hinten: Schräglage ${number(Math.abs(lean), 0)} Grad`}>
      <line className="road" x1={-1150} x2={1150} y1={0} y2={0} />
      <line className="plumb" x1={0} x2={0} y1={0} y2={-1380} />
      <g transform={`rotate(${lean})`}>
        <rect className="tyre" x={-98} y={-2 * radius} width={196} height={2 * radius} rx={95} />
        <path className="frame" d={`M-70 ${-radius - 60}L-150 ${-peg}L-130 -830H130L150 ${-peg}L70 ${-radius - 60}Z`} />
        <line className="frame" x1={-330} x2={330} y1={-bar} y2={-bar} />
        <g className="rider">
          <path d={`M${q(f.hip)}L290 -640L190 ${-peg}M${q(f.hip)}L-290 -640L-190 ${-peg}`} />
          <path d={`M${q(right)}L330 ${-bar}M${q(left)}L-330 ${-bar}`} />
          <path className="torso" d={`M${q(f.hip)}L${q(f.neck)}`} /><path className="torso" d={`M${q(right)}L${q(left)}`} /><circle cx={-f.head[1]} cy={-f.head[2]} r={120} />
        </g>
      </g>
      <text x={-1120} y={80}>von hinten</text>
    </svg>
  )
}
