# Bewegungssensoren für Fahrer und Motorrad

Firmware für drei **M5Stack Capsule v1.1**. Sie zeichnet 200-mal je Sekunde Beschleunigung und Drehrate auf die microSD-Karte auf. Die App rechnet daraus, wie sich der Fahrer relativ zum Motorrad bewegt.

**Stand:** lässt sich übersetzen, lief aber noch auf keinem Gerät. Erst auf dem Tisch, dann am stehenden Motorrad erproben, bevor jemand damit fährt.

## Einrichten (einmal je Gerät)
1. microSD-Karte mit FAT32 formatieren. In die oberste Ebene die Datei `rolle.txt` legen, Inhalt genau ein Wort: `motorrad`, `ruecken` oder `becken`.
2. Firmware aufspielen. Dafür braucht es [PlatformIO](https://platformio.org), dann im Ordner `firmware`:
   ```bash
   pio run -t upload
   ```
   Wird das Gerät nicht gefunden, beim Einstecken die Taste G0 halten.
3. Befestigen. Die Einbaulage ist beliebig, das Gerät darf sich nur nicht verschieben.
   - `motorrad`: unter der Sitzbank, fest am Heckrahmen, nicht an Lenker oder Verkleidung
   - `ruecken`: im Höcker der Kombi oder zwischen den Schulterblättern, dann **unter** der Kombi und neben dem Protektor, nicht zwischen Protektor und Wirbelsäule
   - `becken`: auf Höhe des Kreuzbeins, mit derselben Vorsicht

## Ablauf am Renntag
**Nur bei stehendem Motor ein- und ausschalten und abgleichen.** Manche Reglements verbieten jede Funkverbindung zum Motorrad, solange der Motor läuft oder es rollt. Vorher das aktuelle [Reglement](../docs/REGLEMENT.md) prüfen.

1. Alle drei einschalten. Ein Ton heißt Motorrad, zwei heißen Rücken, drei heißen Becken. Danach melden Rücken und Becken mit zwei hohen Tönen, dass ihre Uhr abgeglichen ist.
2. Am **Motorradsensor** kurz drücken. Alle drei geben einen langen hohen Ton und zeichnen auf. Ab jetzt ist der Funk aus.
3. **Nullstellung:** Der Fahrer sitzt auf dem stehenden Motorrad 5 s aufrecht und still, verbeugt sich einmal tief nach vorn und richtet sich wieder auf. Das Motorrad darf sich dabei nicht bewegen. Ohne diesen Schritt ist die Aufnahme nicht auswertbar.
4. Fahren.
5. Danach an jedem Gerät 2 s drücken, den Motorradsensor zuerst. Drei hohe Töne heißen: Uhren noch einmal abgeglichen, Datei geschlossen. Alle drei müssen dafür eingeschaltet und nah beieinander sein.
6. Noch einmal 2 s drücken schaltet aus.
7. Karten auslesen. Die drei Dateien einer Fahrt liegen in `RSK/` und beginnen mit derselben Nummer. In der App erst das Log öffnen, dann alle drei Dateien zusammen.

## Warntöne
Tiefe Töne, die sich wiederholen: 2 keine Karte · 3 `rolle.txt` fehlt oder ist falsch · 4 Karte nimmt nichts an · 5 Bewegungssensor antwortet nicht. Sechs Töne beim Beenden: Die Karte war zeitweise zu langsam, Stücke der Aufnahme fehlen.

## Technik
- 512 Byte je Block, jeder mit eigener Prüfsumme. Die Karte wird alle 4 s fest beschrieben, nach Sturz oder leerem Akku fehlen also höchstens die letzten Sekunden. Das Format steht in `src/core/formats/rsk.ts`.
- Rund 9 MB je Stunde und Gerät.
- Uhrenabgleich per ESP-NOW vor und nach der Fahrt. Dazwischen wird linear ausgeglichen.
- Der Sensor filtert alles oberhalb von etwa 20 Hz weg, weil sich Motorvibrationen sonst in die Messung spiegeln.
- Verliert die Karte während der Fahrt den Kontakt, endet die Aufnahme. Ein Zwischenspeicher im Gerät ist noch nicht eingebaut.
