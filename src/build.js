// Turns project data (walls, openings, floors, items) into three.js objects.
import * as THREE from 'three';
import { buildFurniture, itemDef } from './furniture.js';
import { TEXTURES, FLOOR_GROUPS, floorKey, texturedMaterial, metricUV, wallMaterials } from './textures.js';

export const HIGHLIGHT = new THREE.Color('#1f6feb');

function highlight(obj) {
  obj.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m.emissive) continue;
      m.emissive.copy(HIGHLIGHT);
      m.emissiveIntensity = 0.55;
    }
  });
}

/** Plot ground. Old keys (grass, paving) are kept so saved projects still open. */
export const GROUNDS = {
  grass: { name: 'Lawn', tex: 'lawn' },
  meadow: { name: 'Meadow grass', tex: 'meadow' },
  gravel: { name: 'Gravel', tex: 'gravel' },
  paving: { name: 'Patio paving', tex: 'patio' },
  sand: { name: 'Sand', tex: 'sand' },
  soil: { name: 'Soil', tex: 'soil' },
};

/** Every floor finish by key, for pickers. */
export const FLOOR_MATS = Object.fromEntries(Object.values(FLOOR_GROUPS).flat().map((k) => [k, TEXTURES[k].name]));

export function buildFloor(floor, selected) {
  const key = floorKey(floor.mat);
  const geo = new THREE.BoxGeometry(floor.w, 0.04, floor.d);
  // UVs in world metres, so neighbouring floors of the same finish continue the pattern.
  metricUV(geo, TEXTURES[key].size, { x: floor.x, y: 0, z: floor.z });
  const mesh = new THREE.Mesh(geo, texturedMaterial(key));
  mesh.position.set(floor.x, 0.02, floor.z);
  mesh.receiveShadow = true;
  mesh.userData.ref = { kind: 'floor', id: floor.id };
  if (selected) highlight(mesh);
  return mesh;
}

export function buildItem(item, selected) {
  const g = buildFurniture(item.type, item.color);
  g.position.set(item.x, 0, item.z);
  g.rotation.y = item.rot || 0;
  g.userData.ref = { kind: 'item', id: item.id };
  if (selected) highlight(g);
  return g;
}

const FRAME = '#fbfaf7';
const mat = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...extra });

function box(g, m, w, h, d, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  g.add(mesh);
  return mesh;
}

function openingDetail(o, c, t) {
  const g = new THREE.Group();
  g.userData.ref = { kind: 'opening', id: o.id };
  const f = 0.05;
  const depth = t + 0.03;
  const frame = mat(FRAME);
  const y0 = o.sill, y1 = o.sill + o.h, cy = (y0 + y1) / 2;
  box(g, frame, f, o.h, depth, c - o.w / 2 + f / 2, cy, 0);
  box(g, frame, f, o.h, depth, c + o.w / 2 - f / 2, cy, 0);
  box(g, frame, o.w - 2 * f, f, depth, c, y1 - f / 2, 0);
  if (o.type === 'window') {
    box(g, frame, o.w - 2 * f, f, depth + 0.04, c, y0 + f / 2, 0);
    const glass = mat('#a9d6ea', { transparent: true, opacity: 0.32, roughness: 0.05, metalness: 0.1 });
    const pane = box(g, glass, o.w - 2 * f, o.h - 2 * f, 0.02, c, cy, 0);
    pane.castShadow = false;
    const bars = Math.max(0, Math.round(o.w / 0.9) - 1);
    for (let i = 1; i <= bars; i++) {
      box(g, frame, 0.035, o.h - 2 * f, 0.04, c - o.w / 2 + (o.w * i) / (bars + 1), cy, 0);
    }
    if (o.h > 1.6) box(g, frame, o.w - 2 * f, 0.035, 0.04, c, y0 + o.h * 0.62, 0);
  } else if (o.style !== 'open') {
    const leaf = mat('#8d6844');
    const n = o.style === 'double' ? 2 : 1;
    const lw = (o.w - 2 * f) / n;
    for (let i = 0; i < n; i++) {
      const lx = c - o.w / 2 + f + lw * (i + 0.5);
      box(g, leaf, lw - 0.012, o.h - f - 0.01, 0.045, lx, y0 + (o.h - f) / 2, 0);
      const side = n === 2 ? (i ? -1 : 1) : 1;
      box(g, mat('#2b2d33', { metalness: 0.5 }), 0.03, 0.14, 0.11, lx + side * (lw / 2 - 0.09), y0 + 1.0, 0);
    }
  }
  return g;
}

/** Openings that actually fit on the wall, clamped and sorted along it. */
export function fitOpenings(wall, openings) {
  const L = Math.hypot(wall.b.x - wall.a.x, wall.b.z - wall.a.z);
  const out = [];
  let cursor = 0;
  for (const o of [...openings].sort((p, q) => p.pos - q.pos)) {
    if (o.w > L - 0.1) continue;
    const c = Math.min(Math.max(o.pos, o.w / 2 + 0.05), L - o.w / 2 - 0.05);
    if (c - o.w / 2 < cursor - 1e-6) continue;
    out.push({ o, c });
    cursor = c + o.w / 2;
  }
  return out;
}

export function buildWall(wall, openings, { maxH = Infinity, selected = false, selectedOpening = null, sides = null, ends = null } = {}) {
  const dx = wall.b.x - wall.a.x, dz = wall.b.z - wall.a.z;
  const L = Math.hypot(dx, dz);
  const g = new THREE.Group();
  g.position.set(wall.a.x, 0, wall.a.z);
  g.rotation.y = -Math.atan2(dz, dx);
  const ref = { kind: 'wall', id: wall.id };
  const H = Math.min(wall.h, maxH);
  const t = wall.t;
  if (wall.type && wall.type !== 'solid') {
    buildScreen(g, wall, L, H, ref, selected);
    return g;
  }
  const mats = wallMaterials(wall, sides);
  if (selected) for (const m of mats) { m.emissive.copy(HIGHLIGHT); m.emissiveIntensity = 0.45; }
  // Brick, stone etc. are mapped in wall-local metres so courses run on across pieces.
  const texSize = mats.find((m) => m.userData.texSize)?.userData.texSize || 1;

  const piece = (x0, x1, y0, y1) => {
    if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4) return;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const mesh = box(g, mats, x1 - x0, y1 - y0, t, cx, cy, 0);
    metricUV(mesh.geometry, texSize, { x: cx, y: cy, z: 0 });
    mesh.userData.ref = ref;
  };

  // Wall ends run half a thickness past each endpoint so corners close up. A wall
  // butting into the middle of another (a T) stops at that wall's centre instead,
  // so its end never shows through the other wall's face.
  const extA = ends?.a ?? t / 2, extB = ends?.b ?? t / 2;
  let cursor = -extA;
  for (const { o, c } of fitOpenings(wall, openings)) {
    const x0 = c - o.w / 2, x1 = c + o.w / 2;
    const top = Math.min(o.sill + o.h, wall.h);
    piece(cursor, x0, 0, H);
    piece(x0, x1, 0, Math.min(o.sill, H));
    piece(x0, x1, Math.min(top, H), H);
    if (top <= H + 1e-6) {
      const detail = openingDetail({ ...o, h: top - o.sill }, c, t);
      if (selectedOpening === o.id) highlight(detail);
      g.add(detail);
    }
    cursor = x1;
  }
  piece(cursor, L + extB, 0, H);
  return g;
}

// Textures are shared and cached in textures.js, so only geometry and materials go.
export function disposeTree(obj) {
  obj.traverse((o) => {
    if (!o.isMesh && !o.isLine) return;
    o.geometry.dispose();
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
  });
}

export { itemDef };

// ---- facade screens ----

export const SCREEN_TYPES = {
  solid: 'Solid wall',
  'slats-v': 'Vertical slats',
  'slats-h': 'Horizontal louvres',
  lattice: 'Lattice (cobogó)',
};

/** Default member size and spacing per screen type, in metres. */
export const SCREEN_DEFAULTS = {
  'slats-v': { member: 0.05, gap: 0.07 },
  'slats-h': { member: 0.05, gap: 0.09 },
  lattice: { member: 0.035, gap: 0.11 },
};

/** Material for a screen: a texture finish if chosen, else the wall colour. */
function screenMaterial(wall) {
  const f = wall.finishOut;
  if (f && f !== 'paint' && TEXTURES[f]) return texturedMaterial(f, { tint: wall.color });
  return new THREE.MeshStandardMaterial({ color: wall.color, roughness: 0.75 });
}

/**
 * A see-through screen made of real members, so it casts striped or chequered
 * shadows: vertical slats, horizontal louvres, or a lattice of both. Members are
 * instanced, so a long screen is still one or two draw calls.
 */
function buildScreen(g, wall, L, H, ref, selected) {
  const def = SCREEN_DEFAULTS[wall.type] || SCREEN_DEFAULTS['slats-v'];
  const member = wall.member || def.member, gap = wall.gap || def.gap;
  const pitch = member + gap;
  const depth = wall.t;
  const m = screenMaterial(wall);
  if (selected) { m.emissive.copy(HIGHLIGHT); m.emissiveIntensity = 0.45; }
  const tmp = new THREE.Object3D();

  const instanced = (w, h, d, places) => {
    if (!places.length) return;
    const geo = new THREE.BoxGeometry(w, h, d);
    metricUV(geo, m.userData.texSize || 1);
    const mesh = new THREE.InstancedMesh(geo, m, places.length);
    places.forEach(([x, y], i) => {
      tmp.position.set(x, y, 0);
      tmp.updateMatrix();
      mesh.setMatrixAt(i, tmp.matrix);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.ref = ref;
    g.add(mesh);
  };

  // A slim frame top and bottom holds the members, as on real screens.
  const rail = Math.max(member, 0.05);
  instanced(L, rail, depth, [[L / 2, rail / 2], [L / 2, H - rail / 2]]);
  const innerH = H - 2 * rail;
  if (wall.type === 'slats-v' || wall.type === 'lattice') {
    const n = Math.max(1, Math.floor((L - member) / pitch));
    const start = (L - (n * pitch - gap)) / 2 + member / 2;
    const places = [];
    for (let i = 0; i < n; i++) places.push([start + i * pitch, rail + innerH / 2]);
    instanced(member, innerH, depth, places);
  }
  if (wall.type === 'slats-h' || wall.type === 'lattice') {
    const n = Math.max(1, Math.floor((innerH - member) / pitch));
    const start = rail + (innerH - (n * pitch - gap)) / 2 + member / 2;
    const places = [];
    for (let i = 0; i < n; i++) places.push([L / 2, start + i * pitch]);
    // Louvres are deeper than they are thick and tilt a little, like real ones.
    instanced(L, member, wall.type === 'slats-h' ? depth : depth * 0.98, places);
  }
}

// ---- slabs ----

/** Finishes for the underside of a slab (soffit) and its edge (fascia). */
export const SOFFIT_FINISHES = {
  paint: 'Painted plaster',
  'oak-planks': 'Timber boards',
  'concrete-wall': 'Board-formed concrete',
  'concrete-polished': 'Smooth concrete',
};
export const FASCIA_FINISHES = {
  paint: 'Painted',
  'stucco-white': 'White stucco',
  'concrete-wall': 'Board-formed concrete',
  'concrete-polished': 'Smooth concrete',
};
export const SLAB_TOPS = {
  'concrete-polished': 'Concrete',
  gravel: 'Gravel roof',
  ...Object.fromEntries(Object.values(FLOOR_GROUPS).flat().filter((k) => k !== 'gravel').map((k) => [k, TEXTURES[k].name])),
};

const finishMat = (key, color) => (key && key !== 'paint' && TEXTURES[key]
  ? texturedMaterial(key, { tint: color })
  : new THREE.MeshStandardMaterial({ color: color || '#f4f2ee', roughness: 0.85 }));

/**
 * A floor plate or roof. `top` is the height of its upper surface; it hangs down by
 * its thickness, so a deeper fascia simply drops lower. Top surface, edges and the
 * soffit underneath each take their own finish.
 */
export function buildSlab(slab, top, selected) {
  const g = new THREE.Group();
  g.position.set(slab.x, top - slab.t / 2, slab.z);
  const ref = { kind: 'slab', id: slab.id };
  const topKey = floorKey(slab.top || 'concrete-polished');
  const topMat = texturedMaterial(topKey);
  const fascia = finishMat(slab.fascia || 'paint', slab.color || '#f4f2ee');
  const soffit = finishMat(slab.soffit || 'paint', slab.color || '#f4f2ee');
  const mats = [fascia, fascia, topMat, fascia, fascia, fascia];
  if (selected) for (const m of new Set([...mats, soffit])) { m.emissive.copy(HIGHLIGHT); m.emissiveIntensity = 0.45; }

  const geo = new THREE.BoxGeometry(slab.w, slab.t, slab.d);
  metricUV(geo, TEXTURES[topKey].size, { x: slab.x, y: top - slab.t / 2, z: slab.z });
  // Fascia faces use their own texture scale where they have one.
  if (fascia.userData.texSize) {
    const fgeo = geo.clone();
    metricUV(fgeo, fascia.userData.texSize, { x: slab.x, y: top - slab.t / 2, z: slab.z });
    const uv = geo.attributes.uv, fuv = fgeo.attributes.uv;
    for (const grp of geo.groups) {
      if (grp.materialIndex === 2) continue;
      for (let i = grp.start; i < grp.start + grp.count; i++) {
        const v = geo.index.getX(i);
        uv.setXY(v, fuv.getX(v), fuv.getY(v));
      }
    }
    fgeo.dispose();
  }
  const body = new THREE.Mesh(geo, mats);
  body.castShadow = body.receiveShadow = true;
  body.userData.ref = ref;
  g.add(body);

  // Soffit: its own surface just below, so timber boards run at their own scale.
  const sgeo = new THREE.PlaneGeometry(slab.w, slab.d);
  metricUV(sgeo, soffit.userData.texSize || 1, { x: slab.x, y: slab.z, z: 0 });
  const under = new THREE.Mesh(sgeo, soffit);
  under.rotation.x = Math.PI / 2;
  under.position.y = -slab.t / 2 - 0.002;
  under.receiveShadow = true;
  under.userData.ref = ref;
  g.add(under);
  return g;
}

// ---- columns ----

export function buildColumn(col, height, selected) {
  const size = col.size || 0.2;
  const m = new THREE.MeshStandardMaterial({ color: col.color || '#5a4a3a', roughness: 0.45, metalness: col.metal === false ? 0 : 0.6 });
  if (selected) { m.emissive.copy(HIGHLIGHT); m.emissiveIntensity = 0.5; }
  const geo = col.shape === 'square'
    ? new THREE.BoxGeometry(size, height, size)
    : new THREE.CylinderGeometry(size / 2, size / 2, height, 24);
  const mesh = new THREE.Mesh(geo, m);
  mesh.position.set(col.x, height / 2, col.z);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.userData.ref = { kind: 'column', id: col.id };
  return mesh;
}
