// Photo textures for walls, floors and the yard, and the UV mapping that puts them on
// at real-world scale. Files live in public/textures/<key>/ (see CREDITS.md there).
import * as THREE from 'three';

/**
 * size: metres covered by one copy of the image. tint: the wall/paint colour multiplies
 * the texture (for paintable finishes). maps: which of color/normal/rough exist.
 * avg: rough average colour, shown until the images arrive or if they fail.
 */
const ALL = ['color', 'normal', 'rough'];
export const TEXTURES = {
  // walls
  'brick-red': { name: 'Red brick', size: 1.4, avg: '#8a4a3a', maps: ALL },
  'stucco-white': { name: 'White stucco', size: 2, avg: '#e6e2da', maps: ALL, tint: true },
  'plaster-rough': { name: 'Rough plaster', size: 1, avg: '#d9d4ca', maps: ALL, tint: true },
  'render-ochre': { name: 'Ochre render', size: 2, avg: '#c9a66b', maps: ALL },
  'sandstone-blocks': { name: 'Sandstone blocks', size: 3, avg: '#b9a27e', maps: ALL },
  'sandstone-brick-white': { name: 'Limestone brick', size: 2, avg: '#cfc6b4', maps: ALL },
  'concrete-wall': { name: 'Board-formed concrete', size: 2.71, avg: '#9b9a95', maps: ALL },
  'siding-plank': { name: 'Plank siding', size: 1.57, avg: '#8d8577', maps: ALL, tint: true },
  'tile-wall': { name: 'Wall tile', size: 2, avg: '#dcdcd8', maps: ALL },
  // floors
  'parquet-herringbone': { name: 'Herringbone parquet', size: 3.4, avg: '#9c6b43', maps: ALL },
  'oak-planks': { name: 'Oak planks', size: 1.98, avg: '#b08355', maps: ALL },
  laminate: { name: 'Laminate', size: 1.7, avg: '#a7896b', maps: ALL },
  marble: { name: 'Marble', size: 1.5, avg: '#d8d2c8', maps: ALL },
  terracotta: { name: 'Terracotta tile', size: 2.08, avg: '#a8553a', maps: ALL },
  terrazzo: { name: 'Terrazzo', size: 2, avg: '#b49a86', maps: ALL },
  porcelain: { name: 'Porcelain tile', size: 3, avg: '#c9c2b6', maps: ALL },
  'concrete-polished': { name: 'Polished concrete', size: 2, avg: '#8f8c86', maps: ALL },
  travertine: { name: 'Travertine slab', size: 2, avg: '#d9cdb5', maps: ALL },
  carpet: { name: 'Carpet', size: 1, avg: '#c8bba3', maps: ALL },
  // yard and garden
  lawn: { name: 'Lawn', size: 3.5, avg: '#5b7a32', maps: ALL },
  meadow: { name: 'Meadow grass', size: 2, avg: '#6b7a3c', maps: ALL },
  gravel: { name: 'Gravel', size: 2, avg: '#8a857c', maps: ALL },
  pebbles: { name: 'Pebbles', size: 4, avg: '#7d7569', maps: ALL },
  patio: { name: 'Patio slabs', size: 2.15, avg: '#a59a8b', maps: ALL },
  'stone-pavers': { name: 'Stone pavers', size: 2, avg: '#8b8579', maps: ALL },
  'brick-pavers': { name: 'Brick pavers', size: 1.8, avg: '#8c4b36', maps: ALL },
  deck: { name: 'Timber deck', size: 1.8, avg: '#7a4a2c', maps: ALL },
  soil: { name: 'Garden soil', size: 2, avg: '#4a3626', maps: ALL },
  mulch: { name: 'Bark mulch', size: 2, avg: '#5b4433', maps: ALL },
  sand: { name: 'Sand', size: 6, avg: '#c8b58e', maps: ALL },
  cobbles: { name: 'Cobbles', size: 1.5, avg: '#7c776f', maps: ALL },
  'flower-bed': { name: 'Flower bed', size: 2.5, avg: '#3f5a2e', maps: ['color'], rough: 0.9 },
  'travertine-pavers': { name: 'Travertine pavers', size: 2.4, avg: '#d8c9a8', maps: ['color'], rough: 0.8 },
  'pool-water': { name: 'Pool water', size: 1.2, avg: '#5cc3d0', maps: ['color'], rough: 0.06 },
};

/** Wall finishes; 'paint' is a flat colour with no texture. */
export const WALL_FINISHES = {
  paint: 'Paint',
  'stucco-white': 'White stucco',
  'plaster-rough': 'Rough plaster',
  'render-ochre': 'Ochre render',
  'brick-red': 'Red brick',
  'sandstone-blocks': 'Sandstone blocks',
  'sandstone-brick-white': 'Limestone brick',
  'concrete-wall': 'Board-formed concrete',
  'siding-plank': 'Plank siding',
  'tile-wall': 'Wall tile',
};

/** Floor finishes in picker groups. Old project keys (wood, tile, …) still resolve. */
export const FLOOR_GROUPS = {
  Indoor: ['oak-planks', 'parquet-herringbone', 'laminate', 'porcelain', 'marble', 'travertine', 'terracotta', 'terrazzo', 'concrete-polished', 'carpet'],
  Yard: ['travertine-pavers', 'patio', 'stone-pavers', 'brick-pavers', 'cobbles', 'gravel', 'pebbles', 'deck', 'sand', 'pool-water'],
  Garden: ['lawn', 'meadow', 'flower-bed', 'soil', 'mulch'],
};
const LEGACY = { wood: 'oak-planks', tile: 'porcelain', concrete: 'concrete-polished' };
export const floorKey = (mat) => (TEXTURES[mat] ? mat : LEGACY[mat] || 'oak-planks');

const base = `${import.meta.env.BASE_URL || './'}textures/`;
export const swatchUrl = (key) => `${base}${key}/color.jpg`;

// ---- loading ----

const sets = new Map();
const loader = new THREE.TextureLoader();

/** One shared set of maps per texture; materials are filled in as images arrive. */
function textureSet(key) {
  if (sets.has(key)) return sets.get(key);
  const def = TEXTURES[key];
  const set = { maps: {}, pending: new Set(), ready: false };
  sets.set(key, set);
  let left = def.maps.length;
  for (const m of def.maps) {
    loader.load(`${base}${key}/${m}.jpg`, (t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      if (m === 'color') t.colorSpace = THREE.SRGBColorSpace;
      set.maps[m] = t;
      if (--left === 0) {
        set.ready = true;
        for (const mat of set.pending) fill(mat, set);
        set.pending.clear();
      }
    }, undefined, () => { left = -1; set.pending.clear(); }); // missing file: stay a flat colour
  }
  return set;
}

function fill(mat, set) {
  if (set.maps.color) mat.map = set.maps.color;
  if (set.maps.normal) mat.normalMap = set.maps.normal;
  if (set.maps.rough) mat.roughnessMap = set.maps.rough;
  if (mat.userData.texTint) mat.color.set(mat.userData.texTint);
  else mat.color.set('#ffffff');
  mat.needsUpdate = true;
}

/**
 * A material showing texture `key`. tint: colour multiplied in for paintable finishes.
 * Until the images load it shows the texture's average colour.
 */
export function texturedMaterial(key, { tint = null, roughness } = {}) {
  const def = TEXTURES[key];
  const mat = new THREE.MeshStandardMaterial({
    color: tint && def.tint ? tint : def.avg,
    roughness: roughness ?? def.rough ?? 1,
  });
  mat.userData.texTint = tint && def.tint ? tint : null;
  mat.userData.texSize = def.size;
  const set = textureSet(key);
  if (set.ready) fill(mat, set);
  else set.pending.add(mat);
  return mat;
}

// ---- UVs in metres ----

/**
 * Rewrites a geometry's UVs as planar projections in metres divided by `size`, picking
 * the projection per vertex from its normal. `offset` is the geometry's position in a
 * shared frame (wall-local or world), so neighbouring pieces line up seamlessly.
 */
export function metricUV(geometry, size, offset = { x: 0, y: 0, z: 0 }) {
  const pos = geometry.attributes.position, nor = geometry.attributes.normal, uv = geometry.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + offset.x, y = pos.getY(i) + offset.y, z = pos.getZ(i) + offset.z;
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    let u, v;
    if (ny >= nx && ny >= nz) { u = x; v = -z; }
    else if (nx >= nz) { u = z * Math.sign(nor.getX(i) || 1); v = y; }
    else { u = x * Math.sign(nor.getZ(i) || 1); v = y; }
    uv.setXY(i, u / size, v / size);
  }
  uv.needsUpdate = true;
  return geometry;
}

// ---- wall sides ----

/**
 * Which faces of each wall are outdoors. A side is outside when a ray from the wall's
 * middle in that direction meets no other wall. Returns Map(id -> {pos, neg}) for the
 * wall-local +z and -z faces.
 */
export function wallSides(walls) {
  const out = new Map();
  const hits = (p, d, self) => walls.some((o) => {
    if (o.id === self) return false;
    const sx = o.b.x - o.a.x, sz = o.b.z - o.a.z;
    const den = d.x * sz - d.z * sx;
    if (Math.abs(den) < 1e-9) return false;
    const qx = o.a.x - p.x, qz = o.a.z - p.z;
    const t = (qx * sz - qz * sx) / den, u = (qx * d.z - qz * d.x) / den;
    return t > 0.05 && u >= -0.01 && u <= 1.01;
  });
  for (const w of walls) {
    const L = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z) || 1;
    // Wall-local +z after the group's rotation.y = -atan2(dz, dx) is world (-dz, dx)/L.
    const n = { x: -(w.b.z - w.a.z) / L, z: (w.b.x - w.a.x) / L };
    // Sample a few points along the wall so one doorway or gap doesn't decide it.
    let pos = 0, neg = 0;
    for (const s of [0.25, 0.5, 0.75]) {
      const p = { x: w.a.x + (w.b.x - w.a.x) * s, z: w.a.z + (w.b.z - w.a.z) * s };
      if (!hits(p, n, w.id)) pos++;
      if (!hits(p, { x: -n.x, z: -n.z }, w.id)) neg++;
    }
    out.set(w.id, { pos: pos >= 2, neg: neg >= 2 });
  }
  return out;
}

/**
 * The six materials for a box piece of wall, in BoxGeometry face order
 * (+x, -x, +y, -y, +z, -z). sides says which of +z/-z face outdoors.
 */
export function wallMaterials(wall, sides) {
  const paint = () => new THREE.MeshStandardMaterial({ color: wall.color, roughness: 0.92 });
  const make = (finish) => (finish && finish !== 'paint' && TEXTURES[finish] ? texturedMaterial(finish, { tint: wall.color }) : paint());
  const outF = wall.finishOut || 'paint', inF = wall.finishIn || 'paint';
  const pos = make(sides?.pos ? outF : inF);
  const neg = make(sides?.neg ? outF : inF);
  const ends = sides?.pos || sides?.neg ? make(outF) : make(inF);
  const cap = paint();
  return [ends, ends, cap, cap, pos, neg];
}
