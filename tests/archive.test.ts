import { describe, expect, it } from 'vitest'
import { mergeSettings, packJson, packSession, readEntry, readSettingsFrom, unpackJson, unpackSession } from '../src/core/archive.ts'
import { demoSession } from '../src/core/demo.ts'
import { entryOf } from '../src/core/setup.ts'

const session = () => ({ ...demoSession(), source: 'csv' as const })

describe('Online-Archiv', () => {
  it('gibt eine Messung bitgenau zurück und lässt berechnete Kanäle weg', async () => {
    const s = session()
    s.channels[0]!.data[3] = NaN
    const back = await unpackSession(await packSession({ ...s, channels: [...s.channels, { ...s.channels[0]!, name: 'Formel', derived: true }] }), s.id)
    expect(back.channels.map((c) => c.name)).toEqual(s.channels.filter((c) => !c.derived).map((c) => c.name))
    for (const c of back.channels) expect(c.data).toEqual(s.channels.find((x) => x.name === c.name)!.data)
    expect(back.laps).toEqual(s.laps)
  })
  it('weist beschädigte und fremde Messungen ab', async () => {
    const s = session()
    const packed = await packSession(s)
    await expect(unpackSession(packed, 'andere')).rejects.toThrow(/beschädigt/)
    await expect(unpackSession(packed.slice(0, 5000), s.id)).rejects.toThrow(/beschädigt/)
    await expect(unpackSession(await packSession({ ...s, laps: [{ id: 'x', label: 'x', t0: 5, t1: 1 }] }), s.id)).rejects.toThrow(/beschädigt/)
    const e = await unpackJson(await packJson(entryOf(s)))
    expect(readEntry(e, s.id)).toEqual(entryOf(s))
    expect(readEntry({ ...(e as object), meta: null }, s.id)).toBeNull()
    expect(readEntry({ ...(e as object), log: [{ key: 'a' }] }, s.id)).toBeNull()
  })
  it('übernimmt nur verständliche Einstellungen und keine Zeiten aus der Zukunft', () => {
    const good = { formeln: { v: [{ name: 'A', unit: '', expr: '[B]' }], t: 9e15 }, 'setups/a': { v: { forkComp: 5, notes: 'x' }, t: 3 } }
    expect(readSettingsFrom({ ...good, fahrer: { v: { mass: 'x' }, t: 1 }, grenzwerte: { v: { lambda: null }, t: 1 }, trimtabellen: { v: 5, t: 1 }, 'setups/b': { v: { a: {} }, t: 1 }, thema: { v: 'dark', t: 1 }, auswertungen: null }, 100))
      .toEqual({ formeln: { v: good.formeln.v, t: 1 }, 'setups/a': good['setups/a'] })
    expect(readSettingsFrom([1], 1)).toEqual({})
    const mine = { formeln: { v: [], t: 100 } }
    expect(mergeSettings(mine, readSettingsFrom(good, 200), 200).formeln).toEqual(mine.formeln)
  })
  it('führt Einstellungen zusammen, ohne etwas zu verlieren', () => {
    const here = { 'setups/a': { v: { forkComp: 5 }, t: 20 }, 'setups/b': { v: { x: 1 }, t: 5 }, formeln: { v: [{ name: 'A' }, { name: 'B' }], t: 0 }, fahrer: { v: 1, t: 0 } }
    const there = { 'setups/a': { v: { forkComp: 4 }, t: 10 }, 'setups/b': { v: { x: 2 }, t: 9 }, 'setups/c': { v: {}, t: 1 }, formeln: { v: [{ name: 'A' }, { name: 'C' }], t: 7 }, fahrer: { v: 2, t: 0 } }
    const m = mergeSettings(here, there, 99)
    expect(m['setups/a']!.v).toEqual({ forkComp: 5 })
    expect(m['setups/b']!.v).toEqual({ x: 2 })
    expect(m['setups/c']).toBeDefined()
    expect(m.formeln).toEqual({ v: [{ name: 'A' }, { name: 'C' }, { name: 'B' }], t: 99 })
    expect(m.fahrer!.v).toBe(2)
    expect(mergeSettings(m, m, 100)).toEqual(m)
  })
})
