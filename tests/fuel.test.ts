import { describe, expect, it } from 'vitest'
import { parseTrimTable, writeTrimTable } from '../src/core/formats/trim.ts'
import { demoSession } from '../src/core/demo.ts'
import { missingChannels, tune, tuneDefaults, type TuneOptions } from '../src/core/fuel.ts'
import { emptyMeta, type Channel, type Session } from '../src/core/types.ts'

const num = (v: number) => `"${v.toExponential(17).replace(/e([+-])(\d+)$/, (_, s: string, d: string) => `e${s}${d.padStart(3, '0')}`)}"`
const RPM = [6000, 8000, 10000, 12000]
const TPS = [100, 50, 0]
const OLD = [[1, 2, -3, 4], [0, -1.5, 2.5, -6], [3, 3, 3, 3]]
const text = (z = OLD) => ['M1,v2', 'Body,%Trim', 'Cols,rpm,Engine Speed', 'Rows,%,Throttle Position Cylinder 2', ['', ...RPM.map(num)].join(','), ...z.map((r, i) => [num(TPS[i]!), ...r.map(num)].join(','))].join('\r\n') + '\0'
const table = () => parseTrimTable(text(), 'Fuel Volume Trim Cylinder 2.csv')

const HZ = 200
const SEC = 60
/** Motor, der je Drehzahl um `need` Prozent zu mager läuft, mit Regler, Sondenlaufzeit und Schubphasen. */
function engine(need: (rpm: number) => number, edit?: (c: Record<string, Float32Array>) => void): { session: Session; lap: Session['laps'][0] }[] {
  const n = HZ * SEC
  const c = Object.fromEntries(['Engine Speed', 'Throttle Position Cylinder 2', 'Exhaust.Lambda.Cylinder 2', 'Fuel Closed Loop Cylinder 2 Control Trim', 'Engine Overrun Fuel Trim Cylinder 2'].map((k) => [k, new Float32Array(n)]))
  const [rpm, tps, lambda, loop, overrun] = Object.values(c) as [Float32Array, Float32Array, Float32Array, Float32Array, Float32Array]
  const lag = 0.08 * HZ
  for (let i = 0; i < n; i++) {
    rpm[i] = 9000 + 1000 * Math.sin(i / 300) // bleibt zwischen 8000 und 10000
    tps[i] = 75 + 25 * Math.sin(i / 170)
    loop[i] = 4 * Math.sin(i / 90)
    overrun[i] = i % 2000 < 200 ? -100 : 0
  }
  for (let i = 0; i < n; i++) {
    const k = Math.max(0, i - lag)
    lambda[i] = overrun[k] ? 5 : i % 2000 < 200 + lag + 40 ? 1.1 : (0.88 * (1 + need(rpm[k]!) / 100)) / (1 + loop[k]! / 100)
  }
  edit?.(c)
  const channels = Object.entries(c).map(([name, data]): Channel => ({ name, unit: '', freq: HZ, step: false, data }))
  const lap = { id: 'l', label: 'Runde', t0: 0, t1: (n - 1) / HZ }
  return [{ session: { id: 's', name: 'Prüfstand', source: 'csv', meta: emptyMeta(), duration: lap.t1, channels, laps: [lap], opened: 0, notes: [] }, lap }]
}
const opt: TuneOptions = tuneDefaults

describe('Trimtabelle M1', () => {
  it('liest Achsen und Werte', () => {
    const t = table()
    expect(t).toMatchObject({ cylinder: 2, unit: '%Trim', x: { name: 'Engine Speed', at: RPM }, y: { name: 'Throttle Position Cylinder 2', at: TPS } })
    expect(t.z).toEqual(OLD)
  })
  it('schreibt unverändert dieselbe Datei und ersetzt sonst nur die geänderte Zelle', () => {
    const t = table()
    expect(writeTrimTable(t, t.z)).toBe(text())
    const z = OLD.map((r) => [...r])
    z[1]![2] = 3.25
    const out = writeTrimTable(t, z)
    expect(out).toBe(text(z))
    expect(parseTrimTable(out, 'x').z[1]![2]).toBe(3.25)
  })
  it('lehnt andere und beschädigte Dateien ab', () => {
    expect(() => parseTrimTable('Time,Speed\n0,1', 'x')).toThrow(/M1 Tune/)
    expect(() => parseTrimTable(text().replace('%Trim', 'ms'), 'x')).toThrow(/Prozent/)
    expect(() => parseTrimTable(text().replace(/,"[^"]*"\0$/, '\0'), 'x')).toThrow(/unvollständig/)
  })
})

describe('Lambda-Abgleich', () => {
  it('findet den fehlenden Kraftstoff trotz Regler, Laufzeit und Schubabschaltung', () => {
    const r = tune(table(), engine(() => 5), opt)
    for (const row of [0, 1]) for (const col of [1, 2]) expect(r.z[row]![col]).toBeCloseTo((1 + OLD[row]![col]! / 100) * 105 - 100, 1)
    expect(r.before.median).toBeCloseTo(0.924, 3)
    expect(r.after.median).toBeCloseTo(0.88, 3)
    expect(r.after.inTarget).toBeGreaterThan(0.99)
  })
  it('lässt nicht gefahrene Zellen genau, wie sie waren', () => {
    const r = tune(table(), engine(() => 5), opt)
    expect(r.changed).toBe(4)
    r.z.forEach((row, i) => row.forEach((v, j) => { if (i === 2 || j === 0 || j === 3) { expect(v).toBe(OLD[i]![j]); expect(r.cells[i]![j]).toBeNull() } }))
  })
  it('magert ab, wenn der Motor zu fett läuft', () => {
    const r = tune(table(), engine(() => -4), opt)
    expect(r.z[0]![1]).toBeCloseTo(1.02 * 96 - 100, 1)
  })
  it('trennt unterschiedliche Fehler je Drehzahl', () => {
    const r = tune(table(), engine((rpm) => (rpm - 9000) / 250), opt)
    expect(r.z[0]![1]!).toBeLessThan(OLD[0]![1]!)
    expect(r.z[0]![2]!).toBeGreaterThan(OLD[0]![2]!)
  })
  it('begrenzt die Änderung und meldet es', () => {
    const r = tune(table(), engine(() => 18), opt)
    expect(r.z[0]![1]).toBeCloseTo(1.02 * 110 - 100, 2)
    expect(r.cells[0]![1]!.limited).toBe(true)
  })
  it('ignoriert Sondenaussetzer', () => {
    const r = tune(table(), engine(() => 5, (c) => { const l = c['Exhaust.Lambda.Cylinder 2']!; for (let i = 0; i < l.length; i += 37) l[i] = 1.97 }), opt)
    expect(r.z[0]![1]).toBeCloseTo(1.02 * 105 - 100, 1)
  })
  it('nennt den fehlenden Kanal', () => {
    const laps = engine(() => 5)
    laps[0]!.session.channels = laps[0]!.session.channels.filter((c) => !c.name.startsWith('Exhaust'))
    expect(() => tune(table(), laps, opt)).toThrow(/Exhaust Lambda Cylinder 2/)
  })
})

describe('Nötige Kanäle', () => {
  it('nennt fehlende Kanäle und erkennt passende Messungen', () => {
    expect(missingChannels(table(), engine(() => 0)[0]!.session)).toEqual([])
    expect(missingChannels(table(), demoSession())).toContain('Exhaust Lambda Cylinder 2')
  })
})
