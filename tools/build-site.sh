#!/usr/bin/env bash
# Baut die Seite nach $1 (Standard: _site) und legt LDraw-Teile dazu, die in der
# Kopie auf GitHub (Stand 2024) fehlen:
#   ldraw/official/   offizielle Teile, die seit 2024 neu oder geändert sind
#   ldraw/unofficial/ inoffizielle Teile vom LDraw Parts Tracker
# Schlägt ein Download fehl, wird die Seite trotzdem gebaut.
set -uo pipefail
OUT="${1:-_site}"
TMP="$(mktemp -d)"
rm -rf "$OUT" && mkdir -p "$OUT/ldraw"
cp -r index.html css js vendor .nojekyll "$OUT/"

lower_tree() { # alle Datei- und Ordnernamen klein schreiben
  find "$1" -depth -mindepth 1 | while read -r f; do
    b="$(basename "$f")"; l="$(echo "$b" | tr 'A-Z' 'a-z')"
    [ "$b" != "$l" ] && mv -n "$f" "$(dirname "$f")/$l"
  done
}

# Ordner mit parts/ und p/ in einem entpackten Archiv finden
lib_root() { find "$1" -maxdepth 3 -type d -iname parts | head -1 | xargs -r dirname; }

echo "== Inoffizielle Teile"
if curl -fsSL --retry 3 -o "$TMP/unof.zip" https://library.ldraw.org/library/unofficial/ldrawunf.zip; then
  mkdir -p "$TMP/unof" && unzip -q "$TMP/unof.zip" -d "$TMP/unof"
  root="$(lib_root "$TMP/unof")"
  if [ -n "$root" ]; then
    mkdir -p "$OUT/ldraw/unofficial"
    for d in parts p; do [ -d "$root/$d" ] && cp -r "$root/$d" "$OUT/ldraw/unofficial/"; done
    # manche Archive haben P/ oder PARTS/ groß geschrieben
    for d in "$root"/[Pp] "$root"/[Pp][Aa][Rr][Tt][Ss]; do [ -d "$d" ] && cp -r "$d" "$OUT/ldraw/unofficial/" 2>/dev/null; done
    lower_tree "$OUT/ldraw/unofficial"
    echo "$(find "$OUT/ldraw/unofficial" -name '*.dat' | wc -l) Dateien"
  else echo "::warning::Inoffizielles Archiv ohne parts/-Ordner"; fi
else echo "::warning::Inoffizielle Teile nicht ladbar"; fi

echo "== Neue offizielle Teile (seit 2024-03)"
if curl -fsSL --retry 3 -o "$TMP/complete.zip" https://library.ldraw.org/library/updates/complete.zip; then
  mkdir -p "$TMP/off" && unzip -q "$TMP/complete.zip" -d "$TMP/off"
  root="$(lib_root "$TMP/off")"
  if [ -n "$root" ]; then
    lower_tree "$root"
    mkdir -p "$OUT/ldraw/official"
    # nur Dateien mit UPDATE 2024-03 oder neuer kopieren (Rest liegt schon in der GitHub-Kopie)
    (cd "$root" && grep -rlE --include='*.dat' '^0 !LDRAW_ORG .*UPDATE (2024-(0[3-9]|1[0-9])|202[5-9]-[0-9]+)' parts p 2>/dev/null) |
      while read -r f; do mkdir -p "$OUT/ldraw/official/$(dirname "$f")"; cp "$root/$f" "$OUT/ldraw/official/$f"; done
    echo "$(find "$OUT/ldraw/official" -name '*.dat' | wc -l) Dateien"
  else echo "::warning::Offizielles Archiv ohne parts/-Ordner"; fi
else echo "::warning::Offizielle Teile nicht ladbar"; fi

du -sh "$OUT"
rm -rf "$TMP"
