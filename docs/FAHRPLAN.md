# Funktionsumfang und Fahrplan

Vorbild ist die Software von 2D Datarecording. Stand der Recherche: 17.12.2026.

Quellen: [Software Overview](https://2d-datarecording.com/software-overview/) (nennt nur Pakete und Neuerungen, kaum Einzelfunktionen), [Manuals](https://2d-datarecording.com/manuals/) und [Hilfeseiten](https://help.2d-datarecording.com/). Die PDF-Handbücher sind noch nicht ausgewertet; Einträge mit ° sind nur dem Titel nach bekannt.

**Da** = nutzbar · **Teil** = Grundfunktion vorhanden · **Offen** · **Hardware** = nur mit 2D-Geräten und deren Protokoll sinnvoll

## Auswertung

| Funktion | Stand | Anmerkung |
|---|---|---|
| Kanäle über Weg und Zeit, Zoom, gemeinsamer Cursor | Da | |
| Runden übereinanderlegen | Da | bis zu 3, auch aus verschiedenen Messungen |
| Zeitdifferenz zwischen Runden | Da | örtlich über GPS abgeglichen |
| Differenz je Fenster, Wegdifferenz | Offen | |
| Streckenkarte, Farbe nach Kanal oder Runde | Da | ganzer Kurs mit hervorgehobenem Abschnitt, ohne Luftbild |
| GPS-Versatz ausgleichen | Da | automatisch |
| Luftbild unter der Karte | Offen | braucht einen Kartendienst |
| Rundentabelle, Sektoren, Idealzeit | Da | gleich lange Sektoren |
| Sektoren frei setzen, je Strecke speichern | Offen | |
| Runden aus GPS-Linie | Da | „Start/Ziel hier“ |
| Streckendatenbank mit Start/Ziel-Linien | Offen | automatische Streckenerkennung |
| Runden aus X2-Transponder | Offen | Beispieldaten nötig |
| Dashboard mit Top 5 Auffälligkeiten, Sprung zur Messstelle | Da | Wunsch außerhalb des 2D-Umfangs, Grenzwerte einstellbar |
| Auswertung aufs Handy per Link oder QR-Code | Da | ohne Messdaten; für ganze Messungen braucht es den Team-Zugang |
| Min/Max-Tabelle je Runde | Da | auch Mittelwert und Streuung |
| XY-Diagramm | Da | ein Y-Kanal, Vorbild kann vier |
| Histogramm | Da | Filter nach Phasen fehlt |
| Frequenzanalyse | Da | |
| Phasen (Bremsen, Kurve, Gas) als Filter für alle Ansichten | Offen | |
| Statusbits als Text oder Farbfelder | Offen | Klartexte stehen in der `.ld` |
| Marker und Notizen | Offen | |
| Videosynchronisation | Offen | |
| Brems-, Beschleunigungs- und Slalomtests | Offen | |

## Berechnung

| Funktion | Stand | Anmerkung |
|---|---|---|
| Formelkanäle | Da | Filter, Ableitung, Integral, Bedingungen; angelegt und geändert in der Kanalliste |
| Formeldateien teilen, nach Import automatisch ausführen | Teil | Formeln gelten automatisch für alle Messungen, Austausch fehlt |
| Tabellenfunktionen, Rundenfunktionen | Offen | |
| IMU filtern und drehen ° | Offen | |
| Simulation der Rundenzeit | Da | geht über die recherchierten 2D-Funktionen hinaus |
| Simulation mit Gängen, Drehmomentkurve, Steigung | Offen | |

## Daten

| Funktion | Stand | Anmerkung |
|---|---|---|
| Import MoTeC `.ld`, MoTeC-CSV, allgemeine CSV | Da | |
| Import 2D `.MES` | Offen | Format nicht öffentlich beschrieben, Beispieldatei nötig |
| Import ASAM MF4 | Offen | offener Standard |
| Export CSV | Da | angezeigte Kanäle der Referenzrunde |
| Lambda-Abgleich je Zylinder, Export für M1 Tune | Da | Wunsch außerhalb des 2D-Umfangs |
| Export Excel, MF4, MATLAB, DIAdem, RPC III, WAV | Offen | |
| Messungen verbinden ° | Offen | |
| Verwaltung nach Veranstaltung, Datenblatt je Messung, Laufleistung ° | Teil | Archiv und Setup auf allen Geräten über das verschlüsselte Online-Archiv; Laufleistung fehlt |
| Benutzerverwaltung ° | Offen | bisher ein gemeinsamer Archiv-Link ohne Benutzer und Rechte |
| Skripte, Stapelverarbeitung | Offen | |

## Geräte

| Funktion | Stand | Anmerkung |
|---|---|---|
| Logger, Dashboards und Module einrichten | Hardware | Windows-Treiber und geschlossenes Protokoll |
| Daten vom Logger laden, Firmware-Updates | Hardware | |
| Einstellungsdateien vergleichen und zusammenführen | Hardware | Dateiformat nötig |
| Live-Anzeige während der Fahrt | Offen | möglich, sobald ein Gerät Daten ins Netz sendet |

## Reihenfolge

1. **Auswertung vertiefen:** freie Sektoren, Phasenfilter, mehrere Y-Kanäle im XY-Diagramm, Statustexte.
2. **Simulation vertiefen:** Drehmomentkurve und Übersetzung. Drehzahl, Gang und Gesamtübersetzung sind in den Messungen schon enthalten.
3. **Archiv vertiefen:** Veranstaltungen, Datenblatt je Messung, Laufleistung. Bei Bedarf Benutzer mit eigenen Rechten.
4. **Weitere Formate:** MF4, danach `.MES`, sobald eine Beispieldatei vorliegt.
5. **Video und Live-Daten.**

## Fahrergeometrie (Beta)

1. **Eingabe (da):** Haltung wählen, gemeinsamen Schwerpunkt von Fahrer und Motorrad rechnen.
2. **Runde abspielen (da):** Motorrad und Fahrer als bewegte Figur von der Seite und von hinten, gekoppelt an die Streckenkarte. Ohne Sensoren mit angenommener Haltung aus Schräglage, Gas und Bremse.
3. **Haltung messen (Software da, nicht am Gerät erprobt):** Winkel von Rücken und Becken relativ zum Motorrad. Firmware in `firmware/`, Rechnung in `src/core/formats/rsk.ts` und `src/core/body.ts`.
4. **Tischversuch:** ein Gerät, bekannte Winkel, danach zwei Geräte gegeneinander. Erst dann am stehenden Motorrad.
5. **Arme und Beine dazunehmen:** neue Rollen in Firmware und Dateiformat, Winkel je Glied rechnen. Heute kennt die App nur Motorrad, Rücken und Becken.
6. **Lage in x, y, z:** Schulter aus der Kette ab Lenkergriff, Hüfte aus der Kette ab Fußraste, siehe unten.
7. **Prüfung gegen Video** am stehenden, geneigten Motorrad.
8. **Zwei Runden vergleichen**, danach gemeinsamer Schwerpunkt in der Rundenzeit-Simulation.

### Anordnung der Sensoren

Achsen fest am Motorrad: **x** längs (nach vorn, Beschleunigen und Bremsen), **y** seitlich (nach links), **z** Höhe.

| Ort | Aufgabe | Stand |
| --- | --- | --- |
| Unter der Sitzbank, fest am Heckrahmen | Bezugssystem, gegen das alles andere gerechnet wird | Rolle `motorrad` vorhanden |
| Höcker der Kombi (Trinkbeutel) | Neigung und Drehung des Oberkörpers | Rolle `ruecken` nutzbar |
| Linker und rechter Arm, knapp **unterhalb** des Ellbogens | führt vom Lenkergriff zur Schulter | offen |
| Linker und rechter Unterschenkel | führt von der Fußraste zur Hüfte: wie weit der Fahrer zur Seite rutscht | offen |
| Beide Oberschenkel, beide Oberarme | genauer in y, zweite Ausbaustufe | offen |

**Erste Ausbaustufe: sechs Geräte** (Sitzbank, Höcker, zwei Unterarme, zwei Unterschenkel) plus Reserve. Oberschenkel allein wären für y etwa halb so genau wie Unterschenkel.

Der Höcker kann gegenüber dem Rücken wackeln, der volle Trinkbeutel verstärkt das. Im Tischversuch mit einem zweiten Sensor direkt am Rücken vergleichen.

Ein Bewegungssensor misst keine Position. Reines Integrieren liegt schon nach wenigen Sekunden im Meterbereich daneben. x, y und z entstehen erst dadurch, dass beide Hände am Lenker liegen und die Lage der Griffe bekannt ist. Für die Hüfte gilt dasselbe mit Füßen und Rasten. Nimmt der Fahrer eine Hand oder einen Fuß weg, fehlt diese Seite. Genauigkeit und Vergleich der Anordnungen: [FORSCHUNG.md](FORSCHUNG.md). Reicht das nicht, kommen Funkabstände (UWB) dazu.

### Auslesen und Live-Daten

1. **Karte auslesen (da).**
2. **Abruf in der Box:** Geräte laden ihre Aufnahme per WLAN, sobald der Motor steht. Im Rennen der schnellste Weg, der während der Fahrt ohne Funk auskommt.
3. **Live-Ansicht für private Tests:** Sammler am Motorrad, Mobilfunk, Anzeige für das Team. Kann den Archiv-Link als Zugang nutzen. Im Rennen in mehreren Serien verboten, Einzelheiten in [FORSCHUNG.md](FORSCHUNG.md#live-übertragung).

### Sensoren am Fahrer (Stand 19.12.2026)

Ziel: die Bewegung des Fahrers **relativ zum Motorrad** aufzeichnen und abspielen. Wenig Masse, eigener Speicher, nach dem Stint vor Ort auslesbar, nach einem Sturz günstig zu ersetzen.

**Vorschlag: M5Stack Capsule v1.1 mit eigener Firmware**, vier bis sechs Stück plus Reserve.

| | M5Stack Capsule |
| --- | --- |
| Masse, Größe | 18,6 g mit Gehäuse und Akku, 40 × 24 × 16,2 mm |
| Sensor | Bosch BMI270, ±16 g, ±2000 °/s |
| Speicher | microSD und 8 MB Flash |
| Akku | 250 mAh; bei 144 mA laut Datenblatt rund 1,7 h |
| Preis | v1.1 19,95 $ beim Hersteller; die erste Fassung läuft aus |
| Anschlüsse (erste Fassung, v1.1 prüfen) | I²C G8/G10, microSD G11/G12/G14/G39, Halten G46, Taste G42, Summer G2 |

- **Firmware:** Bedienung und Ablauf am Renntag stehen in `firmware/README.md`. Offen ist ein Zwischenspeicher im Flash, falls die Karte durch Vibration kurz den Kontakt verliert.
- **Relativhaltung:** Drehraten beider Sensoren ergeben die Relativlage. Fahrer und Motorrad spüren fast dieselbe Beschleunigung; dieser gemeinsame Vektor verhindert das Wegdriften auch in Schräglage. Nullstellung: 5 s aufrecht still sitzen, dann eine Verbeugung.
- **Nicht nehmen:** Platinen mit MPU6050 oder MPU6500 (starke Drift). Besser als der BMI270 wären ICM-45686 oder LSM6DSV, dann aber selbst gebaut.
- **Risiko:** LiPo-Akku am Körper. Nicht auf die Wirbelsäule, gepolstert und in fester Tasche; nach einem Sturz nicht weiterverwenden.

Fertige Geräte als Alternative:

| | Axivity AX6 | Xsens DOT | Movesense Flash |
| --- | --- | --- | --- |
| Masse, Größe | 11 g, 23 × 32,5 × 8,9 mm | 11,2 g, 36,3 × 30,4 × 10,8 mm | 9,4 g |
| Messbereich | ±16 g, ±2000 °/s | ±16 g, ±2000 °/s, Magnetfeld | nicht angegeben |
| Aufzeichnung | 12,5–1600 Hz, 7 Tage bei 100 Hz | bis 120 Hz, rund 6 h bei 60 Hz (64 MB) | 128 MB |
| Auslesen | USB, erscheint als Laufwerk, `.CWA` oder CSV | USB mit Exportprogramm (Windows, macOS, Linux), Bluetooth | nur Bluetooth |
| Zeitabgleich | keiner, Uhr ±50 ppm (bis 0,1 s in 30 min) | Sensoren untereinander | nicht angegeben |
| Dichtheit | IPx8 bis 1,5 m, IP6x | IP68 | keine IP-Angabe |
| Preis | 199 £ ohne Steuer | auf Anfrage | 249 € ohne Steuer |

- **AX6:** startet ohne Funk und Telefon, Speicher für ein ganzes Wochenende, offenes Dateiformat, das die App direkt lesen könnte. Einschränkung: Das Einstellprogramm läuft nur unter Windows, das Web-Werkzeug gilt als Versuch. Ohne Magnetfeldsensor driftet die Richtung um die Hochachse; für Vorbeugen und Neigen ist sie nicht nötig.
- **Anbringung:** Nicht auf der Wirbelsäule, sondern daneben (Sturz). Vor einem Rennen [Reglement](REGLEMENT.md) und Technische Abnahme klären.
- **Abgleich mit dem Log:** Rollrate des Motorradsensors gegen die des Logs verschieben. Die Uhren der drei Geräte gleichen sich per Funk vor und nach der Fahrt ab.
- **Grenze:** Bewegungssensoren liefern Winkel, keinen Versatz in Millimetern. Hang-off braucht zusätzlich Video oder Funkabstandsmessung (UWB).
- **Offen:** Genauigkeit am Rennmotorrad, siehe [FORSCHUNG.md](FORSCHUNG.md).

Quellen: [Capsule](https://docs.m5stack.com/en/core/Capsule), [Capsule v1.1](https://www.cnx-software.com/2026/06/12/m5stack-capsule-kit-v1-1-a-battery-powered-esp32-s3-iot-controller-with-imu-sensor-mems-microphone-and-ir-transmitter/), [Sensorvergleich](https://docs.slimevr.dev/diy/imu-comparison.html), [BMI270](https://www.bosch-sensortec.com/products/motion-sensors/imus/bmi270/), [AX6-Datenblatt](https://axivity.com/files/resources/AX6_Datasheet.pdf), [AX6-Software](https://github.com/openmovementproject/openmovement/wiki/AX3-GUI), [DOT](https://www.xsens.com/wearables/xsens-dot), [DOT-Handbuch](https://www.movella.com/hubfs/Movella%20DOT%20User%20Manual.pdf), [Movesense](https://www.movesense.com/movesense-flash/), [Laborarbeit](https://hh.diva-portal.org/smash/get/diva2:2105417/FULLTEXT02.pdf), [Teststrecke](https://pmc.ncbi.nlm.nih.gov/articles/PMC11550194/).

## Geometrie nach Vorbild

Vorbilder: Programme von Tony Foale, SuspAct, Suter MoCal. Übernommen ist der Ablauf (einmal vermessen, Umbauten dagegen rechnen, Schwerpunkt aus Wägungen, Anti-Squat), neu ist die Rechnung mit den Federwegen aus dem Log. Offen: Umlenkung des Federbeins, Federkräfte, fertige Maße bekannter Motorräder (braucht eine geprüfte Quelle).
