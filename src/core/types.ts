export type Samples = Float32Array | Float64Array

/** Ein Messkanal in seiner eigenen Abtastrate; Sample i gehört zu t = i / freq. */
export interface Channel {
  name: string
  unit: string
  freq: number
  data: Samples
  /** Zustandskanal (Gang, Schalter): Wert halten statt interpolieren. */
  step: boolean
  /** Im Programm berechnet, nicht gemessen. */
  derived?: boolean
}

export interface Lap {
  id: string
  label: string
  t0: number
  t1: number
}

export interface SessionMeta {
  driver: string
  vehicle: string
  venue: string
  date: string
  time: string
  comment: string
}

export interface Session {
  id: string
  name: string
  source: 'ld' | 'csv' | 'demo'
  meta: SessionMeta
  duration: number
  channels: Channel[]
  laps: Lap[]
  /** Öffnungszeitpunkt (ms), hält die Reihenfolge in der Liste. */
  opened: number
  /** Hinweise aus dem Import, z. B. übersprungene Kanäle. */
  notes: string[]
}

export const emptyMeta = (): SessionMeta => ({ driver: '', vehicle: '', venue: '', date: '', time: '', comment: '' })
