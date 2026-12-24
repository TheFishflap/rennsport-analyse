import { DurableObject } from 'cloudflare:workers'

/*
 * Cloudflare Worker. Die App selbst sind statische Dateien; hier landen nur /api/*-Aufrufe.
 * Das Online-Archiv nimmt nur Aufrufe mit dem Ausweis aus dem Archiv-Link an und speichert Blöcke, die der
 * Browser verschlüsselt hat (src/core/vault.ts). Der Schlüssel kommt hier nie an.
 */
interface Env { ARCHIVE: DurableObjectNamespace<Archive>; /** SHA-256 des Ausweises, siehe scripts/archiv-link.ts. */ ARCHIVE_HASH: string }

const NO_STORE = { 'cache-control': 'no-store' }
const fail = (status: number, error: string) => Response.json({ error }, { status, headers: NO_STORE })
const MAX_PART = 1_500_000
const MAX_HEAD = 200_000
/** Der kostenlose Tarif endet bei 5 GB; vorher sauber ablehnen. */
const MAX_TOTAL = 4.5e9

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/status') return Response.json({ ok: true }, { headers: NO_STORE })
    if (pathname !== '/api/archiv' && !pathname.startsWith('/api/archiv/')) return fail(404, 'Nicht gefunden')
    const token = /^Bearer ([\w-]{43})$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))].map((b) => b.toString(16).padStart(2, '0')).join('')
    if (!token || hash !== env.ARCHIVE_HASH) return fail(403, 'Dieser Archiv-Link gilt nicht (mehr).')
    return env.ARCHIVE.get(env.ARCHIVE.idFromName(hash)).fetch(request)
  },
} satisfies ExportedHandler<Env>

export class Archive extends DurableObject<Env> {
  sql = this.ctx.storage.sql
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, upload TEXT NOT NULL, parts INTEGER NOT NULL, head TEXT NOT NULL, deleted INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS parts (id TEXT NOT NULL, upload TEXT NOT NULL, n INTEGER NOT NULL, at INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (id, upload, n)) WITHOUT ROWID;
    `)
  }

  async fetch(request: Request): Promise<Response> {
    const [id, upload, n, more] = new URL(request.url).pathname.split('/').slice(3)
    const { method } = request
    if (id === undefined) return method === 'GET' ? Response.json({ items: this.sql.exec('SELECT id, rev, upload, parts, head, deleted FROM items').toArray() }, { headers: NO_STORE }) : fail(405, 'Nicht erlaubt')
    if (!/^[\w-]{1,64}$/.test(id) || more !== undefined || (upload !== undefined && !/^[\w-]{1,64}$/.test(upload))) return fail(400, 'Ungültige Kennung')

    if (upload !== undefined) {
      if (n === undefined || !/^\d{1,4}$/.test(n)) return fail(400, 'Ungültiger Block')
      if (method === 'GET') {
        const row = this.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM parts WHERE id = ? AND upload = ? AND n = ?', id, upload, Number(n)).toArray()[0]
        return row ? new Response(row.data, { headers: { ...NO_STORE, 'content-type': 'application/octet-stream' } }) : fail(404, 'Die Messung wurde gerade geändert.')
      }
      if (method !== 'PUT') return fail(405, 'Nicht erlaubt')
      const data = await request.arrayBuffer()
      if (data.byteLength > MAX_PART) return fail(413, 'Block zu groß')
      if (this.sql.databaseSize + data.byteLength > MAX_TOTAL) return fail(507, 'Das Online-Archiv ist voll. Lösche, was du nicht mehr brauchst.')
      this.sql.exec('INSERT OR REPLACE INTO parts (id, upload, n, at, data) VALUES (?, ?, ?, ?, ?)', id, upload, Number(n), Date.now(), data)
      return Response.json({ ok: true }, { headers: NO_STORE })
    }

    const old = this.sql.exec<{ rev: number }>('SELECT rev FROM items WHERE id = ?', id).toArray()[0]
    const rev = (old?.rev ?? 0) + 1
    if (method === 'DELETE') {
      this.ctx.storage.transactionSync(() => {
        this.sql.exec("INSERT OR REPLACE INTO items (id, rev, upload, parts, head, deleted) VALUES (?, ?, '', 0, '', 1)", id, rev)
        this.sql.exec('DELETE FROM parts WHERE id = ?', id)
      })
      return Response.json({ rev }, { headers: NO_STORE })
    }
    if (method !== 'POST') return fail(405, 'Nicht erlaubt')
    const c = await request.json<{ upload?: unknown; parts?: unknown; head?: unknown; base?: unknown }>().catch(() => null)
    if (!c || typeof c.upload !== 'string' || !/^[\w-]{1,64}$/.test(c.upload) || !Number.isInteger(c.parts) || typeof c.head !== 'string' || c.head.length > MAX_HEAD) return fail(400, 'Ungültiger Abschluss')
    const { upload: next, parts, head } = c as { upload: string; parts: number; head: string }
    return this.ctx.storage.transactionSync(() => {
      // Nach dem Warten auf den Inhalt neu lesen: Ein anderes Gerät kann schneller gewesen sein.
      const current = this.sql.exec<{ rev: number }>('SELECT rev FROM items WHERE id = ?', id).toArray()[0]?.rev ?? 0
      if (c.base !== current) return fail(409, 'Ein anderes Gerät war schneller.')
      const { count } = this.sql.exec<{ count: number }>('SELECT count(*) AS count FROM parts WHERE id = ? AND upload = ? AND n < ?', id, next, parts).one()
      if (count !== parts || parts < 1) return fail(400, 'Es fehlen Blöcke.')
      this.sql.exec('INSERT OR REPLACE INTO items (id, rev, upload, parts, head, deleted) VALUES (?, ?, ?, ?, ?, 0)', id, current + 1, next, parts, head)
      this.sql.exec('DELETE FROM parts WHERE id = ? AND upload <> ?', id, next)
      // Reste abgebrochener Uploads anderer Messungen.
      this.sql.exec('DELETE FROM parts WHERE at < ? AND NOT EXISTS (SELECT 1 FROM items i WHERE i.id = parts.id AND i.upload = parts.upload)', Date.now() - 86_400_000)
      return Response.json({ rev: current + 1 }, { headers: NO_STORE })
    })
  }
}
