/** Zylinder-Trimtabelle aus M1 Tune (CSV-Export „M1,v2“): Drehzahl × Drosselklappe → %Trim. */
export interface TrimTable {
  file: string
  cylinder: number
  unit: string
  /** Kanal und Stützstellen der Spalten (Drehzahl) und Zeilen (Drosselklappe), in Dateireihenfolge. */
  x: { name: string; unit: string; at: number[] }
  y: { name: string; unit: string; at: number[] }
  /** Werte [Zeile][Spalte] in Dateireihenfolge. */
  z: number[][]
  /** Originaltext; beim Schreiben werden nur geänderte Zellen ersetzt. */
  text: string
}

const HEAD = 5 // Kennung, Body, Cols, Rows, Spaltenachse
const unquote = (s: string) => s.replace(/^"|"$/g, '')

export const isTrimTable = (text: string) => /^M1,v\d+\r?\nBody,/.test(text)

export function parseTrimTable(text: string, file: string): TrimTable {
  // M1 Tune hängt ein Nullbyte an das Dateiende.
  const rows = text.replaceAll('\0', '').split(/\r?\n/).filter((l) => l !== '').map((l) => l.split(',').map(unquote))
  if (!isTrimTable(text) || rows[2]?.[0] !== 'Cols' || rows[3]?.[0] !== 'Rows' || rows.length < HEAD + 2) {
    throw new Error('Das ist keine Tabelle aus M1 Tune mit Drehzahl und Drosselklappe.')
  }
  const [, unit = ''] = rows[1]!
  if (!unit.startsWith('%')) throw new Error(`Die Tabelle enthält „${unit}“ statt eines Trims in Prozent.`)
  const at = rows[4]!.slice(1).map(Number)
  const body = rows.slice(HEAD)
  const z = body.map((r) => r.slice(1).map(Number))
  const yAt = body.map((r) => Number(r[0]))
  if (z.some((r) => r.length !== at.length) || [...at, ...yAt, ...z.flat()].some((v) => !Number.isFinite(v))) {
    throw new Error('Die Tabelle ist unvollständig oder enthält ungültige Zahlen.')
  }
  if (!monotonic(at) || !monotonic(yAt)) throw new Error('Die Achsen der Tabelle sind nicht durchgehend sortiert.')
  const x = { unit: rows[2]![1] ?? '', name: rows[2]![2] ?? '', at }
  const y = { unit: rows[3]![1] ?? '', name: rows[3]![2] ?? '', at: yAt }
  const cylinder = Number(/(\d+)\s*$/.exec(y.name)?.[1] ?? /cyl\w*\s*(\d+)/i.exec(file)?.[1])
  if (!cylinder) throw new Error('Weder die Tabelle noch der Dateiname nennt den Zylinder.')
  return { file, cylinder, unit, x, y, z, text }
}

/** Dieselbe Datei mit neuen Werten. Unveränderte Zellen bleiben Zeichen für Zeichen erhalten. */
export function writeTrimTable(t: TrimTable, z: number[][]): string {
  let row = -HEAD
  return t.text.split(/(\r?\n)/).map((part) => {
    if (/^\r?\n$/.test(part)) return part
    const r = row++
    if (r < 0 || !z[r]) return part
    return part.split(',').map((cell, c) => {
      const v = z[r]![c - 1]
      return c === 0 || v === undefined || v === t.z[r]![c - 1] ? cell : cell.replace(/"[^"]*"/, `"${exponential(v)}"`)
    }).join(',')
  }).join('')
}

/** Zahlformat von M1 Tune: 17 Nachkommastellen, dreistelliger Exponent. */
const exponential = (v: number) => v.toExponential(17).replace(/e([+-])(\d+)$/, (_, s: string, d: string) => `e${s}${d.padStart(3, '0')}`)

const monotonic = (a: number[]) => a.every((v, i) => i === 0 || (a[1]! > a[0]! ? v > a[i - 1]! : v < a[i - 1]!))
