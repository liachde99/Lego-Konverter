// Schreibt ein Bambu-Studio-Projekt (.3mf) mit mehreren Druckplatten.
// Aufbau orientiert sich an den Dateien, die Bambu Studio selbst speichert.
import { zipSync, strToU8 } from './zip.js';

export const PRINTERS = {
  p1s: { label: 'Bambu Lab P1S', w: 256, d: 256, h: 250, printer: 'Bambu Lab P1S 0.4 nozzle', model: 'Bambu Lab P1S', print: '0.20mm Standard @BBL X1C', pla: 'Bambu PLA Basic @BBL P1S 0.4 nozzle', tpu: 'Bambu TPU 95A HF @BBL P1S' },
  x1c: { label: 'Bambu Lab X1 Carbon', w: 256, d: 256, h: 250, printer: 'Bambu Lab X1 Carbon 0.4 nozzle', model: 'Bambu Lab X1 Carbon', print: '0.20mm Standard @BBL X1C', pla: 'Bambu PLA Basic @BBL X1C', tpu: 'Bambu TPU 95A HF @BBL X1C' },
  p1p: { label: 'Bambu Lab P1P', w: 256, d: 256, h: 250, printer: 'Bambu Lab P1P 0.4 nozzle', model: 'Bambu Lab P1P', print: '0.20mm Standard @BBL P1P', pla: 'Bambu PLA Basic @BBL P1P', tpu: 'Bambu TPU 95A HF @BBL P1P' },
  p2s: { label: 'Bambu Lab P2S', w: 256, d: 256, h: 256, printer: 'Bambu Lab P2S 0.4 nozzle', model: 'Bambu Lab P2S', print: '0.20mm Standard @BBL P2S', pla: 'Bambu PLA Basic @BBL P2S', tpu: 'Bambu TPU 95A HF @BBL P2S' },
  a1: { label: 'Bambu Lab A1', w: 256, d: 256, h: 256, printer: 'Bambu Lab A1 0.4 nozzle', model: 'Bambu Lab A1', print: '0.20mm Standard @BBL A1', pla: 'Bambu PLA Basic @BBL A1', tpu: 'Bambu TPU 95A HF @BBL A1' },
  a1mini: { label: 'Bambu Lab A1 mini', w: 180, d: 180, h: 180, printer: 'Bambu Lab A1 mini 0.4 nozzle', model: 'Bambu Lab A1 mini', print: '0.20mm Standard @BBL A1M', pla: 'Bambu PLA Basic @BBL A1M', tpu: 'Bambu TPU 95A HF @BBL A1M' },
};

export const MAX_PLATES = 36; // Grenze von Bambu Studio
const PLATE_GAP = 1 / 5;      // LOGICAL_PART_PLATE_GAP in Bambu Studio
const APP_VERSION = '02.00.00.00';

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = v => { const r = Math.round(v * 1e5) / 1e5; return Object.is(r, -0) ? '0' : String(r); };

function colsFor(count) {
  const v = Math.sqrt(count), r = Math.round(v);
  return v > r ? r + 1 : r;
}

function uuid(prefix, n) {
  const h = (n >>> 0).toString(16).padStart(8, '0');
  return `${h}-${prefix}-4c03-9d28-80fed5dfa1dc`;
}

function meshModelXml(id, mesh) {
  const P = mesh.positions, I = mesh.indices;
  const parts = [];
  parts.push('<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p">\n <metadata name="BambuStudio:3mfVersion">1</metadata>\n <resources>\n');
  parts.push(`  <object id="${id}" p:UUID="${uuid('6d65', id)}" type="model">\n   <mesh>\n    <vertices>\n`);
  for (let i = 0; i < P.length; i += 3) parts.push(`     <vertex x="${num(P[i])}" y="${num(P[i + 1])}" z="${num(P[i + 2])}"/>\n`);
  parts.push('    </vertices>\n    <triangles>\n');
  for (let i = 0; i < I.length; i += 3) parts.push(`     <triangle v1="${I[i]}" v2="${I[i + 1]}" v3="${I[i + 2]}"/>\n`);
  parts.push('    </triangles>\n   </mesh>\n  </object>\n </resources>\n</model>\n');
  return parts.join('');
}

/**
 * plates: [{ name, items: [{ meshKey, x, y, rot90, name }] }]  (x,y = Mitte auf der Platte in mm)
 * meshes: Map meshKey -> { positions, indices }
 * opts: { printer (PRINTERS-Eintrag), fit (mm), title, color }
 */
export function build3mf(plates, meshes, opts) {
  const pr = opts.printer;
  const W = pr.w, D = pr.d;
  const cols = colsFor(plates.length);
  const files = {};
  const usedMeshes = new Map(); // meshKey -> sub object id
  let nextId = 1;
  for (const pl of plates) for (const it of pl.items) {
    if (!usedMeshes.has(it.meshKey)) usedMeshes.set(it.meshKey, nextId++);
  }
  const rels = [];
  const meshPath = new Map();
  for (const [key, id] of usedMeshes) {
    const path = `3D/Objects/object_${id}.model`;
    meshPath.set(key, path);
    files[path] = strToU8(meshModelXml(id, meshes.get(key)));
    rels.push(` <Relationship Target="/${path}" Id="rel-${id}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>`);
  }

  const objects = [];
  const items = [];
  const cfgObjects = [];
  const cfgPlates = [];
  const assemble = [];
  plates.forEach((pl, pi) => {
    const ox = (pi % cols) * W * (1 + PLATE_GAP);
    const oy = -Math.floor(pi / cols) * D * (1 + PLATE_GAP);
    const inst = [];
    for (const it of pl.items) {
      const oid = nextId++;
      const sub = usedMeshes.get(it.meshKey);
      const tx = ox + it.x, ty = oy + it.y;
      const m = it.rot90 ? '0 1 0 -1 0 0 0 0 1' : '1 0 0 0 1 0 0 0 1';
      const tr = `${m} ${num(tx)} ${num(ty)} 0`;
      objects.push(`  <object id="${oid}" p:UUID="${uuid('6f62', oid)}" type="model">\n   <components>\n    <component p:path="/${meshPath.get(it.meshKey)}" objectid="${sub}" p:UUID="${uuid('636f', oid)}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>\n   </components>\n  </object>`);
      items.push(`  <item objectid="${oid}" p:UUID="${uuid('6974', oid)}" transform="${tr}" printable="1"/>`);
      const extra = [];
      // Passung: + = fester (Außenkonturen größer, Löcher kleiner), - = lockerer
      const fit = it.fit !== undefined ? it.fit : (opts.fit || 0);
      if (fit) {
        extra.push(`    <metadata key="xy_contour_compensation" value="${num(fit)}"/>`);
        extra.push(`    <metadata key="xy_hole_compensation" value="${num(-fit)}"/>`);
      }
      cfgObjects.push(`  <object id="${oid}">\n    <metadata key="name" value="${esc(it.name)}"/>\n    <metadata key="extruder" value="1"/>\n${extra.join('\n')}${extra.length ? '\n' : ''}    <part id="${sub}" subtype="normal_part">\n      <metadata key="name" value="${esc(it.name)}"/>\n      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n      <mesh_stat edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>\n    </part>\n  </object>`);
      inst.push(`    <model_instance>\n      <metadata key="object_id" value="${oid}"/>\n      <metadata key="instance_id" value="0"/>\n      <metadata key="identify_id" value="${oid}"/>\n    </model_instance>`);
      assemble.push(`   <assemble_item object_id="${oid}" instance_id="0" transform="${tr}" offset="0 0 0" />`);
    }
    cfgPlates.push(`  <plate>\n    <metadata key="plater_id" value="${pi + 1}"/>\n    <metadata key="plater_name" value="${esc(pl.name)}"/>\n    <metadata key="locked" value="false"/>\n${inst.join('\n')}\n  </plate>`);
  });

  const today = new Date().toISOString().slice(0, 10);
  files['3D/3dmodel.model'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p">
 <metadata name="Application">BambuStudio-${APP_VERSION}</metadata>
 <metadata name="BambuStudio:3mfVersion">1</metadata>
 <metadata name="CreationDate">${today}</metadata>
 <metadata name="ModificationDate">${today}</metadata>
 <metadata name="Title">${esc(opts.title || 'Lego-Set')}</metadata>
 <resources>
${objects.join('\n')}
 </resources>
 <build p:UUID="${uuid('6275', 1)}">
${items.join('\n')}
 </build>
</model>
`);
  files['3D/_rels/3dmodel.model.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n${rels.join('\n')}\n</Relationships>\n`);
  files['Metadata/model_settings.config'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>\n<config>\n${cfgObjects.join('\n')}\n${cfgPlates.join('\n')}\n  <assemble>\n${assemble.join('\n')}\n  </assemble>\n</config>\n`);
  files['Metadata/project_settings.config'] = strToU8(JSON.stringify(projectSettings(pr, opts.color), null, 4));
  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="png" ContentType="image/png"/>
 <Default Extension="gcode" ContentType="text/x.gcode"/>
</Types>
`);
  files['_rels/.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
`);
  return zipSync(files, { level: 6 });
}

// Minimale Projekteinstellungen: verweist nur auf die System-Profile.
// Bambu Studio übernimmt alle übrigen Werte aus dem System-Profil.
// Ohne diese Datei würde Bambu Studio die Platten nicht laden.
function projectSettings(pr, color) {
  const printer = pr.printer || PRINTERS.p1s.printer;
  return {
    from: 'project',
    name: 'project_settings',
    version: APP_VERSION,
    printer_technology: 'FFF',
    printer_settings_id: printer,
    printer_model: pr.model || PRINTERS.p1s.model,
    print_settings_id: pr.print || PRINTERS.p1s.print,
    filament_settings_id: [pr.pla || PRINTERS.p1s.pla],
    filament_colour: [color || '#F2F2F2'],
    inherits_group: ['', '', ''],
    different_settings_to_system: ['', '', ''],
    nozzle_diameter: ['0.4'],
    printable_area: ['0x0', `${pr.w}x0`, `${pr.w}x${pr.d}`, `0x${pr.d}`],
    printable_height: String(pr.h || 250),
  };
}
