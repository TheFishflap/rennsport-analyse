import { describe, expect, it } from 'vitest'
import { demoSession } from '../src/core/demo.ts'
import { analyse, defaultLimits, textOf, top, type Limits } from '../src/core/findings.ts'
import { decodeReport, encodeReport } from '../src/core/report.ts'
import type { Channel, Session } from '../src/core/types.ts'

const FREQ = 50
/** Künstliche Runde von 60 s; jeder Kanal ist eine Funktion der Zeit. */
function session(channels: Record<string, [unit: string, f: (t: number) => number]>, name = 'test'): Session {
  return {
    id: name, name, source: 'csv', duration: 60, opened: 0, notes: [],
    meta: { date: '', time: '', driver: '', vehicle: '', venue: 'Teststrecke', comment: '' },
    channels: Object.entries(channels).map(([n, [unit, f]]): Channel => ({ name: n, unit, freq: FREQ, step: false, data: Float32Array.from({ length: 60 * FREQ + 1 }, (_, i) => f(i / FREQ)) })),
    laps: [{ id: `${name}-1`, label: `Runde ${name}`, t0: 0, t1: 60 } as Session['laps'][0]],
  }
}
const run = (s: Session, limits: Partial<Limits> = {}, other?: Session) => analyse(s, s.laps[0]!, { ...defaultLimits, ...limits }, other && { session: other, lap: other.laps[0]! })
const rules = (r: ReturnType<typeof run>) => r.findings.map((f) => f.rule)
const within = (a: number, b: number) => (t: number) => t >= a && t < b

describe('Reifendruck', () => {
  const tyre = (bar: number, name?: string) => session({ 'Tyre Pressure Front': ['bar', () => bar] }, name)

  it('meldet ohne Sollwert keine Abweichung, zeigt den Wert aber als „ohne Sollwert“', () => {
    const r = run(tyre(2.45))
    expect(r.findings).toEqual([])
    expect(r.vitals[0]).toMatchObject({ key: 'tyreFront', mean: 2.45, state: 'none' })
  })
  it('stuft die Abweichung vom Sollwert nach der Toleranz ein', () => {
    expect(run(tyre(2.44), { tyreFront: 2.4 }).findings).toEqual([])
    expect(run(tyre(2.48), { tyreFront: 2.4 }).findings[0]).toMatchObject({ rule: 'tyre', level: 'warn' })
    expect(run(tyre(2.2), { tyreFront: 2.4 }).findings[0]).toMatchObject({ rule: 'tyre', level: 'bad' })
    expect(textOf(run(tyre(2.2), { tyreFront: 2.4 }).findings[0]!)).toMatchObject({ title: 'Reifendruck vorn zu niedrig', value: '−0,20 bar' })
  })
  it('vergleicht ohne Sollwert mit der anderen Runde', () => {
    expect(run(tyre(2.45), {}, tyre(2.39, 'b')).findings[0]).toMatchObject({ rule: 'tyreChange', level: 'info' })
    expect(run(tyre(2.45), {}, tyre(2.44, 'b')).findings).toEqual([])
  })
  it('erkennt schleichenden Druckverlust', () => {
    expect(run(session({ 'Tyre Pressure Rear': ['bar', (t) => 1.7 - 0.3 * (t / 60)] })).findings[0]).toMatchObject({ rule: 'tyreLoss', level: 'bad' })
  })
  it('rechnet kPa um und übergeht Füllwerte vor dem ersten Sensorwert', () => {
    const r = run(session({ 'Tyre.Pressure.Front': ['kPa', (t) => (t < 20 ? 3.4e38 : 240)] }))
    expect(r.vitals[0]).toMatchObject({ mean: 2.4, min: 2.4, max: 2.4 })
  })
})

describe('Motor', () => {
  const running = { 'Engine Speed': ['rpm', () => 12000], 'Throttle Position': ['%', (t: number) => (within(20, 30)(t) ? 100 : 10)] } as const
  const engine = (extra: Parameters<typeof session>[0]) => session({ ...(running as unknown as Parameters<typeof session>[0]), ...extra })

  it('findet den Einbruch des Kraftstoffdrucks an der richtigen Stelle', () => {
    const f = run(engine({ 'Fuel Pressure': ['kPa', (t) => (within(25, 27)(t) ? 360 : 470)] })).findings[0]!
    expect(f.rule).toBe('fuelPressure')
    expect(f.t).toBeGreaterThanOrEqual(25)
    expect(f.t).toBeLessThan(27)
    expect(f.v[0]).toBeCloseTo(4.7)
  })
  it('meldet Öldruck nur gegen den bei dieser Drehzahl üblichen Wert', () => {
    expect(rules(run(engine({ 'Engine Oil Pressure': ['bar', () => 4] })))).toEqual([])
    expect(run(engine({ 'Engine Oil Pressure': ['bar', (t) => (within(40, 40.5)(t) ? 1 : 4)] })).findings[0]).toMatchObject({ rule: 'oilPressure', level: 'bad' })
  })
  it('wertet stehenden Motor nicht als Öldruckverlust', () => {
    const s = session({ 'Engine Speed': ['rpm', (t) => (t < 5 ? 0 : 6000)], 'Engine Oil Pressure': ['kPa', (t) => (t < 5 ? -6.7 : 300)] })
    expect(run(s).findings).toEqual([])
  })
  it('richtet sich nach den eingestellten Temperaturgrenzen', () => {
    const s = engine({ 'Engine Oil Temperature': ['C', () => 125] })
    expect(run(s).findings).toEqual([])
    expect(run(s, { oilTemp: 120 }).findings[0]).toMatchObject({ rule: 'oilTemp', level: 'warn' })
  })
  it('zählt mageres Gemisch nur unter Last und nicht bei Schubabschaltung', () => {
    const lean = (a: number, b: number) => engine({ 'Exhaust Lambda Cylinder 1': ['LA', (t) => (within(a, b)(t) ? 1.05 : 0.88)] })
    expect(rules(run(lean(25, 25.5)))).toEqual(['lean'])
    expect(rules(run(lean(40, 45)))).toEqual([])
    const cut = engine({ 'Exhaust Lambda Cylinder 1': ['LA', (t) => (within(25, 25.5)(t) ? 1.05 : 0.88)], 'Fuel Cut': ['', (t) => (within(24.9, 25.5)(t) ? 1 : 0)] })
    expect(rules(run(cut))).toEqual([])
  })
})

describe('Top 5', () => {
  it('ordnet nach Stufe und nimmt je Thema nur den wichtigsten Treffer', () => {
    const s = session({
      'Tyre Pressure Front': ['bar', () => 2.2], 'Tyre Pressure Rear': ['bar', () => 1.9],
      'Engine Oil Temperature': ['C', () => 135], 'Tyre Temperature Front': ['C', () => 200],
    })
    const r = run(s, { tyreFront: 2.4, tyreRear: 1.6 })
    expect(rules(r).filter((x) => x === 'tyre')).toHaveLength(2)
    expect(top(r.findings).map((f) => f.rule)).toEqual(['tyre', 'oilTemp', 'tyreTemp'])
    expect(top(r.findings)[0]!.v[0]).toBe(1) // hinten ist weiter daneben
  })
  it('nennt den größten Zeitverlust der Demo mit einer Stelle auf der Strecke', () => {
    const s = demoSession()
    const [a, , b] = s.laps
    const r = analyse(s, a!, defaultLimits, { session: s, lap: b! })
    const f = r.findings.find((x) => x.rule === 'time')!
    expect(f.v[0]).toBeCloseTo(r.losses[0]![2])
    expect(f.d).toBeGreaterThan(0)
    expect(r.track!.x).toHaveLength(64)
  })
})

describe('Link', () => {
  const report = () => { const s = demoSession(); return analyse(s, s.laps[0]!, { ...defaultLimits, tyreRear: 1.5 }, { session: s, lap: s.laps[2]! }) }

  it('zeigt nach dem Weg über den Link dieselben Texte und Werte', async () => {
    const r = report()
    r.fuel = [[1, 55.4, 83.2, 170]]
    const back = await decodeReport(await encodeReport(r))
    expect(back.findings.map(textOf)).toEqual(r.findings.map(textOf))
    expect(back.vitals).toEqual(r.vitals)
    expect(top(back.findings).map((f) => f.rule)).toEqual(top(r.findings).map((f) => f.rule))
    expect(back.losses.map((l) => l[2])).toEqual(r.losses.map((l) => l[2]))
    expect(back.fuel).toEqual([[1, 55, 83, 170]])
    expect(back.lap).toMatchObject({ label: r.lap.label, session: r.lap.session })
  })
  it('lässt sich erneut verpacken, ohne sich zu ändern', async () => {
    const once = await encodeReport(report())
    expect(await encodeReport(await decodeReport(once))).toBe(once)
  })
  it('passt in einen QR-Code', async () => {
    expect((await encodeReport(report())).length).toBeLessThan(2800)
  })
  it('weist gekürzte, fremde und übergroße Inhalte ab', async () => {
    const text = await encodeReport(report())
    const pack = async (x: unknown) => {
      const buf = await new Response(new Blob([JSON.stringify(x)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
      return Buffer.from(buf).toString('base64url')
    }
    for (const bad of ['', 'abc', '%%%', text.slice(0, -40), await pack({}), await pack([1, 2]), await pack([2, 0, [], null, [], [], [], 0, []]),
      await pack([1, 0, ['a', 1, 'b', '', '', ''], null, [['__proto__', 0, 0, [], 0, 0, 0, 0, 0, 0]], [], [], 0, []]), await pack('x'.repeat(5_000_000))]) {
      await expect(decodeReport(bad)).rejects.toThrow('keine lesbare Auswertung')
    }
  })
})
