// Node-Test: node test/pipeline.test.mjs  (lädt echte LDraw-Dateien von GitHub)
import { writeFileSync } from 'node:fs';
import { LDrawLibrary } from '../js/ldraw.js';
import { sortInventory, loadMeshes, planPlates, buildFiles, buildTestBrick } from '../js/convert.js';
import { PRINTERS } from '../js/threemf.js';

const red = { id: 4, name: 'Red', rgb: 'C91A09' }, gray = { id: 71, name: 'Light Bluish Gray', rgb: 'A0A5A9' }, black = { id: 0, name: 'Black', rgb: '05131D' };
const row = (part_num, name, color, quantity, extra = {}) => ({ part: { part_num, name, part_cat_id: 11, external_ids: { LDraw: [part_num] }, ...extra }, color, quantity, is_spare: false });
const rows = [
  row('3001', 'Brick 2 x 4', red, 40),
  row('3022', 'Plate 2 x 2', gray, 30),
  row('32523', 'Technic Beam 3', gray, 6),
  row('3483', 'Tyre 7/ 56 x 17 Offset Tread', black, 4),
  row('99999xyz', 'Fantasieteil', red, 2, { external_ids: {} }),
  row('3001', 'Brick 2 x 4', red, 1, {}),
  { ...row('3001', 'Brick 2 x 4', red, 3), is_spare: true },
];
const groups = sortInventory(rows, new Map([[11, 'Bricks']]));
console.log('Gruppen', Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])));
const lib = new LDrawLibrary();
const { meshes, missing } = await loadMeshes([...groups.print, ...groups.tpu], lib);
console.log('Modelle', meshes.size, 'fehlend', [...missing]);
const printer = PRINTERS[process.argv[2] || 'a1mini'];
const plan = planPlates(groups, meshes, printer);
console.log('Platten', plan.plates.map(p => `${p.name}: ${p.items.length}`), 'zu groß', plan.tooBig.length, 'nicht druckbar', plan.notPrintable.map(n => n.row.part.part_num));
const files = buildFiles(plan, printer, { fit: 0.05, title: 'Test' });
for (const f of files) { writeFileSync(`/tmp/test${f.name}.3mf`, f.bytes); console.log('Datei', f.name || '(eine)', f.bytes.length, 'Bytes,', f.plates, 'Platten'); }
writeFileSync('/tmp/passungstest.3mf', await buildTestBrick(lib, printer)); console.log('Test-Stein ok');
