import type { ReactNode } from 'react'
import { measured, solve, type Resolved } from '../core/geometry.ts'
import type { LogValue, SetupValues } from '../core/setup.ts'
import { number } from './model.ts'

const RAD = Math.PI / 180
interface Props { values: SetupValues; log: LogValue[]; resolved: Resolved; active: string | null; onPick: (key: string) => void }

/**
 * Vermessungsskizze des ausgefederten Motorrads, maßstäblich. Jedes Maß steht an seiner Stelle:
 * eingetragen, errechnet („=“) oder offen („?“). Für offene Maße zeichnet sie mit üblichen Werten.
 */
export function Sketch({ values, log, resolved, active, onPick }: Props) {
  const g = measured(values, log)
  const s = solve(g, 0, 0)
  const G = 1020 // Straße
  const y = (h: number) => G - h
  const [R, r, wb] = [g.radiusRear, g.radiusFront, g.wheelbase]
  const steer = (h: number) => ({ x: wb + s.trail - h * Math.tan(g.rake * RAD), y: y(h) })
  const { pivot } = s
  const sprocket = s.sprocket ?? { x: pivot.x + 80, h: pivot.h + 10 }
  const foot = { x: wb - g.offset * Math.cos(g.rake * RAD), y: y(r - g.offset * Math.sin(g.rake * RAD)) } // Lot der Vorderachse auf die Lenkachse
  const head = steer(880)
  const cg = { x: (wb * (g.frontShare ?? 52)) / 100, h: g.cgHeight ?? 600 }
  const arm = { x: pivot.x / g.armLength, y: -(pivot.h - R) / g.armLength } // Richtung der Schwinge im Bild
  const up = { x: arm.y * 110, y: -arm.x * 110 }

  const text = (key: string, digits: number, unit: string) => {
    const own = values[key]
    const v = typeof own === 'number' && !resolved.bad.includes(key) ? own : resolved.derived[key]
    const state = resolved.bad.includes(key) ? 'bad' : own !== undefined ? 'own' : v !== undefined ? 'auto' : 'open'
    return { state, value: resolved.bad.includes(key) ? 'unmöglich' : v === undefined ? '?' : `${state === 'auto' ? '= ' : ''}${number(v, Number.isInteger(v) ? 0 : digits)}${unit}` }
  }
  /** Ein Maß: Linien und Beschriftung. Anklicken springt ins Feld. */
  const dim = (key: string, name: string, unit: string, digits: number, at: [number, number], anchor: 'start' | 'middle' | 'end', lines: ReactNode) => {
    const t = text(key, digits, unit)
    return (
      <g key={key} className={`dim ${t.state}${active === key ? ' active' : ''}`} role="button" tabIndex={0} aria-label={`${name}: ${t.state === 'open' ? 'fehlt' : t.value}`} onClick={() => onPick(key)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(key) } }}>
        {lines}<text x={at[0]} y={at[1]} textAnchor={anchor}><tspan className="name">{name} </tspan><tspan className="value">{t.value}</tspan></text>
      </g>
    )
  }
  const line = (x1: number, y1: number, x2: number, y2: number, ends = true) => <line x1={x1} y1={y1} x2={x2} y2={y2} markerStart={ends ? 'url(#tick)' : undefined} markerEnd={ends ? 'url(#tick)' : undefined} />
  const arc = (cx: number, cy: number, radius: number, from: number, to: number) => {
    const p = (a: number) => `${cx + radius * Math.cos(a * RAD)} ${cy - radius * Math.sin(a * RAD)}`
    return <path d={`M${p(from)}A${radius} ${radius} 0 0 0 ${p(to)}`} />
  }
  const right = wb + r + 40

  return (
    <svg className="bike sketch" viewBox={`${-R - 60} 0 ${wb + R + r + 500} ${G + 210}`} role="group" aria-label="Vermessungsskizze des Motorrads">
      <defs><marker id="tick" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" markerUnits="strokeWidth" orient="auto"><path d="M5 0V10" /></marker></defs>
      <line className="road" x1={-R - 60} x2={wb + r + 60} y1={G} y2={G} />
      <circle className="wheel" cx={0} cy={y(R)} r={R - 6} /><circle className="wheel" cx={wb} cy={y(r)} r={r - 6} />
      <path className="frame" d={`M0 ${y(R)}L${pivot.x} ${y(pivot.h)}L${head.x} ${head.y}L${pivot.x - 40} ${y(pivot.h + 330)}Z`} />
      <circle className="sprocket" cx={sprocket.x} cy={y(sprocket.h)} r={38} /><circle className="sprocket" cx={0} cy={y(R)} r={104} />
      <line className="fork" x1={wb} y1={y(r)} x2={wb - 560 * Math.sin(g.rake * RAD)} y2={y(r + 560 * Math.cos(g.rake * RAD))} />
      <line className="axis" x1={steer(960).x} y1={steer(960).y} x2={steer(0).x} y2={G} />

      {dim('wheelbase', 'Radstand', ' mm', 0, [wb / 2, G + 160], 'middle', <>{line(0, G + 180, wb, G + 180)}{line(0, G + 20, 0, G + 195, false)}{line(wb, G + 20, wb, G + 195, false)}</>)}
      {dim('trail', 'Nachlauf', ' mm', 1, [wb + s.trail + 30, G + 80], 'start', line(wb, G + 60, wb + s.trail, G + 60))}
      {dim('rake', 'Lenkkopfwinkel', '°', 1, [steer(620).x + 120, y(900)], 'start', <>{line(steer(620).x, y(620), steer(620).x, y(930), false)}{arc(steer(620).x, y(620), 270, 90, 90 + g.rake)}</>)}
      {dim('offset', 'Gabelversatz', ' mm', 1, [right, y(r + 150)], 'start', <>{line(foot.x, foot.y, wb, y(r))}{line(wb, y(r), right - 10, y(r + 140), false)}</>)}
      {dim('radiusFront', 'Radius vorn', ' mm', 0, [right, y(r * 0.45)], 'start', <>{line(wb, y(r), wb + r * Math.cos(25 * RAD), y(r - r * Math.sin(25 * RAD)))}</>)}
      {dim('radiusRear', 'Radius hinten', ' mm', 0, [-R * 0.1, y(R * 0.24)], 'middle', line(0, y(R), -R * Math.cos(35 * RAD), y(R - R * Math.sin(35 * RAD))))}
      {dim('armLength', 'Schwinge', ' mm', 0, [pivot.x / 2 + up.x * 1.3 - 30, y((R + pivot.h) / 2) + up.y * 1.3], 'middle', <>{line(up.x, y(R) + up.y, pivot.x + up.x, y(pivot.h) + up.y)}{line(0, y(R), up.x * 1.1, y(R) + up.y * 1.1, false)}{line(pivot.x, y(pivot.h), pivot.x + up.x * 1.1, y(pivot.h) + up.y * 1.1, false)}</>)}
      {dim('armAngle', 'Winkel', '°', 1, [pivot.x - 24, y(R) + 54], 'end', <>{line(0, y(R), 400, y(R), false)}{arc(0, y(R), 360, 0, g.armAngle)}</>)}
      {dim('pivotHeight', 'Lagerhöhe', ' mm', 0, [pivot.x + 22, y(90)], 'start', line(pivot.x, G, pivot.x, y(pivot.h)))}
      {dim('sprocketX', 'Ritzel vor', ' mm', 0, [sprocket.x + 70, y(sprocket.h) + 66], 'start', line(pivot.x, y(pivot.h) + 56, sprocket.x, y(pivot.h) + 56))}
      {dim('sprocketY', 'über Lager', ' mm', 0, [sprocket.x + 70, y(sprocket.h) + 132], 'start', null)}
      {dim('cgHeight', 'Schwerpunkt', ' mm', 0, [cg.x + 50, y(cg.h) - 20], 'start', <><circle cx={cg.x} cy={y(cg.h)} r={22} /><path d={`M${cg.x - 34} ${y(cg.h)}h68M${cg.x} ${y(cg.h) - 34}v68`} /></>)}
      {dim('teethFront', 'Ritzel', ' Z', 0, [sprocket.x + 70, y(sprocket.h)], 'start', null)}
      {dim('teethRear', 'Kettenrad', ' Z', 0, [0, y(R) + 152], 'middle', null)}
      {dim('loadRear', 'Last hinten', ' kg', 1, [-30, G + 80], 'end', <path d={`M0 ${G + 60}V${G + 12}m-14 18l14 -18l14 18`} />)}
      {dim('loadFront', 'Last vorn', ' kg', 1, [wb - 30, G + 80], 'end', <path d={`M${wb - 14} ${G + 30}l14 -18l14 18`} />)}
    </svg>
  )
}

/** Zweite Wägung: Hinterrad steht erhöht, abgelesen wird nur vorn. */
export function WeighSketch({ values, log }: { values: SetupValues; log: LogValue[] }) {
  const g = measured(values, log)
  const raise = typeof values['raise'] === 'number' ? Math.min(900, Math.max(50, values['raise'])) : 500
  const G = 1150
  const x = Math.sqrt(g.wheelbase ** 2 - (raise + g.radiusRear - g.radiusFront) ** 2)
  const show = (k: string, unit: string) => (typeof values[k] === 'number' ? `${number(values[k], 1).replace(',0', '')} ${unit}` : `? ${unit}`)
  const rear = G - raise - g.radiusRear
  return (
    <svg className="bike sketch small" viewBox={`${-g.radiusRear - 20} ${rear - g.radiusRear - 20} ${x + g.radiusRear + g.radiusFront + 60} ${G + 130 - rear + g.radiusRear}`} role="img" aria-label={`Zweite Wägung: Hinterrad ${show('raise', 'mm')} angehoben, Last vorn ${show('loadRaised', 'kg')}`}>
      <line className="road" x1={-g.radiusRear - 20} x2={x + g.radiusFront + 40} y1={G} y2={G} />
      <rect className="block" x={-190} y={G - raise} width={380} height={raise} /><rect className="block" x={x - 170} y={G} width={340} height={26} />
      <circle className="wheel" cx={0} cy={rear} r={g.radiusRear - 6} /><circle className="wheel" cx={x} cy={G - g.radiusFront} r={g.radiusFront - 6} />
      <path className="frame" d={`M0 ${rear}L${x * 0.42} ${rear + 60}L${x - 60} ${G - g.radiusFront - 420}L${x} ${G - g.radiusFront}`} />
      <text x={0} y={G - raise / 2 + 18} textAnchor="middle">{show('raise', 'mm')}</text><text x={x} y={G + 100} textAnchor="middle">{show('loadRaised', 'kg')}</text>
    </svg>
  )
}
