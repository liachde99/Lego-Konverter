// Minimaler LDraw-Parser: lädt ein Teil inkl. aller Unterdateien und liefert
// ein Dreiecksnetz in Millimetern (Z nach oben, Unterseite auf Z=0).
// Läuft im Browser und in Node (nur fetch nötig).

export const DEFAULT_LIBRARY =
  'https://raw.githubusercontent.com/gkjohnson/ldraw-parts-library/master/complete/ldraw/';

const LDU_TO_MM = 0.4;

export class LDrawLibrary {
  // baseUrls: eine oder mehrere Bibliotheken, werden der Reihe nach probiert
  // (z. B. offizielle Kopie, neuere offizielle Teile, inoffizielle Teile).
  constructor(baseUrls = DEFAULT_LIBRARY, fetchFn = globalThis.fetch.bind(globalThis)) {
    this.baseUrls = (Array.isArray(baseUrls) ? baseUrls : [baseUrls]).map(u => (u.endsWith('/') ? u : u + '/'));
    this.fetch = fetchFn;
    this.files = new Map(); // name -> Promise<parsed|null>
  }

  // Lädt Rohtext einer Datei, probiert die üblichen Ordner durch.
  async _loadText(name, isTop) {
    const n = name.toLowerCase().replace(/\\/g, '/');
    const dirs = isTop ? ['parts/', 'p/'] : n.startsWith('s/') ? ['parts/'] :
      (n.startsWith('48/') || n.startsWith('8/')) ? ['p/'] : ['p/', 'parts/'];
    for (const base of this.baseUrls) for (const d of dirs) {
      try {
        const r = await this.fetch(base + d + n);
        if (r.ok) return await r.text();
      } catch (e) { /* nächster Ordner */ }
    }
    return null;
  }

  getFile(name, isTop = false) {
    const key = name.toLowerCase().replace(/\\/g, '/');
    if (!this.files.has(key)) {
      this.files.set(key, this._loadText(key, isTop).then(t => (t == null ? null : parseLDraw(t))));
    }
    return this.files.get(key);
  }

  // Lädt rekursiv alle Unterdateien vor (parallel).
  async preload(name, isTop = false, seen = new Set()) {
    const key = name.toLowerCase().replace(/\\/g, '/');
    if (seen.has(key)) return;
    seen.add(key);
    const f = await this.getFile(key, isTop);
    if (!f) return;
    await Promise.all(f.refs.map(r => this.preload(r, false, seen)));
  }

  // Gibt {positions: Float32Array, indices: Uint32Array, bbox} in mm zurück oder null.
  async loadPart(partId) {
    const name = partId.toLowerCase().endsWith('.dat') ? partId : partId + '.dat';
    await this.preload(name, true);
    const top = await this.getFile(name, true);
    if (!top) return null;
    const tris = [];
    const missing = new Set();
    await this._emit(name, true, IDENTITY, false, tris, missing, 0);
    if (tris.length === 0) return null;
    const mesh = buildMesh(tris);
    mesh.title = top.title;
    mesh.missing = [...missing];
    return mesh;
  }

  async _emit(name, isTop, m, invert, out, missing, depth) {
    if (depth > 30) return;
    const f = await this.getFile(name, isTop);
    if (!f) { missing.add(name); return; }
    const det = det3(m);
    for (const c of f.cmds) {
      if (c.t === 1) {
        const m2 = mul(m, c.m);
        await this._emit(c.file, false, m2, invert !== c.invert, out, missing, depth + 1);
      } else {
        // Dreieck in Weltkoordinaten, mit korrekter Wicklung (CCW = außen)
        let flip = c.cw;
        if (det < 0) flip = !flip;
        if (invert) flip = !flip;
        const pts = c.p.map(p => apply(m, p));
        if (c.t === 3) pushTri(out, pts[0], pts[1], pts[2], flip);
        else { pushTri(out, pts[0], pts[1], pts[2], flip); pushTri(out, pts[0], pts[2], pts[3], flip); }
      }
    }
  }
}

export function parseLDraw(text) {
  const cmds = [];
  const refs = new Set();
  let title = null;
  let bfc = 'CCW';
  let invertNext = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const tok = line.split(/\s+/);
    const type = tok[0];
    if (type === '0') {
      if (title === null && tok.length > 1 && !tok[1].startsWith('!') && tok[1] !== 'BFC' && tok[1] !== 'Name:' && tok[1] !== 'Author:') {
        title = tok.slice(1).join(' ');
      }
      if (tok[1] === 'BFC') {
        const rest = tok.slice(2);
        if (rest.includes('INVERTNEXT')) invertNext = true;
        if (rest.includes('CW')) bfc = 'CW';
        if (rest.includes('CCW')) bfc = 'CCW';
      }
      continue;
    }
    if (type === '1' && tok.length >= 15) {
      const v = tok.slice(2, 14).map(Number);
      // x y z a b c d e f g h i  -> Matrix [a b c x; d e f y; g h i z]
      const m = [v[3], v[4], v[5], v[0], v[6], v[7], v[8], v[1], v[9], v[10], v[11], v[2]];
      const file = tok.slice(14).join(' ').toLowerCase().replace(/\\/g, '/');
      cmds.push({ t: 1, m, file, invert: invertNext });
      refs.add(file);
      invertNext = false;
    } else if (type === '3' && tok.length >= 11) {
      const v = tok.slice(2, 11).map(Number);
      cmds.push({ t: 3, cw: bfc === 'CW', p: [[v[0], v[1], v[2]], [v[3], v[4], v[5]], [v[6], v[7], v[8]]] });
      invertNext = false;
    } else if (type === '4' && tok.length >= 14) {
      const v = tok.slice(2, 14).map(Number);
      cmds.push({ t: 4, cw: bfc === 'CW', p: [[v[0], v[1], v[2]], [v[3], v[4], v[5]], [v[6], v[7], v[8]], [v[9], v[10], v[11]]] });
      invertNext = false;
    }
    // Linien (2, 5) werden ignoriert
  }
  return { cmds, refs: [...refs], title, bfc };
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

function mul(a, b) {
  // 3x4 affine Matrizen, a * b
  return [
    a[0] * b[0] + a[1] * b[4] + a[2] * b[8], a[0] * b[1] + a[1] * b[5] + a[2] * b[9], a[0] * b[2] + a[1] * b[6] + a[2] * b[10], a[0] * b[3] + a[1] * b[7] + a[2] * b[11] + a[3],
    a[4] * b[0] + a[5] * b[4] + a[6] * b[8], a[4] * b[1] + a[5] * b[5] + a[6] * b[9], a[4] * b[2] + a[5] * b[6] + a[6] * b[10], a[4] * b[3] + a[5] * b[7] + a[6] * b[11] + a[7],
    a[8] * b[0] + a[9] * b[4] + a[10] * b[8], a[8] * b[1] + a[9] * b[5] + a[10] * b[9], a[8] * b[2] + a[9] * b[6] + a[10] * b[10], a[8] * b[3] + a[9] * b[7] + a[10] * b[11] + a[11],
  ];
}
function det3(m) {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}
function apply(m, p) {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}
function pushTri(out, a, b, c, flip) {
  if (flip) out.push(a, c, b); else out.push(a, b, c);
}

// Wandelt LDraw-Koordinaten in Druckkoordinaten (mm, Z oben), verschweißt
// Punkte, entfernt entartete Dreiecke und richtet die Normalen nach außen.
// LDraw (LDU, -Y oben) -> mm, Z oben. (x, y, z) -> (x, z, -y), Determinante +1
const ldrawToMm = p => [p[0] * LDU_TO_MM, p[2] * LDU_TO_MM, -p[1] * LDU_TO_MM];

export function buildMesh(tris, convert = ldrawToMm) {
  const map = new Map();
  const pos = [];
  const idx = [];
  const q = v => Math.round(v * 2500); // 0.0004 mm Raster
  const vid = p => {
    const [x, y, z] = convert(p);
    const k = q(x) + ',' + q(y) + ',' + q(z);
    let i = map.get(k);
    if (i === undefined) { i = pos.length / 3; map.set(k, i); pos.push(x, y, z); }
    return i;
  };
  const seen = new Set();
  for (let t = 0; t < tris.length; t += 3) {
    const a = vid(tris[t]), b = vid(tris[t + 1]), c = vid(tris[t + 2]);
    if (a === b || b === c || a === c) continue;
    const key = [a, b, c].sort((x, y) => x - y).join(',');
    if (seen.has(key)) continue; // doppelte Flächen
    seen.add(key);
    idx.push(a, b, c);
  }
  fixTJunctions(pos, idx);
  // Vorzeichenbehaftetes Volumen: negativ -> alle Dreiecke umdrehen
  let vol = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    vol += pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1])
      - pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c])
      + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
  }
  if (vol < 0) for (let t = 0; t < idx.length; t += 3) { const s = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = s; }
  // Zentrieren: XY-Mitte auf 0, Unterseite auf Z=0
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], pos[i + k]); max[k] = Math.max(max[k], pos[i + k]); }
  const off = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) pos[i + k] -= off[k];
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), size, volume: Math.abs(vol) / 6 };
}

// Schließt T-Stöße (Punkt liegt auf der Kante eines Nachbardreiecks), damit
// das Netz möglichst wasserdicht wird. Arbeitet in-place auf idx.
export function fixTJunctions(pos, idx, passes = 4) {
  const EPS = 0.002;
  for (let pass = 0; pass < passes; pass++) {
    const cnt = new Map();
    const ek = (a, b) => (a < b ? a * 4294967296 + b : b * 4294967296 + a);
    for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) {
      const key = ek(idx[t + k], idx[t + (k + 1) % 3]);
      cnt.set(key, (cnt.get(key) || 0) + 1);
    }
    const bverts = new Set();
    const bedges = [];
    for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) {
      const a = idx[t + k], b = idx[t + (k + 1) % 3];
      if (cnt.get(ek(a, b)) === 1) { bverts.add(a); bverts.add(b); bedges.push([t, k]); }
    }
    if (!bedges.length) return;
    const bv = [...bverts];
    const done = new Set();
    const newTris = [];
    let changed = false;
    for (const [t, k] of bedges) {
      if (done.has(t)) continue;
      const a = idx[t + k], b = idx[t + (k + 1) % 3], c = idx[t + (k + 2) % 3];
      const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
      const dx = pos[b * 3] - ax, dy = pos[b * 3 + 1] - ay, dz = pos[b * 3 + 2] - az;
      const len2 = dx * dx + dy * dy + dz * dz;
      if (len2 < 1e-12) continue;
      const len = Math.sqrt(len2);
      const hits = [];
      for (const v of bv) {
        if (v === a || v === b || v === c) continue;
        const px = pos[v * 3] - ax, py = pos[v * 3 + 1] - ay, pz = pos[v * 3 + 2] - az;
        const tt = (px * dx + py * dy + pz * dz) / len2;
        if (tt * len <= EPS || (1 - tt) * len <= EPS) continue;
        const ex = px - tt * dx, ey = py - tt * dy, ez = pz - tt * dz;
        if (ex * ex + ey * ey + ez * ez < EPS * EPS) hits.push([tt, v]);
      }
      if (!hits.length) continue;
      hits.sort((x, y) => x[0] - y[0]);
      const chain = [a, ...hits.map(h => h[1]), b];
      // erstes Teildreieck ersetzt das alte, Rest wird angehängt
      idx[t] = chain[0]; idx[t + 1] = chain[1]; idx[t + 2] = c;
      for (let i = 1; i < chain.length - 1; i++) newTris.push(chain[i], chain[i + 1], c);
      done.add(t);
      changed = true;
    }
    for (const v of newTris) idx.push(v);
    if (!changed) return;
  }
}
