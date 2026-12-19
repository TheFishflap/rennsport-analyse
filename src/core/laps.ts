import type { Channel, Lap, Session } from './types.ts'
import { findRole, lapTrack, M_PER_DEG, timesAtDistance, valueAt } from './signal.ts'

export interface StartLine {
  lat: number
  lon: number
  /** Fahrtrichtung über die Linie, Grad ab Nord im Uhrzeigersinn. */
  heading: number
}

const HALF_WIDTH = 25
const MIN_LAP = 20

/** Start/Ziel-Linie quer zur Fahrtrichtung an der Position zur Zeit t. */
export function lineAt(s: Session, t: number): StartLine | null {
  const lat = findRole(s, 'lat')
  const lon = findRole(s, 'lon')
  if (!lat || !lon) return null
  const a = Math.max(0, t - 0.5)
  const b = Math.min(s.duration, t + 0.5)
  const north = (valueAt(lat, b) - valueAt(lat, a)) * M_PER_DEG
  const east = (valueAt(lon, b) - valueAt(lon, a)) * M_PER_DEG * Math.cos((valueAt(lat, t) * Math.PI) / 180)
  if (!(Math.hypot(north, east) > 2)) return null
  return { lat: valueAt(lat, t), lon: valueAt(lon, t), heading: (Math.atan2(east, north) * 180) / Math.PI }
}

/** Zeitpunkte, an denen die Linie in Fahrtrichtung überfahren wird, zwischen den GPS-Punkten interpoliert. */
export function crossings(s: Session, line: StartLine): number[] {
  const lat = findRole(s, 'lat')
  const lon = findRole(s, 'lon')
  if (!lat || !lon) return []
  const h = (line.heading * Math.PI) / 180
  const kx = M_PER_DEG * Math.cos((line.lat * Math.PI) / 180)
  const out: number[] = []
  let before = NaN
  for (let i = 0; i < lat.data.length; i++) {
    const t = i / lat.freq
    const north = (lat.data[i]! - line.lat) * M_PER_DEG
    const east = (valueAt(lon, t) - line.lon) * kx
    const along = north * Math.cos(h) + east * Math.sin(h)
    const across = east * Math.cos(h) - north * Math.sin(h)
    if (before < 0 && along >= 0 && Math.abs(across) < HALF_WIDTH && along - before < 60) {
      const at = t - along / (along - before) / lat.freq
      if (out.length === 0 || at - out[out.length - 1]! > MIN_LAP) out.push(at)
    }
    before = along
  }
  return out
}

export function lapsFromTimes(s: Session, at: number[], firstNumber = 1): Lap[] {
  return at.slice(0, -1).map((t0, i) => ({ id: `${s.id}:${firstNumber + i}`, label: `Runde ${firstNumber + i}`, t0, t1: at[i + 1]! }))
}

/**
 * Runden einer Messung bestimmen. Der Rundenzähler des Loggers liefert nur grobe
 * Zeitpunkte (oft 1 Hz); mit GPS wird daraus eine Linie, die exakte Zeiten ergibt.
 */
export function detectLaps(s: Session): Lap[] {
  if (s.laps.length > 0) return s.laps
  const counter = findRole(s, 'lapNumber')
  if (counter) {
    const steps = increments(counter)
    if (steps.length > 0) {
      const line = lineAt(s, steps[0]!)
      const exact = line ? crossings(s, line) : []
      const times = exact.length >= steps.length ? exact : steps
      if (times.length > 1) return lapsFromTimes(s, times)
    }
  }
  return [{ id: `${s.id}:alles`, label: 'Gesamte Messung', t0: 0, t1: s.duration }]
}

function increments(c: Channel): number[] {
  const out: number[] = []
  for (let i = 1; i < c.data.length; i++) if (c.data[i]! > c.data[i - 1]! && c.data[i - 1]! >= 0) out.push(i / c.freq)
  return out
}

export const lapTime = (lap: Lap) => lap.t1 - lap.t0

/** Zeiten für gleich lange Wegabschnitte. */
export function sectorTimes(s: Session, lap: Lap, sectors: number): number[] | null {
  const track = lapTrack(s, lap)
  if (!track) return null
  const marks = Float64Array.from({ length: sectors + 1 }, (_, i) => (track.length * i) / sectors)
  const t = timesAtDistance(track, marks)
  t[0] = lap.t0
  t[sectors] = lap.t1
  return Array.from({ length: sectors }, (_, i) => t[i + 1]! - t[i]!)
}

export function formatLap(sec: number): string {
  if (!Number.isFinite(sec)) return '–'
  const ms = Math.round(Math.abs(sec) * 1000)
  const m = Math.floor(ms / 60000)
  return `${sec < 0 ? '−' : ''}${m}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`
}
