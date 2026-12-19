import type { ReactNode } from 'react'
import type { Cg, State } from '../core/geometry.ts'
import { number } from './model.ts'

const RAD = Math.PI / 180
export interface Layer { name: string; state: State; /** Wie weit die Gabel eingetaucht ist (mm). */ front: number; /** Schwerpunkt mit Fahrer. */ both: Cg | null; tone: 0 | 1 }
export type Extra = 'load' | 'squat' | 'force'
interface Point { x: number; h: number; label: string; main?: boolean }

/** Seitenansicht maßstäblich auf der Straße, Fahrtrichtung rechts. Mehrere Stände liegen übereinander, der letzte ist der betrachtete. */
export function Chassis({ layers, points = [], show = [], children }: { layers: Layer[]; points?: Point[]; show?: readonly Extra[]; children?: ReactNode }) {
  const G = 1180
  const y = (h: number) => G - h
  const s = layers[layers.length - 1]!.state
  const both = layers[layers.length - 1]!.both
  const left = -s.radiusRear - 60
  const width = s.wheelbase + s.radiusRear + s.radiusFront + 420
  const text = `Seitenansicht: Lenkkopfwinkel ${number(s.rake, 1)} Grad, Nachlauf ${number(s.trail, 0)} Millimeter, Radstand ${number(s.wheelbase, 0)} Millimeter`
  return (
    <svg className="bike chassis" viewBox={children ? `${left} -240 ${width} ${G + 260}` : `${left} 0 ${width} ${G + 110}`} role="img" aria-label={text}>
      <defs><marker id="head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M1 1L9 5L1 9" /></marker></defs>
      <line className="road" x1={left} x2={left + width} y1={G} y2={G} />
      {layers.map((l) => <Bike key={l.name} layer={l} y={y} />)}
      {show.length > 0 && layers.map((l) => <Lines key={l.name} layer={l} y={y} show={show} label={l === layers[layers.length - 1]} />)}
      {show.includes('force') && both && (
        <g className="force" aria-hidden="true">
          <line x1={both.x} y1={y(both.h)} x2={both.x - 260} y2={y(both.h)} markerEnd="url(#head)" /><line x1={both.x} y1={y(both.h)} x2={both.x} y2={y(both.h - 230)} markerEnd="url(#head)" />
          <line x1={0} y1={G} x2={260} y2={G} markerEnd="url(#head)" /><line x1={0} y1={G} x2={0} y2={y(250)} markerEnd="url(#head)" />
        </g>
      )}
      {children}
      {!children && <>
        <text x={s.wheelbase + s.trail / 2} y={G + 76} textAnchor="middle">Nachlauf {number(s.trail, 0)} mm</text>
        <text x={s.wheelbase * 0.42} y={G + 76} textAnchor="middle">Radstand {number(s.wheelbase, 0)} mm</text>
      </>}
      {points.map((p) => <g key={p.label} className={p.main ? 'cg main' : 'cg'}><circle cx={p.x} cy={y(p.h)} r={22} /><path d={`M${p.x - 34} ${y(p.h)}h68M${p.x} ${y(p.h) - 34}v68`} /><text x={p.x + 46} y={y(p.h) + 13}>{p.label}</text></g>)}
    </svg>
  )
}

function Bike({ layer: { state: s, front, tone }, y }: { layer: Layer; y: (h: number) => number }) {
  const up = { x: -Math.sin(s.rake * RAD), h: Math.cos(s.rake * RAD) }
  const steer = (h: number) => s.wheelbase + s.trail - h * Math.tan(s.rake * RAD)
  const top = { x: s.wheelbase + up.x * (560 - front), h: s.radiusFront + up.h * (560 - front) }
  const head = { x: steer(top.h + 20), h: top.h + 20 }
  return (
    <g className={`layer tone-${tone}`}>
      <circle className="wheel" cx={0} cy={y(s.radiusRear)} r={s.radiusRear - 5} /><circle className="wheel" cx={s.wheelbase} cy={y(s.radiusFront)} r={s.radiusFront - 5} />
      <path className="frame" d={`M${head.x} ${y(head.h)}L${s.pivot.x + 50} ${y(s.pivot.h + 330)}L${s.pivot.x} ${y(s.pivot.h)}L${head.x + 20} ${y(head.h - 190)}`} />
      <line className="arm" x1={0} y1={y(s.radiusRear)} x2={s.pivot.x} y2={y(s.pivot.h)} /><circle className="pivot" cx={s.pivot.x} cy={y(s.pivot.h)} r={13} />
      <line className="fork" x1={s.wheelbase} y1={y(s.radiusFront)} x2={top.x} y2={y(top.h)} />
      <line className="axis" x1={steer(head.h + 70)} y1={y(head.h + 70)} x2={steer(0)} y2={y(0)} />
      {s.chain && s.sprocket && <>
        <circle className="chain" cx={0} cy={y(s.radiusRear)} r={s.chain.large} /><circle className="chain" cx={s.sprocket.x} cy={y(s.sprocket.h)} r={s.chain.small} />
        {s.chain.runs.map(([a, b], i) => <line key={i} className="chain" x1={a.x} y1={y(a.h)} x2={b.x} y2={y(b.h)} />)}
      </>}
    </g>
  )
}

/** Kraftlinie aus Schwinge und Kettenzug gegen die Linie der Lastverlagerung, beide ab Aufstandspunkt hinten. */
function Lines({ layer: { state: s, both, tone }, y, show, label }: { layer: Layer; y: (h: number) => number; show: readonly Extra[]; label: boolean }) {
  const end = s.wheelbase
  const squat = show.includes('squat') && s.squatSlope !== null && s.squatSlope * end
  const load = show.includes('load') && both && (both.h / s.wheelbase) * end
  const meet = squat && s.chain?.meet
  return (
    <g className={`tone-${tone}`}>
      {load && <line className="load" x1={0} y1={y(0)} x2={end} y2={y(load)} />}
      {squat && <line className="squat" x1={0} y1={y(0)} x2={end} y2={y(squat)} />}
      {meet && meet.x > s.pivot.x && meet.x < end && <path className="meet" d={`M${s.pivot.x} ${y(s.pivot.h)}L${meet.x} ${y(meet.h)}L${s.chain!.runs[0]![1].x} ${y(s.chain!.runs[0]![1].h)}`} />}
      {label && load && <text x={end + 20} y={y(load) + (squat && squat > load ? 46 : -8)}>Lastverlagerung</text>}
      {label && squat && <text x={end + 20} y={y(squat) + (load && squat <= load ? 46 : -8)}>Kettenzug</text>}
    </g>
  )
}
