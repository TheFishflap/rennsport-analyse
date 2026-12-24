import { describe, expect, it } from 'vitest'
import { demoSession } from '../src/core/demo.ts'
import { fingerprint, mergeSettings, newSecret, openVault, packSession, seal, unpackSession, unseal } from '../src/core/vault.ts'

describe('Online-Archiv', () => {
  it('gibt eine Messung bitgenau zurück und lässt berechnete Kanäle weg', async () => {
    const s = demoSession()
    s.channels[0]!.data[3] = NaN
    const packed = await packSession({ ...s, channels: [...s.channels, { ...s.channels[0]!, name: 'Formel', derived: true }] })
    const back = await unpackSession(packed)
    expect(back.channels.map((c) => c.name)).toEqual(s.channels.filter((c) => !c.derived).map((c) => c.name))
    for (const c of back.channels) expect(c.data).toEqual(s.channels.find((x) => x.name === c.name)!.data)
    expect(back.laps).toEqual(s.laps)
    expect(packed.length).toBeLessThan(s.channels.reduce((a, c) => a + c.data.byteLength, 0))
  })
  it('öffnet nur mit demselben Link und am selben Platz', async () => {
    const [a, b] = [await openVault(newSecret()), await openVault(newSecret())]
    const box = await seal(a, 'x/1', new Uint8Array([1, 2, 3]))
    expect([...await unseal(a, 'x/1', box)]).toEqual([1, 2, 3])
    await expect(unseal(b, 'x/1', box)).rejects.toThrow(/beschädigt/)
    await expect(unseal(a, 'x/2', box)).rejects.toThrow(/beschädigt/)
    expect(await fingerprint(a.token)).not.toBe(await fingerprint(b.token))
    await expect(openVault('kurz')).rejects.toThrow(/unvollständig/)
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
