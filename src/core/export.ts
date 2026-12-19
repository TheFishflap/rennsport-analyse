import type { Channel, Lap } from './types.ts'
import { valueAt } from './signal.ts'

/** CSV im deutschen Excel-Format: Semikolon, Dezimalkomma. */
export function toCsv(channels: Channel[], lap: Lap, freq: number): string {
  const n = Math.floor((lap.t1 - lap.t0) * freq + 1e-6) + 1
  const digits = channels.map((c) => (c.data instanceof Float64Array && !c.derived ? 7 : c.step ? 0 : 3))
  // Führende =,+,-,@ würde Excel als Formel ausführen.
  const cell = (s: string) => `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`
  const lines = [['Time', ...channels.map((c) => c.name)].map(cell).join(';'), ['s', ...channels.map((c) => c.unit)].map(cell).join(';')]
  for (let i = 0; i < n; i++) {
    const t = i / freq
    const row = [t.toFixed(3)]
    channels.forEach((c, k) => {
      const v = valueAt(c, lap.t0 + t)
      row.push(Number.isFinite(v) ? v.toFixed(digits[k]) : '')
    })
    lines.push(row.join(';').replaceAll('.', ','))
  }
  return lines.join('\r\n') + '\r\n'
}
