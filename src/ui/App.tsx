import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '../core/types.ts'
import { demoSession } from '../core/demo.ts'
import { toCsv } from '../core/export.ts'
import { evaluate, type Formula } from '../core/formula.ts'
import { crossings, formatLap, lapsFromTimes, lapTime, lineAt } from '../core/laps.ts'
import { distanceAtTime, findChannel, findRole, lapTrack } from '../core/signal.ts'
import { isTrimTable, parseTrimTable, type TrimTable } from '../core/formats/trim.ts'
import { FuelView } from './Fuel.tsx'
import { Dashboard, LINK_KEY, type Target } from './Dashboard.tsx'
import { analyse, ruleOf, type Limits, type Report } from '../core/findings.ts'
import { missingChannels, tune, tuneDefaults } from '../core/fuel.ts'
import { decodeReport, encodeReport } from '../core/report.ts'
import { BODY_PREFIX, ridersPose } from '../core/body.ts'
import { isRsk, parseRsk, type BodyLog } from '../core/formats/rsk.ts'
import { GEOMETRY_CHANNELS, geometryChannels, geometryOf, type Moment } from '../core/geometry.ts'
import { entryOf, GEOMETRY_FIELDS, previousRun, runKey, sameFile, type Entry, type SetupValues } from '../core/setup.ts'
import { ArchiveView } from './Archive.tsx'
import { GeometryView } from './Geometry.tsx'
import { RiderView } from './Rider.tsx'
import { LastRun, SetupView } from './Setup.tsx'
import { ARCHIVE_KEY, fetchSession, join, leave, secret, sync } from './cloud.ts'
import { axisFor, cursor, MAX_PICKS, timesFor, type Pick, type XMode } from './model.ts'
import { CHANGED, download, importFile, loadArchive, loadFormulas, loadLimits, loadOpen, loadReports, loadSetups, loadShown, loadTables, loadTheme, removeSession, saveFormulas, saveLimits, saveOpen, saveReports, saveSession, saveSetups, saveShown, saveTables, saveTheme } from './storage.ts'
import { FormulaForm } from './Formula.tsx'
import { HistogramView, LapsView, SimView, SpectrumView, StatsView, TraceView, XyView, type ViewProps } from './views.tsx'

const TABS = ['Dashboard', 'Archiv', 'Setup', 'Geometrie', 'Fahrer', 'Verlauf', 'Runden', 'Kennwerte', 'XY', 'Histogramm', 'Spektrum', 'Lambda', 'Simulation', 'Doku'] as const
const Docs = lazy(() => import('./Docs.tsx')) // erst laden, wenn jemand sie öffnet
const wantsDocs = () => location.hash.startsWith('#doku')
type Tab = (typeof TABS)[number]
interface Choice { lapId: string; slot: number }

const defaultChannels = (s: Session) =>
  (['speed', 'throttle', 'brake', 'rpm', 'lean'] as const).flatMap((r) => findRole(s, r)?.name ?? [])

/** Von jeder Runde bleibt nur die neueste Auswertung gespeichert. */
const sameLap = (a: Report, b: Report) => a.lap.session === b.lap.session && a.lap.label === b.lap.label

export function App() {
  const [raw, setRaw] = useState<Session[]>([])
  const [archive, setArchive] = useState<Entry[]>([])
  /** Messungen, die es nur online gibt. */
  const [remote, setRemote] = useState<Set<string>>(new Set())
  const [cloud, setCloud] = useState<{ on: boolean; busy: string; error: string; at: number | null }>({ on: !!secret(), busy: '', error: '', at: null })
  const [setups, setSetupsState] = useState(loadSetups)
  const [formulas, setFormulas] = useState<Formula[]>(loadFormulas)
  const [tables, setTablesState] = useState<TrimTable[]>(loadTables)
  const [choice, setChoice] = useState<Choice[]>([])
  const [shown, setShownState] = useState<string[] | null>(loadShown)
  const [want, setWant] = useState<XMode>('dist')
  const [zoom, setZoom] = useState<[number, number] | null>(null)
  const [tab, setTab] = useState<Tab>(() => (wantsDocs() ? 'Doku' : 'Dashboard'))
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const [filter, setFilter] = useState('')
  /** Offenes Formelfeld: Name des Kanals, leer für einen neuen. */
  const [editing, setEditing] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const [limits, setLimitsState] = useState<Limits>(loadLimits)
  const [saved, setSaved] = useState<Report[]>([])
  /** Zählt Übernahmen, damit die Eingabefelder danach die neuen Werte zeigen. */
  const [taken, setTaken] = useState(0)
  const [stored, setStored] = useState<string | null>(null)
  /** Vom Dashboard aus angesprungene Stelle, mit den Kanälen der Quelle statt der eigenen Auswahl. */
  const [visit, setVisit] = useState<{ title: string; shown: string[]; /** Dorthin führt der Knopf zurück. */ from?: 'Geometrie' | 'Fahrer' } | null>(null)
  const jump = useRef<{ lapId: string; from: number; to: number; at: number } | null>(null)
  const [drag, setDrag] = useState(false)
  const [theme, setTheme] = useState(() => loadTheme() ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
  const fileInput = useRef<HTMLInputElement>(null)

  document.documentElement.dataset.theme = theme

  const entries = useMemo(() => new Map(raw.map((s) => [s.id, entryOf(s)])), [raw])
  // Geometrie nur neu rechnen, wenn sich Maße oder Messungen ändern.
  const geometries = useMemo(() => new Map(raw.flatMap((s) => {
    const e = entries.get(s.id)!
    const { geometry, change } = geometryOf(setups[runKey(e)], e.log)
    return geometry ? [[s.id, geometryChannels(s, geometry, change)] as const] : []
  })), [raw, entries, setups])

  // Formelkanäle an die Messungen hängen; was nicht berechenbar ist, meldet die Kanalliste.
  const { sessions, errors } = useMemo(() => {
    const errors = new Map<string, Map<string, string>>()
    const sessions = raw.map((s) => {
      const out: Session = { ...s, channels: [...s.channels] }
      const g = geometries.get(s.id)
      if (g) out.channels.push(...g)
      // Formeln dürfen aufeinander aufbauen, egal in welcher Reihenfolge sie angelegt wurden.
      let failed = new Map<string, string>()
      for (let open = formulas; open.length;) {
        failed = new Map()
        const rest = open.filter((f) => { try { out.channels.push(evaluate(f, out)); return false } catch (e) { failed.set(f.name, (e as Error).message); return true } })
        if (rest.length === open.length) break
        open = rest
      }
      errors.set(s.id, failed)
      return out
    })
    return { sessions, errors }
  }, [raw, formulas, geometries])

  const picks = useMemo(() => choice.flatMap((c): Pick[] => {
    for (const session of sessions) {
      const lap = session.laps.find((l) => l.id === c.lapId)
      if (lap) return [{ session, lap, slot: c.slot }]
    }
    return []
  }), [choice, sessions])

  const axis = useMemo(() => axisFor(picks, want), [picks, want])
  const range = useMemo((): [number, number] => zoom ?? [0, axis.max], [zoom, axis])
  useEffect(() => { setZoom(null); cursor.set(null) }, [axis.mode, axis.max])
  // Nach dem Zurücksetzen oben: angesprungene Stelle einstellen, sobald ihre Runde die Achse bestimmt.
  useEffect(() => {
    const j = jump.current
    const p = picks[0]
    if (!j || !p || p.lap.id !== j.lapId || tab !== 'Verlauf') return
    jump.current = null
    const track = axis.mode === 'dist' ? lapTrack(p.session, p.lap) : null
    const x = (t: number) => Math.min(axis.max, Math.max(0, track ? distanceAtTime(track, p.lap.t0 + t) : t))
    setZoom(x(j.to) - x(j.from) > 0 ? [x(j.from), x(j.to)] : null)
    cursor.set(x(j.at))
  }, [axis, picks, tab])

  const add = useCallback((list: Session[]) => {
    setRaw((old) => [...old, ...list.filter((s) => !old.some((o) => o.id === s.id))])
    const first = list.find((s) => s.laps.some((l) => lapTrack(s, l))) ?? list[0]
    if (!first) return
    const fastest = [...first.laps].sort((a, b) => lapTime(a) - lapTime(b))[0]!
    setChoice((old) => (old.length ? old : [{ lapId: fastest.id, slot: 0 }]))
  }, [])

  // Beim Start nur das Verzeichnis laden und wieder öffnen, was zuletzt offen war.
  const [ready, setReady] = useState(false)
  useEffect(() => {
    void (async () => {
      try {
        const all = (await loadArchive()).sort((a, b) => a.opened - b.opened)
        setArchive(all)
        const ids = loadOpen() ?? all.slice(-3).map((e) => e.id)
        for (const e of all) if (ids.includes(e.id)) { const s = await fetchSession(e.id); if (s) add([s]) }
        setReady(true)
      } catch (e) { setMessage({ text: `Das Archiv ließ sich nicht laden: ${(e as Error).message}`, bad: true }) }
    })()
  }, [add])
  useEffect(() => { if (ready) saveOpen(raw.filter((s) => s.source !== 'demo').map((s) => s.id)) }, [raw, ready])

  useEffect(() => { document.querySelector('.tabs [aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [tab])
  useEffect(() => { if (tab !== 'Doku' && wantsDocs()) history.replaceState(null, '', location.pathname) }, [tab])
  // Online-Archiv: beim Start, nach Änderungen, beim Zurückkehren und einmal je Minute abgleichen.
  const syncNow = useCallback(async () => {
    if (!secret()) return
    setCloud((c) => ({ ...c, on: true, busy: 'wird abgeglichen' }))
    try {
      await sync((s) => {
        setArchive(s.archive)
        setRemote(s.remote)
        if (!s.settings) return
        setSetupsState(loadSetups())
        setFormulas(loadFormulas())
        setTablesState(loadTables())
        setLimitsState(loadLimits())
        void loadReports().then(setSaved)
        setTaken((n) => n + 1)
      }, (busy) => setCloud((c) => ({ ...c, busy })))
      setCloud({ on: true, busy: '', error: '', at: Date.now() })
    } catch (e) { setCloud((c) => ({ ...c, busy: '', error: (e as Error).message })) }
  }, [])
  useEffect(() => {
    if (!ready || !cloud.on) return
    void syncNow()
    let wait: ReturnType<typeof setTimeout>
    const soon = () => { clearTimeout(wait); wait = setTimeout(() => void syncNow(), 2000) }
    const back = () => { if (document.visibilityState === 'visible') void syncNow() }
    const often = setInterval(back, 60_000)
    addEventListener(CHANGED, soon)
    addEventListener('online', back)
    document.addEventListener('visibilitychange', back)
    return () => { clearTimeout(wait); clearInterval(often); removeEventListener(CHANGED, soon); removeEventListener('online', back); document.removeEventListener('visibilitychange', back) }
  }, [ready, cloud.on, syncNow])
  const connect = useCallback((link: string) => {
    try {
      const known = secret()
      if (known && !link.trim().endsWith(known) && !confirm('Dieses Gerät ist schon mit einem anderen Archiv-Link verbunden. Den neuen Link verwenden?')) return
      join(link)
      setCloud({ on: true, busy: '', error: '', at: null })
      setTab('Archiv')
      if (known) void syncNow()
    } catch (e) { setMessage({ text: (e as Error).message, bad: true }) }
  }, [syncNow])
  const disconnect = () => {
    if (!confirm('Dieses Gerät vom Online-Archiv trennen? Was schon hier liegt, bleibt. Zum Verbinden brauchst du wieder den Archiv-Link.')) return
    leave()
    setCloud({ on: false, busy: '', error: '', at: null })
    setArchive((old) => old.filter((e) => !remote.has(e.id)))
    setRemote(new Set())
  }
  const setTables = (t: TrimTable[]) => { setTablesState(t); saveTables(t) }
  // Auswertung aus einem Link übernehmen und die Adresse danach leeren.
  const receive = useCallback(async () => {
    const known = await loadReports()
    const text = location.hash.startsWith(LINK_KEY) ? location.hash.slice(LINK_KEY.length) : null
    if (text === null) return setSaved(known)
    history.replaceState(null, '', location.pathname)
    try {
      const r = await decodeReport(text)
      const next = [r, ...known.filter((o) => !sameLap(o, r))]
      setSaved(next)
      setStored(r.id)
      setTab('Dashboard')
      await saveReports(next)
    } catch (e) {
      setSaved(known)
      setMessage({ text: (e as Error).message, bad: true })
    }
  }, [])
  useEffect(() => {
    const linked = () => {
      if (!location.hash.startsWith(ARCHIVE_KEY)) return false
      const link = location.hash
      history.replaceState(null, '', location.pathname) // Das Geheimnis soll nicht im Verlauf stehen bleiben.
      connect(link)
      return true
    }
    linked()
    void receive()
    const on = () => { if (linked()) return; if (location.hash.startsWith(LINK_KEY)) void receive(); else if (wantsDocs()) setTab('Doku') }
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [receive, connect])

  const pickFastest = (s: Session) => {
    setStored(null)
    setVisit(null)
    setChoice([{ lapId: [...s.laps].sort((a, b) => lapTime(a) - lapTime(b))[0]!.id, slot: 0 }])
  }
  /** Öffnet eine Messung aus dem Archiv und zeigt sie im gewünschten Reiter. */
  const openStored = async (e: Entry, to: Tab) => {
    setBusy(`${e.name} wird geladen`)
    try {
      const s = raw.find((x) => x.id === e.id) ?? await fetchSession(e.id)
      if (!s) throw new Error('nicht mehr im Archiv')
      add([s])
      pickFastest(s)
      setTab(to)
    } catch (x) { setMessage({ text: `${e.name}: ${(x as Error).message}`, bad: true }) }
    setBusy('')
  }

  /** Aufzeichnungen der Bewegungssensoren dem passenden Log zuordnen und die Haltung als Kanäle anhängen. */
  const attach = async (bodies: BodyLog[], list: Session[]) => {
    setBusy('Sensordaten werden dem Log zugeordnet')
    await new Promise((r) => setTimeout(r, 30)) // Anzeige erst zeichnen lassen, die Suche rechnet am Stück.
    try {
      if (new Set(bodies.map((b) => b.role)).size < bodies.length) throw new Error('Zwei Dateien stammen vom selben Sensor. Öffne nur die Dateien einer Fahrt zusammen.')
      if (new Set(bodies.map((b) => b.session)).size > 1) throw new Error('Die Sensordateien gehören zu verschiedenen Fahrten.')
      if (!list.length) throw new Error('Öffne zuerst das Log der Fahrt, dann die Sensordateien.')
      let reason: unknown
      const results = list.flatMap((s) => { try { return [{ s, r: ridersPose(bodies, s) }] } catch (e) { reason ??= e; return [] } })
      const best = results.sort((a, b) => b.r.match.fit - a.r.match.fit)[0]
      if (!best) throw reason
      const s: Session = { ...best.s, channels: [...best.s.channels.filter((c) => !c.name.startsWith(BODY_PREFIX)), ...best.r.channels] }
      setRaw((old) => old.map((o) => (o.id === s.id ? s : o)))
      pickFastest(s)
      setTab('Fahrer')
      if (s.source !== 'demo') { const e = await saveSession(s); setArchive((old) => [...old.filter((o) => o.id !== e.id), e]) }
      setMessage({ text: `Haltung des Fahrers zu „${s.name}“ hinzugefügt (Übereinstimmung ${Math.round(best.r.match.fit * 100)} %). ${best.r.notes.join(' ')}`, bad: false })
    } catch (e) { setMessage({ text: `Sensordaten: ${(e as Error).message}`, bad: true }) }
  }

  const open = async (files: Iterable<File>) => {
    let trims = tables
    let known = archive
    let first = true
    let failed = false
    const opened: number[] = []
    const bodies: BodyLog[] = []
    const here = [...(picks[0] ? [picks[0].session.id] : []), ...raw.map((s) => s.id)].flatMap((id, i, all) => (all.indexOf(id) === i ? raw.filter((s) => s.id === id) : []))
    for (const f of files) {
      setBusy(`${f.name} wird gelesen`)
      try {
        if (isTrimTable(await f.slice(0, 64).text())) {
          const t = parseTrimTable(await f.text(), f.name)
          trims = [...trims.filter((o) => o.cylinder !== t.cylinder), t].sort((a, b) => a.cylinder - b.cylinder)
          setTables(trims)
          setTab('Lambda')
          opened.push(t.cylinder)
          setMessage({ text: `${opened.length > 1 ? 'Trimtabellen' : 'Trimtabelle'} für Zylinder ${opened.join(', ')} geöffnet.${raw.length ? '' : ' Öffne jetzt die Messung dazu.'}`, bad: false })
          continue
        }
        if (isRsk(await f.slice(0, 4).arrayBuffer())) { bodies.push(parseRsk(await f.arrayBuffer(), f.name)); continue }
        let s = await importFile(f)
        const twin = known.find((e) => sameFile(e, entryOf(s)))
        if (twin) s = (await fetchSession(twin.id)) ?? s
        add([s])
        here.unshift(s)
        if (first && s.laps.length) { // Die neue Messung zeigen, samt Setup vom letzten Mal.
          first = false
          pickFastest(s)
          if (tab !== 'Lambda') setTab('Dashboard')
        }
        setMessage({ text: `${f.name}: ${s.channels.length} Kanäle, ${s.laps.length === 1 ? s.laps[0]!.label : `${s.laps.length} Runden`}. ${twin ? 'War schon im Archiv.' : 'Im Archiv gespeichert.'} ${s.notes.join(' ')}`, bad: false })
        if (twin) continue
        try {
          const e = await saveSession(s)
          known = [...known, e]
          setArchive((old) => [...old.filter((o) => o.id !== e.id), e])
        } catch { setMessage({ text: `${f.name} ist geöffnet, passt aber nicht mehr in den Browser-Speicher und fehlt nach dem Neuladen. Lösche im Archiv, was du nicht mehr brauchst.`, bad: true }) }
      } catch (e) {
        setMessage({ text: `${f.name}: ${(e as Error).message}`, bad: true })
        failed = true
      }
    }
    if (bodies.length && !failed) await attach(bodies, here)
    setBusy('')
  }

  const toggle = (lapId: string) => { setStored(null); setChoice((old) => {
    if (old.some((c) => c.lapId === lapId)) return old.filter((c) => c.lapId !== lapId)
    if (old.length >= MAX_PICKS) return old
    const slot = [0, 1, 2].find((n) => !old.some((c) => c.slot === n))!
    return [...old, { lapId, slot }]
  }) }
  /** Schließt nur die Ansicht, im Archiv bleibt die Messung. */
  const close = (s: { id: string; laps: Session['laps'] }) => {
    setRaw((old) => old.filter((x) => x.id !== s.id))
    setChoice((old) => old.filter((c) => !s.laps.some((l) => l.id === c.lapId)))
  }
  const erase = async (e: Entry) => {
    if (!confirm(`„${e.name}“ endgültig ${cloud.on ? 'auf allen Geräten' : 'aus dem Archiv dieses Browsers'} löschen? Die Originaldatei und das eingetragene Setup bleiben erhalten.`)) return
    try {
      await removeSession(e.id)
      close(e)
      setArchive((old) => old.filter((x) => x.id !== e.id))
    } catch (x) { setMessage({ text: `${e.name} ließ sich nicht löschen: ${(x as Error).message}`, bad: true }) }
  }
  const setStart = () => {
    const ref = picks[0]
    const at = cursor.get()
    if (!ref || at === null) return setMessage({ text: 'Zeige zuerst im Diagramm oder auf der Karte auf Start/Ziel.', bad: true })
    const t = timesFor(ref, axis, Float64Array.of(at))[0]!
    const line = lineAt(ref.session, t)
    const laps = line ? lapsFromTimes(ref.session, crossings(ref.session, line)) : []
    if (laps.length === 0) return setMessage({ text: 'Diese Linie wird in der Messung nicht zweimal überfahren. Die Runden bleiben unverändert.', bad: true })
    const next = raw.map((s) => (s.id === ref.session.id ? { ...s, laps } : s))
    setRaw(next)
    setChoice([{ lapId: [...laps].sort((a, b) => lapTime(a) - lapTime(b))[0]!.id, slot: 0 }])
    const s = next.find((x) => x.id === ref.session.id)!
    if (s.source !== 'demo') saveSession(s).then((e) => setArchive((old) => old.map((o) => (o.id === e.id ? e : o))), () => setMessage({ text: 'Die neuen Runden ließen sich nicht speichern.', bad: true }))
    setMessage({ text: `${laps.length} Runden gefunden.`, bad: false })
  }

  const ref = picks[0]
  const visible = visit?.shown ?? shown ?? (ref ? defaultChannels(ref.session) : [])
  const setShown = (c: string[]) => { if (visit) setVisit({ ...visit, shown: c }); else { setShownState(c); saveShown(c) } }

  const entry = ref && entries.get(ref.session.id)
  const previous = useMemo(() => entry && previousRun(archive, entry, setups), [archive, entry, setups])
  const values = (entry && setups[runKey(entry)]) ?? {}
  const setValues = (v: SetupValues) => {
    if (!entry) return
    const next = { ...setups, [runKey(entry)]: v }
    setSetupsState(next)
    saveSetups(next)
  }
  const take = (v: SetupValues) => { setValues(v); setTaken(taken + 1) }
  const before = (previous && setups[runKey(previous)]) ?? {}
  const isGeometry = (k: string) => GEOMETRY_FIELDS.some((f) => f.key === k)
  const canTakeGeometry = Object.keys(before).some(isGeometry) && !Object.keys(values).some(isGeometry)
  const showMoment = (m: Moment | null) => {
    if (!ref) return
    if (m) jump.current = { lapId: ref.lap.id, from: Math.max(0, m.t - 4), to: m.t + 4, at: m.t }
    setVisit({ from: 'Geometrie', title: m ? m.label : 'Geometrie', shown: [...GEOMETRY_CHANNELS, 'Suspension Position Front', 'Suspension Position Rear'].filter((n) => findChannel(ref.session, n)) })
    setTab('Verlauf')
  }

  // Vergleich für das Dashboard: die zweite gewählte Runde, sonst die schnellste andere dieser Strecke.
  const other = useMemo((): Pick | undefined => {
    if (!ref) return undefined
    if (picks[1]) return picks[1]
    return sessions.filter((s) => s.meta.venue === ref.session.meta.venue)
      .flatMap((session) => session.laps.filter((lap) => lap.id !== ref.lap.id && lapTrack(session, lap)).map((lap) => ({ session, lap, slot: 1 })))
      .sort((a, b) => lapTime(a.lap) - lapTime(b.lap))[0]
  }, [ref, picks, sessions])
  const live = useMemo(() => {
    if (!ref || tab !== 'Dashboard') return null
    const r = analyse(ref.session, ref.lap, limits, other)
    r.fuel = tables.flatMap((t): Report['fuel'] => {
      try {
        const f = tune(t, picks.filter((p) => missingChannels(t, p.session).length === 0), { ...tuneDefaults, target: limits.lambda })
        return (f.mismatch ?? 0) > 1 ? [] : [[t.cylinder, f.before.inTarget * 100, f.after.inTarget * 100, f.changed]]
      } catch { return [] }
    })
    return r
  }, [ref, picks, other, limits, tables, tab])
  const storedReport = saved.find((r) => r.id === stored) ?? (ref ? undefined : saved[0])
  const report = storedReport ?? live
  /** Rohdaten zur gezeigten Auswertung, auch wenn sie als Link kam. */
  const source = useMemo((): Pick | undefined => {
    if (!report) return undefined
    for (const session of sessions) for (const lap of session.laps) {
      if (lap.id === report.lap.id || (session.name === report.lap.session && lap.label === report.lap.label)) return { session, lap, slot: 0 }
    }
    return undefined
  }, [report, sessions])

  const showLap = (id: string) => {
    const isStored = saved.some((r) => r.id === id)
    setStored(isStored ? id : null)
    if (!isStored) setChoice([{ lapId: id, slot: 0 }])
  }
  const goTo = (t: Target) => {
    if (!source) return
    const loss = 'loss' in t || t.finding.rule === 'time'
    const [from, to, at] = 'loss' in t ? [t.loss[3], t.loss[4], t.loss[3]] : [...t.finding.span, t.finding.t]
    const names = 'loss' in t ? ['Vehicle Speed', 'Throttle Position', 'Brake Pressure Front', 'Lean Angle'] : ruleOf(t.finding).channels(t.finding)
    jump.current = { lapId: source.lap.id, from, to, at }
    const than = loss && report?.than
    const compare = than && sessions.flatMap((s) => s.laps).find((l) => l.id !== source.lap.id && (l.id === than.id || l.label === than.label))
    if (picks[0]?.lap.id !== source.lap.id || loss) setChoice([{ lapId: source.lap.id, slot: 0 }, ...(compare ? [{ lapId: compare.id, slot: 1 }] : [])])
    setVisit({ title: t.title, shown: names.filter((n) => findChannel(source.session, n)) })
    setTab('Verlauf')
  }
  const keep = async () => {
    if (!live) return
    const r = await decodeReport(await encodeReport(live))
    const next = [r, ...saved.filter((o) => !sameLap(o, r))]
    setSaved(next)
    await saveReports(next)
    setMessage({ text: `Auswertung zu ${r.lap.label} gesichert.`, bad: false })
  }
  const drop = (r: Report) => {
    if (!confirm(`Auswertung zu ${r.lap.label} auf diesem Gerät löschen?`)) return
    const next = saved.filter((o) => o !== r)
    setSaved(next)
    if (stored === r.id) setStored(null)
    void saveReports(next)
  }
  const exportCsv = () => {
    if (!ref) return
    const list = visible.flatMap((n) => findChannel(ref.session, n) ?? [])
    download(`${ref.session.name} ${ref.lap.label}.csv`, '\ufeff', toCsv(list, ref.lap, Math.max(...list.map((c) => c.freq))))
  }

  // Pfeiltasten bewegen den Cursor, mit Umschalt in größeren Schritten.
  const keys = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
    e.preventDefault()
    const step = ((range[1] - range[0]) / 1000) * (e.shiftKey ? 20 : 1) * (e.key === 'ArrowLeft' ? -1 : 1)
    cursor.set(Math.min(range[1], Math.max(range[0], (cursor.get() ?? range[0]) + step)))
  }

  const view: ViewProps | null = ref ? { picks, axis, range, onZoom: setZoom, shown: visible, setShown, theme } : null
  // Selbst berechnete Kanäle zuerst, sie gehen sonst unter Hunderten gemessener unter.
  const matches = ref
    ? ref.session.channels.filter((c) => c.name.toLowerCase().includes(filter.toLowerCase())).sort((a, b) => Number(!!b.derived) - Number(!!a.derived))
    : []

  const broken = formulas.filter((f) => ref && errors.get(ref.session.id)?.has(f.name) && f.name.toLowerCase().includes(filter.toLowerCase()))
  const setFormula = (was: string, f: Formula | null) => {
    const next = was ? formulas.flatMap((x) => (x.name !== was ? [x] : f ? [f] : [])) : [...formulas, f!]
    setFormulas(next)
    saveFormulas(next)
    const rest = visible.filter((n) => n !== was && n !== f?.name)
    if (f && (!was || visible.includes(was))) setShown([...rest, f.name])
    else if (visible.includes(was)) setShown(rest)
    setEditing(null)
  }

  return (
    <div className={drag ? 'app drop' : 'app'}
      onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false) }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); void open([...e.dataTransfer.files]) }}>
      <nav className={menu ? 'side open' : 'side'}>
        <h1>Rennsport-Analyse</h1>
        <div className="row">
          <button className="main" onClick={() => fileInput.current!.click()} disabled={!!busy}>Messung öffnen</button>
          {import.meta.env.DEV && !raw.some((s) => s.source === 'demo') && <button onClick={() => add([demoSession()])}>Demo laden</button>}
          <input ref={fileInput} type="file" multiple accept=".ld,.csv,.txt,.rsk" hidden onChange={(e) => { void open([...(e.target.files ?? [])]); e.target.value = '' }} />
        </div>
        {sessions.length > 0 && <button className="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? 'Runden und Kanäle ausblenden' : 'Runden und Kanäle'}</button>}
        {sessions.map((s) => (
          <section key={s.id} className="session">
            <header>
              <div><h2>{s.name}</h2><p>{[s.meta.venue, s.meta.vehicle, s.meta.driver, s.meta.date].filter(Boolean).join(' · ')}</p></div>
              <button className="quiet" onClick={() => close(s)} aria-label={`${s.name} schließen`}>×</button>
            </header>
            {s.laps.map((l) => {
              const c = choice.find((x) => x.lapId === l.id)
              return (
                <label key={l.id} className="lap">
                  <input type="checkbox" checked={!!c} disabled={!c && choice.length >= MAX_PICKS} onChange={() => toggle(l.id)} />
                  <i style={{ background: c ? `var(--lap-${c.slot})` : 'transparent' }} />
                  <span>{l.label}{c && c === choice[0] && choice.length > 1 && <em> Referenz</em>}</span>
                  <b>{formatLap(lapTime(l))}</b>
                </label>
              )
            })}
          </section>
        ))}
        {ref && (
          <section className="channels">
            <h2>Kanäle <span>{visible.length} von {ref.session.channels.length}</span></h2>
            <input type="search" placeholder="Kanal suchen" aria-label="Kanal suchen" value={filter} onChange={(e) => setFilter(e.target.value)} />
            {editing === null ? <button onClick={() => setEditing('')}>Kanal berechnen</button>
              : <FormulaForm key={editing} session={ref.session} formulas={formulas} was={formulas.find((f) => f.name === editing)} onSave={(f) => setFormula(editing, f)} onDelete={() => setFormula(editing, null)} onClose={() => setEditing(null)} />}
            <div className="list">
              {broken.map((f) => <div key={f.name} className="own"><p><span>{f.name}</span><span className="error">{errors.get(ref.session.id)!.get(f.name)}</span></p><button className="quiet" onClick={() => setEditing(f.name)} aria-label={`Formel von ${f.name} bearbeiten`} title="Formel bearbeiten">ƒ</button></div>)}
              {matches.map((c) => {
                const f = formulas.find((x) => x.name === c.name)
                const row = <label key={c.name} title={f ? f.expr : `${c.freq} Hz`}>
                  <input type="checkbox" checked={visible.includes(c.name)} onChange={(e) => setShown(e.target.checked ? [...visible, c.name] : visible.filter((n) => n !== c.name))} />
                  <span>{c.name}</span><em>{c.unit}</em>
                </label>
                return f ? <div key={c.name} className="own">{row}<button className="quiet" onClick={() => setEditing(f.name)} aria-label={`Formel von ${f.name} bearbeiten`} title="Formel bearbeiten">ƒ</button></div> : row
              })}
              {matches.length + broken.length === 0 && <p className="hint">Kein Kanal heißt so.</p>}
            </div>
          </section>
        )}
      </nav>

      <main tabIndex={-1} onKeyDown={keys}>
        <div className="bar">
          <div role="tablist" className="tabs">
            {TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); if (t === 'Dashboard') setVisit(null) }} disabled={t === 'Dashboard' ? !ref && !report : t !== 'Archiv' && t !== 'Doku' && !ref}>{t}{t === 'Fahrer' && <sup>Beta</sup>}</button>)}
          </div>
          <button className="quiet" onClick={() => { const t = theme === 'dark' ? 'light' : 'dark'; setTheme(t); saveTheme(t) }}>{theme === 'dark' ? 'Hell' : 'Dunkel'}</button>
        </div>
        {(busy || message) && <p className={message?.bad && !busy ? 'status error' : 'status'} role="status">{busy || message?.text}{!busy && <button className="quiet" onClick={() => setMessage(null)} aria-label="Hinweis schließen">×</button>}</p>}
        {ref && tab === 'Verlauf' && (
          <div className="tools">
            {visit && <button className="main" onClick={() => { setVisit(null); setTab(visit.from ?? 'Dashboard') }}>‹ {visit.from ?? 'Dashboard'}</button>}
            <div className="seg" role="group" aria-label="x-Achse">
              <button aria-pressed={axis.mode === 'dist'} onClick={() => setWant('dist')}>Weg</button>
              <button aria-pressed={axis.mode === 'time'} onClick={() => setWant('time')}>Zeit</button>
            </div>
            <button onClick={() => setZoom(null)} disabled={!zoom}>Ganze Runde</button>
            <button onClick={setStart}>Start/Ziel hier</button>
            <button onClick={exportCsv} disabled={visible.length === 0}>CSV exportieren</button>
            <span className="hint">{visit ? `Quelle zu „${visit.title}“. ` : ''}{want === 'dist' && axis.mode === 'time' ? 'Ohne Fahrspur nur über Zeit darstellbar.' : 'Bereich aufziehen zum Vergrößern, Doppelklick für alles.'}</span>
          </div>
        )}
        {tab === 'Doku' ? <Suspense fallback={<p className="status">Dokumentation wird geladen</p>}><Docs /></Suspense> : tab === 'Archiv' ? (
          <ArchiveView archive={archive} remote={remote} cloud={cloud} onConnect={connect} onDisconnect={disconnect} onSync={() => void syncNow()} open={new Set(raw.map((s) => s.id))} setups={setups} onOpen={(e) => void openStored(e, 'Dashboard')} onSetup={(e) => void openStored(e, 'Setup')} onDelete={(e) => void erase(e)} />
        ) : tab === 'Dashboard' && report ? (
          <Dashboard last={report === live && entry && entry.source !== 'demo' ? <LastRun now={entry} then={previous} setups={setups} onSetup={() => setTab('Setup')} onOpen={(e) => void openStored(e, 'Dashboard')} onTake={() => take(before)} /> : null}
            report={report} saved={saved} stored={report !== live} limits={limits} setLimits={(l) => { setLimitsState(l); saveLimits(l) }} hasSource={!!source}
            laps={sessions.flatMap((s) => s.laps.map((l) => ({ id: l.id, label: `${l.label} · ${formatLap(lapTime(l))} · ${s.name}` })))}
            onShow={showLap} onJump={goTo} onLambda={() => setTab('Lambda')} onSave={() => void keep()} onRemove={drop} />
        ) : !view || !ref ? (
          <div className="start">
            <h2>{raw.length ? 'Wähle links eine Runde aus.' : 'Öffne eine Messung, um loszulegen.'}</h2>
            <p>MoTeC-Logdateien (.ld) und CSV-Exporte lassen sich auch hierher ziehen. {cloud.on ? 'Sie landen verschlüsselt im Online-Archiv und sind auf allen verbundenen Geräten zu sehen.' : 'Die Daten bleiben in diesem Browser und werden nirgendwohin übertragen.'}</p>
            <p><a href="#doku/projekt">Zur Dokumentation</a></p>
          </div>
        ) : tab === 'Setup' ? <SetupView key={runKey(entry!) + taken} now={entry!} then={previous} setups={setups} onChange={setValues} onTake={() => take(before)} />
          : tab === 'Geometrie' ? <GeometryView key={runKey(entry!) + taken} pick={ref} entry={entry!} values={values} canTake={canTakeGeometry} onTake={() => take({ ...values, ...Object.fromEntries(Object.entries(before).filter(([k]) => isGeometry(k))) })} onChange={setValues} onShow={showMoment} />
          : tab === 'Fahrer' ? <RiderView pick={ref} entry={entry!} values={values} theme={theme} onGeometry={() => setTab('Geometrie')} onTrace={() => { setVisit({ from: 'Fahrer', title: 'Haltung des Fahrers', shown: ['Lean Angle', ...ref.session.channels.filter((c) => c.name.startsWith(BODY_PREFIX)).map((c) => c.name)] }); setTab('Verlauf') }} />
          : tab === 'Verlauf' ? <TraceView {...view} />
          : tab === 'Runden' ? <LapsView sessions={sessions} picks={picks} />
          : tab === 'Kennwerte' ? <StatsView {...view} />
          : tab === 'XY' ? <XyView {...view} />
          : tab === 'Histogramm' ? <HistogramView {...view} />
          : tab === 'Spektrum' ? <SpectrumView {...view} />
          : tab === 'Lambda' ? <FuelView picks={picks} sessions={sessions} tables={tables} onPick={(id) => { setStored(null); setChoice([{ lapId: id, slot: 0 }]) }} onOpen={() => fileInput.current!.click()} onRemove={(t) => setTables(tables.filter((o) => o !== t))} />
          : <SimView key={ref.lap.id} {...view} />}
      </main>
    </div>
  )
}
