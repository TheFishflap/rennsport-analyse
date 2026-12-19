/*
 * Machbarkeit: Wie genau lässt sich die Lage des Oberkörpers (x, y, z) relativ zum Motorrad aus Winkeln rechnen?
 * Künstliche Rechnung ohne echte Messdaten. Aufruf: node docs/studien/position.ts
 *
 * Bekannt: Richtung jedes Sensors relativ zum Motorrad (mit Fehler), Längen der Glieder, Lage der Lenkergriffe.
 * Gesucht: Mitte zwischen den Schultern. Beide Hände liegen am Lenker, das schließt die Kette Griff–Ellbogen–Schulter.
 * x nach vorn, y nach links, z nach oben, Meter.
 */
export type V = [number, number, number]
export const add = (a: V, b: V, k = 1): V => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]]
export const len = (a: V) => Math.hypot(...a)
let seed = 7
const uniform = () => (seed = (seed * 16807) % 2147483647) / 2147483647
export const gauss = () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform())

const UPPER = 0.3, LOWER = 0.29, HALF = 0.19 // Oberarm, Unterarm bis Griff, halbe Schulterbreite
const GRIPS: [V, V] = [[1.21, -0.33, 0.86], [1.21, 0.33, 0.86]]
/** Richtung um einen zufälligen Winkel (rms je Achse, Grad) verdrehen. */
export function wobble(d: V, deg: number): V {
  const s = (deg * Math.PI) / 180
  const r: V = add(d, [gauss() * s, gauss() * s, gauss() * s])
  const k = len(d) / len(r)
  return [r[0] * k, r[1] * k, r[2] * k]
}
/** Ellbogen aus Schulter und Griff, nach außen und unten gebeugt. */
function elbow(shoulder: V, grip: V, side: number): V {
  const d = add(grip, shoulder, -1)
  const l = len(d)
  const k = (UPPER ** 2 - LOWER ** 2 + l * l) / (2 * l)
  const h = Math.sqrt(UPPER ** 2 - k * k)
  const u: V = [d[0] / l, d[1] / l, d[2] / l]
  let o: V = [0, 0.7 * side, -0.7]
  const p = o[0] * u[0] + o[1] * u[1] + o[2] * u[2]
  o = add(o, u, -p)
  const q = len(o)
  return add(add(shoulder, u, k), [o[0] / q, o[1] / q, o[2] / q], h)
}
/** Kleinste Quadrate in drei Unbekannten mit numerischer Ableitung. */
export function solve(start: V, residual: (p: V) => number[]): V {
  let p = start
  for (let it = 0; it < 25; it++) {
    const r = residual(p)
    const J = [0, 1, 2].map((i) => { const q = [...p] as V; q[i]! += 1e-5; return residual(q).map((x, k) => (x - r[k]!) / 1e-5) })
    const A = J.map((a, i) => J.map((b, j) => a.reduce((s, x, k) => s + x * b[k]!, 0) + (i === j ? 1e-9 : 0)))
    const g = J.map((a) => -a.reduce((s, x, k) => s + x * r[k]!, 0))
    const det = (m: number[][]) => m[0]![0]! * (m[1]![1]! * m[2]![2]! - m[1]![2]! * m[2]![1]!) - m[0]![1]! * (m[1]![0]! * m[2]![2]! - m[1]![2]! * m[2]![0]!) + m[0]![2]! * (m[1]![0]! * m[2]![1]! - m[1]![1]! * m[2]![0]!)
    const D = det(A)
    const step = [0, 1, 2].map((c) => det(A.map((row, i) => row.map((x, j) => (j === c ? g[i]! : x)))) / D) as V
    const n = len(step)
    p = add(p, step, n > 0.05 ? 0.05 / n : 1)
    if (n < 1e-7) break
  }
  return p
}

const POSES: [string, V][] = [['mittig', [0.84, 0, 1.18]], ['geduckt', [0.92, 0, 1.02]], ['Hang-off rechts', [0.84, -0.17, 1.08]]]
/** lang: Längenfehler der Glieder (mm); sits: angenommene Höhe der Schultern, Fehler in mm. */
function run(deg: number, shoulderMid: V, layout: 'Oberarm' | 'Unterarm' | 'beide', lengthMm = 10, heightMm = 40) {
  const N = 3000
  const sum = [0, 0, 0]
  for (let i = 0; i < N; i++) {
    const across: V = [0, -HALF, 0]
    const tilt = wobble(across, deg)
    const eu = (gauss() * lengthMm) / 1000, el = (gauss() * lengthMm) / 1000
    const arms = [0, 1].map((k) => {
      const s = add(shoulderMid, across, k ? -1 : 1)
      const e = elbow(s, GRIPS[k]!, k ? 1 : -1)
      const grow = (v: V, d: number): V => { const f = (len(v) + d) / len(v); return [v[0] * f, v[1] * f, v[2] * f] }
      return { up: wobble(grow(add(e, s, -1), eu), deg), low: wobble(grow(add(GRIPS[k]!, e, -1), el), deg), grip: GRIPS[k]!, off: (k ? -1 : 1) as 1 | -1 }
    })
    const height = shoulderMid[2] + (gauss() * heightMm) / 1000
    const residual = (p: V) => arms.flatMap(({ up, low, grip, off }) => {
      const s = add(p, tilt, off)
      if (layout === 'beide') return add(add(add(s, up), low), grip, -1) as number[]
      return [layout === 'Oberarm' ? len(add(grip, add(s, up), -1)) - (LOWER + el) : len(add(add(grip, low, -1), s, -1)) - (UPPER + eu)]
    }).concat(layout === 'beide' ? [] : [(p[2] - height) * 0.25])
    const p = solve(add(shoulderMid, [gauss() * 0.03, gauss() * 0.03, gauss() * 0.03]), residual)
    for (let j = 0; j < 3; j++) sum[j]! += (p[j]! - shoulderMid[j]!) ** 2
  }
  return sum.map((s) => Math.round(Math.sqrt(s / N) * 1000))
}

if (process.argv[1]?.endsWith('position.ts')) {
  console.log('Fehler der Schultermitte, rms in mm (x längs, y seitlich, z hoch). Glieder auf 10 mm vermessen.')
  for (const deg of [1, 3, 6]) for (const [name, p] of POSES) {
    console.log(`${deg}° ${name.padEnd(16)}`, (['Oberarm', 'Unterarm', 'beide'] as const).map((l) => `${l}: ${run(deg, p, l).join(' / ')}`).join('   '))
  }
  // Zum Vergleich: zweifaches Integrieren einer Beschleunigung mit konstantem Nullpunktfehler.
  for (const t of [1, 5, 10]) console.log(`Reines Integrieren, 5 mg Nullpunktfehler, nach ${t} s: ${Math.round(0.5 * 0.005 * 9.81 * t * t * 1000)} mm`)
}
