import type { Channel, Lap, Session, SessionMeta } from './types.ts'
import { lapTime } from './laps.ts'
import { BODY_PREFIX } from './body.ts'

/** Von Hand eingetragene Werte einer Ausfahrt. Zahlen in der Einheit des Felds. */
export type SetupValues = Record<string, string | number>
export interface Field { key: string; label: string; unit?: string; text?: boolean; /** Darf negativ sein. */ negative?: boolean }

export const SETUP_FIELDS: { title: string; fields: Field[] }[] = [
  { title: 'Gabel', fields: [
    { key: 'forkSpring', label: 'Federrate', unit: 'N/mm' }, { key: 'forkPreload', label: 'Vorspannung', unit: 'mm' },
    { key: 'forkComp', label: 'Druckstufe', unit: 'Klicks' }, { key: 'forkReb', label: 'Zugstufe', unit: 'Klicks' },
    { key: 'forkOil', label: 'Luftkammer', unit: 'mm' }, { key: 'forkHeight', label: 'Gabelüberstand', unit: 'mm' },
  ] },
  { title: 'Federbein', fields: [
    { key: 'shockSpring', label: 'Federrate', unit: 'N/mm' }, { key: 'shockPreload', label: 'Vorspannung', unit: 'mm' },
    { key: 'shockComp', label: 'Druckstufe', unit: 'Klicks' }, { key: 'shockReb', label: 'Zugstufe', unit: 'Klicks' },
    { key: 'shockLength', label: 'Länge', unit: 'mm' }, { key: 'trackOffset', label: 'Spurversatz Hinterrad', unit: 'mm' },
  ] },
  { title: 'Reifen und Sonstiges', fields: [
    { key: 'tyreFront', label: 'Reifen vorn', text: true }, { key: 'tyreRear', label: 'Reifen hinten', text: true },
    { key: 'coldFront', label: 'Kaltdruck vorn', unit: 'bar' }, { key: 'coldRear', label: 'Kaltdruck hinten', unit: 'bar' },
    { key: 'fuelStart', label: 'Kraftstoff beim Start', unit: 'l' }, { key: 'notes', label: 'Notizen', text: true },
  ] },
]
export const GEOMETRY_GROUPS: { title: string; hint: string; fields: Field[] }[] = [
  { title: 'Lenkung', hint: 'Alle Maße mit ganz ausgefederten Rädern, die gerade den Boden berühren. Von Lenkkopfwinkel, Gabelversatz und Nachlauf reichen zwei, den dritten Wert rechnet die App. Gabelversatz ist der ganze Abstand von der Lenkachse zur Vorderachse, also samt Versatz am Gabelfuß.', fields: [
    { key: 'wheelbase', label: 'Radstand', unit: 'mm' }, { key: 'rake', label: 'Lenkkopfwinkel zur Senkrechten', unit: '°' }, { key: 'offset', label: 'Gabelversatz', unit: 'mm' }, { key: 'trail', label: 'Nachlauf', unit: 'mm' },
    { key: 'radiusFront', label: 'Radradius vorn', unit: 'mm' }, { key: 'radiusRear', label: 'Radradius hinten', unit: 'mm' },
  ] },
  { title: 'Schwinge und Kette', hint: 'Die Höhe des Schwingenlagers über dem Boden genügt statt des Winkels. Ritzelmitte und Zähne braucht nur der Anti-Squat.', fields: [
    { key: 'armLength', label: 'Schwingenlänge', unit: 'mm' }, { key: 'pivotHeight', label: 'Höhe Schwingenlager', unit: 'mm' }, { key: 'armAngle', label: 'oder Schwingenwinkel', unit: '°', negative: true }, { key: 'rearRatio', label: 'Radweg je mm Federwegsensor', unit: 'mm' },
    { key: 'sprocketX', label: 'Ritzelmitte vor dem Lager', unit: 'mm' }, { key: 'sprocketY', label: 'Ritzelmitte über dem Lager', unit: 'mm', negative: true }, { key: 'teethFront', label: 'Ritzel', unit: 'Zähne' }, { key: 'teethRear', label: 'Kettenrad', unit: 'Zähne' },
  ] },
  { title: 'Schwerpunkt aus zwei Wägungen', hint: 'Ohne Fahrer, Federung blockiert, Räder frei rollend. Erst eben auf zwei Waagen, dann das Hinterrad anheben und nur die Last am Vorderrad ablesen. Je höher, desto genauer: Bei 300 mm verschiebt 1 kg Ablesefehler das Ergebnis um rund 40 mm, bei 500 mm um rund 20 mm. Steht die Maschine dabei eingefedert, trag die Werte der Federwegsensoren ein.', fields: [
    { key: 'loadFront', label: 'Vorderrad, eben', unit: 'kg' }, { key: 'loadRear', label: 'Hinterrad, eben', unit: 'kg' }, { key: 'raise', label: 'Hinterrad angehoben um', unit: 'mm' }, { key: 'loadRaised', label: 'Vorderrad, hinten angehoben', unit: 'kg' },
    { key: 'weighFront', label: 'Federweg vorn dabei', unit: 'mm' }, { key: 'weighRear', label: 'Sensor hinten dabei', unit: 'mm' },
  ] },
  { title: 'Schwerpunkt schon bekannt', hint: 'Nur ausfüllen, wenn du nicht wiegst. Ohne Fahrer, ganz ausgefedert.', fields: [
    { key: 'mass', label: 'Masse', unit: 'kg' }, { key: 'cgHeight', label: 'Schwerpunkthöhe', unit: 'mm' }, { key: 'frontShare', label: 'Radlast vorn', unit: '%' },
  ] },
]
/** Umbau dieser Ausfahrt gegenüber den Grundmaßen. */
export const CHANGE_FIELDS = [
  { key: 'chFork', of: 'fork', label: 'Gabel weiter durchgesteckt', unit: 'mm', span: 20 }, { key: 'chRear', of: 'rear', label: 'Heck höher, am Hinterrad', unit: 'mm', span: 30 },
  { key: 'chArm', of: 'arm', label: 'Hinterachse nach hinten', unit: 'mm', span: 30 }, { key: 'chTyreFront', of: 'tyreFront', label: 'Radradius vorn größer', unit: 'mm', span: 15 },
  { key: 'chTyreRear', of: 'tyreRear', label: 'Radradius hinten größer', unit: 'mm', span: 15 },
] as const
export const GEOMETRY_FIELDS: Field[] = [...GEOMETRY_GROUPS.flatMap((g) => g.fields), ...CHANGE_FIELDS]

// ------------------------------------------------------------------- Werte aus dem Log
export interface LogValue { key: string; label: string; unit: string; digits: number; value: number; /** Eingestellt statt gemessen. */ set: boolean }
/** Verzeichniseintrag einer gespeicherten Messung; ohne Messwerte, damit das Archiv schnell bleibt. */
export interface Entry {
  id: string; name: string; source: Session['source']; meta: SessionMeta; duration: number; laps: Lap[]; opened: number
  channels: number
  /** Speicherbedarf in Byte. */
  size: number
  /** Es wurde gefahren, nicht nur der Motor laufen gelassen. */
  driven: boolean
  log: LogValue[]
}

const norm = (s: string) => s.toLowerCase().replace(/[.\s]+/g, ' ').trim()
export const named = (s: Session, name: string): Channel | undefined => s.channels.find((c) => norm(c.name) === norm(name))
const median = (v: number[]) => v.sort((a, b) => a - b)[Math.floor((v.length - 1) / 2)]
const BAR: Record<string, number> = { bar: 1, mbar: 0.001, kpa: 0.01, psi: 0.0689476 }

export function entryOf(s: Session): Entry {
  // Nachträglich eingelesene Haltung zählt nicht mit, sonst gälte dieselbe Datei als neu.
  const own = s.channels.filter((c) => !c.derived && !c.name.startsWith(BODY_PREFIX))
  const speed = named(s, 'Vehicle Speed') ?? named(s, 'GPS Speed')
  const at = (c: Channel, t: number) => {
    const v = c.data[Math.min(c.data.length - 1, Math.round(t * c.freq))]!
    return Math.abs(v) < 1e7 ? v : NaN
  }
  // Ein Wert je Zehntelsekunde reicht für Kennwerte.
  const times = Array.from({ length: Math.floor(s.duration * 10) }, (_, i) => i / 10)
  const moving = speed ? times.filter((t) => at(speed, t) > 50) : []
  const driven = moving.length > 100
  const read = (name: string, t: number[]) => { const c = named(s, name); return c ? t.map((x) => at(c, x)).filter(Number.isFinite) : [] }

  const log: LogValue[] = []
  const add = (key: string, label: string, unit: string, digits: number, set: boolean, value: number | undefined) => {
    if (value !== undefined && Number.isFinite(value)) log.push({ key, label, unit, digits, set, value: Number(value.toPrecision(6)) })
  }
  const most = (name: string, all = times) => median(read(name, all))
  const positive = (v: number | undefined) => (v && v > 0 ? v : undefined)
  add('front', 'Ritzel', 'Zähne', 0, true, positive(most('Transmission Final Drive Front Sprocket')))
  add('rear', 'Kettenrad', 'Zähne', 0, true, positive(most('Transmission Final Drive Rear Sprocket')))
  add('revLimit', 'Drehzahlgrenze', 'rpm', 0, true, positive(most('Engine Speed Limit Maximum')))
  add('engineBraking', 'Motorbremse, Stufe', '', 0, true, most('Driver Engine Braking Mode Switch'))
  add('fuelMap', 'Kraftstoff-Kennfeld', '', 0, true, most('Driver Fuel Volume Main Switch'))
  add('ignitionMap', 'Zünd-Kennfeld', '', 0, true, most('Driver Ignition Timing Main Switch'))
  for (const n of [1, 2, 3]) add(`rotary${n}`, `Drehschalter ${n}`, '', 0, true, most(`Driver Rotary Switch ${n}`))
  if (driven) {
    // Nur auf der Geraden: In Schräglage rollt der Reifen auf kleinerem Umfang.
    const lean = named(s, 'Lean Angle')
    const upright = lean ? moving.filter((t) => Math.abs(at(lean, t)) < 5) : moving
    for (const [key, name, label] of [['circFront', 'Front', 'Abrollumfang vorn'], ['circRear', 'Rear', 'Abrollumfang hinten']] as const) {
      const [v, hub] = [named(s, `Wheel Speed ${name}`), named(s, `Wheel Speed ${name} Hub`)]
      if (v && hub) add(key, label, 'mm', 0, false, median(upright.map((t) => (at(v, t) * 1e6) / 60 / at(hub, t)).filter((x) => x > 1000 && x < 3000)))
    }
    for (const [key, name, label] of [['pFront', 'Front', 'Reifendruck vorn, Mittel'], ['pRear', 'Rear', 'Reifendruck hinten, Mittel']] as const) {
      const f = BAR[norm(named(s, `Tyre Pressure ${name}`)?.unit ?? '')] ?? 1
      const v = read(`Tyre Pressure ${name}`, moving).map((x) => x * f).filter((x) => x > 0.5 && x < 10)
      if (v.length) add(key, label, 'bar', 2, false, v.reduce((a, b) => a + b, 0) / v.length)
    }
    const top = (name: string) => { const v = read(name, moving); return v.length ? v.reduce((a, b) => Math.max(a, b)) : undefined }
    add('travelFront', 'Federweg vorn, größter', 'mm', 0, false, top('Suspension Position Front'))
    add('travelRear', 'Federwegsensor hinten, größter', 'mm', 0, false, top('Suspension Position Rear'))
    add('oil', 'Öltemperatur, höchste', '°C', 0, false, top('Engine Oil Temperature'))
    add('water', 'Wassertemperatur, höchste', '°C', 0, false, top('Coolant Temperature'))
    add('speed', 'Geschwindigkeit, höchste', 'km/h', 0, false, top('Vehicle Speed'))
  }
  return {
    id: s.id, name: s.name, source: s.source, meta: s.meta, duration: s.duration, laps: s.laps, opened: s.opened,
    channels: own.length, size: own.reduce((a, c) => a + c.data.byteLength, 0), driven, log,
  }
}

// ------------------------------------------------------------------- Ausfahrten
/** Startzeit aus dem Kopf der Datei (Tag zuerst, wie MoTeC sie schreibt), sonst null. */
export function startOf(m: SessionMeta): number | null {
  const d = /^\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})\b/.exec(m.date)
  if (!d) return null
  const t = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(m.time)
  const [day, month, year] = [Number(d[1]), Number(d[2]), Number(d[3])]
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  return new Date(year < 100 ? 2000 + year : year, month - 1, day, Number(t?.[1] ?? 0), Number(t?.[2] ?? 0), Number(t?.[3] ?? 0)).getTime()
}
/** Kennung der Ausfahrt: Einzeln exportierte Runden desselben Logs gehören zusammen und teilen das Setup. */
export function runKey(x: { id: string; meta: SessionMeta }): string {
  const t = startOf(x.meta)
  return t === null ? x.id : [t, norm(x.meta.vehicle), norm(x.meta.venue)].join('|')
}
/** Erkennt eine erneut geöffnete Datei. */
export const sameFile = (a: Entry, b: Entry) =>
  a.name === b.name && a.channels === b.channels && a.size === b.size && runKey({ ...a, id: '' }) === runKey({ ...b, id: '' }) && Math.abs(a.duration - b.duration) < 0.01

const when = (e: Entry) => startOf(e.meta) ?? e.opened
/** Letzte frühere Ausfahrt desselben Motorrads, bevorzugt auf derselben Strecke. Reine Motorläufe zählen nur mit Setup. */
export function previousRun(all: Entry[], now: Entry, setups: Record<string, SetupValues>): Entry | undefined {
  const own = runKey(now)
  const earlier = all.filter((e) => runKey(e) !== own && norm(e.meta.vehicle) === norm(now.meta.vehicle) && when(e) < when(now) && (e.driven || hasValues(setups[runKey(e)])))
  const here = earlier.filter((e) => norm(e.meta.venue) === norm(now.meta.venue))
  const runs = (here.length ? here : earlier).sort((a, b) => when(b) - when(a))
  // Aus einer Ausfahrt die Datei mit der schnellsten Runde.
  return runs.filter((e) => runKey(e) === runKey(runs[0]!)).sort((a, b) => best(a) - best(b))[0]
}
export const best = (e: Entry) => Math.min(...e.laps.map(lapTime))
export const hasValues = (v: SetupValues | undefined) => !!v && Object.keys(v).length > 0
