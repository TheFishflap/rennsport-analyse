# Rennsport-Analyse

Web-App zur Auswertung und Simulation von Motorsport-Messdaten. Oberfläche und Doku auf Deutsch. Vorbild für den Funktionsumfang ist die 2D-Software (docs/FAHRPLAN.md): Funktionen nachbauen, keine Namen, Texte oder Gestaltung übernehmen.

## Aufbau
- `src/core/` Rechenkern ohne DOM und ohne React, vollständig testbar. Neue Auswertungen gehören zuerst hierher.
  - `formats/` Import (`ld.ts` MoTeC klassisch + M1, `csv.ts` MoTeC-Export und schlichte Tabellen)
  - `signal.ts` Abtastung, Kanalrollen, Wegachse · `laps.ts` Runden, Sektoren · `align.ts` örtlicher Rundenabgleich
  - `formats/trim.ts` Trimtabellen aus M1 Tune lesen/schreiben · `fuel.ts` Lambda-Abgleich je Zylinder
  - `findings.ts` Auffälligkeiten (Regeln, Wortlaut, Quellkanäle in `RULES`, Auswertung in `analyse`) · `report.ts` Auswertung als Link
  - `formats/rsk.ts` Dateien der Bewegungssensoren · `body.ts` Haltung des Fahrers relativ zum Motorrad, Figur, künstliche Sensoren (`inventLogs`)
  - `setup.ts` Archiveintrag, Werte aus dem Log, Ausfahrt (`runKey`), letzte Fahrt · `geometry.ts` Geometrie aus Grundmaßen und Federwegen, Schwerpunkt mit Fahrer
  - `stats.ts` Kennwerte, Histogramm, FFT · `formula.ts` Formelkanäle · `sim.ts` Rundenzeit-Simulation · `demo.ts` künstliche Messung
- `src/ui/` React. `model.ts` hält Achse und gemeinsamen Cursor, `Dashboard.tsx` die Startansicht, `views.tsx` die übrigen Ansichten, `Strip.tsx` uPlot-Streifen, `Chassis.tsx` Seitenansicht mit Kraftlinien, `Play.tsx` Runde abspielen, `Sketch.tsx` Vermessungsskizze (Ersatzwerte aus `measured` nur zum Zeichnen).
- `doku.ts` übersetzt README, Fahrplan, Forschungsstand, Reglement und Firmware-Anleitung beim Bauen für den Reiter „Doku“ (`Docs.tsx`). Nur die `.md`-Dateien pflegen. Verweise relativ schreiben, kein rohes HTML.
- `firmware/` PlatformIO-Projekt für M5Stack Capsule v1.1. Blockformat in `main.cpp` und `rsk.ts` immer gemeinsam ändern.
- `worker/index.ts` Cloudflare Worker, nur `/api/*`, mit dem Online-Archiv als Durable Object (SQLite). Alles andere sind statische Dateien aus `dist/`.
- Online-Archiv: `src/core/archive.ts` packt und prüft, `src/ui/cloud.ts` gleicht ab, `src/ui/storage.ts` ist die Kopie auf dem Gerät. Neue gemeinsame Einstellungen in `SHARED` eintragen.

## Regeln
- Format in `report.ts` geändert: `VERSION` erhöhen und alte Links weiter lesen können. Der Link muss unter 2.900 Zeichen bleiben (QR-Code), Inhalte aus Links gelten als fremd und werden geprüft.
- Das Repo ist öffentlich. Messdaten und daraus abgelesene Werte eines Teams nie committen, auch nicht in Tests oder Commit-Texten. `beispieldaten/`, `ergebnisse/` und `*.ld` sind ignoriert.
- Das Online-Archiv ist auf Wunsch des Nutzers offen (lesen, schreiben, löschen ohne Anmeldung). Alles daraus gilt als fremd: neue Felder in `archive.ts` prüfen. Hochladen tut nur der Browser des Nutzers, nie Claude.
- Die Website ist nicht gelistet: `noindex` in `public/_headers` und im Worker behalten, die Adresse nicht ins Repo schreiben.
- Wrangler statt `@cloudflare/vite-plugin`: Das Plugin ab v2 liest keine `wrangler.jsonc` mehr und verlangt das `cf`-Werkzeug.
- Importe mit Endung `.ts`/`.tsx`, dadurch läuft der Kern auch direkt mit `node`.

## Fachliches, das schon geprüft wurde
- **M1-`.ld`:** Einheit bei Byte 64 statt 72, Namen über 32 Zeichen nur im Anhang des Kanal-Datensatzes. `.ld` liefert kPa, der CSV-Export derselben Kanäle bar.
- **Wegachse und Krümmung aus GPS-Positionen**, nicht aus Raddrehzahl oder `GPS True Course`.
- **Zeitdifferenz** über Querlinien der Referenz, nicht über Weglänge; in engen Kehren auf etwa 0,1 s genau.
- **Simulation:** quasistationärer Massepunkt. Leistung und cw·A sind wirksame Werte, keine Prüfstandswerte.
- **Lambda-Abgleich:** neuer Trim = (1+alter Trim)·(1+Closed-Loop-Trim)·λ/Ziel−1 je Zelle. Achse ist `Throttle Position Cylinder n`. `Fuel Cylinder n Trim` im Log enthält den Closed-Loop-Trim **nicht**.
- **Längsbeschleunigung** aus `GPS Speed`, weil `Vehicle Speed` zwischen den Rädern springt.
- **Schwerpunkt aus zwei Wägungen:** 1 kg Ablesefehler macht bei 300 mm Anhebung rund 40 mm, bei 500 mm rund 20 mm aus. Anti-Squat gegen das Momentengleichgewicht am Schwingenlager geprüft.
- **Haltung des Fahrers:** Zuordnung zum Log über die Rollrate, Schwelle 0,6. Echte Sensoren wurden noch nie eingelesen. Achsen: x nach vorn, y nach links, z nach oben. Anordnung und Genauigkeit: `docs/FORSCHUNG.md`.
- **M1-Tabellen-CSV** (`M1,v2`): CRLF, Nullbyte am Dateiende, Gasachse absteigend. Unveränderte Zellen müssen Zeichen für Zeichen gleich bleiben.

## Prüfen
`npm test` und `npm run build`. Oberfläche im Browser ansehen (Port 5183), bei Änderungen an Cloudflare zusätzlich `npm run vorschau`.
