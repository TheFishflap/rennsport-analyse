import { describe, expect, it } from 'vitest'
import { demoSession } from '../src/core/demo.ts'
import { antiSquat, combine, geometryChannels, geometryOf, measured, noChange, solve, steering, weigh, withRider, type Geometry } from '../src/core/geometry.ts'
import { entryOf, previousRun, runKey, sameFile, startOf, type Entry } from '../src/core/setup.ts'
import { emptyMeta } from '../src/core/types.ts'

const G: Geometry = { wheelbase: 1440, rake: 24, trail: 100, offset: steering(300, { rake: 24, trail: 100 })!.offset, armLength: 600, armAngle: 11, rearRatio: 2, radiusFront: 300, radiusRear: 330, mass: 175, cgHeight: 600, frontShare: 52 }

describe('Geometrie', () => {
  it('gibt ausgefedert genau die eingetragenen Maße zurück', () => {
    const s = solve(G, 0, 0)
    expect(s.wheelbase).toBeCloseTo(1440); expect(s.rake).toBeCloseTo(24); expect(s.trail).toBeCloseTo(100); expect(s.pitch).toBeCloseTo(0)
    expect(s.cg!.h).toBeCloseTo(600); expect(s.cg!.x).toBeCloseTo(1440 * 0.52)
  })
  it('wird beim Eintauchen der Gabel steiler und kürzer, beim Einfedern hinten flacher', () => {
    const dive = solve(G, 100, 0)
    expect(dive.pitch).toBeCloseTo(Math.atan2(100 * Math.cos((24 * Math.PI) / 180), 1400) * 57.3, 0)
    expect(dive.rake).toBeLessThan(21); expect(dive.trail).toBeLessThan(85); expect(dive.wheelbase).toBeLessThan(1405)
    const squat = solve(G, 0, 30)
    expect(squat.rake).toBeGreaterThan(25.5); expect(squat.trail).toBeGreaterThan(110); expect(squat.cg!.h).toBeLessThan(600)
  })
  it('verlangt plausible Maße und nimmt Radradien aus dem Log', () => {
    const { radiusFront: _, radiusRear: __, offset: ___, ...v } = G as unknown as Record<string, number>
    const log = [['circFront', 1885], ['circRear', 2073]].map(([key, value]) => ({ key, value, label: '', unit: '', digits: 0, set: true }) as Entry['log'][0])
    expect(geometryOf(v, log).geometry!.radiusFront).toBeCloseTo(300, 0)
    expect(geometryOf(v, []).missing).toEqual(['Radradius vorn', 'Radradius hinten'])
    expect(geometryOf({ ...v, trail: 1000 }, log)).toMatchObject({ geometry: null, bad: ['trail'] })
    expect(geometryOf({}, []).geometry).toBeNull()
  })
  it('rechnet Lenkkopfwinkel, Nachlauf und Gabelversatz aus je zwei Werten', () => {
    const { offset } = G
    expect(steering(300, { rake: 24, offset })!.trail).toBeCloseTo(100)
    expect(steering(300, { trail: 100, offset })!.rake).toBeCloseTo(24)
    expect(steering(300, { rake: 24 })).toBeNull()
  })
  it('findet den Schwerpunkt aus zwei Wägungen wieder, auch eingefedert', () => {
    for (const [travelFront, travelRear] of [[0, 0], [40, 10]] as const) {
      const p = solve(G, travelFront, travelRear)
      const cg = p.cg!
      const raise = 300
      // Unabhängig vorwärts: um die Vorderachse kippen, bis die Hinterachse um 300 mm höher liegt.
      const d = { x: -p.wheelbase, y: 330 - 300 }, c = { x: cg.x - p.wheelbase, y: cg.h - 300 }
      const turn = (v: typeof d, a: number) => ({ x: v.x * Math.cos(a) + v.y * Math.sin(a), y: -v.x * Math.sin(a) + v.y * Math.cos(a) })
      let [lo, hi] = [0, 1]
      for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (turn(d, m).y < 30 + raise) lo = m; else hi = m }
      const raised = 175 * (1 - turn(c, lo).x / turn(d, lo).x)
      const front = (175 * cg.x) / p.wheelbase
      const w = weigh(G, { front, rear: 175 - front, raised, raise, travelFront, travelRear })!
      expect(w.cgHeight).toBeCloseTo(600, 3); expect(w.frontShare).toBeCloseTo(52, 4); expect(w.mass).toBeCloseTo(175)
    }
  })
  it('meldet Wägungen, die nicht sein können', () => {
    const r = geometryOf({ ...G, loadFront: 91, loadRear: 84, raise: 300, loadRaised: 80 } as never, [])
    expect(r.warning).toMatch('Wägungen'); expect(r.geometry!.cgHeight).toBe(600)
  })
  it('gleicht bei 100 % Anti-Squat die Momente am Schwingenlager aus', () => {
    const s = solve({ ...G, sprocketX: 80, sprocketY: 10, teethFront: 15, teethRear: 41 }, 10, 12)
    const [r1, r2] = [15, 41].map((z) => 15.875 / 2 / Math.sin(Math.PI / z)) as [number, number]
    const [dx, dy] = [s.sprocket!.x, s.sprocket!.h - 330]
    const a = Math.atan2(dy, dx) - Math.asin((r2 - r1) / Math.hypot(dx, dy))
    const pull = 330 / r2 // Kettenzug je Newton Vortrieb
    const moment = s.pivot.h - s.pivot.x * s.squatSlope! - pull * (s.pivot.x * Math.sin(a) + (330 + r2 / Math.cos(a) - s.pivot.h) * Math.cos(a))
    expect(moment).toBeCloseTo(0, 6)
    expect(antiSquat(s, { x: 700, h: s.squatSlope! * s.wheelbase })).toBeCloseTo(100)
    expect(antiSquat(s, null)).toBeNull()
  })
  it('rechnet Umbauten gegen die Grundmaße', () => {
    const s = solve(G, 0, 0)
    const by = (c: object) => solve(G, 0, 0, { ...noChange, ...c })
    expect(by({ fork: 5 })).toEqual(solve(G, 5, 0))
    expect(by({ rear: 10 }).rake).toBeLessThan(s.rake); expect(by({ rear: 10 }).trail).toBeLessThan(s.trail); expect(by({ rear: 10 }).armAngle).toBeGreaterThan(s.armAngle)
    expect(by({ arm: 10 }).wheelbase).toBeCloseTo(1449.8, 0); expect(by({ tyreFront: 5 }).rake).toBeGreaterThan(s.rake)
    expect(geometryOf({ ...G, chFork: 5, chRear: 999 } as never, []).change).toEqual({ ...noChange, fork: 5 })
  })
  it('zeichnet auch unvollständige Maße und zeigt, was schon feststeht', () => {
    expect(measured({}, []).wheelbase).toBe(1440)
    expect(measured({ wheelbase: 1400, rake: 5, trail: 95 }, [])).toMatchObject({ wheelbase: 1400, trail: 95 })
    expect(measured({ pivotHeight: 430, armLength: 580 }, []).armAngle).toBeCloseTo(9.9, 0)
    expect(geometryOf({ rake: 24, offset: G.offset, radiusFront: 300 }, [])).toMatchObject({ geometry: null, derived: { trail: expect.closeTo(100) } })
  })
  it('setzt den Fahrer auf', () => expect(withRider(G, { mass: 75, x: 560, h: 1000, y: 0 }).cgHeight).toBeCloseTo(720))
  it('liefert ohne Federwege keine Kanäle', () => expect(geometryChannels(demoSession(), G)).toEqual(demoSession().channels.some((c) => c.name === 'Suspension Position Front') ? expect.any(Array) : []))
  it('rechnet Fahrer und Motorrad zusammen', () => {
    const c = combine({ mass: 150, x: 700, h: 600 }, { mass: 50, x: 500, h: 1000, y: 200 }, 1400)
    expect(c).toMatchObject({ mass: 200, x: 650, h: 700, y: 50 })
    expect(c.frontShare).toBeCloseTo(46.43, 1); expect(c.wheelie).toBeCloseTo(650 / 700); expect(c.stoppie).toBeCloseTo(750 / 700); expect(c.leanRelief).toBeCloseTo(4.09, 1)
  })
})

describe('Archiv und letzte Fahrt', () => {
  const entry = (id: string, date: string, venue = 'A', more: Partial<Entry> = {}): Entry => ({
    id, name: id, source: 'ld', meta: { ...emptyMeta(), date, time: '10:00:00', venue, vehicle: 'Rad' }, duration: 100, laps: [{ id, label: 'R', t0: 0, t1: 100 }], opened: 0, channels: 5, size: 10, driven: true, log: [], ...more,
  })
  it('liest beide Datumsformen mit dem Tag zuerst', () => {
    expect(startOf({ ...emptyMeta(), date: '05/07/2026', time: '12:25:59' })).toBe(startOf({ ...emptyMeta(), date: '05.07.2026', time: '12:25:59' }))
    expect(new Date(startOf({ ...emptyMeta(), date: '05/07/2026' })!).getMonth()).toBe(6)
    expect(startOf(emptyMeta())).toBeNull()
  })
  it('bevorzugt dieselbe Strecke, sonst die letzte Fahrt überhaupt', () => {
    const now = entry('now', '10.08.2026')
    const all = [now, entry('alt', '01.05.2026'), entry('neu', '01.06.2026'), entry('anders', '01.08.2026', 'B'), entry('später', '01.09.2026')]
    expect(previousRun(all, now, {})!.id).toBe('neu')
    expect(previousRun(all.filter((e) => e.meta.venue === 'B'), now, {})!.id).toBe('anders')
    expect(previousRun([now, entry('fremd', '01.05.2026', 'A', { meta: { ...now.meta, date: '01.05.2026', vehicle: 'Anderes' } })], now, {})).toBeUndefined()
  })
  it('zählt andere Runden derselben Ausfahrt und reine Motorläufe nicht als letzte Fahrt', () => {
    const now = entry('now', '10.08.2026')
    const warm = entry('warm', '09.08.2026', 'A', { driven: false })
    expect(previousRun([now, entry('zweite Runde', '10.08.2026'), warm], now, {})).toBeUndefined()
    expect(previousRun([now, warm], now, { [runKey(warm)]: { forkReb: 8 } })!.id).toBe('warm')
  })
  it('erkennt dieselbe Datei wieder', () => {
    expect(sameFile(entryOf(demoSession()), { ...entryOf(demoSession()), id: 'x' })).toBe(true)
    expect(sameFile(entry('a', '1.1.2026'), { ...entry('a', '2.1.2026') })).toBe(false)
  })
})
