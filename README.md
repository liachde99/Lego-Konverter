# Lego-Konverter

Macht aus einer LEGO-Setnummer (oder einem Namen) ein **Bambu-Studio-Projekt (.3mf)** mit allen Teilen des Sets.

**Webseite:** https://liachde99.github.io/Lego-Konverter/

## So funktioniert es

1. Rebrickable-API-Key eintragen (kostenlos, bleibt nur im Browser gespeichert).
2. Set suchen, z. B. `42115`.
3. Teileliste prüfen: druckbar, Gummi (TPU), nicht druckbar, Minifiguren und Sticker (weggelassen).
4. Drucker wählen und die 3MF herunterladen. In Bambu Studio „Als Projekt öffnen“.

- Eine Druckplatte pro Farbe (bei Bedarf mehrere), Filament wird manuell gewechselt.
- Gummiteile (Reifen) liegen flach auf einer eigenen Platte für TPU.
- Mehr als 36 Platten (Grenze von Bambu Studio) werden auf mehrere Dateien verteilt.
- Passung: Standard 0 mm (Originalmaße). Unter „Erweitert“ gibt es einen Regler und einen Test-Stein mit 5 Varianten.

## Technik

Statische Seite ohne Build-Schritt. Läuft komplett im Browser.

- Teilelisten: [Rebrickable API v3](https://rebrickable.com/api/)
- 3D-Modelle: LDraw-Bibliothek über [gkjohnson/ldraw-parts-library](https://github.com/gkjohnson/ldraw-parts-library) (raw.githubusercontent.com)
- `js/ldraw.js` LDraw-Parser (BFC, T-Stöße schließen), `js/pack.js` Platten-Belegung, `js/threemf.js` Bambu-3MF mit Platten, `js/app.js` Oberfläche
- Bibliotheken in `vendor/`: three.js (Vorschau), fflate (ZIP)

Lokal starten: `python3 -m http.server` im Ordner, dann http://localhost:8000 öffnen.
Test der Pipeline (braucht Internet für LDraw): `node test/pipeline.test.mjs`

LEGO® ist eine Marke der LEGO Gruppe, die dieses Projekt weder unterstützt noch kennt.
