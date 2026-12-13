// Liest STL (binär oder ASCII) und speichert eigene Modelle im Browser (IndexedDB).
import { buildMesh } from './ldraw.js';

export function parseSTL(buffer) {
  const dv = new DataView(buffer);
  const tris = [];
  const n = buffer.byteLength >= 84 ? dv.getUint32(80, true) : -1;
  if (n >= 0 && 84 + n * 50 === buffer.byteLength) {
    for (let i = 0; i < n; i++) {
      const o = 84 + i * 50 + 12;
      for (let k = 0; k < 3; k++) {
        const b = o + k * 12;
        tris.push([dv.getFloat32(b, true), dv.getFloat32(b + 4, true), dv.getFloat32(b + 8, true)]);
      }
    }
  } else {
    const text = new TextDecoder().decode(buffer);
    const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
    let m;
    while ((m = re.exec(text))) tris.push([+m[1], +m[2], +m[3]]);
    tris.length -= tris.length % 3;
  }
  if (!tris.length) throw new Error('Die Datei enthält keine Dreiecke. Ist es eine STL-Datei?');
  const mesh = buildMesh(tris, p => p); // STL ist schon in mm, Z oben
  mesh.custom = true;
  return mesh;
}

const DB = 'lego-konverter', STORE = 'stl';
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => res(req && req.result);
    t.onerror = () => rej(t.error);
  });
}

export const saveCustom = (partNum, buffer) => tx('readwrite', s => s.put(buffer, partNum));
export const deleteCustom = partNum => tx('readwrite', s => s.delete(partNum));
export async function loadCustom(partNum) {
  try {
    const buf = await tx('readonly', s => s.get(partNum));
    return buf ? parseSTL(buf) : null;
  } catch (e) { return null; }
}
