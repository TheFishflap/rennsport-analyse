import { useEffect, useMemo, useRef, useState } from 'react'
import { css, Legend } from './Strip.tsx'
import { prepare } from './TrackMap.tsx'
import { number } from './model.ts'

export interface Cloud {
  label: string
  color: string
  x: (number | null)[]
  y: (number | null)[]
}
const PAD = { l: 56, r: 12, t: 12, b: 38 }

/** XY-Diagramm; der nächstgelegene Punkt zeigt seine Werte. */
export function Scatter({ clouds, xLabel, yLabel, theme }: { clouds: Cloud[]; xLabel: string; yLabel: string; theme: string }) {
  const box = useRef<HTMLDivElement>(null)
  const ref = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [hit, setHit] = useState<{ c: Cloud; i: number; px: number; py: number } | null>(null)

  useEffect(() => {
    const o = new ResizeObserver(() => setSize({ w: box.current!.clientWidth, h: box.current!.clientHeight }))
    o.observe(box.current!)
    return () => o.disconnect()
  }, [])
  useEffect(() => setHit(null), [clouds])

  const s = useMemo(() => {
    const range = (k: 'x' | 'y') => {
      let lo = Infinity, hi = -Infinity
      for (const c of clouds) for (const v of c[k]) if (v !== null) { lo = Math.min(lo, v); hi = Math.max(hi, v) }
      if (lo > hi) return null
      const t = ticks(lo, hi)
      return { lo: Math.min(lo, t[0]!), hi: Math.max(hi, t[t.length - 1]!), t }
    }
    const x = range('x')
    const y = range('y')
    if (!x || !y || size.w === 0) return null
    return {
      x, y,
      px: (v: number) => PAD.l + ((v - x.lo) / (x.hi - x.lo || 1)) * (size.w - PAD.l - PAD.r),
      py: (v: number) => size.h - PAD.b - ((v - y.lo) / (y.hi - y.lo || 1)) * (size.h - PAD.t - PAD.b),
    }
  }, [clouds, size])

  useEffect(() => {
    const ctx = prepare(ref.current, size)
    if (!ctx || !s) return
    ctx.font = `11px ${getComputedStyle(box.current!).fontFamily}`
    ctx.fillStyle = css('--ink-2')
    ctx.strokeStyle = css('--grid')
    ctx.textAlign = 'center'
    for (const v of s.x.t) {
      const p = Math.round(s.px(v)) + 0.5
      ctx.beginPath(); ctx.moveTo(p, PAD.t); ctx.lineTo(p, size.h - PAD.b); ctx.stroke()
      ctx.fillText(v.toLocaleString('de-DE'), p, size.h - PAD.b + 14)
    }
    ctx.fillText(xLabel, PAD.l + (size.w - PAD.l - PAD.r) / 2, size.h - 6)
    ctx.textAlign = 'right'
    for (const v of s.y.t) {
      const p = Math.round(s.py(v)) + 0.5
      ctx.beginPath(); ctx.moveTo(PAD.l, p); ctx.lineTo(size.w - PAD.r, p); ctx.stroke()
      ctx.fillText(v.toLocaleString('de-DE'), PAD.l - 6, p + 4)
    }
    ctx.globalAlpha = 0.5
    for (const c of [...clouds].reverse()) {
      ctx.fillStyle = css(c.color)
      for (let i = 0; i < c.x.length; i++) if (c.x[i] !== null && c.y[i] !== null) ctx.fillRect(s.px(c.x[i]!) - 1.25, s.py(c.y[i]!) - 1.25, 2.5, 2.5)
    }
  }, [clouds, s, size, theme, xLabel])

  const move = (e: React.PointerEvent) => {
    if (!s) return
    const r = box.current!.getBoundingClientRect()
    const [mx, my] = [e.clientX - r.left, e.clientY - r.top]
    let best: typeof hit = null
    let dist = 30 ** 2
    for (const c of clouds) for (let i = 0; i < c.x.length; i++) {
      if (c.x[i] === null || c.y[i] === null) continue
      const [px, py] = [s.px(c.x[i]!), s.py(c.y[i]!)]
      const d = (px - mx) ** 2 + (py - my) ** 2
      if (d < dist) { dist = d; best = { c, i, px, py } }
    }
    setHit(best)
  }

  return (
    <section className="strip">
      <header><h3>{yLabel} <span className="unit">über {xLabel}</span></h3><Legend lines={clouds} /></header>
      <div ref={box} className="scatter" onPointerMove={move} onPointerLeave={() => setHit(null)}>
        <canvas ref={ref} role="img" aria-label={`${yLabel} über ${xLabel}`} />
        {hit && (
          <>
            <i className="dot" style={{ left: hit.px, top: hit.py, background: `var(${hit.c.color})` }} />
            <div className="tip" style={hit.px > size.w / 2 ? { right: size.w - hit.px + 12, top: hit.py } : { left: hit.px + 12, top: hit.py }}>
              <b>{number(hit.c.x[hit.i])}</b> <span>{xLabel}</span><br />
              <b>{number(hit.c.y[hit.i])}</b> <span>{yLabel}</span><br />
              <span>{hit.c.label}</span>
            </div>
          </>
        )}
        {!s && size.w > 0 && <p className="empty">Für diese Kanäle liegen keine Werte vor.</p>}
      </div>
    </section>
  )
}

export function ticks(lo: number, hi: number, want = 6): number[] {
  const raw = (hi - lo || 1) / want
  const p = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].find((m) => m * p >= raw)! * p
  const out: number[] = []
  for (let v = Math.floor(lo / step); v * step < hi + step * 0.999; v++) out.push(Number((v * step).toPrecision(10)))
  return out
}
