import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PAGES, render, slug, target } from '../doku.ts'

const all = Object.entries(PAGES).map(([file, key]) => ({ file, key, ...render(readFileSync(file, 'utf8'), file) }))

describe('Dokumentation auf der Website', () => {
  it('bildet Sprungmarken wie GitHub', () => expect(slug('Reichen Sensoren für x, y, z?')).toBe('reichen-sensoren-für-x-y-z'))
  it('führt Verweise auf Seiten in die App, andere zu GitHub', () => {
    expect(target('FORSCHUNG.md#live-übertragung', 'docs/FAHRPLAN.md')).toBe('#doku/forschung/live-übertragung')
    expect(target('../src/core/body.ts', 'docs/FORSCHUNG.md')).toBe('https://github.com/TheFishflap/rennsport-analyse/blob/main/src/core/body.ts')
  })
  it('zeigt rohes HTML nur als Text', () => expect(render('<script>x</script>', 'README.md').html).not.toContain('<script'))
  it('enthält keine Verweise ins Leere', () => {
    for (const page of all) for (const [, href] of page.html.matchAll(/href="([^"]+)"/g)) {
      const local = href!.match(/^#doku\/([^/]+)(?:\/(.+))?$/)
      if (local) expect(all.find((p) => p.key === local[1])!.html, href).toContain(local[2] ? `id="${local[2]}"` : '')
      else if (href!.includes('rennsport-analyse/blob/main/')) expect(existsSync(href!.split('/blob/main/')[1]!), href).toBe(true)
    }
  })
})
