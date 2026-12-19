import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import uPlot from 'uplot'
import 'uplot/dist/uPlot.min.css'
import { cursor, number, useCursor } from './model.ts'

export interface Line {
  label: string
  /** CSS-Variable der Serie, z. B. --lap-0 */
  color: string
  y: (number | null)[]
}

interface Props {
  title: string
  unit: string
  x: Float64Array
  lines: Line[]
  height: number
  theme: string
  /** Beschriftung der x-Achse; ohne Angabe bleibt die Achse leer (gestapelte Streifen). */
  xLabel?: string
  xUnit: string
  zeroLine?: boolean
  /** Streifen mit demselben Schlüssel teilen sich den Cursor; null = eigener Cursor. */
  shared?: boolean
  onZoom?: (range: [number, number] | null) => void
  actions?: ReactNode
  note?: string
}

export const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

export function Strip({ title, unit, x, lines, height, theme, xLabel, xUnit, zeroLine, shared = true, onZoom, actions, note }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const plot = useRef<uPlot | null>(null)
  const zoom = useRef(onZoom)
  useEffect(() => { zoom.current = onZoom })

  useLayoutEffect(() => {
    const el = host.current!
    const grid = { stroke: css('--grid'), width: 1 }
    const font = `11px ${getComputedStyle(el).fontFamily}`
    let fromMouse = false
    const u = new uPlot(
      {
        width: el.clientWidth || 600,
        height,
        legend: { show: false },
        padding: [8, 24, xLabel ? 0 : 4, 0],
        scales: { x: { time: false, range: [x[0]!, x[x.length - 1]!] } },
        cursor: {
          y: false,
          points: { size: 7, width: 2, stroke: css('--surface'), fill: (_u, i) => css(lines[i - 1]?.color ?? '--ink') },
          drag: { x: !!onZoom, y: false, setScale: false },
        },
        axes: [
          { stroke: css('--ink-2'), font, grid, ticks: { show: false }, size: xLabel ? 24 : 0, values: (_u, v) => (xLabel ? v.map((n) => `${n.toLocaleString('de-DE')}${n === v[v.length - 1] ? ` ${xUnit}` : ''}`) : v.map(() => '')) },
          { stroke: css('--ink-2'), font, grid, ticks: { show: false }, size: 52, space: 26, values: (_u, v) => v.map((n) => n.toLocaleString('de-DE')) },
        ],
        series: [{}, ...lines.map((l) => ({ stroke: css(l.color), width: 1.5, points: { show: false } }))],
        hooks: {
          setCursor: [(p) => {
            if (!shared || !fromMouse || (p.cursor.left ?? -1) < 0) return
            cursor.set(p.posToVal(p.cursor.left!, 'x'))
          }],
          setSelect: [(p) => {
            if (p.select.width < 4) return
            const a = p.posToVal(p.select.left, 'x')
            const b = p.posToVal(p.select.left + p.select.width, 'x')
            p.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false)
            zoom.current?.([a, b])
          }],
          drawAxes: [(p) => {
            if (!zeroLine) return
            const y = p.valToPos(0, 'y', true)
            if (y < p.bbox.top || y > p.bbox.top + p.bbox.height) return
            p.ctx.fillStyle = css('--ink-2')
            p.ctx.fillRect(p.bbox.left, y, p.bbox.width, devicePixelRatio)
          }],
        },
      },
      [x, ...lines.map((l) => l.y)] as uPlot.AlignedData,
      el,
    )
    plot.current = u
    const enter = () => { fromMouse = true }
    const leave = () => { fromMouse = false }
    const reset = () => zoom.current?.(null)
    u.over.addEventListener('mouseenter', enter)
    u.over.addEventListener('mouseleave', leave)
    u.over.addEventListener('dblclick', reset)

    // Fremde Streifen, Karte und Pfeiltasten bewegen den Cursor über den gemeinsamen Speicher.
    const follow = () => {
      const at = cursor.get()
      if (fromMouse) return
      const inside = at !== null && at >= x[0]! && at <= x[x.length - 1]!
      u.setCursor({ left: inside ? u.valToPos(at, 'x') : -10, top: inside ? 0 : -10 }, false)
    }
    const stop = shared ? cursor.subscribe(follow) : undefined
    if (shared) follow()
    const size = new ResizeObserver(() => { if (el.clientWidth > 0 && el.clientWidth !== u.width) u.setSize({ width: el.clientWidth, height }) })
    size.observe(el)
    return () => { stop?.(); size.disconnect(); u.destroy(); plot.current = null }
  }, [x, lines, height, theme, xLabel, xUnit, zeroLine, shared, !!onZoom])

  return (
    <section className="strip">
      <header>
        <h3>{title}{unit && <span className="unit">{unit}</span>}</h3>
        {shared ? <Readout x={x} lines={lines} /> : <Legend lines={lines} />}
        {note && <span className="hint">{note}</span>}
        {actions}
      </header>
      <div ref={host} className="plot" role="img" aria-label={`${title} über ${xLabel ?? xUnit}, ${lines.map((l) => l.label).join(', ')}`} />
    </section>
  )
}

function Readout({ x, lines }: { x: Float64Array; lines: Line[] }) {
  const at = useCursor()
  const i = at === null ? -1 : Math.round(((at - x[0]!) / (x[x.length - 1]! - x[0]!)) * (x.length - 1))
  // Feste Stellenzahl je Streifen, sonst springt die Anzeige beim Bewegen.
  const digits = useMemo(() => {
    let top = 0
    for (const l of lines) for (const v of l.y) if (v !== null && Math.abs(v) > top) top = Math.abs(v)
    return top >= 1000 ? 0 : top >= 20 ? 1 : top >= 5 ? 2 : 3
  }, [lines])
  return (
    <ul className="readout">
      {lines.map((l) => (
        <li key={l.label} title={l.label}>
          <i style={{ background: `var(${l.color})` }} />
          <b>{number(l.y[i], digits)}</b>
          <span>{l.label}</span>
        </li>
      ))}
    </ul>
  )
}

export function Legend({ lines }: { lines: Pick<Line, 'label' | 'color'>[] }) {
  return (
    <ul className="readout">
      {lines.map((l) => <li key={l.label}><i style={{ background: `var(${l.color})` }} /><span>{l.label}</span></li>)}
    </ul>
  )
}
