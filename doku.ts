import { dirname, join, normalize, relative } from 'node:path'
import { Marked } from 'marked'
import type { Plugin } from 'vite'

const REPO = 'https://github.com/TheFishflap/rennsport-analyse/blob/main/'
/** Seiten der Dokumentation auf der Website. Quelle sind dieselben Dateien wie auf GitHub. */
export const PAGES: Record<string, string> = { 'README.md': 'projekt', 'docs/FAHRPLAN.md': 'fahrplan', 'docs/FORSCHUNG.md': 'forschung', 'firmware/README.md': 'sensoren', 'docs/REGLEMENT.md': 'reglement' }

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
/** Sprungmarken wie auf GitHub, damit Verweise an beiden Orten funktionieren. */
export const slug = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-')

export function target(href: string, file: string): string {
  if (/^https?:/.test(href)) return href
  const [path = '', anchor] = href.split('#')
  const full = path ? normalize(join(dirname(file), path)) : file
  const page = PAGES[full]
  if (!page) return REPO + full + (anchor ? `#${anchor}` : '')
  return `#doku/${page}${anchor ? `/${decodeURIComponent(anchor)}` : ''}`
}

export function render(text: string, file: string) {
  const toc: { id: string; title: string }[] = []
  const used = new Map<string, number>()
  const md = new Marked({
    renderer: {
      // Rohes HTML kommt in unseren Dateien nicht vor und wird nur als Text gezeigt.
      html: ({ text }) => escape(text),
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens)
        const title = this.parser.parseInline(tokens, this.parser.textRenderer)
        const base = slug(title)
        const n = used.get(base) ?? 0
        used.set(base, n + 1)
        const id = n ? `${base}-${n}` : base
        if (depth === 2) toc.push({ id, title })
        return `<h${depth} id="${escape(id)}" tabindex="-1">${inner}</h${depth}>`
      },
      link({ href, tokens }) {
        const to = target(href, file)
        return `<a href="${escape(to)}"${to.startsWith('#') ? '' : ' target="_blank" rel="noopener"'}>${this.parser.parseInline(tokens)}</a>`
      },
    },
  })
  const html = (md.parse(text) as string).replace(/<table>/g, '<div class="wide" tabindex="0"><table>').replace(/<\/table>/g, '</table></div>')
  return { html, toc, source: REPO + file }
}

/** Übersetzt `.md` beim Bauen in HTML, im Browser läuft dafür kein eigener Code. */
export const doku = (): Plugin => ({
  name: 'doku',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('.md')) return
    return { code: `export default ${JSON.stringify(render(code, relative(process.cwd(), id)))}`, map: null, moduleType: 'js' }
  },
})
