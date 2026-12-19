import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import fahrplan from '../../docs/FAHRPLAN.md'
import forschung from '../../docs/FORSCHUNG.md'
import reglement from '../../docs/REGLEMENT.md'
import sensoren from '../../firmware/README.md'
import projekt from '../../README.md'

const PAGES = [{ key: 'projekt', title: 'Projekt', ...projekt }, { key: 'fahrplan', title: 'Fahrplan', ...fahrplan }, { key: 'forschung', title: 'Forschungsstand', ...forschung }, { key: 'sensoren', title: 'Sensoren', ...sensoren }, { key: 'reglement', title: 'Reglement', ...reglement }]

/** `#doku/<Seite>/<Sprungmarke>` */
function read() {
  const [, page, anchor] = location.hash.split('/')
  return { page: PAGES.find((p) => p.key === page) ?? PAGES[0]!, anchor: anchor ? decodeURIComponent(anchor) : null }
}

export default function Docs() {
  const [at, setAt] = useState(read)
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const on = () => { if (location.hash.startsWith('#doku')) setAt(read()) }
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  useLayoutEffect(() => {
    const el = at.anchor ? document.getElementById(at.anchor) : top.current
    el?.scrollIntoView({ block: 'start' })
    if (at.anchor) el?.focus({ preventScroll: true })
  }, [at])
  const { page } = at
  return (
    <div className="docs" ref={top}>
      <nav aria-label="Dokumentation">{PAGES.map((p) => <a key={p.key} href={`#doku/${p.key}`} aria-current={p === page ? 'page' : undefined}>{p.title}</a>)}</nav>
      <details className="toc"><summary>Inhalt</summary><ul>{page.toc.map((h) => <li key={h.id}><a href={`#doku/${page.key}/${encodeURIComponent(h.id)}`}>{h.title}</a></li>)}</ul></details>
      {/* Eigene Dateien aus dem Repo, beim Bauen übersetzt (doku.ts). */}
      <article dangerouslySetInnerHTML={{ __html: page.html }} />
      <p className="hint"><a href={page.source} target="_blank" rel="noopener">Diese Seite auf GitHub</a></p>
    </div>
  )
}
