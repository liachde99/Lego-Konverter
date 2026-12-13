// Zugriff auf die Rebrickable-API (v3). Der Key bleibt im Browser.
const API = 'https://rebrickable.com/api/v3/lego/';

export class Rebrickable {
  constructor(key, fetchFn = globalThis.fetch.bind(globalThis)) {
    this.key = key;
    this.fetch = fetchFn;
    this._last = 0;
  }

  async get(path, params = {}) {
    let url = path.startsWith('http') ? path : API + path + '?' + new URLSearchParams(params);
    // Rebrickable erlaubt ca. 1 Anfrage pro Sekunde
    for (let attempt = 0; attempt < 4; attempt++) {
      const wait = this._last + 1050 - Date.now();
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      this._last = Date.now();
      const r = await this.fetch(url, { headers: { Authorization: 'key ' + this.key, Accept: 'application/json' } });
      if (r.status === 429) { await new Promise(res => setTimeout(res, 3000 * (attempt + 1))); continue; }
      if (r.status === 401 || r.status === 403) throw new Error('Rebrickable-Key ungültig. Bitte Key prüfen.');
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('Rebrickable-Fehler ' + r.status);
      return r.json();
    }
    throw new Error('Rebrickable: zu viele Anfragen. Bitte kurz warten.');
  }

  async getAll(path, params = {}) {
    const out = [];
    let page = await this.get(path, { page_size: 1000, ...params });
    while (page) {
      out.push(...(page.results || []));
      page = page.next ? await this.get(page.next) : null;
    }
    return out;
  }

  // Sucht Sets nach Nummer oder Name. Gibt Liste {set_num, name, year, num_parts, set_img_url}.
  async findSets(query) {
    const q = query.trim();
    if (/^\d{3,7}(-\d+)?$/.test(q)) {
      const num = q.includes('-') ? q : q + '-1';
      const s = await this.get('sets/' + encodeURIComponent(num) + '/');
      if (s) return [s];
    }
    const res = await this.get('sets/', { search: q, page_size: 20, ordering: '-year' });
    return res ? res.results : [];
  }

  async getCategories() {
    if (!this._cats) {
      const list = await this.getAll('part_categories/');
      this._cats = new Map(list.map(c => [c.id, c.name]));
    }
    return this._cats;
  }

  async getSetParts(setNum) {
    return this.getAll('sets/' + encodeURIComponent(setNum) + '/parts/', { inc_part_details: 1, inc_color_details: 1 });
  }

  async getSetMinifigs(setNum) {
    try { return await this.getAll('sets/' + encodeURIComponent(setNum) + '/minifigs/'); } catch (e) { return []; }
  }

  async getPart(partNum) {
    if (!this._parts) this._parts = new Map();
    if (!this._parts.has(partNum)) this._parts.set(partNum, this.get('parts/' + encodeURIComponent(partNum) + '/').catch(() => null));
    return this._parts.get(partNum);
  }

  // Andere Formen (molds), gleichwertige Teile (alternates) und das unbedruckte
  // Grundteil (print_of). Gibt eine Liste von Teil-Objekten mit external_ids.
  async getVariants(partNum, maxDetails = 4) {
    const p = await this.getPart(partNum);
    if (!p) return [];
    const nums = [...new Set([p.print_of, ...(p.molds || []), ...(p.alternates || [])].filter(Boolean))].filter(n => n !== partNum);
    const out = [];
    for (const n of nums.slice(0, maxDetails)) {
      const d = await this.getPart(n);
      out.push(d || { part_num: n, external_ids: {} });
    }
    for (const n of nums.slice(maxDetails)) out.push({ part_num: n, external_ids: {} });
    return out;
  }

  async getSubsets(setNum) {
    try { return await this.getAll('sets/' + encodeURIComponent(setNum) + '/sets/'); } catch (e) { return []; }
  }
}

// Ordnet eine Inventarzeile einer Gruppe zu:
// 'print' (normal), 'tpu' (Gummi), 'sticker', 'minifig', 'nonprint' (Material/Elektronik)
export function classifyPart(row, cats) {
  const p = row.part || {};
  const name = p.name || '';
  const cat = (cats && cats.get(p.part_cat_id)) || '';
  const mat = (p.part_material || '').toLowerCase();
  if (/sticker/i.test(cat) || /^sticker/i.test(name) || /sticker sheet/i.test(name)) return 'sticker';
  if (/minifig/i.test(cat) && !/accessor/i.test(cat)) return 'minifig';
  if (mat === 'rubber' || /\b(tyre|tire)\b/i.test(name) || /rubber/i.test(name)) return 'tpu';
  if (mat && mat !== 'plastic') return 'nonprint';
  if (/(cloth|paper|cardboard|string|electric|electronic|power functions|powered up|non-lego|light)/i.test(cat) &&
      !/brick|plate/i.test(cat)) return 'nonprint';
  if (/\b(string|cloth|sail|flag cloth|cable|hose, soft|motor|battery|light brick|sensor|hub)\b/i.test(name)) return 'nonprint';
  return 'print';
}

// LDraw-IDs eines Teils (Rebrickable external_ids), Fallback: Teilenummer
export function ldrawIds(part) {
  const ids = [];
  const ext = part.external_ids && part.external_ids.LDraw;
  if (Array.isArray(ext)) ids.push(...ext);
  ids.push(part.part_num);
  // Varianten ohne Druck-/Muster-Suffix (z.B. 3001pr0001 -> 3001)
  const base = part.part_num.replace(/(pr|pat|px|ps)\d+.*$/i, '');
  if (base !== part.part_num) ids.push(base);
  if (part.print_of) ids.push(part.print_of);
  return [...new Set(ids.map(String))];
}
