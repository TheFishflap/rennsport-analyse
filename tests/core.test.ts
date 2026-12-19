import { describe, expect, it } from 'vitest'
import { alignedTrack } from '../src/core/align.ts'
import { demoData, DEMO_PARAMS } from '../src/core/demo.ts'
import { evaluate, parseFormula } from '../src/core/formula.ts'
import { crossings, formatLap, lapTime, lineAt, sectorTimes } from '../src/core/laps.ts'
import { findRole, lapTrack, linspace, M_PER_DEG, sampleAt, slice, timesAtDistance } from '../src/core/signal.ts'
import { histogram, spectrum, summarize } from '../src/core/stats.ts'
import { buildTrack, calibrate, fitToLap, simulate, speedError } from '../src/core/sim.ts'
import { parseCsv } from '../src/core/formats/csv.ts'
import { toCsv } from '../src/core/export.ts'
import type { Channel, Session } from '../src/core/types.ts'

const { session: demo, starts } = demoData()
const buffer = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer
const sine = (hz: number, amp: number, freq = 200, sec = 20): Channel => ({
  name: 'Sinus', unit: 'mm', freq, step: false,
  data: Float32Array.from({ length: freq * sec }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / freq)),
})
const session = (...channels: Channel[]): Session => ({ ...demo, id: 'x', channels, laps: [], duration: (channels[0]!.data.length - 1) / channels[0]!.freq })
const whole = (s: Session) => ({ id: 'l', label: 'l', t0: 0, t1: s.duration })

describe('Runden', () => {
  it('misst Überfahrten der Start/Ziel-Linie auf wenige Millisekunden genau', () => {
    const found = crossings(demo, lineAt(demo, starts[0]!)!)
    expect(found).toHaveLength(starts.length)
    found.forEach((t, i) => expect(Math.abs(t - starts[i]!)).toBeLessThan(0.005))
  })
  it('findet alle vier Runden, obwohl der Rundenzähler nur mit 1 Hz läuft', () => {
    expect(demo.laps).toHaveLength(4)
    const times = demo.laps.map(lapTime)
    times.forEach((t, i) => expect(Math.abs(t - (starts[i + 1]! - starts[i]!))).toBeLessThan(0.15))
    expect(Math.min(...times)).toBe(times[2])
  })
  it('liefert je Runde fast dieselbe Weglänge', () => {
    const len = demo.laps.map((l) => lapTrack(demo, l)!.length)
    expect(Math.max(...len) - Math.min(...len)).toBeLessThan(3)
  })
  it('Sektoren ergeben zusammen die Rundenzeit', () => {
    const lap = demo.laps[1]!
    expect(sectorTimes(demo, lap, 5)!.reduce((a, b) => a + b, 0)).toBeCloseTo(lapTime(lap), 9)
  })
  it('formatiert Rundenzeiten ohne Rundungsfehler an der Minutengrenze', () => {
    expect(formatLap(108.08)).toBe('1:48,080')
    expect(formatLap(59.9996)).toBe('1:00,000')
  })
})

describe('Örtlicher Abgleich', () => {
  const [ref, lap] = [demo.laps[2]!, demo.laps[0]!]
  it('endet genau beim Rundenzeitunterschied', () => {
    const a = alignedTrack(demo, ref, demo, lap)!
    expect(a.t[a.t.length - 1]! - a.t[0]! - lapTime(ref)).toBeCloseTo(lapTime(lap) - lapTime(ref), 6)
  })
  it('erzeugt bei versetzter Linie keinen scheinbaren Zeitverlust', () => {
    // Dieselbe Runde, aber 3 m nach außen versetzt gefahren: überall gleich schnell am selben Ort.
    const lat = findRole(demo, 'lat')!
    const lon = findRole(demo, 'lon')!
    const kx = M_PER_DEG * Math.cos((50 * Math.PI) / 180)
    const north = lat.data.slice()
    const east = lon.data.slice()
    for (let i = 5; i < north.length - 5; i++) {
      const dy = (lat.data[i + 5]! - lat.data[i - 5]!) * M_PER_DEG
      const dx = (lon.data[i + 5]! - lon.data[i - 5]!) * kx
      const len = Math.hypot(dx, dy)
      north[i] = lat.data[i]! + ((dx / len) * 3) / M_PER_DEG
      east[i] = lon.data[i]! - ((dy / len) * 3) / kx
    }
    const wide: Session = { ...demo, id: 'w', channels: demo.channels.map((c) => (c === lat ? { ...c, data: north } : c === lon ? { ...c, data: east } : c)) }
    const same = { ...ref, id: 'w:1' }
    const x = linspace(0, lapTrack(demo, ref)!.length, 800)
    const base = timesAtDistance(lapTrack(demo, ref)!, x)
    const worst = (t: Float64Array) => Math.max(...t.map((v, i) => Math.abs(v - base[i]!)))
    const byLength = lapTrack(wide, same)!
    const naive = worst(timesAtDistance(byLength, x, lapTrack(demo, ref)!.length / byLength.length))
    const aligned = worst(timesAtDistance(alignedTrack(demo, ref, wide, same)!, x))
    expect(aligned).toBeLessThan(0.03)
    expect(aligned).toBeLessThan(naive / 3)
  })
})

describe('GPS-Drift', () => {
  it('erkennt einen festen Versatz und lässt die Zeitdifferenz unberührt', () => {
    const ref = demo.laps[2]!
    const lat = findRole(demo, 'lat')!
    const lon = findRole(demo, 'lon')!
    const kx = M_PER_DEG * Math.cos((50 * Math.PI) / 180)
    const moved: Session = { ...demo, id: 'm', channels: demo.channels.map((c) =>
      c === lat ? { ...c, data: lat.data.map((v) => v + 1.2 / M_PER_DEG) as Float64Array } : c === lon ? { ...c, data: lon.data.map((v) => v - 1.8 / kx) as Float64Array } : c) }
    const a = alignedTrack(demo, ref, moved, { ...ref, id: 'm:1' })!
    expect(a.drift.x).toBeCloseTo(-1.8, 1)
    expect(a.drift.y).toBeCloseTo(1.2, 1)
    const base = timesAtDistance(lapTrack(demo, ref)!, a.d)
    expect(Math.max(...a.t.map((t, i) => Math.abs(t - base[i]!)))).toBeLessThan(0.02)
  })
})

describe('Auswertung', () => {
  it('findet im Spektrum Frequenz und Amplitude', () => {
    const s = session(sine(12.5, 8))
    const sp = spectrum(s.channels[0]!, whole(s), 1024)!
    const peak = sp.amp.indexOf(Math.max(...sp.amp))
    expect(sp.freq[peak]).toBeCloseTo(12.5, 1)
    expect(sp.amp[peak]).toBeCloseTo(8, 1)
  })
  it('Histogramm summiert sich auf 100 %', () => {
    const c = demo.channels.find((x) => x.name === 'Suspension Position Front')!
    const m = summarize(c, demo.laps[0]!)!
    expect(histogram(c, demo.laps[0]!, m.min, m.max, 24).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 6)
  })
  it('behält kurze Spitzen beim Verdichten', () => {
    const c: Channel = { ...sine(1, 1), data: new Float32Array(20_000) }
    c.data[7777] = 99
    expect(Math.max(...sampleAt(c, linspace(0, 99, 500)))).toBe(99)
  })
  it('schneidet Runden ohne Randverlust aus', () => {
    expect(slice(sine(1, 1, 10, 10), 1, 2)).toHaveLength(11)
  })
})

describe('Formeln', () => {
  const s = session(sine(1, 10))
  const run = (expr: string) => evaluate({ name: 'f', unit: '', expr }, s).data
  it('beachtet Vorrang und Vorzeichen', () => {
    expect(run('[Sinus]*0 + 2 + 3*2^2')[0]).toBe(14)
    expect(run('[Sinus]*0 - 2^2')[0]).toBe(-4)
    expect(run('if([Sinus]*0 == 0 && 1 < 2, 5, 7)')[0]).toBe(5)
  })
  it('leitet nach der Zeit ab', () => {
    expect(Math.max(...run('diff([Sinus])'))).toBeCloseTo(2 * Math.PI * 10, 0)
  })
  it('meldet Fehler verständlich', () => {
    expect(() => parseFormula('[A] + ')).toThrow(/endet zu früh/)
    expect(() => parseFormula('foo([A])')).toThrow(/gibt es nicht/)
    expect(() => parseFormula('smooth([A], [B])')).toThrow(/Sekunden/)
    expect(() => run('[Fehlt]')).toThrow(/fehlt/)
  })
})

describe('Simulation', () => {
  const lap = demo.laps[2]!
  const track = buildTrack(demo, lap)!
  it('findet die bekannten Fahrzeugwerte der Demo wieder', () => {
    const p = calibrate(track)
    expect(Math.abs(p.power - DEMO_PARAMS.power) / DEMO_PARAMS.power).toBeLessThan(0.1)
    expect(Math.abs(p.latG - DEMO_PARAMS.latG) / DEMO_PARAMS.latG).toBeLessThan(0.1)
  })
  it('trifft nach dem Abgleich die Rundenzeit', () => {
    const p = fitToLap(track, calibrate(track), lapTime(lap))
    const r = simulate(track, p)
    expect(r.lapTime).toBeCloseTo(lapTime(lap), 1)
    expect(speedError(track, r)).toBeLessThan(6)
  })
  it('reagiert physikalisch richtig', () => {
    const base = simulate(track, DEMO_PARAMS).lapTime
    expect(simulate(track, { ...DEMO_PARAMS, power: 135 }).lapTime).toBeLessThan(base)
    expect(simulate(track, { ...DEMO_PARAMS, mass: 255 }).lapTime).toBeGreaterThan(base)
    expect(simulate(track, { ...DEMO_PARAMS, latG: 1.4 }).lapTime).toBeLessThan(base)
  })
})

describe('CSV', () => {
  it('liest den MoTeC-Kopfblock, Einheiten und leere Zellen', () => {
    const s = parseCsv(buffer('"Format","MoTeC CSV File",,,"Workbook",""\r\n"Venue","TEST",,,"Worksheet",""\r\n"Range","Lap 6"\r\n\r\n"Time","Speed","Leer","Gear"\r\n"s","km/h","V",""\r\n\r\n"0.000","-10.5","","3"\r\n"0.005","1.2e2","","4"\r\n"0.010","","","4"\r\n'), 'a.csv')
    expect(s.meta.venue).toBe('TEST')
    expect(s.laps[0]!.label).toBe('Runde 6')
    expect(s.channels.map((c) => c.name)).toEqual(['Speed', 'Gear'])
    expect(s.channels[0]!.freq).toBe(200)
    expect([...s.channels[0]!.data]).toEqual([-10.5, 120, NaN])
    expect(s.channels[1]!.step).toBe(true)
  })
  it('liest den eigenen Export wieder ein', () => {
    const c = demo.channels.find((x) => x.name === 'Vehicle Speed')!
    const back = parseCsv(buffer(toCsv([c], demo.laps[0]!, 50)), 'b.csv')
    expect(back.channels[0]!.unit).toBe('km/h')
    expect(back.channels[0]!.data[500]).toBeCloseTo(sampleAt(c, Float64Array.of(demo.laps[0]!.t0 + 10))[0]!, 2)
  })
  it('lehnt Dateien ohne Zeitspalte ab', () => {
    expect(() => parseCsv(buffer('a,b\n1,2\n'), 'c.csv')).toThrow(/Zeitspalte/)
  })
})
