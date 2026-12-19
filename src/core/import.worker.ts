import type { Session } from './types.ts'
import { isLd, parseLd } from './formats/ld.ts'
import { parseCsv } from './formats/csv.ts'
import { detectLaps } from './laps.ts'

export type ImportReply = { ok: true; session: Session } | { ok: false; error: string }

const port = self as unknown as {
  onmessage: ((e: MessageEvent<File>) => void) | null
  postMessage(reply: ImportReply, transfer?: Transferable[]): void
}

port.onmessage = async (e) => {
  try {
    const buf = await e.data.arrayBuffer()
    const session = isLd(buf) || /\.ld$/i.test(e.data.name) ? parseLd(buf, e.data.name) : parseCsv(buf, e.data.name)
    session.laps = detectLaps(session)
    port.postMessage({ ok: true, session }, [...new Set(session.channels.map((c) => c.data.buffer as ArrayBuffer))])
  } catch (err) {
    port.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
