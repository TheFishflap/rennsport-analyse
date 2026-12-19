import { useEffect, useMemo, useRef, useState } from 'react'
import { alignedTrack } from '../core/align.ts'
import { findRole, linspace, positions } from '../core/signal.ts'
import type { Channel } from '../core/types.ts'
import { css } from './Strip.tsx'
import { cursor, number, seriesFor, timesFor, type Axis, type Pick } from './model.ts'

interface Props {
  picks: Pick[]
  axis: Axis
  range: [number, number]
  channel: Channel | undefined
  theme: string
}
const N = 1600
const PAD = 20

/**
 * Streckenkarte: Fahrlinien in Rundenfarbe oder Referenzrunde nach Kanalwert gefärbt; Punkte am Cursor.
 * Der Kurs bleibt beim Vergrößern der Diagramme stehen, der gewählte Abschnitt wird hervorgehoben.
 */
export function TrackMap({ picks, axis, range, channel, theme }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const base = useRef<HTMLCanvasElement>(null)
  const top = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [follow, setFollow] = useState(false)

  const paths = useMemo(() => {
    const xs = linspace(0, axis.max, N)
    const ref = picks[0]
    const lat = ref && findRole(ref.session, 'lat')
    const lon = ref && findRole(ref.session, 'lon')
    if (!ref || !lat || !lon) return null
    let origin: { lat: number; lon: number } | undefined
    const out = picks.map((p) => {
      const t = timesFor(p, axis, xs)
      const q = positions(p.session, t, 1, origin)
      origin ??= q?.origin
      const drift = axis.mode === 'dist' && p !== ref ? alignedTrack(ref.session, ref.lap, p.session, p.lap)?.drift : undefined
      if (q && drift) { q.x.forEach((_, i) => { q.x[i]! -= drift.x; q.y[i]! -= drift.y }) }
      return q && { pick: p, x: q.x, y: q.y, t, drift: drift ? Math.hypot(drift.x, drift.y) : 0 }
    })
    const first = out[0]
    if (!first) return null
    // Steht das Fahrzeug, zeigt GPS nur Rauschen.
    const box = extent(first, 0, N - 1)
    if (box.w + box.h < 100) return null
    return { xs, aspect: box.w / Math.max(1, box.h), laps: out.filter((p) => p !== null), values: channel ? seriesFor(ref, xs, first.t, channel) : null }
  }, [picks, axis, channel])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const o = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    o.observe(el)
    return () => o.disconnect()
  }, [paths === null])

  const zoomed = range[0] > 0 || range[1] < axis.max
  const view = useMemo(() => {
    if (!paths || size.w === 0) return null
    const a = Math.max(0, Math.floor((range[0] / axis.max) * (N - 1)))
    const b = Math.min(N - 1, Math.ceil((range[1] / axis.max) * (N - 1)))
    const e = follow ? extent(paths.laps[0]!, a, b) : extent(paths.laps[0]!, 0, N - 1)
    const k = Math.min((size.w - 2 * PAD) / Math.max(20, e.w), (size.h - 2 * PAD) / Math.max(20, e.h))
    const { cx, cy } = e
    return { a, b, px: (v: number) => size.w / 2 + (v - cx) * k, py: (v: number) => size.h / 2 - (v - cy) * k }
  }, [paths, size, range, axis, follow])

  const scale = useMemo(() => {
    const v = (paths?.values ?? []).filter((n): n is number => n !== null)
    return v.length ? { lo: Math.min(...v), hi: Math.max(...v) } : null
  }, [paths])

  useEffect(() => {
    const ctx = prepare(base.current, size)
    if (!ctx || !paths || !view) return
    const ramp = Array.from({ length: 7 }, (_, i) => css(`--ramp-${i}`))
    ctx.lineCap = ctx.lineJoin = 'round'
    const trace = (x: Float64Array, y: Float64Array, a: number, b: number) => {
      ctx.beginPath()
      for (let i = a; i <= b; i++) ctx.lineTo(view.px(x[i]!), view.py(y[i]!))
      ctx.stroke()
    }
    const ref = paths.laps[0]!
    ctx.strokeStyle = css('--line')
    ctx.lineWidth = 11
    trace(ref.x, ref.y, 0, N - 1)
    const { a, b } = view
    if (paths.values && scale) {
      // Zusammenhängende Abschnitte gleicher Farbstufe in einem Zug zeichnen.
      ctx.lineWidth = 5
      const step = (i: number) => Math.min(6, Math.max(0, Math.floor((((paths.values![i] ?? scale.lo) - scale.lo) / (scale.hi - scale.lo || 1)) * 7)))
      for (let i = a; i < b; ) {
        const s = step(i)
        let j = i + 1
        while (j < b && step(j) === s) j++
        ctx.strokeStyle = ramp[s]!
        trace(ref.x, ref.y, i, j)
        i = j
      }
    }
    if (!paths.values) {
      for (const l of [...paths.laps].reverse()) {
        ctx.lineWidth = 2
        ctx.strokeStyle = css(`--lap-${l.pick.slot}`)
        trace(l.x, l.y, a, b)
      }
    }
    // Start/Ziel quer zur Fahrtrichtung, daneben ein Pfeil in Fahrtrichtung
    const along = Math.atan2(view.py(ref.y[4]!) - view.py(ref.y[0]!), view.px(ref.x[4]!) - view.px(ref.x[0]!))
    const ang = along + Math.PI / 2
    const [sx, sy] = [view.px(ref.x[0]!), view.py(ref.y[0]!)]
    ctx.strokeStyle = css('--ink')
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(sx - Math.cos(ang) * 9, sy - Math.sin(ang) * 9)
    ctx.lineTo(sx + Math.cos(ang) * 9, sy + Math.sin(ang) * 9)
    ctx.stroke()
    ctx.save()
    ctx.translate(sx, sy)
    ctx.rotate(along)
    ctx.fillStyle = css('--ink')
    ctx.beginPath()
    for (const [x, y] of [[8, -14], [17, -10], [8, -6]] as const) ctx.lineTo(x, y)
    ctx.fill()
    ctx.restore()
  }, [paths, view, size, scale, theme])

  useEffect(() => {
    const draw = () => {
      const ctx = prepare(top.current, size)
      const at = cursor.get()
      if (!ctx || !paths || !view || at === null) return
      const i = Math.round((at / axis.max) * (N - 1))
      if (i < 0 || i >= N) return
      for (const l of [...paths.laps].reverse()) {
        ctx.beginPath()
        ctx.arc(view.px(l.x[i]!), view.py(l.y[i]!), 6, 0, 7)
        ctx.fillStyle = css(`--lap-${l.pick.slot}`)
        ctx.strokeStyle = css('--surface')
        ctx.lineWidth = 2
        ctx.fill()
        ctx.stroke()
      }
    }
    draw()
    return cursor.subscribe(draw)
  }, [paths, view, size, axis, theme])

  if (!paths) return <div className="map empty"><p>Diese Auswahl enthält keine GPS-Fahrspur.</p></div>

  const pick = (e: React.PointerEvent) => {
    if (!view) return
    const r = box.current!.getBoundingClientRect()
    const [mx, my] = [e.clientX - r.left, e.clientY - r.top]
    const { x, y } = paths.laps[0]!
    let best = -1
    let dist = 40 ** 2
    for (let i = 0; i < N; i++) {
      const d = (view.px(x[i]!) - mx) ** 2 + (view.py(y[i]!) - my) ** 2
      if (d < dist) { dist = d; best = i }
    }
    if (best >= 0) cursor.set(paths.xs[best]!)
  }

  return (
    <div className="map">
      {zoomed && (
        <div className="seg" role="group" aria-label="Kartenausschnitt">
          <button aria-pressed={!follow} onClick={() => setFollow(false)}>Ganze Strecke</button>
          <button aria-pressed={follow} onClick={() => setFollow(true)}>Abschnitt</button>
        </div>
      )}
      <div ref={box} className="map-canvas" style={{ aspectRatio: Math.min(4, Math.max(0.8, paths.aspect * 0.9)) }} onPointerMove={pick}>
        <canvas ref={base} role="img" aria-label="Streckenkarte mit Fahrlinien" />
        <canvas ref={top} aria-hidden="true" />
      </div>
      {paths.laps.some((l) => l.drift > 0.2) && (
        <p className="hint drift">GPS-Versatz zur Referenz herausgerechnet: {paths.laps.filter((l) => l.drift > 0.2).map((l) => `${l.pick.lap.label} ${number(l.drift, 1)} m`).join(', ')}</p>
      )}
      {channel && scale && (
        <div className="ramp">
          <span>{channel.name} {channel.unit && `(${channel.unit})`}</span>
          <div><b>{number(scale.lo)}</b><i /><b>{number(scale.hi)}</b></div>
        </div>
      )}
    </div>
  )
}

function extent(p: { x: Float64Array; y: Float64Array }, a: number, b: number) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (let i = a; i <= b; i++) {
    x0 = Math.min(x0, p.x[i]!); x1 = Math.max(x1, p.x[i]!)
    y0 = Math.min(y0, p.y[i]!); y1 = Math.max(y1, p.y[i]!)
  }
  return { w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }
}

export function prepare(c: HTMLCanvasElement | null, size: { w: number; h: number }): CanvasRenderingContext2D | null {
  if (!c || size.w === 0) return null
  const r = devicePixelRatio || 1
  c.width = size.w * r
  c.height = size.h * r
  const ctx = c.getContext('2d')!
  ctx.scale(r, r)
  return ctx
}
