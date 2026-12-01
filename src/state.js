// Project data model, undo history and browser persistence.

const KEY = 'arct:projects';
const LAST = 'arct:last';

export const uid = () => Math.random().toString(36).slice(2, 10);

export function createProject(name, w, d) {
  return {
    id: uid(),
    name: name || 'Untitled project',
    plot: { w, d, ground: 'grass' },
    settings: { wallH: 2.7, wallT: 0.15, wallColor: '#f1eee8', finishOut: 'paint', finishIn: 'paint' },
    levels: [{ id: 'L0', name: 'Ground', h: 2.7, slab: 0.3 }], // storeys, bottom up
    walls: [], // {id, level, a:{x,z}, b:{x,z}, h, t, color, type?, finishOut?, finishIn?}
    slabs: [], // {id, level, x, z, w, d, t, top, soffit, fascia} — sits on top of its level
    columns: [], // {id, level, x, z, size, shape, color}
    openings: [], // {id, wall, type:'door'|'window', style, pos, w, h, sill}
    floors: [], // {id, x, z, w, d, mat}
    items: [], // {id, type, x, z, rot, color?}
    updated: Date.now(),
  };
}

function readAll() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {
    return {};
  }
}

export function listSaved() {
  return Object.values(readAll()).sort((a, b) => (b.updated || 0) - (a.updated || 0));
}

export function deleteSaved(id) {
  try {
    const all = readAll();
    delete all[id];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* storage unavailable */ }
}

export function lastProject() {
  try {
    const id = localStorage.getItem(LAST);
    return id ? readAll()[id] || null : null;
  } catch {
    return null;
  }
}

function persist(project) {
  try {
    const all = readAll();
    all[project.id] = project;
    localStorage.setItem(KEY, JSON.stringify(all));
    localStorage.setItem(LAST, project.id);
  } catch { /* storage unavailable */ }
}

export class Store {
  constructor() {
    this.project = null;
    this.selection = null; // {kind:'wall'|'opening'|'floor'|'item', id}
    this.history = [];
    this.index = -1;
    this.listeners = [];
  }

  on(fn) { this.listeners.push(fn); }
  emit(kind) { this.listeners.forEach((fn) => fn(kind)); }

  load(project) {
    upgradeProject(project);
    this.project = project;
    this.selection = null;
    this.history = [JSON.stringify(project)];
    this.index = 0;
    persist(project);
    this.emit('load');
  }

  /** Scene-only refresh while a drag or live edit is in flight. */
  touch() { this.emit('touch'); }

  /** Record the current state as an undo step and save it. */
  commit() {
    this.project.updated = Date.now();
    this.history.length = this.index + 1;
    this.history.push(JSON.stringify(this.project));
    if (this.history.length > 200) this.history.shift();
    this.index = this.history.length - 1;
    persist(this.project);
    this.emit('commit');
  }

  canUndo() { return this.index > 0; }
  canRedo() { return this.index < this.history.length - 1; }

  step(dir) {
    const next = this.index + dir;
    if (next < 0 || next >= this.history.length) return;
    this.index = next;
    this.project = upgradeProject(JSON.parse(this.history[next]));
    if (!this.selected()) this.selection = null;
    persist(this.project);
    this.emit('commit');
  }

  select(ref) {
    const same = (ref && this.selection && ref.kind === this.selection.kind && ref.id === this.selection.id)
      || (!ref && !this.selection);
    if (same) return;
    this.selection = ref ? { kind: ref.kind, id: ref.id } : null;
    this.emit('select');
  }

  collection(kind) {
    return { wall: 'walls', opening: 'openings', floor: 'floors', item: 'items', slab: 'slabs', column: 'columns' }[kind];
  }

  selected() {
    const s = this.selection;
    if (!s || !this.project) return null;
    return this.project[this.collection(s.kind)].find((o) => o.id === s.id) || null;
  }

  removeSelected() {
    const s = this.selection;
    if (!s || !this.selected()) return;
    const p = this.project;
    const key = this.collection(s.kind);
    p[key] = p[key].filter((o) => o.id !== s.id);
    if (s.kind === 'wall') p.openings = p.openings.filter((o) => o.wall !== s.id);
    this.selection = null;
    this.commit();
  }
}

export const wallLength = (w) => Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);

// ---- levels ----

/** Fills in fields added after a project was saved (levels, slabs, columns). */
export function upgradeProject(p) {
  if (!Array.isArray(p.levels) || !p.levels.length) {
    p.levels = [{ id: 'L0', name: 'Ground', h: p.settings?.wallH || 2.7, slab: 0.3 }];
  }
  for (const key of ['walls', 'openings', 'floors', 'items', 'slabs', 'columns']) if (!Array.isArray(p[key])) p[key] = [];
  return p;
}

/** Height of a level's floor above the ground: storeys and slabs below it. */
export function levelElevation(p, level = 0) {
  let y = 0;
  for (let i = 0; i < level && i < p.levels.length; i++) y += p.levels[i].h + p.levels[i].slab;
  return y;
}

/** Top of the slab sitting on a level (the next level's floor). */
export const slabTop = (p, level) => levelElevation(p, level) + p.levels[level].h + p.levels[level].slab;

export const levelOf = (o) => o.level || 0;
export const isScreen = (w) => w.type && w.type !== 'solid';

/** A furnished single-storey house used as the starting example. */
export function sampleProject() {
  const p = createProject('Example house', 24, 18);
  Object.assign(p.settings, { finishOut: 'stucco-white', finishIn: 'paint' });
  const { wallH: h, wallT: t, wallColor: color, finishOut, finishIn } = p.settings;
  const wall = (ax, az, bx, bz) => {
    const w = { id: uid(), a: { x: ax, z: az }, b: { x: bx, z: bz }, h, t, color, finishOut, finishIn };
    p.walls.push(w);
    return w.id;
  };
  const open = (wallId, type, pos, w, hh, sill, style) =>
    p.openings.push({ id: uid(), wall: wallId, type, style: style || (type === 'door' ? 'single' : 'window'), pos, w, h: hh, sill });
  const item = (type, x, z, deg = 0, c) =>
    p.items.push({ id: uid(), type, x, z, rot: (deg * Math.PI) / 180, ...(c ? { color: c } : {}) });
  const floor = (x, z, w, d, mat) => p.floors.push({ id: uid(), x, z, w, d, mat });

  const north = wall(-6, -4.5, 6, -4.5);
  const east = wall(6, -4.5, 6, 4.5);
  const south = wall(6, 4.5, -6, 4.5);
  const west = wall(-6, 4.5, -6, -4.5);
  const spine = wall(1, -4.5, 1, 4.5);
  const cross = wall(1, 0, 6, 0);
  wall(3.5, 0, 3.5, 4.5);

  open(south, 'door', 8.5, 0.9, 2.1, 0);
  open(south, 'window', 6.2, 1.8, 1.3, 0.9);
  open(south, 'window', 3.75, 0.6, 0.6, 1.5);
  open(south, 'window', 1.25, 1.2, 1.2, 0.9);
  open(north, 'window', 2.4, 1.2, 1.0, 1.1);
  open(north, 'window', 9.5, 1.6, 1.2, 0.9);
  open(east, 'window', 2.25, 1.6, 1.2, 0.9);
  open(west, 'window', 2.6, 2.4, 2.1, 0.1);
  open(west, 'window', 6.6, 1.2, 1.2, 0.9);
  open(spine, 'door', 3.4, 0.9, 2.1, 0);
  open(spine, 'door', 5.4, 0.8, 2.1, 0);
  open(cross, 'door', 3.75, 0.8, 2.1, 0);

  floor(-2.5, 0, 7, 9, 'parquet-herringbone');
  floor(3.5, -2.25, 5, 4.5, 'carpet');
  floor(2.25, 2.25, 2.5, 4.5, 'marble');
  floor(4.75, 2.25, 2.5, 4.5, 'oak-planks');
  // Yard: terrace and plunge pool off the living room, beds, driveway.
  floor(-2.5, 5.5, 7, 1.8, 'travertine-pavers');
  floor(-2.5, 7.4, 6, 2, 'pool-water');
  floor(0, -5.2, 12, 1.1, 'flower-bed');
  floor(-10, 5.5, 3, 3, 'mulch');
  floor(9, 5, 3, 8, 'cobbles');

  // Living area
  item('rug', -3.4, 2.1);
  item('sofa', -3.4, 3.6, 180);
  item('coffee-table', -3.4, 2.1);
  item('armchair', -5.2, 2.0, 90);
  item('tv-unit', -3.4, 0.35, 0);
  item('floor-lamp', -1.6, 3.9);
  item('plant', 0.5, 4.0);
  // Kitchen and dining
  item('fridge', -5.55, -4.05);
  item('counter', -4.6, -4.1);
  item('sink', -3.4, -4.1);
  item('stove', -2.5, -4.1);
  item('counter', -1.6, -4.1);
  item('dining-table', -2.6, -1.9);
  item('chair', -3.2, -2.7);
  item('chair', -2.0, -2.7);
  item('chair', -3.2, -1.1, 180);
  item('chair', -2.0, -1.1, 180);
  // Bedroom
  item('bed-double', 3.6, -3.35);
  item('nightstand', 2.45, -4.15);
  item('nightstand', 4.75, -4.15);
  item('wardrobe', 5.6, -1.4, -90);
  // Bathroom
  item('bathtub', 2.25, 4.0, 180);
  item('toilet', 3.1, 1.9, -90);
  item('washbasin', 1.35, 2.3, 90);
  // Study
  item('desk', 5.5, 2.4, -90);
  item('chair', 4.85, 2.4, 90);
  item('bookshelf', 4.75, 0.3);
  // Garden
  item('tree', -9.5, -6);
  item('tree', 9.5, -6.5);
  item('tree', -10, 5.5);
  item('bush', -7.2, 5.6);
  item('bush', 7.4, -3);
  item('car', 9, 4.5);
  item('bench', -8.5, 0, 90);
  return p;
}


/**
 * A two-storey modern villa: a board-formed concrete ground floor, and above it a
 * box wrapped in a cobogó lattice screen that cantilevers out on a timber-soffit slab,
 * under a thin flat roof. Pale paver drive, lawn with a tree, planting beds.
 */
export function sampleVilla() {
  const p = createProject('Example villa', 34, 32);
  p.levels = [
    { id: 'L0', name: 'Ground', h: 3.0, slab: 0.4 },
    { id: 'L1', name: 'Upper', h: 3.2, slab: 0.4 },
  ];
  Object.assign(p.settings, { wallT: 0.2, wallColor: '#f2efe8', finishOut: 'concrete-wall', finishIn: 'paint' });
  p.settings.structure = { material: 'concrete', roof: true, roofLoad: 1.5, scenario: 'wind', wind: 35, windDir: 0, pga: 0.3 };
  const wall = (level, ax, az, bx, bz, extra = {}) => {
    const w = {
      id: uid(), level, a: { x: ax, z: az }, b: { x: bx, z: bz }, h: p.levels[level].h, t: 0.2,
      color: '#f2efe8', finishOut: 'paint', finishIn: 'paint', type: 'solid', ...extra,
    };
    p.walls.push(w);
    return w.id;
  };
  const open = (wallId, type, pos, w, hh, sill, style) =>
    p.openings.push({ id: uid(), wall: wallId, type, style: style || (type === 'door' ? 'single' : 'window'), pos, w, h: hh, sill });
  const floor = (level, x, z, w, d, mat) => p.floors.push({ id: uid(), level, x, z, w, d, mat });
  const item = (level, type, x, z, deg = 0, c) =>
    p.items.push({ id: uid(), level, type, x, z, rot: (deg * Math.PI) / 180, ...(c ? { color: c } : {}) });

  // ---- ground floor: board-formed concrete, glazed to the garden ----
  const concrete = { finishOut: 'concrete-wall', finishIn: 'paint' };
  const gS = wall(0, 7, 3, -7, 3, concrete);
  const gW = wall(0, -7, 3, -7, -4, concrete);
  const gN = wall(0, -7, -4, 7, -4, concrete);
  const gE = wall(0, 7, -4, 7, 3, concrete);
  wall(0, 1, -4, 1, 3);
  open(gS, 'door', 2.0, 1.4, 2.8, 0, 'single');
  open(gS, 'window', 6.0, 4.0, 2.75, 0.05);
  open(gS, 'window', 10.5, 3.5, 2.75, 0.05);
  open(gN, 'window', 3.5, 3.0, 1.2, 1.4);
  open(gN, 'window', 10.0, 2.4, 1.2, 1.4);
  open(gE, 'window', 3.5, 2.5, 2.75, 0.05);
  open(gW, 'window', 3.5, 1.2, 1.2, 1.4);
  floor(0, 0, -0.5, 14, 7, 'travertine');

  // Slab over the ground floor: the floor of the upper box, cantilevering ~3 m
  // past the ground floor walls, timber boards underneath, deep white fascia.
  p.slabs.push({ id: uid(), level: 0, x: 0, z: 0, w: 20, d: 12, t: 0.45, top: 'concrete-polished', soffit: 'oak-planks', fascia: 'paint', color: '#f4f2ee' });

  // ---- upper floor: a white box inside a lattice screen ----
  const uS = wall(1, 9.2, 5.2, -9.2, 5.2);
  wall(1, -9.2, 5.2, -9.2, -5.2);
  const uN = wall(1, -9.2, -5.2, 9.2, -5.2);
  wall(1, 9.2, -5.2, 9.2, 5.2);
  for (const pos of [3, 9.2, 15.4]) open(uS, 'window', pos, 3.2, 2.9, 0.1);
  for (const pos of [4, 14.4]) open(uN, 'window', pos, 2.4, 2.9, 0.1);
  const lattice = { type: 'lattice', t: 0.14, color: '#d9c7a4', member: 0.035, gap: 0.11 };
  wall(1, -9.85, 5.85, 9.85, 5.85, lattice);
  wall(1, 9.85, 5.85, 9.85, -5.85, lattice);
  wall(1, 9.85, -5.85, -9.85, -5.85, lattice);
  wall(1, -9.85, -5.85, -9.85, 5.85, lattice);
  floor(1, 0, 0, 18.4, 10.4, 'oak-planks');

  // Roof: thin flat slab with a crisp white edge.
  p.slabs.push({ id: uid(), level: 1, x: 0, z: 0, w: 20.1, d: 12.1, t: 0.4, top: 'gravel', soffit: 'paint', fascia: 'paint', color: '#f4f2ee' });

  // ---- inside ----
  item(0, 'rug', -3, 0.4);
  item(0, 'sofa', -3, 1.6, 180);
  item(0, 'coffee-table', -3, 0.4);
  item(0, 'armchair', -5.4, 0.2, 90);
  item(0, 'dining-table', 4, -0.5);
  for (const [x, z, r] of [[3.4, -1.3, 0], [4.6, -1.3, 0], [3.4, 0.3, 180], [4.6, 0.3, 180]]) item(0, 'chair', x, z, r);
  item(0, 'plant', -6.4, 2.4);
  item(1, 'bed-double', -5, -3.6);
  item(1, 'nightstand', -6.2, -4.5);
  item(1, 'nightstand', -3.8, -4.5);
  item(1, 'sofa', 4, 2.4, 180);
  item(1, 'desk', 6, -4.4);

  // ---- site: paver drive, lawn with a tree, planting along the house ----
  floor(0, 3.5, 11.5, 23, 9, 'travertine-pavers');
  floor(0, -3.5, 4.1, 7, 1.2, 'mulch');
  floor(0, 9.2, -1, 2, 10, 'flower-bed');
  floor(0, -10.8, -1, 3, 10, 'pebbles');
  item(0, 'tree', -11, 11.5);
  item(0, 'bush', -6.2, 4.1);
  item(0, 'bush', -4.6, 4.2);
  item(0, 'plant', -2.6, 4.2);
  item(0, 'bush', 9.2, 2.5);
  item(0, 'bush', 9.3, -3.5);
  item(0, 'tree', 13, -9);
  item(0, 'tree', -13, -10);
  item(0, 'car', 7, 11.5, 90, '#16181c');
  return p;
}
