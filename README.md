# Rennsport-Analyse

Webanwendung zur Auswertung und Simulation von Messdaten aus dem Motorsport. Rechnet vollständig im Browser, ausgeliefert über Cloudflare Workers.

- [Fahrplan](docs/FAHRPLAN.md): was da ist und was als Nächstes kommt
- [Forschungsstand](docs/FORSCHUNG.md): Studien, vorhandene Projekte und eigene Rechnungen zur Bewegung des Fahrers relativ zum Motorrad
- [Reglement](docs/REGLEMENT.md): Grenzen für Messtechnik und Setup in der Superbike-Klasse
- [Firmware der Bewegungssensoren](firmware/README.md)

**Stand:** in Entwicklung. Die Sensoren am Fahrer sind noch nicht am Gerät erprobt.

Dieselben Seiten stehen auf der Website im Reiter „Doku“.

## Loslegen

```bash
npm install
npm run dev        # App unter http://localhost:5183
```

Ohne eigene Dateien: „Demo laden“ (nur in der Entwicklung, nicht in der veröffentlichten App). Eigene Messungen (`.ld`, `.csv`) öffnen oder ins Fenster ziehen.

| Befehl | Zweck |
|---|---|
| `npm run dev` | Entwicklung mit sofortiger Aktualisierung |
| `npm test` | Tests des Rechenkerns |
| `npm run build` | Typprüfung und Produktionsstand nach `dist/` |
| `npm run vorschau` | Produktionsstand lokal in der Cloudflare-Laufzeit |
| `npm run konto` | zeigt das angemeldete Cloudflare-Konto |
| `npm run deploy` | Tests, Build, Veröffentlichung auf Cloudflare |

## Veröffentlichen auf Cloudflare

Konto-ID des eigenen Cloudflare-Kontos in eine Datei `.env` schreiben (wird nicht committet), dann `npm run deploy`:

```
CLOUDFLARE_ACCOUNT_ID=…
```

## Dashboard und Handy

1. Messung öffnen. Das Dashboard zeigt die Top 5 Auffälligkeiten, Reifendruck, Motorwerte und fertige Auswertungen der gewählten Runde.
2. Sollwerte für den Reifendruck und die Grenzwerte einmal eintragen. Ohne Sollwert vergleicht die App nur mit einer anderen Runde.
3. Auffälligkeit antippen, „Zur Messstelle“ springt an die Stelle im Verlauf, „‹ Dashboard“ führt zurück.
4. „Aufs Handy“ zeigt einen QR-Code und einen Link. Beide enthalten die ganze Auswertung samt kurzer Verläufe, aber nicht die Messung.

## Setup, Geometrie und Fahrer

Beim Öffnen eines Rennens zeigt das Dashboard die letzte Fahrt desselben Motorrads, bevorzugt auf derselben Strecke: eingetragenes Setup und Werte aus dem Log. „Setup übernehmen“ kopiert es. Im Reiter „Geometrie“ wird das ausgefederte Motorrad einmal vermessen, eine maßstäbliche Skizze zeigt jedes eingetragene Maß sofort; den Nachlauf rechnet die App aus Lenkkopfwinkel und Gabelversatz, den Schwerpunkt aus zwei Wägungen. Umbauten lassen sich gegen den gefahrenen Stand ausprobieren, auch mit Anti-Squat. Daraus entstehen Kanäle wie „Geometrie Nachlauf“. Die Zeichnung legt gefahrenen Stand und Probe übereinander, mit Kette, Kettenzuglinie, Lastverlagerung und Schwerpunkten.

Der Reiter „Fahrer“ (Beta) spielt die Runde mit Motorrad und Fahrer ab. Ohne Sensoren ist die Haltung angenommen. Mit drei kleinen Bewegungssensoren (Bau und Bedienung: `firmware/README.md`) wird sie gemessen: erst das Log öffnen, dann die drei `.rsk`-Dateien zusammen.

## Lambda-Abgleich

1. In M1 Tune die Tabellen „Fuel Volume Trim Cylinder 1“ bis „4“ als CSV exportieren.
2. In der App die Messung und die vier Tabellen öffnen, links die Runden wählen.
3. Im Reiter „Lambda“ das Ergebnis prüfen und die neuen Tabellen exportieren. Das Format ist dasselbe, geändert sind nur Zellen mit genug Messzeit.

## Messdaten

`beispieldaten/`, `ergebnisse/`, `.ld`- und `.rsk`-Dateien sind von Git ausgeschlossen. Das Repo enthält keine echten Messungen, alle Tests laufen mit künstlichen Daten.

Jede geöffnete Messung bleibt im Archiv (IndexedDB des Browsers), bis sie dort gelöscht wird. „×“ in der Seitenleiste schließt sie nur. Setups und Geometriemaße liegen im localStorage desselben Browsers. Ist das Online-Archiv eingeschaltet, liegt eine Kopie online. Originaldateien immer aufbewahren.

### Online-Archiv

Messungen, Setups, Formeln und gesicherte Auswertungen sind auf jedem Gerät zu sehen, das die Adresse der App öffnet.

- **Das Archiv ist bewusst offen.** Es gibt weder Anmeldung noch Schlüssel: Wer die Adresse kennt, kann alles ansehen, ändern und löschen, auch Fahrername, Strecke und Setups. Die Seite bittet Suchmaschinen, sie nicht aufzunehmen; ein Zugriffsschutz ist das nicht.
- Geöffnete Dateien werden automatisch hochgeladen. Im Reiter „Archiv“ lässt sich das je Gerät ausschalten.
- Neue Geräte laden erst das Verzeichnis, eine Messung erst beim Öffnen. Ohne Netz wird mit der eigenen Kopie weitergearbeitet und später abgeglichen.
- Online gelöschte Messungen bleiben auf Geräten, die schon eine Kopie haben. Die Datei erneut zu öffnen lädt sie wieder hoch.
- Haben zwei Geräte dasselbe geändert, gilt die jüngere Änderung, bei Setups einzeln je Ausfahrt.
- Alles aus dem Archiv gilt als fremd und wird vor dem Benutzen auf Form und Größe geprüft.
- Platz: höchstens 4,5 GB, eine Datei wird meist auf wenige MB gepackt.

Der Link aufs Handy trägt die Auswertung hinter dem `#`; diesen Teil überträgt der Browser nicht an den Server. Wer den Link hat, kann die Auswertung lesen.
