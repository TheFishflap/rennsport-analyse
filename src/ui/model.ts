import { useSyncExternalStore } from 'react'
import type { Channel, Lap, Session } from '../core/types.ts'
import { alignedTrack } from '../core/align.ts'
import { lapTrack, linspace, sampleAt, timesAtDistance } from '../core/signal.ts'

export type XMode = 'dist' | 'time'

/** Eine zum Vergleich gewählte Runde; die Farbe hängt am Platz und bleibt, wenn andere wegfallen. */
export interface Pick {
  session: Session
  lap: Lap
  slot: number
}
export const MAX_PICKS = 3

export interface Axis {
  mode: XMode
  max: number
  /** Referenzrunde, auf deren Weg sich alle anderen beziehen. */
  ref?: Pick
}

/** x-Achse des Vergleichs. Ohne Weg in einer der Runden bleibt nur die Zeit. */
export function axisFor(picks: Pick[], want: XMode): Axis {
  const ref = picks[0]
  if (want === 'dist' && ref && picks.every((p) => lapTrack(p.session, p.lap))) {
    return { mode: 'dist', max: lapTrack(ref.session, ref.lap)!.length, ref }
  }
  return { mode: 'time', max: Math.max(1, ...picks.map((p) => p.lap.t1 - p.lap.t0)) }
}

/** Absolute Messzeiten einer Runde zu x-Werten; örtlich abgeglichen, ohne GPS nur auf Referenzlänge gestreckt. */
export function timesFor(p: Pick, axis: Axis, xs: Float64Array): Float64Array {
  if (axis.mode === 'time') return xs.map((x) => p.lap.t0 + x)
  const aligned = axis.ref && axis.ref.lap !== p.lap ? alignedTrack(axis.ref.session, axis.ref.lap, p.session, p.lap) : null
  if (aligned) return timesAtDistance(aligned, xs)
  const track = lapTrack(p.session, p.lap)!
  return timesAtDistance(track, xs, axis.max / track.length)
}

export function seriesFor(p: Pick, xs: Float64Array, times: Float64Array, c: Channel | undefined): (number | null)[] {
  if (!c) return Array.from(xs, () => null)
  const v = sampleAt(c, times)
  const end = p.lap.t1 + 1e-6
  return Array.from(v, (y, i) => (Number.isFinite(y) && times[i]! <= end ? y : null))
}

export const gridFor = (range: [number, number]) => linspace(range[0], range[1], 6000)

export const number = (v: number | null | undefined, digits?: number): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–'
  const a = Math.abs(v)
  const d = digits ?? (a >= 1000 ? 0 : a >= 100 ? 1 : a >= 1 ? 2 : 3)
  // + 0 macht aus −0 eine 0
  return (Number(v.toFixed(d)) + 0).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })
}
export const signed = (v: number, digits: number) => (v > 0 ? '+' : v < 0 ? '−' : '±') + number(Math.abs(v), digits)

// ------------------------------------------------------------- gemeinsamer Cursor
// Liegt außerhalb von React, damit Mausbewegungen nur Anzeige und Karte neu zeichnen.
let cursorX: number | null = null
const listeners = new Set<() => void>()
export const cursor = {
  get: () => cursorX,
  set(x: number | null) {
    if (x === cursorX) return
    cursorX = x
    listeners.forEach((l) => l())
  },
  subscribe(l: () => void) {
    listeners.add(l)
    return () => void listeners.delete(l)
  },
}
export const useCursor = () => useSyncExternalStore(cursor.subscribe, cursor.get)
