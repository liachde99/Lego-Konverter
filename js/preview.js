// 3D-Vorschau einer Druckplatte mit three.js
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';

export class PlateViewer {
  constructor(el) {
    this.el = el;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener('change', () => this.render());
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-150, -250, 400);
    this.scene.add(sun);
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.geoCache = new Map();
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
  }

  resize() {
    const w = this.el.clientWidth || 300, h = this.el.clientHeight || 300;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  geometry(key, mesh) {
    if (!this.geoCache.has(key)) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
      g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
      g.computeVertexNormals();
      this.geoCache.set(key, g);
    }
    return this.geoCache.get(key);
  }

  show(plate, meshMap, bed) {
    this.group.clear();
    const base = new THREE.Mesh(new THREE.BoxGeometry(bed.w, bed.d, 1),
      new THREE.MeshStandardMaterial({ color: 0x3a4350, roughness: .9 }));
    base.position.set(bed.w / 2, bed.d / 2, -0.5);
    this.group.add(base);
    const mats = new Map();
    for (const it of plate.items) {
      const color = it.row && it.row.color ? '#' + it.row.color.rgb : plate.color;
      if (!mats.has(color)) mats.set(color, new THREE.MeshStandardMaterial({ color, roughness: .45, side: THREE.DoubleSide }));
      const m = new THREE.Mesh(this.geometry(it.meshKey, meshMap.get(it.meshKey)), mats.get(color));
      m.position.set(it.x, it.y, 0);
      if (it.rot90) m.rotation.z = Math.PI / 2;
      this.group.add(m);
    }
    const c = new THREE.Vector3(bed.w / 2, bed.d / 2, 0);
    this.controls.target.copy(c);
    this.camera.position.set(c.x, c.y - bed.d * 1.25, bed.d * 1.1);
    this.controls.update();
    this.render();
  }

  render() { this.renderer.render(this.scene, this.camera); }
}
