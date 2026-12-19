/*
 * Cloudflare Worker. Die App selbst sind statische Dateien; hier landen nur /api/*-Aufrufe.
 * Messdaten laufen bewusst nicht hierüber, solange es keine Anmeldung gibt (docs/FAHRPLAN.md).
 */
export default {
  fetch(request: Request): Response {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/status') return Response.json({ ok: true }, { headers: { 'cache-control': 'no-store' } })
    return Response.json({ error: 'Nicht gefunden' }, { status: 404 })
  },
} satisfies ExportedHandler
