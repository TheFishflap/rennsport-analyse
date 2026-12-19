# Forschungsstand: Bewegung des Fahrers relativ zum Motorrad

Stand: 19.12.2026. Gesucht ist die Lage des Oberkörpers im Bezugssystem des Motorrads: x längs, y seitlich, z Höhe.

**Kurzfassung:** Ein offenes Projekt, das genau das am Rennmotorrad löst, haben wir nicht gefunden. Die Bausteine gibt es: Lagefilter, Körpermodelle und Sensorfirmware. Der fehlende Teil ist der Bezug zum fahrenden, geneigten Motorrad.

## Studien

| Arbeit | Was gemessen wurde | Was wir daraus nehmen |
| --- | --- | --- |
| [Bassani u. a. 2026, Vehicles 8(3):52](https://www.mdpi.com/2624-8921/8/3/52) | Schwerpunkt dreier Fahrer auf dem stehenden Motorrad, mit Kraftmessdosen und optischer Bewegungserfassung, ohne Bewegungssensoren | Der Fahrerschwerpunkt wandert seitlich je nach Fahrer rund 180 bis 260 mm aus der Mitte. Daran muss sich unsere Genauigkeit messen. Daten nicht frei verfügbar |
| [Vincke u. a. 2024, Data in Brief 57:111026](https://pmc.ncbi.nlm.nih.gov/articles/PMC11550194/) | Straßenmotorrad auf einer Rennstrecke, Sensoren an Motorrad, oberem Rücken und Helm mit 128 Hz, RTK-GPS, Sitzdruck | **Veröffentlichter Datensatz**, also echte Testdaten für unsere Rechnung. Gefahren wurde normal, nicht im Renntempo |
| [Ali, Panahi 2026, Hochschule Halmstad](https://hh.diva-portal.org/smash/get/diva2:2105417/FULLTEXT02.pdf) | Sechs Bewegungssensoren an Rumpf und Armen einer Motorradjacke, ESP32, Vergleich mit Video | Fast unser Aufbau. Mittlerer Fehler 7,3° (Vorbeugen) und 11,8° (Neigen), in den besten Aufnahmen 4 bis 8°. Nur im Labor auf einem stehenden Fahrrad. Abschlussarbeit, nicht begutachtet |
| [Mimmo, Zanzi 2023, arXiv 2302.06265](https://arxiv.org/abs/2302.06265) | Schräglage aus einem Sensor und Satellitenempfang, Versuche auf der Rennstrecke | Gleicht aus, dass der Fahrer den Schwerpunkt verschiebt. Hilft, die Lage des Motorrads unabhängig vom Log zu bestimmen |
| [Armani u. a. 2024, Ultra Inertial Poser](https://arxiv.org/abs/2404.19541) | Sechs Sensoren am Körper, zusätzlich Funkabstände (UWB) zwischen ihnen | Positionsfehler 10,65 statt 13,62 cm. Funkabstände helfen, erreichen allein aber keine Zentimeter |
| [Motocross-Pilotstudie](https://www.researchgate.net/publication/385638115_IMU-based_Assessment_of_Rider_Kinematics_in_Motocross_-_a_pilot_study) | Haltung von Motocrossfahrern mit Bewegungssensoren | Nur die Zusammenfassung gelesen |
| [Honda, Tezuka u. a.](https://global.honda/en/technical-review/PDF/019-1/19-1_142e.pdf) | Fahrerbewegung per Kamera, übernommen in eine Fahrsimulation | Vorbild für den späteren Schritt in die Simulation. Nur Auszug gelesen |
| [Southampton, BMD 2016](https://eprints.soton.ac.uk/411611/) | Seitliche Lage des Fahrers aus einem Drucksensor im Sitz, dazu ein Mehrkörpermodell | Druckmatte im Sitz als weitere Möglichkeit für y. Nur Auszug gelesen |

## Vorhandene Projekte

| Projekt | Nutzen für uns | Lizenz |
| --- | --- | --- |
| [dlaidig/vqf](https://github.com/dlaidig/vqf) | Lagefilter, der auch ohne Magnetfeld arbeitet (C++, Python, Matlab). Erster Kandidat als Vergleich zu unserer Rechnung | MIT |
| [xioTechnologies/Fusion](https://github.com/xioTechnologies/Fusion) | Lagefilter in C, klein genug für den ESP32 | MIT |
| [dlaidig/qmt](https://github.com/dlaidig/qmt) | Werkzeuge für Bewegungssensoren: Ausrichten, Gelenkwinkel, Anzeige | MIT, einzelne Teile ungeklärt |
| [imu-joint-angle-methods-supplement](https://github.com/daniel-om-weber/imu-joint-angle-methods-supplement) | Begleitmaterial zu einer Übersicht der Verfahren für Gelenkwinkel | MIT |
| [SlimeVR-Tracker-ESP](https://github.com/SlimeVR/SlimeVR-Tracker-ESP), [SlimeVR-Server](https://github.com/SlimeVR/SlimeVR-Server) | Ganzkörpererfassung mit ESP32-Sensoren, sehr aktiv. Sendet live per Funk statt aufzuzeichnen | Apache 2.0 |
| [opensim-core](https://github.com/opensim-org/opensim-core) | Körpermodell mit Gelenken und Grenzen, rechnet Bewegungen aus Sensorlagen | Apache 2.0 |
| [RealTimeKin (OpenSenseRT)](https://github.com/pslade2/RealTimeKin) | Tragbares System mit OpenSim | keine angegeben |
| [pose2sim](https://github.com/perfanalytics/pose2sim), [MediaPipe](https://github.com/google-ai-edge/mediapipe) | Haltung aus Video. Für uns die Vergleichsmessung am stehenden Motorrad | BSD-3, Apache 2.0 |
| [UltraInertialPoser](https://github.com/eth-siplab/UltraInertialPoser) | Bewegungssensoren mit Funkabständen | MIT |
| [Makerfabs ESP32 UWB DW3000](https://github.com/Makerfabs/Makerfabs-ESP32-UWB-DW3000) | Beispielcode für Funkabstände mit ESP32 | keine angegeben |
| [TransPose](https://github.com/Xinyu-Yi/TransPose), [PIP](https://github.com/Xinyu-Yi/PIP), [PNP](https://github.com/Xinyu-Yi/PNP) | Ganzer Körper aus sechs Sensoren mit neuronalen Netzen | GPL-3.0 |
| [MotorcycleDynamics](https://github.com/modelica-3rdparty/MotorcycleDynamics), [BicycleParameters](https://github.com/moorepants/BicycleParameters) | Fahrdynamik des Motorrads, Massen und Trägheiten von Fahrer und Rad | vor Nutzung prüfen |

Ohne angegebene Lizenz darf Code gelesen, aber nicht übernommen werden. GPL-Code würde dieses Projekt ebenfalls unter die GPL stellen.

Die neuronalen Netze passen voraussichtlich schlecht: Sie suchen den Bezug zum Boden, unser Boden ist ein Motorrad mit hoher Beschleunigung und Schräglage. Das ist unsere Einschätzung, kein Messergebnis.

## Eigene Rechnungen

### Reichen Sensoren an den Ellbogen für x, y, z?

Rechnung mit künstlichen Daten: [studien/position.ts](studien/position.ts), Aufruf `node docs/studien/position.ts`. Annahmen: beide Hände am Lenker, Glieder auf 10 mm vermessen, Höhe der Schultern auf 40 mm geschätzt (nur bei einem Sensor je Arm nötig). Angegeben ist der mittlere Fehler (rms) der Schultermitte in mm im Hang-off.

| Winkelfehler je Sensor | ein Sensor am Oberarm, x / y / z | ein Sensor am Unterarm, x / y / z | beide, x / y / z |
| --- | --- | --- | --- |
| 1° | 75 / 125 / 39 | 79 / 30 / 39 | 16 / 16 / 16 |
| 3° | 194 / 174 / 40 | 104 / 74 / 37 | 41 / 44 / 46 |
| 6° | 225 / 172 / 39 | 144 / 103 / 35 | 91 / 85 / 92 |

- **Ein Sensor je Arm gehört unter den Ellbogen.** Für y ist der Fehler dort bei 3° weniger als halb so groß wie am Oberarm.
- **Vier Armsensoren** bringen y bei 3° auf rund 45 mm. Der Höhenwert bei nur einem Sensor je Arm ist im Wesentlichen die Schätzung, keine Messung.
- Verglichen mit rund 200 mm seitlicher Bewegung genügt das, um Kurven und Runden zu vergleichen. Für eine genaue Schwerpunktrechnung ist es knapp.
- Reines Integrieren der Beschleunigung liegt bei 5 mg Nullpunktfehler nach 5 s um 0,6 m, nach 10 s um 2,5 m daneben.

### Wie weit rutscht der Fahrer zur Seite? Sensoren an den Beinen

Rechnung mit künstlichen Daten: [studien/becken.ts](studien/becken.ts), Aufruf `node docs/studien/becken.ts`. Die Füße stehen auf den Rasten und schließen die Kette zur Hüfte, so wie die Hände die Kette zur Schulter. Annahmen: Glieder auf 10 mm vermessen, Fuß auf der Raste ±15 mm, Höhe der Hüfte auf 30 mm geschätzt. Fehler (rms) der Hüftmitte im Hang-off bei 3° Winkelfehler:

| Sensoren | x längs | y seitlich | z hoch |
| --- | --- | --- | --- |
| beide Oberschenkel | 157 | 175 | 29 (geschätzt) |
| beide Unterschenkel | 48 | 82 | 30 (geschätzt) |
| Ober- und Unterschenkel | 35 | 49 | 29 |
| Höcker und Unterarme, keine Beine | 130 | 90 | 28 (geschätzt) |
| Höcker, Unterarme, Oberschenkel | 56 | 76 | 41 |
| Höcker, Unterarme, Unterschenkel | 44 | 62 | 42 |
| Höcker, Unterarme, Ober- und Unterschenkel | 37 | 43 | 31 |

- **Wieder gewinnt das Glied, das am festen Punkt hängt:** Ein Sensor am Unterschenkel ist für y etwa doppelt so genau wie einer am Oberschenkel. Vier Beinsensoren sind am besten.
- Der innere Fuß steht im Hang-off oft nur auf dem Ballen. ±40 mm statt ±15 mm ändern das Ergebnis kaum, weil der Winkelfehler überwiegt.
- Hebt der Fahrer den Fuß von der Raste (Bein raus beim Anbremsen), fällt diese Seite aus.
- Nicht eingerechnet: Das äußere Bein liegt am Tank an. Das könnte als weitere Bedingung helfen.

### Haltung aus Drehraten und gemeinsamer Beschleunigung

In Schräglage zeigt ein Beschleunigungssensor nicht nach unten. Fahrer und Motorrad spüren aber fast dieselbe Beschleunigung; dieser gemeinsame Vektor hält die Relativlage fest. Mit künstlichen Sensoren (Rauschen, Nullpunktfehler, beliebige Einbaulage, auseinanderlaufende Uhren) liegt der Fehler je Winkel bei rund 1°, bei dreifachem Rauschen bei bis zu 3,3°. Echte Sensoren wurden noch nicht eingelesen. Code: [src/core/body.ts](../src/core/body.ts), Test: [tests/body.test.ts](../tests/body.test.ts).

### Zuordnung zum Log

Der Motorradsensor wird über die Rollrate dem Log zugeordnet. Mit echten Drehraten und der getrennt gemessenen Schräglage erreicht die richtige Runde 72 bis 75 % erklärten Anteil, eine andere Runde derselben Strecke 45 bis 48 %. Unter 60 % lehnt die App ab.

## Live-Übertragung

**In mehreren Rennserien verboten.** Im Reglement der [FIM-Superbike-WM 2025](https://www.fim-moto.com/fileadmin/user_upload/Documents/2025/2025_WorldSBK_WorldSSP_WorldSSP300_WorldWCR_World_Championship_Regulations_update_01_07.pdf) und der [Britischen Superbike-Meisterschaft 2024](https://msvstatic.blob.core.windows.net/documents/E1.5%20%20BSB%20Superbike%20v5%20cover.pdf) ist Telemetrie untersagt, ausgenommen vorgeschriebene Geräte der Serie. Beide verbieten außerdem jede Funkverbindung zum Motorrad zum Datenaustausch, solange der Motor läuft oder es rollt. Das trifft auch den Funkabgleich unserer Uhren. Maßgeblich ist immer das aktuelle Reglement der eigenen Serie; die Ausgaben für 2026 haben wir nicht gelesen.

Für private Tests kommt infrage:

| Weg | Einschätzung |
| --- | --- |
| Sensoren → Sammler am Motorrad über ESP-NOW oder Bluetooth | wenige Meter, dafür sind die Geräte gebaut. Der Körper schirmt 2,4 GHz ab, Aussetzer sind zu erwarten |
| Sammler → Team über Mobilfunk | wahrscheinlich der einfachste Weg für eine ganze Strecke. Netzabdeckung vorher prüfen |
| Sammler → Team über LoRa | große Reichweite, aber nur rund 0,3 bis 22 kbit/s und begrenzte Sendezeit. Genügt für einzelne Werte, nicht für eine flüssige Figur |
| Sammler → Team über Wi-Fi HaLow | in einer [Feldmessung](https://arxiv.org/abs/2605.17349) 0,15 Mbit/s auf 814 m bei freier Sicht. Braucht Antennen an der Strecke |

Bedarf nach eigener Rechnung: sechs Geräte, drei Winkel zu je 2 Byte, zehnmal je Sekunde sind rund 3 kbit/s ohne Verwaltungsdaten. Die Karte zeichnet weiter auf, denn Funk setzt aus.

**Alternative ohne Funk während der Fahrt:** Abruf in der Box per WLAN bei stehendem Motor. Zehn Minuten Fahrt sind rund 1,5 MB je Gerät.

## Kleinere Geräte

| Gerät | Größe, Masse | Akku | Speicherkarte | Eignung |
| --- | --- | --- | --- | --- |
| [Capsule v1.1](https://docs.m5stack.com/en/core/Capsule_v1.1) | 40 × 24 × 16,2 mm, 18,7 g | 250 mAh | ja | alles in einem Gehäuse, Firmware vorhanden |
| [AtomS3R](https://docs.m5stack.com/en/core/AtomS3R) | 24 × 24 × 12,9 mm, 6,6 g | keiner | nein | gleicher Sensor. Mit [Akkusockel](https://docs.m5stack.com/en/atom/Atomic%20Battery%20Base) (9,9 g, 200 mAh) 16,5 g, also kaum leichter |
| [XIAO nRF52840 Sense](https://wiki.seeedstudio.com/XIAO_BLE/) | 21 × 17,8 mm | Ladeschaltung, Akku extra | nein, 2 MB Flash | kleinste Lösung, anderer Chip: eigene Firmware, Akku und Gehäuse selbst bauen |

Beim AtomS3R müsste die Aufnahme in den eingebauten Speicher (8 MB, abzüglich Firmware). Bei 8,6 MB je Stunde reicht das für gut eine halbe Stunde. Ein Gerät namens „Capsule Mini“ steht auf den Herstellerseiten nicht.

## Offene Fragen

1. Wie stark wackelt der Höcker gegenüber dem Rücken?
2. Wie gut halten Armsensoren über oder unter der Kombi ihre Lage?
3. Stören Motorvibrationen die Messung trotz Tiefpass bei etwa 20 Hz?
4. Welcher Winkelfehler bleibt am Rennmotorrad übrig? Vom Wert hängt ab, ob x, y, z ohne Funkabstände genügt.
