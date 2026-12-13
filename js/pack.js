// Verteilt Teile auf Druckplatten (Regal-Verfahren, einfach und robust).
// items: [{ w, d, ...beliebig }] in mm. Rückgabe: [[{...item, x, y, rot90}], ...] je Platte.
export function packPlates(items, bed, { margin = 6, gap = 3 } = {}) {
  const W = bed.w - 2 * margin, D = bed.d - 2 * margin;
  const prepared = [];
  const tooBig = [];
  for (const it of items) {
    let w = it.w, d = it.d, rot90 = false;
    // lange Seite entlang X legen, falls nötig drehen
    if (d > w) { [w, d] = [d, w]; rot90 = true; }
    if (w > W) { if (d <= W && w <= D) { [w, d] = [d, w]; rot90 = !rot90; } }
    if (w > W || d > D) { tooBig.push(it); continue; }
    prepared.push({ it, w, d, rot90 });
  }
  prepared.sort((a, b) => b.d - a.d || b.w - a.w);

  const plates = [];
  let cur = null;
  const newPlate = () => { cur = { rows: [], items: [] }; plates.push(cur); };
  for (const p of prepared) {
    let placed = false;
    for (const pl of plates) {
      // in bestehende Reihen
      for (const row of pl.rows) {
        if (p.d <= row.h && row.x + p.w <= W) {
          pl.items.push(place(p, row.x, row.y, bed, margin));
          row.x += p.w + gap; placed = true; break;
        }
      }
      if (placed) break;
      const y = pl.rows.length ? pl.rows[pl.rows.length - 1].y + pl.rows[pl.rows.length - 1].h + gap : 0;
      if (y + p.d <= D) {
        const row = { y, h: p.d, x: 0 };
        pl.rows.push(row);
        pl.items.push(place(p, row.x, row.y, bed, margin));
        row.x += p.w + gap; placed = true; break;
      }
    }
    if (!placed) {
      newPlate();
      const row = { y: 0, h: p.d, x: 0 };
      cur.rows.push(row);
      cur.items.push(place(p, 0, 0, bed, margin));
      row.x += p.w + gap;
    }
  }
  return { plates: plates.map(p => p.items), tooBig };
}

function place(p, x, y, bed, margin) {
  // Mittelpunkt; Bambu-Koordinaten: Y nach hinten, wir füllen von hinten nach vorne
  return { ...p.it, rot90: p.rot90, x: margin + x + p.w / 2, y: bed.d - margin - y - p.d / 2 };
}
