/*
 * Machbarkeit: Wie weit rutscht der Fahrer zur Seite? Lage der Hüftmitte (x, y, z) relativ zum Motorrad.
 * Künstliche Rechnung ohne echte Messdaten. Aufruf: node docs/studien/becken.ts
 *
 * Die Füße stehen auf den Rasten, die Hände am Lenker. Von dort führen die Glieder zur Hüfte:
 *   Raste – Unterschenkel – Oberschenkel – Hüfte   und   Griff – Unterarm – Oberarm – Schulter – Rumpf – Hüfte.
 * Ein Glied mit Sensor liefert seine Richtung, ein Glied ohne Sensor nur seine Länge.
 */
import { add, gauss, len, solve, wobble, type V } from './position.ts'

const L = { thigh: 0.43, shin: 0.43, upper: 0.3, lower: 0.29, torso: 0.5, hip: 0.1, shoulder: 0.19 }
const PEGS: [V, V] = [[0.52, -0.2, 0.4], [0.52, 0.2, 0.4]]
const GRIPS: [V, V] = [[1.21, -0.33, 0.86], [1.21, 0.33, 0.86]]
/** Gelenk zwischen zwei Punkten, zur Richtung `out` gebeugt. */
function joint(a: V, b: V, la: number, lb: number, out: V): V {
  const d = add(b, a, -1)
  const l = Math.min(len(d), la + lb - 0.001)
  const k = (la * la - lb * lb + l * l) / (2 * l)
  const u = d.map((x) => x / len(d)) as V
  const o = add(out, u, -(out[0] * u[0] + out[1] * u[1] + out[2] * u[2]))
  return add(add(a, u, k), o, Math.sqrt(Math.max(0, la * la - k * k)) / len(o))
}
export interface Layout { name: string; thigh?: boolean; shin?: boolean; trunk?: boolean; lower?: boolean; upper?: boolean }
const LAYOUTS: Layout[] = [
  { name: 'nur Oberschenkel', thigh: true },
  { name: 'nur Unterschenkel', shin: true },
  { name: 'Ober- und Unterschenkel', thigh: true, shin: true },
  { name: 'Höcker + Unterarme', trunk: true, lower: true },
  { name: 'Höcker + Unterarme + Oberschenkel', trunk: true, lower: true, thigh: true },
  { name: 'Höcker + Unterarme + Unterschenkel', trunk: true, lower: true, shin: true },
  { name: 'Höcker + Unterarme + Beine ganz', trunk: true, lower: true, thigh: true, shin: true },
  { name: 'Höcker + Arme ganz + Oberschenkel', trunk: true, lower: true, upper: true, thigh: true },
]
const CASES: [string, V, V][] = [['mittig', [0.45, 0, 0.85], [0.79, 0, 0.61]], ['Hang-off rechts', [0.43, -0.15, 0.8], [0.8, -0.1, 0.59]]]

/** Fehler rms in mm. Glieder auf 10 mm vermessen, Sitzhöhe der Hüfte auf 30 mm geschätzt, Fuß auf der Raste ±15 mm. */
export function run(layout: Layout, deg: number, hip: V, torsoDir: V, footMm = 15) {
  const N = 3000
  const sum = [0, 0, 0]
  const shoulder = add(hip, torsoDir, L.torso / len(torsoDir))
  const mm = (k: number) => (gauss() * k) / 1000
  for (let i = 0; i < N; i++) {
    const torso = wobble(add([0, 0, 0], torsoDir, (L.torso + mm(10)) / len(torsoDir)), deg)
    type Limb = { fixed: V; near: V; far: V; nearLen: number; farLen: number; off: V; viaTorso: boolean; hasNear: boolean; hasFar: boolean }
    const limbs: Limb[] = []
    for (const k of [0, 1] as const) {
      const side = k ? 1 : -1
      // Bein: Das innere Knie klappt nach außen, das äußere liegt am Tank.
      const h = add(hip, [0, side * L.hip, 0])
      const foot = PEGS[k]
      const knee = joint(h, foot, L.thigh, L.shin, [0.8, side * 0.35, 0.3])
      const [el, es] = [mm(10), mm(10)]
      limbs.push({
        fixed: foot, hasNear: !!layout.shin, hasFar: !!layout.thigh, viaTorso: false, off: [0, side * L.hip, 0], nearLen: L.shin + es, farLen: L.thigh + el,
        // Wahre Fußlage weicht von der angenommenen ab.
        near: wobble(add(knee, add(foot, [mm(footMm), mm(footMm), 0]), -1), deg), far: wobble(add(h, knee, -1), deg),
      })
      const s = add(shoulder, [0, side * L.shoulder, 0])
      const elbow = joint(s, GRIPS[k], L.upper, L.lower, [0, side, -1])
      if (layout.trunk) limbs.push({
        fixed: GRIPS[k], hasNear: !!layout.lower, hasFar: !!layout.upper, viaTorso: true, off: wobble([0, side * L.shoulder, 0], deg), nearLen: L.lower + mm(10), farLen: L.upper + mm(10),
        near: wobble(add(elbow, GRIPS[k], -1), deg), far: wobble(add(s, elbow, -1), deg),
      })
    }
    const seat = hip[2] + mm(30)
    // Gewicht nach erwartetem Fehler: Je mehr Glieder die Winkel nutzen, desto ungenauer die Kette.
    const weight = (b: Limb) => 1 / Math.hypot(0.015, ((deg * Math.PI) / 180) * Math.hypot(b.hasNear ? b.nearLen : 0, b.hasFar ? b.farLen : 0, b.viaTorso ? L.torso : 0))
    const p = solve(add(hip, [mm(30), mm(30), mm(30)]), (q) => {
      const r = [(q[2] - seat) / 0.03]
      for (const b of limbs) {
        const w = weight(b)
        const end = add(b.viaTorso ? add(q, torso) : q, b.off)
        if (b.hasNear && b.hasFar) r.push(...(add(add(add(b.fixed, b.near), b.far), end, -1).map((x) => x * w)))
        else if (b.hasNear) r.push((len(add(end, add(b.fixed, b.near), -1)) - b.farLen) * w)
        else if (b.hasFar) r.push((len(add(add(end, b.far, -1), b.fixed, -1)) - b.nearLen) * w)
      }
      return r
    })
    for (let j = 0; j < 3; j++) sum[j]! += (p[j]! - hip[j]!) ** 2
  }
  return sum.map((s) => Math.round(Math.sqrt(s / N) * 1000))
}

if (process.argv[1]?.endsWith('becken.ts')) {
  console.log('Fehler der Hüftmitte, rms in mm: x längs / y seitlich / z hoch')
  for (const [name, hip, dir] of CASES) for (const l of LAYOUTS) console.log(name.padEnd(16), l.name.padEnd(36), [1, 3, 6].map((d) => `${d}°: ${run(l, d, hip, dir).join(' / ')}`.padEnd(24)).join(''))
  console.log('Fuß nicht mittig auf der Raste (±40 mm), Hang-off, 3°:', run(LAYOUTS[4]!, 3, CASES[1]![1], CASES[1]![2], 40).join(' / '))
}
