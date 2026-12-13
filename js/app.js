// Oberfläche: verbindet Rebrickable, LDraw, Platten-Planung und Download.
import { Rebrickable } from './rebrickable.js';
import { LDrawLibrary, DEFAULT_LIBRARY } from './ldraw.js';
import { parseSTL, saveCustom, loadCustom, deleteCustom } from './stl.js';
import { PRINTERS } from './threemf.js';
import { sortInventory, loadMeshes, planPlates, buildFiles, buildTestBrick } from './convert.js';

const $ = id => document.getElementById(id);
const LS_KEY = 'lego-konverter.key';
const LS_PRINTER = 'lego-konverter.printer';
const LS_FIT = 'lego-konverter.fit';

// Bibliotheken der Reihe nach: offizielle Kopie, neuere offizielle Teile und
// inoffizielle Teile (beide werden per GitHub Action auf diese Seite kopiert).
const here = p => new URL(p, location.href).href;
const lib = new LDrawLibrary([DEFAULT_LIBRARY, here('ldraw/official/'), here('ldraw/unofficial/')]);
const state = { set: null, groups: null, meshes: null, missing: null, plan: null, minifigs: [] };
let viewer = null;

function status(el, text, kind = '') { el.textContent = text; el.className = 'status ' + kind; }
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const printer = () => PRINTERS[$('printer').value] || PRINTERS.p1s;
const fit = () => Number($('fit').value) || 0;
function api() {
  const key = localStorage.getItem(LS_KEY);
  if (!key) throw new Error('Bitte zuerst in Schritt 1 deinen Rebrickable-Key speichern.');
  return new Rebrickable(key);
}

// Schritt 1: Key
function initKey() {
  const saved = localStorage.getItem(LS_KEY);
  if (saved) { $('key').value = saved; status($('key-status'), 'Key ist gespeichert.', 'ok'); $('step-key').classList.add('done'); }
  $('key-form').addEventListener('submit', async e => {
    e.preventDefault();
    const key = $('key').value.trim();
    if (!key) { status($('key-status'), 'Bitte einen Key eintragen.', 'err'); return; }
    status($('key-status'), 'Prüfe Key …');
    try {
      await new Rebrickable(key).get('colors/', { page_size: 1 });
      localStorage.setItem(LS_KEY, key);
      status($('key-status'), 'Key funktioniert und ist gespeichert.', 'ok');
      $('step-key').classList.add('done');
      $('set').focus();
    } catch (err) {
      status($('key-status'), err.message.includes('ungültig') ? err.message : 'Rebrickable nicht erreichbar: ' + err.message, 'err');
    }
  });
}

// Schritt 2: Set suchen
function initSet() {
  $('set-form').addEventListener('submit', async e => {
    e.preventDefault();
    const q = $('set').value.trim();
    if (!q) return;
    $('set-results').innerHTML = '';
    status($('set-status'), 'Suche …');
    try {
      const sets = await api().findSets(q);
      if (!sets.length) { status($('set-status'), 'Kein Set gefunden. Versuch die Nummer, z. B. 42115.', 'err'); return; }
      if (sets.length === 1) { status($('set-status'), ''); return chooseSet(sets[0]); }
      status($('set-status'), `${sets.length} Treffer. Welches Set meinst du?`);
      for (const s of sets) {
        const li = document.createElement('li');
        li.innerHTML = `<button type="button"><img alt="" loading="lazy" onerror="this.style.visibility='hidden'" src="${esc(s.set_img_url || '')}"><span>${esc(s.name)}<small>${esc(s.set_num)}, ${esc(s.year)}, ${esc(s.num_parts)} Teile</small></span></button>`;
        li.querySelector('button').addEventListener('click', () => chooseSet(s));
        $('set-results').appendChild(li);
      }
    } catch (err) { status($('set-status'), err.message, 'err'); }
  });
}

async function chooseSet(s) {
  state.set = s;
  $('set-results').innerHTML = '';
  $('step-set').classList.add('done');
  status($('set-status'), `Gewählt: ${s.name} (${s.set_num})`, 'ok');
  $('step-parts').hidden = false;
  $('step-export').hidden = true;
  $('set-card').innerHTML = `<img alt="" onerror="this.style.visibility='hidden'" src="${esc(s.set_img_url || '')}"><div><strong>${esc(s.name)}</strong>${esc(s.set_num)}, ${esc(s.year)}, ${esc(s.num_parts)} Teile laut Rebrickable</div>`;
  $('summary').innerHTML = ''; $('lists').innerHTML = '';
  $('step-parts').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  progress(0, 1, 'Lade Teileliste von Rebrickable …');
  try {
    const rb = api();
    const cats = await rb.getCategories();
    let rows = await rb.getSetParts(s.set_num);
    // Sets, die nur aus Untersets bestehen (z. B. Packs)
    const subsets = await rb.getSubsets(s.set_num);
    for (const sub of subsets) {
      const subRows = await rb.getSetParts(sub.set_num);
      for (const r of subRows) rows.push({ ...r, quantity: r.quantity * (sub.quantity || 1) });
    }
    state.minifigs = await rb.getSetMinifigs(s.set_num);
    state.groups = sortInventory(rows, cats);
    const toLoad = [...state.groups.print, ...state.groups.tpu];
    const res = await loadMeshes(toLoad, lib,
      (d, n, part, phase) => progress(d, n, phase ? `Suche Varianten für fehlende Teile: ${d} von ${n} (${part.part_num})` : `3D-Modelle: ${d} von ${n} (${part.part_num})`),
      { getCustom: loadCustom, getVariants: pn => rb.getVariants(pn) });
    state.meshes = res.meshes; state.missing = res.missing;
    $('load-progress').hidden = true;
    $('step-parts').classList.add('done');
    renderParts();
    replan();
    $('step-export').hidden = false;
  } catch (err) {
    $('load-progress').hidden = true;
    $('summary').innerHTML = `<p class="status err">${esc(err.message)}</p>`;
  }
}

function progress(done, total, text) {
  const el = $('load-progress');
  el.hidden = false;
  el.querySelector('.bar').style.width = (100 * done / Math.max(total, 1)) + '%';
  el.querySelector('span').textContent = text;
}

const sumQ = rows => rows.reduce((a, r) => a + r.quantity, 0);

function partTile(r, extra = '') {
  const p = r.part, c = r.color || {};
  const mesh = state.meshes && state.meshes.get(p.part_num);
  let src = '';
  if (mesh && mesh.source && mesh.source !== 'LDraw') src = `<br><small class="src">${esc(mesh.source)}${mesh.custom ? ` <button type="button" class="link" data-remove="${esc(p.part_num)}">entfernen</button>` : ''}</small>`;
  return `<div class="part"><img alt="" loading="lazy" onerror="this.style.visibility='hidden'" src="${esc(p.part_img_url || '')}"><div><span class="q">${r.quantity}×</span> ${esc(p.name)}<br><span class="swatch" style="background:#${esc(c.rgb || 'ccc')}"></span>${esc(c.name || '')}<br><small>${esc(p.part_num)}</small>${src}${extra}</div></div>`;
}

function missingTile(r) {
  const pn = r.part.part_num;
  const q = encodeURIComponent('lego ' + pn);
  return partTile(r, `<div class="fix"><label class="upload">STL hochladen<input type="file" accept=".stl" data-upload="${esc(pn)}"></label> <a href="https://www.printables.com/search/models?q=${q}" target="_blank" rel="noopener">Auf Printables suchen</a></div>`);
}

async function onUpload(input) {
  const pn = input.dataset.upload;
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    const mesh = parseSTL(buf);
    mesh.source = 'Eigene STL';
    await saveCustom(pn, buf);
    state.meshes.set(pn, mesh);
    state.missing.delete(pn);
    renderParts(); replan();
  } catch (err) {
    alertBox(`STL für ${pn} nicht lesbar: ${err.message}`);
  }
}

async function onRemove(pn) {
  await deleteCustom(pn);
  state.meshes.delete(pn);
  state.missing.add(pn);
  const row = [...state.groups.print, ...state.groups.tpu].find(r => r.part.part_num === pn);
  if (row) {
    const res = await loadMeshes([row], lib, () => {});
    if (res.meshes.has(pn)) { state.meshes.set(pn, res.meshes.get(pn)); state.missing.delete(pn); }
  }
  renderParts(); replan();
}

function alertBox(text) {
  const p = document.createElement('p');
  p.className = 'status err'; p.textContent = text;
  $('lists').prepend(p);
}

function renderParts() {
  const g = state.groups;
  const printable = g.print.filter(r => state.meshes.has(r.part.part_num));
  const tpu = g.tpu.filter(r => state.meshes.has(r.part.part_num));
  const noModel = [...g.print, ...g.tpu].filter(r => state.missing.has(r.part.part_num));
  const minifigCount = state.minifigs.reduce((a, m) => a + (m.quantity || 1), 0);
  $('summary').innerHTML = `
    <div><b>${sumQ(printable)}</b>druckbar</div>
    <div><b>${sumQ(tpu)}</b>Gummi (TPU)</div>
    <div><b>${sumQ(noModel) + sumQ(g.nonprint)}</b>nicht druckbar</div>
    <div><b>${minifigCount}</b>Minifiguren, weggelassen</div>
    <div><b>${sumQ(g.sticker)}</b>Sticker, weggelassen</div>`;
  // druckbare Teile nach Farbe
  const byColor = new Map();
  for (const r of printable) {
    const k = r.color.id;
    if (!byColor.has(k)) byColor.set(k, { color: r.color, rows: [] });
    byColor.get(k).rows.push(r);
  }
  let html = '';
  const section = (title, rows, open = false, extra = '') => rows.length ? `<details class="group"${open ? ' open' : ''}><summary>${title} (${sumQ(rows)})</summary>${extra}<div class="parts">${rows.map(partTile).join('')}</div></details>` : '';
  for (const { color, rows } of [...byColor.values()].sort((a, b) => sumQ(b.rows) - sumQ(a.rows))) {
    html += section(`<span class="swatch" style="background:#${esc(color.rgb)}"></span>${esc(color.name)}`, rows);
  }
  html += section('Gummiteile, eigene Platte für TPU', tpu);
  if (noModel.length) html += `<details class="group" open><summary>Nicht druckbar: kein 3D-Modell gefunden (${sumQ(noModel)})</summary><p class="hint">Weder LDraw noch eine Variante des Teils hat ein Modell. Lade eine STL hoch, dann kommt das Teil mit in die 3MF. Die Datei bleibt in diesem Browser gespeichert und wird beim nächsten Set wieder benutzt.</p><div class="parts">${noModel.map(missingTile).join('')}</div></details>`;
  html += section('Nicht druckbar: anderes Material oder Elektronik', g.nonprint, true);
  html += section('Sticker, weggelassen', g.sticker);
  if (state.minifigs.length) {
    html += `<details class="group"><summary>Minifiguren, weggelassen (${minifigCount})</summary><div class="parts">${state.minifigs.map(m => `<div class="part"><img alt="" loading="lazy" onerror="this.style.visibility='hidden'" src="${esc(m.set_img_url || '')}"><div><span class="q">${m.quantity}×</span> ${esc(m.set_name)}<br><small>${esc(m.set_num)}</small></div></div>`).join('')}</div></details>`;
  }
  $('lists').innerHTML = html;
  $('lists').querySelectorAll('input[data-upload]').forEach(i => i.addEventListener('change', () => onUpload(i)));
  $('lists').querySelectorAll('button[data-remove]').forEach(b => b.addEventListener('click', () => onRemove(b.dataset.remove)));
}

// Schritt 4: Platten planen, Vorschau, Download
function initExport() {
  const sel = $('printer');
  for (const [id, p] of Object.entries(PRINTERS)) sel.add(new Option(`${p.label} (${p.w}×${p.d} mm)`, id));
  sel.value = localStorage.getItem(LS_PRINTER) || 'p1s';
  sel.addEventListener('change', () => { localStorage.setItem(LS_PRINTER, sel.value); replan(); });
  const savedFit = localStorage.getItem(LS_FIT);
  if (savedFit !== null) $('fit').value = savedFit;
  const showFit = () => { const v = fit(); $('fit-out').textContent = (v > 0 ? '+' : '') + v.toFixed(2) + ' mm'; };
  showFit();
  $('fit').addEventListener('input', () => { localStorage.setItem(LS_FIT, $('fit').value); showFit(); });
  $('download').addEventListener('click', download);
  $('testbrick').addEventListener('click', async () => {
    const b = $('testbrick'); b.disabled = true;
    try { save(await buildTestBrick(lib, printer()), 'passungstest.3mf'); }
    catch (err) { status($('export-status'), err.message, 'err'); }
    b.disabled = false;
  });
}

function replan() {
  if (!state.groups) return;
  const pr = printer();
  state.plan = planPlates(state.groups, state.meshes, pr);
  const n = state.plan.plates.length;
  const files = Math.ceil(n / 36);
  let info = `<p><b>${n} Druckplatten</b> für den ${esc(pr.label)}.${files > 1 ? ` Bambu Studio erlaubt höchstens 36 Platten pro Projekt, du bekommst deshalb ${files} Dateien.` : ''}</p>`;
  if (state.plan.tooBig.length) info += `<p class="status err">${state.plan.tooBig.length} Teile sind zu groß für dieses Druckbett und fehlen in der Datei.</p>`;
  $('plates-info').innerHTML = info;
  const tabs = $('plate-tabs');
  tabs.innerHTML = '';
  state.plan.plates.forEach((pl, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'tab');
    b.innerHTML = `<span class="swatch" style="background:${esc(pl.color)}"></span>${i + 1}: ${esc(pl.tpu ? 'TPU' : pl.colorName)} (${pl.items.length})`;
    b.addEventListener('click', () => showPlate(i));
    tabs.appendChild(b);
  });
  if (n) showPlate(0);
}

async function showPlate(i) {
  [...$('plate-tabs').children].forEach((b, k) => b.setAttribute('aria-selected', String(k === i)));
  try {
    if (!viewer) { const { PlateViewer } = await import('./preview.js'); viewer = new PlateViewer($('viewer')); }
    viewer.show(state.plan.plates[i], state.plan.meshMap, printer());
  } catch (e) {
    $('viewer').textContent = '3D-Vorschau nicht verfügbar (WebGL fehlt). Der Download funktioniert trotzdem.';
  }
}

function fileBase() {
  const s = state.set;
  return (s.set_num + '-' + s.name).replace(/[^\w\-äöüÄÖÜß]+/g, '_').replace(/_+/g, '_').slice(0, 60);
}

function save(bytes, name) {
  const blob = new Blob([bytes], { type: 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

async function download() {
  const btn = $('download');
  btn.disabled = true;
  status($('export-status'), 'Erstelle 3MF …');
  await new Promise(r => setTimeout(r, 30));
  try {
    const files = buildFiles(state.plan, printer(), { fit: fit(), title: `${state.set.name} (${state.set.set_num})` });
    for (const f of files) save(f.bytes, `${fileBase()}${f.name}.3mf`);
    const mb = (files.reduce((a, f) => a + f.bytes.length, 0) / 1e6).toFixed(1);
    status($('export-status'), `Fertig: ${files.length} Datei(en), ${mb} MB. Öffne sie in Bambu Studio.`, 'ok');
    $('step-export').classList.add('done');
  } catch (err) {
    status($('export-status'), 'Fehler beim Erstellen: ' + err.message, 'err');
  }
  btn.disabled = false;
}

initKey();
initSet();
initExport();
