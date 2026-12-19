import { useRef, useState } from 'react'
import { evaluate, FUNCTION_NAMES, type Formula } from '../core/formula.ts'
import { findChannel } from '../core/signal.ts'
import type { Session } from '../core/types.ts'

const PRESETS: (Formula & { needs: string })[] = [
  { name: 'Federgeschwindigkeit vorn', unit: 'mm/s', expr: 'diff(smooth([Suspension Position Front], 0.02))', needs: 'Suspension Position Front' },
  { name: 'Federgeschwindigkeit hinten', unit: 'mm/s', expr: 'diff(smooth([Suspension Position Rear], 0.02))', needs: 'Suspension Position Rear' },
  { name: 'Längsbeschleunigung', unit: 'g', expr: 'diff(smooth([GPS Speed], 0.2)) / 3.6 / g', needs: 'GPS Speed' },
  { name: 'Querbeschleunigung aus Schräglage', unit: 'g', expr: 'tan([Lean Angle])', needs: 'Lean Angle' },
  { name: 'Schlupf hinten', unit: '%', expr: 'if([Wheel Speed Front] > 30, ([Wheel Speed Rear] / [Wheel Speed Front] - 1) * 100, 0)', needs: 'Wheel Speed Rear' },
]

/** Formelkanal anlegen oder ändern, direkt in der Kanalliste. `was` ist der bisherige Stand. */
export function FormulaForm({ session, formulas, was, onSave, onDelete, onClose }: { session: Session; formulas: Formula[]; was?: Formula; onSave: (f: Formula) => void; onDelete: () => void; onClose: () => void }) {
  const [draft, setDraft] = useState<Formula>(was ?? { name: '', unit: '', expr: '' })
  const [error, setError] = useState('')
  const text = useRef<HTMLTextAreaElement>(null)
  const others = session.channels.filter((c) => c.name !== was?.name)
  const save = (f: Formula) => {
    try {
      const name = f.name.trim()
      if (!name) throw new Error('Der Kanal braucht einen Namen.')
      if (/[[\]]/.test(name)) throw new Error('Der Name darf keine eckigen Klammern enthalten.')
      if ([...others, ...formulas.filter((x) => x !== was)].some((c) => c.name.toLowerCase() === name.toLowerCase())) throw new Error(`Den Kanal „${name}“ gibt es schon.`)
      const next = { name, unit: f.unit.trim(), expr: f.expr.trim() }
      evaluate(next, { ...session, channels: others })
      onSave(next)
    } catch (e) { setError((e as Error).message) }
  }
  const insert = (name: string) => {
    const el = text.current!
    const at = el.selectionStart
    setDraft({ ...draft, expr: `${draft.expr.slice(0, at)}[${name}]${draft.expr.slice(el.selectionEnd)}` })
    el.focus()
    requestAnimationFrame(() => el.setSelectionRange(at + name.length + 2, at + name.length + 2))
  }
  const presets = was ? [] : PRESETS.filter((p) => findChannel(session, p.needs) && !formulas.some((f) => f.name === p.name))
  return (
    <form className="formula" onSubmit={(e) => { e.preventDefault(); save(draft) }} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
      {presets.length > 0 && <label className="field"><span>Vorlage</span><select value="" onChange={(e) => { const p = presets.find((x) => x.name === e.target.value); if (p) setDraft({ name: p.name, unit: p.unit, expr: p.expr }) }}><option value="">Eigene Formel</option>{presets.map((p) => <option key={p.name}>{p.name}</option>)}</select></label>}
      <div className="pair">
        <label className="field"><span>Name</span><input autoFocus value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
        <label className="field"><span>Einheit</span><input value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} /></label>
      </div>
      <label className="field"><span>Formel</span><textarea ref={text} rows={3} spellCheck={false} placeholder="diff([Suspension Position Front])" value={draft.expr} onChange={(e) => setDraft({ ...draft, expr: e.target.value })} /></label>
      <label className="field"><span>Kanal einfügen</span><select value="" onChange={(e) => { if (e.target.value) insert(e.target.value) }}><option value="">Auswählen</option>{others.map((c) => <option key={c.name}>{c.name}</option>)}</select></label>
      <details><summary>Funktionen</summary><p className="hint">{FUNCTION_NAMES.join(', ')}. Winkel in Grad, Zeiten in Sekunden.</p></details>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button type="submit" className="main">Speichern</button><button type="button" onClick={onClose}>Abbrechen</button>{was && <button type="button" className="quiet" onClick={onDelete}>Löschen</button>}</div>
    </form>
  )
}
