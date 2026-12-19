import { describe, expect, it } from 'vitest'
import { bodyChannel, figure, inventLogs, matrixToPose, poseToMatrix, ridersPose, type Pose } from '../src/core/body.ts'
import { demoSession } from '../src/core/demo.ts'
import { crc32, isRsk, parseRsk, writeRsk } from '../src/core/formats/rsk.ts'
import { findRole, valueAt } from '../src/core/signal.ts'

const s = demoSession()
const lean = findRole(s, 'lean')!
const truth = (part: 1 | 2, t: number): Pose => {
  const l = valueAt(lean, t)
  return part === 1 ? { bend: 50 + 12 * Math.sin(t / 3), side: 0.35 * l, twist: 0.15 * l } : { bend: 20, side: 0.2 * l, twist: 0.1 * l }
}
const files = inventLogs(s, truth).map((x) => writeRsk(x.role, 0xabcd, x.t, x.acc, x.gyro, x.offsets))

describe('Sensordateien', () => {
  it('rechnet die übliche CRC-32', () => expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926))
  it('liest Werte und gleicht die Uhren an', () => {
    const [bike, back] = [parseRsk(files[0]!), parseRsk(files[1]!)]
    expect(isRsk(files[0]!)).toBe(true)
    expect(back).toMatchObject({ role: 1, session: 0xabcd, lost: 0, closed: true })
    expect(back.t[0]).toBeCloseTo(bike.t[0]!, 4); expect(back.t.at(-1)).toBeCloseTo(bike.t.at(-1)!, 4)
  })
  it('übersteht beschädigte und abgeschnittene Blöcke', () => {
    const cut = files[1]!.slice(0, files[1]!.byteLength - 700)
    new Uint8Array(cut).fill(255, 5000, 5004)
    const r = parseRsk(cut)
    expect(r.lost).toBe(1); expect(r.closed).toBe(false); expect(r.t.length).toBeGreaterThan(1000)
    expect(() => parseRsk(files[1]!.slice(512))).not.toThrow() // zweiter Abgleich am Ende genügt
    expect(() => parseRsk(new ArrayBuffer(512))).toThrow('keine lesbaren')
  })
})

describe('Haltung relativ zum Motorrad', () => {
  it('wandelt Haltung hin und zurück', () => {
    const p = { bend: 48, side: -17, twist: 9 }
    const q = matrixToPose(poseToMatrix(p))
    expect(q.bend).toBeCloseTo(48); expect(q.side).toBeCloseTo(-17); expect(q.twist).toBeCloseTo(9)
    expect(figure({ bend: 0, side: 20, twist: 0 }).neck[1]).toBeLessThan(0) // rechts ist −y
  })
  it('findet Zeitversatz, Einbaulage und Haltung wieder', () => {
    const r = ridersPose(files.map((f) => parseRsk(f)), s)
    expect(r.match.offset).toBeCloseTo(140, 1); expect(r.match.fit).toBeGreaterThan(0.9); expect(r.notes).toEqual([])
    for (const [part, id] of [['Rücken', 1], ['Becken', 2]] as const) for (const a of ['bend', 'side', 'twist'] as const) {
      const c = r.channels.find((x) => x.name === bodyChannel(part, a))!
      let [sum, n] = [0, 0]
      for (let i = 0; i < c.data.length; i++) { const d = c.data[i]! - truth(id, i / c.freq)[a]; if (Number.isFinite(d)) { sum += d * d; n++ } }
      expect(n).toBeGreaterThan(c.data.length * 0.98)
      expect(Math.sqrt(sum / n), `${part} ${a}`).toBeLessThan(a === 'twist' ? 4 : 3)
    }
  })
  it('lehnt fremde Fahrten und fehlende Nullstellung ab', () => {
    const logs = files.map((f) => parseRsk(f))
    expect(() => ridersPose(logs.slice(1), s)).toThrow('Motorradsensors')
    const other = { ...s, channels: s.channels.map((c) => (c === lean ? { ...c, data: c.data.map((_, i) => 40 * Math.sin(i / 137) * Math.sin(i / 911)) } : c)) }
    expect(() => ridersPose(logs, other)).toThrow('passen nicht')
    const late = logs.map((l) => { const i = l.t.findIndex((t) => t > 124); return { ...l, t: l.t.slice(i), acc: l.acc.slice(3 * i), gyro: l.gyro.slice(3 * i) } })
    expect(() => ridersPose(late, s)).toThrow('Nullstellung')
  })
})
