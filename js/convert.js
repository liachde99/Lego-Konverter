// Ablauf: Inventar -> 3D-Modelle -> Platten -> 3MF-Datei(en). Ohne DOM.
import { classifyPart, ldrawIds } from './rebrickable.js';
import { packPlates } from './pack.js';
import { build3mf, MAX_PLATES } from './threemf.js';

// Sortiert Inventarzeilen in Gruppen. Ersatzteile (is_spare) werden ignoriert.
export function sortInventory(rows, cats) {
  const groups = { print: [], tpu: [], sticker: [], minifig: [], nonprint: [] };
  for (const r of rows) {
    if (r.is_spare) continue;
    groups[classifyPart(r, cats)].push(r);
  }
  return groups;
}

// Dreht ein Netz so, dass die kleinste Abmessung nach oben zeigt (für Gummiteile).
export function layFlat(mesh) {
  const [sx, sy, sz] = mesh.size;
  if (sz <= sx && sz <= sy) return mesh;
  const P = Float32Array.from(mesh.positions);
  for (let i = 0; i < P.length; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2];
    if (sx <= sy) { P[i] = z; P[i + 2] = -x; }   // um Y drehen
    else { P[i + 1] = z; P[i + 2] = -y; }        // um X drehen
  }
  return recenter({ ...mesh, positions: P });
}

function recenter(mesh) {
  const P = mesh.positions;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], P[i + k]); max[k] = Math.max(max[k], P[i + k]); }
  const off = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) P[i + k] -= off[k];
  return { ...mesh, positions: P, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

/**
 * Lädt alle 3D-Modelle. Gibt { meshes: Map(part_num -> mesh), missing: Set(part_num) }.
 * Reihenfolge je Teil: eigene STL -> LDraw-IDs des Teils -> Varianten (andere Formen,
 * gleichwertige Teile, unbedrucktes Grundteil) über Rebrickable.
 * opts.getCustom(partNum) -> mesh|null, opts.getVariants(partNum) -> [part]
 */
export async function loadMeshes(rows, lib, onProgress = () => {}, opts = {}) {
  const parallel = opts.parallel || 6;
  const parts = new Map();
  for (const r of rows) parts.set(r.part.part_num, r.part);
  const list = [...parts.values()];
  const meshes = new Map();
  const missing = new Set();
  const tryIds = async part => {
    for (const id of ldrawIds(part)) {
      let mesh = null;
      try { mesh = await lib.loadPart(id); } catch (e) { mesh = null; }
      if (mesh) { mesh.ldrawId = id; return mesh; }
    }
    return null;
  };
  let done = 0, i = 0;
  async function worker() {
    while (i < list.length) {
      const part = list[i++];
      let mesh = opts.getCustom ? await opts.getCustom(part.part_num) : null;
      if (mesh) mesh.source = 'Eigene STL';
      if (!mesh) { mesh = await tryIds(part); if (mesh) mesh.source = 'LDraw'; }
      if (mesh) meshes.set(part.part_num, mesh); else missing.add(part.part_num);
      onProgress(++done, list.length, part);
    }
  }
  await Promise.all(Array.from({ length: Math.min(parallel, list.length) }, worker));
  // Zweite Runde: Varianten (nacheinander, wegen Rebrickable-Limit)
  if (opts.getVariants && missing.size) {
    let k = 0;
    const todo = [...missing];
    for (const pn of todo) {
      onProgress(++k, todo.length, parts.get(pn), 'Varianten');
      let variants = [];
      try { variants = await opts.getVariants(pn); } catch (e) { variants = []; }
      for (const v of variants) {
        const mesh = await tryIds(v);
        if (mesh) { mesh.source = 'Variante ' + v.part_num; meshes.set(pn, mesh); missing.delete(pn); break; }
      }
    }
  }
  return { meshes, missing };
}

/**
 * Baut die Platten. groups aus sortInventory, meshes aus loadMeshes.
 * Rückgabe: { plates: [{name, color, items}], meshMap, tooBig: [], notPrintable: [] }
 */
export function planPlates(groups, meshes, printer) {
  const meshMap = new Map();
  const notPrintable = [];
  const colorGroups = new Map(); // key -> { name, color, items }
  const add = (key, name, color, row, meshKey, mesh, isTpu) => {
    if (!colorGroups.has(key)) colorGroups.set(key, { name, color, tpu: isTpu, items: [] });
    const g = colorGroups.get(key);
    for (let q = 0; q < row.quantity; q++) {
      g.items.push({ meshKey, w: mesh.size[0], d: mesh.size[1], h: mesh.size[2], name: `${row.part.part_num} ${row.part.name}`.slice(0, 120) + (isTpu ? ` (${row.color.name})` : ''), row });
    }
  };
  for (const [kind, rows] of [['print', groups.print], ['tpu', groups.tpu]]) {
    for (const row of rows) {
      const pn = row.part.part_num;
      let mesh = meshes.get(pn);
      if (!mesh) { notPrintable.push({ row, reason: 'Kein 3D-Modell in der LDraw-Bibliothek' }); continue; }
      let meshKey = pn;
      if (kind === 'tpu' || mesh.size[2] > (printer.h || 250)) {
        meshKey = pn + '@flach';
        if (!meshMap.has(meshKey)) meshMap.set(meshKey, layFlat(mesh));
        mesh = meshMap.get(meshKey);
      } else meshMap.set(meshKey, mesh);
      if (kind === 'tpu') add('tpu', 'TPU (Gummi)', '#' + (row.color.rgb || '222222'), row, meshKey, mesh, true);
      else add('c' + row.color.id, row.color.name, '#' + (row.color.rgb || 'CCCCCC'), row, meshKey, mesh, false);
    }
  }
  // Platten: zuerst Farben mit vielen Teilen, TPU am Ende
  const sorted = [...colorGroups.values()].sort((a, b) => (a.tpu - b.tpu) || b.items.length - a.items.length);
  const plates = [];
  const tooBig = [];
  for (const g of sorted) {
    const res = packPlates(g.items, printer);
    tooBig.push(...res.tooBig);
    res.plates.forEach((items, i) => {
      const suffix = res.plates.length > 1 ? ` (${i + 1}/${res.plates.length})` : '';
      const label = g.tpu ? 'TPU – Gummi, Filament wechseln' : `${g.name} ${g.color}`;
      plates.push({ name: label + suffix, color: g.color, colorName: g.name, tpu: g.tpu, items });
    });
  }
  return { plates, meshMap, tooBig, notPrintable };
}

// Teilt in Dateien zu je max. 36 Platten und erzeugt die 3MF-Bytes.
export function buildFiles(plan, printer, { fit = 0, title = 'Lego-Set' } = {}) {
  const files = [];
  for (let i = 0; i < plan.plates.length; i += MAX_PLATES) {
    const chunk = plan.plates.slice(i, i + MAX_PLATES);
    const part = plan.plates.length > MAX_PLATES ? `-teil${files.length + 1}` : '';
    const bytes = build3mf(chunk, plan.meshMap, { printer, fit, title: title + part, color: chunk[0].color });
    files.push({ name: part, bytes, plates: chunk.length });
  }
  return files;
}

// Test-Steine: 5x Stein 2x2 (3003) mit unterschiedlicher Passung, von links nach rechts.
export const TEST_FITS = [-0.1, -0.05, 0, 0.05, 0.1];
export async function buildTestBrick(lib, printer) {
  const mesh = await lib.loadPart('3003');
  if (!mesh) throw new Error('Test-Stein konnte nicht geladen werden.');
  const meshMap = new Map([['3003', mesh]]);
  const step = mesh.size[0] + 8;
  const x0 = printer.w / 2 - step * 2;
  const items = TEST_FITS.map((fit, i) => ({ meshKey: '3003', x: x0 + i * step, y: printer.d / 2, rot90: false, fit, name: `Passung ${fit > 0 ? '+' : ''}${fit.toFixed(2)} mm` }));
  return build3mf([{ name: 'Test: links lockerer -0.10 ... rechts fester +0.10', items }], meshMap, { printer, title: 'Passungstest', color: '#C91A09' });
}
