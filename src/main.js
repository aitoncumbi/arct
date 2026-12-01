import './style.css';
import * as THREE from 'three';
import { Store, lastProject, sampleProject, wallLength, levelElevation, levelOf, isScreen, uid } from './state.js';
import { Viewport } from './scene.js';
import { buildWall, buildFloor, buildItem, buildSlab, buildColumn } from './build.js';
import { Tools } from './tools.js';
import { UI } from './ui.js';
import { analyse, connectivity, STATUS_COLORS } from './structure.js';
import { StructureSim } from './physics.js';
import { wallSides } from './textures.js';

const store = new Store();
const view = new Viewport(document.querySelector('#stage'));
const LOW_WALL = 1.0;

const app = {
  store,
  view,
  wallMode: 'full',
  onToolChange: () => ui.refreshTool(),
  setView(mode) {
    view.setMode(mode);
    rebuild();
    ui.refreshView();
  },
  setWallMode(mode) {
    app.wallMode = mode;
    rebuild();
    ui.refreshView();
  },
  // ---- levels ----
  level: 0,
  /** Floor height of the level being edited. */
  get elevation() { return store.project ? levelElevation(store.project, app.level) : 0; },
  setLevel(n) {
    const p = store.project;
    app.level = Math.max(0, Math.min(n, p.levels.length - 1));
    app.tools.reset();
    rebuild();
    ui.refreshView();
    ui.renderProps();
  },
  addLevel() {
    const p = store.project;
    const top = p.levels[p.levels.length - 1];
    p.levels.push({ id: uid(), name: `Level ${p.levels.length}`, h: top.h, slab: top.slab });
    app.level = p.levels.length - 1;
    store.commit();
    ui.refreshView();
  },
  removeTopLevel() {
    const p = store.project;
    if (p.levels.length < 2) return;
    const L = p.levels.length - 1;
    const gone = new Set(p.walls.filter((w) => levelOf(w) === L).map((w) => w.id));
    p.walls = p.walls.filter((w) => !gone.has(w.id));
    p.openings = p.openings.filter((o) => !gone.has(o.wall));
    for (const key of ['floors', 'items', 'slabs', 'columns']) p[key] = p[key].filter((o) => levelOf(o) !== L);
    p.levels.pop();
    app.level = Math.min(app.level, p.levels.length - 1);
    store.selection = null;
    store.commit();
    ui.refreshView();
  },
  // ---- structure checks and the physics test ----
  structure: false,
  analysis: null,
  sim: null,
  setStructure(on) {
    app.structure = on;
    if (!on) app.stopSim();
    rebuild();
    ui.refreshView();
    ui.renderProps();
    ui.renderHint();
    if (on) ui.setPanelOpen(true);
  },
  runSim() {
    app.stopSim(false);
    app.tools.set('select');
    app.sim = new StructureSim(view, store.project, (stats) => ui.simStatus(stats));
    view.onFrame = (dt) => app.sim?.update(dt);
    rebuild();
    ui.renderHint();
  },
  stopSim(refresh = true) {
    if (!app.sim) return;
    view.onFrame = null;
    app.sim.dispose();
    app.sim = null;
    if (refresh) { rebuild(); ui.renderHint(); }
  },
};
app.tools = new Tools(app);
const ui = new UI(app);
app.ui = ui;

let plotSig = '';

function rebuild() {
  const p = store.project;
  if (!p) return;
  if (app.level >= p.levels.length) app.level = p.levels.length - 1;
  const sel = store.selection;
  const cur = app.level;
  const plan = view.mode === '2d';
  const cutaway = app.wallMode === 'low';
  view.clearContent();
  app.analysis = app.structure ? analyse(p) : null;

  // What to show: the plan shows the level being edited; the cutaway hides everything
  // above it and lowers its walls; the normal 3D view shows the whole building.
  const shown = (o) => (plan ? levelOf(o) === cur : !cutaway || levelOf(o) <= cur);
  const elev = (o) => levelElevation(p, levelOf(o));
  const place = (obj, o) => { obj.position.y += elev(o); view.content.add(obj); return obj; };

  // Wall faces and corner joints are worked out per level, among solid walls only.
  const sides = new Map(), ends = new Map();
  for (let L = 0; L < p.levels.length; L++) {
    const solid = p.walls.filter((w) => levelOf(w) === L && !isScreen(w));
    for (const [k, v] of wallSides(solid)) sides.set(k, v);
    for (const [k, v] of connectivity(solid)) ends.set(k, v.ends);
  }
  const endExt = (w, end) => {
    const e = ends.get(w.id)?.[end];
    return e && !e.corner ? 0 : w.t / 2;
  };

  for (const f of p.floors) if (shown(f)) place(buildFloor(f, sel?.kind === 'floor' && sel.id === f.id), f);

  const byWall = new Map();
  for (const o of p.openings) {
    if (!byWall.has(o.wall)) byWall.set(o.wall, []);
    byWall.get(o.wall).push(o);
  }
  const labels = [
    { x: 0, z: p.plot.d / 2 + 0.9, text: `${p.plot.w} m`, kind: 'plot' },
    { x: -p.plot.w / 2 - 0.9, z: 0, text: `${p.plot.d} m`, kind: 'plot' },
  ];
  for (const w of p.walls) {
    if (app.sim || !shown(w)) continue; // the physics test draws its own blocks
    const selected = sel?.kind === 'wall' && sel.id === w.id;
    const maxH = cutaway && levelOf(w) === cur ? LOW_WALL : Infinity;
    const verdict = app.analysis?.walls.get(w.id);
    // Structure mode paints walls flat in their status colour.
    const look = verdict ? { ...w, color: STATUS_COLORS[verdict.status], finishOut: 'paint', finishIn: 'paint' } : w;
    place(buildWall(look, isScreen(w) ? [] : byWall.get(w.id) || [], {
      maxH, selected, selectedOpening: sel?.kind === 'opening' ? sel.id : null, sides: sides.get(w.id), ends: { a: endExt(w, 'a'), b: endExt(w, 'b') },
    }), w);
    const top = Math.min(w.h, maxH) + elev(w);
    if (selected || plan) {
      labels.push({ x: (w.a.x + w.b.x) / 2, y: top + (selected && !plan ? 0.35 : 0), z: (w.a.z + w.b.z) / 2, text: `${wallLength(w).toFixed(2)}`, kind: selected ? 'live' : 'wall' });
    }
    if (selected) {
      for (const end of ['a', 'b']) {
        const handle = new THREE.Mesh(
          new THREE.SphereGeometry(0.2, 20, 14),
          new THREE.MeshBasicMaterial({ color: '#1f6feb', depthTest: false, transparent: true }),
        );
        handle.position.set(w[end].x, top, w[end].z);
        handle.renderOrder = 20;
        handle.userData.ref = { kind: 'handle', wall: w.id, end };
        view.content.add(handle);
      }
    }
  }

  if (!app.sim) {
    for (const sl of p.slabs) {
      const L = levelOf(sl);
      // A slab is the roof of its level. Hide it when it would cover what is being
      // edited: in plan or cutaway, from the level being edited upwards.
      if ((plan || cutaway) && L >= cur) continue;
      const top = levelElevation(p, L) + p.levels[L].h + p.levels[L].slab;
      view.content.add(buildSlab(sl, top, sel?.kind === 'slab' && sel.id === sl.id));
      if (plan || sel?.id === sl.id) labels.push({ x: sl.x, y: top + 0.2, z: sl.z, text: `${sl.w.toFixed(2)} × ${sl.d.toFixed(2)}`, kind: sel?.id === sl.id ? 'live' : 'wall' });
    }
    for (const c of p.columns) {
      if (!shown(c)) continue;
      const L = levelOf(c);
      const h = cutaway && L === cur ? LOW_WALL : p.levels[L].h;
      place(buildColumn(c, h, sel?.kind === 'column' && sel.id === c.id), c);
    }
  }
  for (const it of p.items) if (shown(it)) place(buildItem(it, sel?.kind === 'item' && sel.id === it.id), it);
  view.setLabels('scene', labels);
}

store.on((kind) => {
  const p = store.project;
  if (kind !== 'select' && kind !== 'touch') app.stopSim(false);
  const sig = `${p.plot.w}x${p.plot.d}:${p.plot.ground}`;
  if (sig !== plotSig || kind === 'load') {
    plotSig = sig;
    view.setPlot(p.plot, kind === 'load');
  }
  if (kind === 'load') { app.level = 0; app.tools.set('select'); }
  rebuild();
  ui.refresh(kind);
});

window.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, dialog')) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (mod && key === 'z') { e.preventDefault(); store.step(e.shiftKey ? 1 : -1); }
  else if (mod && key === 'y') { e.preventDefault(); store.step(1); }
  else if (mod && key === 'd') { e.preventDefault(); ui.duplicate(); }
  else if (mod) return;
  else if (key === 'escape' && app.sim) app.stopSim();
  else if (key === 'escape' || (key === 'enter' && app.tools.busy())) app.tools.cancel();
  else if (key === 'delete' || key === 'backspace') store.removeSelected();
  else if (key === 'r') app.tools.rotate(e.shiftKey ? -Math.PI / 4 : Math.PI / 4);
  else if (key >= '1' && key <= '9') ui.pickTool(['select', 'wall', 'room', 'floor', 'door', 'window', 'furniture', 'slab', 'column'][+key - 1]);
  else if (key === 'pageup') app.setLevel(app.level + 1);
  else if (key === 'pagedown') app.setLevel(app.level - 1);
});

const last = lastProject();
if (last) {
  store.load(last);
} else {
  // First visit: show the example behind the new-project dialog.
  store.load(sampleProject());
  ui.showStart();
}
ui.refreshView();

// Handy for poking at the app from the browser console.
window.arct = app;
