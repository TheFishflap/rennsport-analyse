import type { Channel, Session } from './types.ts'
import { smooth, valueAt } from './signal.ts'

/*
 * Formelkanäle: [Kanalname], Zahlen, + − * / ^, Vergleiche, && ||, Funktionen.
 * Eigener Parser statt eval, damit geteilte Formeln keinen Code ausführen können.
 */
export interface Formula {
  name: string
  unit: string
  expr: string
}

type Node =
  | { k: 'num'; v: number }
  | { k: 'ch'; name: string }
  | { k: 'op'; op: string; a: Node; b: Node }
  | { k: 'neg'; a: Node }
  | { k: 'fn'; name: string; args: Node[] }

const DEG = Math.PI / 180
const POINT: Record<string, { n: [number, number]; f: (...a: number[]) => number }> = {
  abs: { n: [1, 1], f: Math.abs },
  sqrt: { n: [1, 1], f: Math.sqrt },
  exp: { n: [1, 1], f: Math.exp },
  ln: { n: [1, 1], f: Math.log },
  log10: { n: [1, 1], f: Math.log10 },
  sin: { n: [1, 1], f: (x) => Math.sin(x! * DEG) },
  cos: { n: [1, 1], f: (x) => Math.cos(x! * DEG) },
  tan: { n: [1, 1], f: (x) => Math.tan(x! * DEG) },
  asin: { n: [1, 1], f: (x) => Math.asin(x!) / DEG },
  acos: { n: [1, 1], f: (x) => Math.acos(x!) / DEG },
  atan: { n: [1, 1], f: (x) => Math.atan(x!) / DEG },
  atan2: { n: [2, 2], f: (y, x) => Math.atan2(y!, x!) / DEG },
  round: { n: [1, 1], f: Math.round },
  sign: { n: [1, 1], f: Math.sign },
  min: { n: [2, 9], f: Math.min },
  max: { n: [2, 9], f: Math.max },
  if: { n: [3, 3], f: (c, a, b) => (c ? a! : b!) },
}
/** Funktionen über den Verlauf; das zweite Argument ist eine feste Zahl in Sekunden. */
const SERIES: Record<string, number> = { diff: 1, integ: 1, smooth: 2, shift: 2 }
const CONST: Record<string, number> = { pi: Math.PI, g: 9.80665 }

export const FUNCTION_NAMES = [...Object.keys(POINT), ...Object.keys(SERIES)]

export function parseFormula(src: string): Node {
  const tokens: { t: 'num' | 'ch' | 'id' | 'op'; s: string }[] = []
  const re = /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+)|\[([^\]]+)\]|([a-z_]\w*)|(<=|>=|==|!=|&&|\|\||[-+*/^(),<>]))/iy
  let at = 0
  while (src.slice(at).trim() !== '') {
    re.lastIndex = at
    const m = re.exec(src)
    if (!m) throw new Error(`Unerwartetes Zeichen: „${src.slice(at).trim().slice(0, 12)}“`)
    at = re.lastIndex
    tokens.push(m[1] ? { t: 'num', s: m[1] } : m[2] ? { t: 'ch', s: m[2].trim() } : m[3] ? { t: 'id', s: m[3].toLowerCase() } : { t: 'op', s: m[4]! })
  }
  if (tokens.length === 0) throw new Error('Die Formel ist leer.')
  let i = 0
  const isOp = (...ops: string[]) => tokens[i]?.t === 'op' && ops.includes(tokens[i]!.s)
  const need = (op: string) => {
    if (!isOp(op)) throw new Error(`„${op}“ fehlt${tokens[i] ? ` vor „${tokens[i]!.s}“` : ' am Ende'}.`)
    i++
  }
  const level = (ops: string[], next: () => Node) => (): Node => {
    let a = next()
    while (isOp(...ops)) {
      const op = tokens[i++]!.s
      a = { k: 'op', op, a, b: next() }
    }
    return a
  }
  const atom = (): Node => {
    const tok = tokens[i++]
    if (!tok) throw new Error('Die Formel endet zu früh.')
    if (tok.t === 'num') return { k: 'num', v: Number(tok.s) }
    if (tok.t === 'ch') return { k: 'ch', name: tok.s }
    if (tok.t === 'id') {
      if (!isOp('(')) {
        if (tok.s in CONST) return { k: 'num', v: CONST[tok.s]! }
        throw new Error(`„${tok.s}“ ist unbekannt. Kanäle stehen in eckigen Klammern: [Engine Speed]`)
      }
      i++
      const args: Node[] = []
      if (!isOp(')')) {
        do args.push(or())
        while (isOp(',') && ++i)
      }
      need(')')
      const range = POINT[tok.s]?.n ?? (tok.s in SERIES ? [SERIES[tok.s]!, SERIES[tok.s]!] : null)
      if (!range) throw new Error(`Die Funktion „${tok.s}“ gibt es nicht.`)
      if (args.length < range[0]! || args.length > range[1]!) throw new Error(`„${tok.s}“ braucht ${range[0]} Argument(e).`)
      if (SERIES[tok.s] === 2 && constant(args[1]!) === null) throw new Error(`Das zweite Argument von „${tok.s}“ muss eine Zahl in Sekunden sein.`)
      return { k: 'fn', name: tok.s, args }
    }
    if (tok.s === '(') {
      const a = or()
      need(')')
      return a
    }
    throw new Error(`Unerwartet: „${tok.s}“`)
  }
  const power = (): Node => {
    const a = atom()
    if (!isOp('^')) return a
    i++
    return { k: 'op', op: '^', a, b: unary() }
  }
  const unary = (): Node => {
    if (isOp('-')) {
      i++
      return { k: 'neg', a: unary() }
    }
    if (isOp('+')) i++
    return power()
  }
  const or: () => Node = level(['||'], level(['&&'], level(['<', '>', '<=', '>=', '==', '!='], level(['+', '-'], level(['*', '/'], unary)))))
  const tree = or()
  if (i < tokens.length) throw new Error(`Unerwartet: „${tokens[i]!.s}“`)
  return tree
}

function constant(n: Node): number | null {
  if (n.k === 'num') return n.v
  if (n.k === 'neg') {
    const v = constant(n.a)
    return v === null ? null : -v
  }
  return null
}

function channelsIn(n: Node, out = new Set<string>()): Set<string> {
  if (n.k === 'ch') out.add(n.name)
  else if (n.k === 'op') channelsIn(n.b, channelsIn(n.a, out))
  else if (n.k === 'neg') channelsIn(n.a, out)
  else if (n.k === 'fn') n.args.forEach((a) => channelsIn(a, out))
  return out
}

const BIN: Record<string, (a: number, b: number) => number> = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => a / b,
  '^': (a, b) => a ** b,
  '<': (a, b) => +(a < b),
  '>': (a, b) => +(a > b),
  '<=': (a, b) => +(a <= b),
  '>=': (a, b) => +(a >= b),
  '==': (a, b) => +(a === b),
  '!=': (a, b) => +(a !== b),
  '&&': (a, b) => +(!!a && !!b),
  '||': (a, b) => +(!!a || !!b),
}

/** Formel auf eine Messung anwenden; gerechnet wird in der höchsten Rate der beteiligten Kanäle. */
export function evaluate(f: Formula, s: Session): Channel {
  const tree = parseFormula(f.expr)
  const used = [...channelsIn(tree)].map((name) => {
    const c = s.channels.find((x) => x.name.toLowerCase() === name.toLowerCase())
    if (!c) throw new Error(`Der Kanal „${name}“ fehlt in „${s.name}“.`)
    return c
  })
  if (used.length === 0) throw new Error('Die Formel braucht mindestens einen Kanal in eckigen Klammern.')
  const freq = Math.max(...used.map((c) => c.freq))
  const n = Math.floor(s.duration * freq + 1e-6) + 1

  const run = (x: Node): Float64Array => {
    const out = new Float64Array(n)
    if (x.k === 'num') return out.fill(x.v)
    if (x.k === 'ch') {
      const c = used.find((u) => u.name.toLowerCase() === x.name.toLowerCase())!
      for (let i = 0; i < n; i++) out[i] = valueAt(c, i / freq)
      return out
    }
    if (x.k === 'neg') return run(x.a).map((v) => -v)
    if (x.k === 'op') {
      const a = run(x.a)
      const b = run(x.b)
      const op = BIN[x.op]!
      for (let i = 0; i < n; i++) out[i] = op(a[i]!, b[i]!)
      return out
    }
    const a = run(x.args[0]!)
    if (x.name === 'diff') {
      for (let i = 0; i < n; i++) {
        const lo = Math.max(0, i - 1)
        const hi = Math.min(n - 1, i + 1)
        out[i] = ((a[hi]! - a[lo]!) * freq) / (hi - lo || 1)
      }
      return out
    }
    if (x.name === 'integ') {
      for (let i = 1; i < n; i++) out[i] = out[i - 1]! + ((a[i]! || 0) + (a[i - 1]! || 0)) / 2 / freq
      return out
    }
    if (x.name === 'smooth') return smooth(a, Math.max(0, Math.round((constant(x.args[1]!)! * freq) / 2)))
    if (x.name === 'shift') {
      const by = Math.round(constant(x.args[1]!)! * freq)
      for (let i = 0; i < n; i++) out[i] = a[i - by] ?? NaN
      return out
    }
    const args = [a, ...x.args.slice(1).map(run)]
    const fn = POINT[x.name]!.f
    for (let i = 0; i < n; i++) out[i] = fn(...args.map((v) => v[i]!))
    return out
  }
  return { name: f.name, unit: f.unit, freq, data: run(tree), step: false, derived: true }
}
