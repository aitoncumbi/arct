// Rigid-body stress test: walls become blocks glued by breakable joints, then gravity,
// wind or an earthquake is applied and joints that exceed their strength crack.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { fitOpenings } from './build.js';
import { G, MATERIALS, connectivity, groundStructure, roofLinePerMetre, structureSettings, shielded } from './structure.js';
import { metricUV, wallMaterials, wallSides } from './textures.js';

const STEP = 1 / 120;
const CELL_W = 1.0, CELL_H = 0.9;
const GAP = 0.004;
const GROUP_GROUND = 1, GROUP_CELL = 2, GROUP_ROOF = 4;

// Timeline in seconds.
const SETTLE = 0.5, RAMP = 1.5;
const HOLD = { gravity: 2.5, wind: 6, quake: 8 };
const AFTER = 2.5;

const STRESS = [new THREE.Color('#000000'), new THREE.Color('#f2a63a'), new THREE.Color('#e03030')];

/** Pieces of solid wall (in wall-local x/y) the same way build.js cuts openings. */
function wallRects(wall, openings, xs, xe) {
  const rects = [];
  const H = wall.h;
  // Strips thinner than 15 cm (under a low sill, over a tall door) are left out: they
  // would be slivers too weak to mean anything.
  const piece = (x0, x1, y0, y1) => { if (x1 - x0 > 0.02 && y1 - y0 > 0.15) rects.push({ x0, x1, y0, y1 }); };
  let cursor = xs;
  for (const { o, c } of fitOpenings(wall, openings)) {
    const x0 = c - o.w / 2, x1 = c + o.w / 2;
    const top = Math.min(o.sill + o.h, H);
    piece(cursor, x0, 0, H);
    piece(x0, x1, 0, o.sill);
    piece(x0, x1, top, H);
    cursor = x1;
  }
  piece(cursor, xe, 0, H);
  return rects;
}

/**
 * Course lines shared by the whole wall: every sill and opening head, with the bands
 * between them split into ~CELL_H courses. Shared lines keep neighbouring blocks level,
 * so head joints always meet over their full height.
 */
function courseLines(rects) {
  const keys = [...new Set(rects.flatMap((r) => [r.y0, r.y1]).map((y) => Math.round(y * 1000) / 1000))].sort((a, b) => a - b);
  const lines = [keys[0]];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1], b = keys[i];
    const n = Math.max(1, Math.round((b - a) / CELL_H));
    for (let k = 1; k <= n; k++) lines.push(a + ((b - a) * k) / n);
  }
  return lines;
}

function splitRect(r, lines) {
  const out = [];
  const nx = Math.max(1, Math.round((r.x1 - r.x0) / CELL_W));
  const ys = lines.filter((y) => y > r.y0 + 1e-3 && y < r.y1 - 1e-3);
  const rows = [r.y0, ...ys, r.y1];
  for (let i = 0; i < nx; i++) for (let j = 0; j < rows.length - 1; j++) {
    out.push({
      x0: r.x0 + ((r.x1 - r.x0) * i) / nx, x1: r.x0 + ((r.x1 - r.x0) * (i + 1)) / nx,
      y0: rows[j], y1: rows[j + 1],
    });
  }
  return out;
}

const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);

export class StructureSim {
  /** onUpdate(stats) is called every frame with progress and damage numbers. */
  constructor(view, project, onUpdate) {
    this.view = view;
    // Ground-floor load-bearing walls become blocks; upper storeys ride on the roof body.
    this.project = groundStructure(project);
    this.onUpdate = onUpdate;
    this.s = structureSettings(project);
    this.m = MATERIALS[this.s.material] || MATERIALS.brick;
    this.group = new THREE.Group();
    this.cells = [];
    this.joints = [];
    this.time = 0;
    this.acc = 0;
    this.done = false;
    this.build();
    view.scene.add(this.group);
  }

  get duration() { return SETTLE + RAMP + HOLD[this.s.scenario] + AFTER; }

  build() {
    const { project: p, s, m } = this;
    const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -G, 0) });
    world.solver.iterations = 40;
    world.solver.tolerance = 1e-7;
    world.allowSleep = false;
    world.defaultContactMaterial.friction = 0.6;
    world.defaultContactMaterial.restitution = 0.05;
    this.world = world;

    // Ground: a static plane, and a kinematic foundation slab the walls are fixed to.
    const ground = new CANNON.Body({ type: CANNON.Body.STATIC, shape: new CANNON.Plane(), collisionFilterGroup: GROUP_GROUND, collisionFilterMask: GROUP_CELL | GROUP_ROOF });
    ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    ground.position.y = -0.3;
    world.addBody(ground);
    const pw = p.plot.w / 2 + 2, pd = p.plot.d / 2 + 2;
    this.foundation = new CANNON.Body({ type: CANNON.Body.KINEMATIC, shape: new CANNON.Box(new CANNON.Vec3(pw, 0.15, pd)), collisionFilterGroup: GROUP_GROUND, collisionFilterMask: GROUP_CELL | GROUP_ROOF });
    this.foundation.position.set(0, -0.15, 0);
    world.addBody(this.foundation);

    const conn = connectivity(p.walls);
    this.conn = conn;
    const sides = wallSides(p.walls);
    const index = new Map(p.walls.map((w, i) => [w.id, i]));
    const byWall = new Map();
    for (const o of p.openings) {
      if (!byWall.has(o.wall)) byWall.set(o.wall, []);
      byWall.get(o.wall).push(o);
    }

    const wallCells = new Map();
    for (const w of p.walls) {
      const L = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);
      if (L < 0.05) continue;
      const c = conn.get(w.id);
      // At a corner one wall runs through and the other stops short, so blocks never overlap.
      const endExt = (end) => {
        const e = c.ends[end];
        if (!e) return 0;
        const o = p.walls.find((x) => x.id === e.by);
        const cross = Math.abs(((w.b.x - w.a.x) * (o.b.z - o.a.z) - (w.b.z - w.a.z) * (o.b.x - o.a.x)) / (L * Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z) || 1));
        if (cross < 0.3) return 0;
        if (e.corner && index.get(w.id) < index.get(o.id)) return o.t / 2;
        return -o.t / 2 - GAP;
      };
      const xs = -endExt('a'), xe = L + endExt('b');
      const rot = -Math.atan2(w.b.z - w.a.z, w.b.x - w.a.x);
      const q = new CANNON.Quaternion().setFromEuler(0, rot, 0);
      const ux = (w.b.x - w.a.x) / L, uz = (w.b.z - w.a.z) / L;
      const cells = [];
      const rects = wallRects(w, byWall.get(w.id) || [], xs, xe);
      const lines = courseLines(rects);
      for (const r of rects) {
        for (const k of splitRect(r, lines)) {
          const ex = k.x1 - k.x0, ey = k.y1 - k.y0;
          const cx = (k.x0 + k.x1) / 2, cy = (k.y0 + k.y1) / 2;
          const mass = m.density * ex * ey * w.t;
          const body = new CANNON.Body({
            mass,
            shape: new CANNON.Box(new CANNON.Vec3(ex / 2 - GAP, ey / 2 - GAP, w.t / 2 - GAP)),
            position: new CANNON.Vec3(w.a.x + ux * cx, cy, w.a.z + uz * cx),
            quaternion: q.clone(),
            linearDamping: 0.02,
            angularDamping: 0.08,
            collisionFilterGroup: GROUP_CELL,
            collisionFilterMask: GROUP_GROUND | GROUP_CELL,
          });
          world.addBody(body);
          // Same finishes as the plan view; each block gets its own materials so it can
          // glow with its own stress, while the textures themselves stay shared.
          const mats = wallMaterials(w, sides.get(w.id));
          const geo = new THREE.BoxGeometry(ex - GAP, ey - GAP, w.t);
          metricUV(geo, mats.find((m) => m.userData.texSize)?.userData.texSize || 1, { x: cx, y: cy, z: 0 });
          const mesh = new THREE.Mesh(geo, mats);
          mesh.castShadow = mesh.receiveShadow = true;
          this.group.add(mesh);
          // pier: part of a solid strip from foundation to wall top (not over an opening).
          const pier = r.y0 < 1e-3 && Math.abs(r.y1 - w.h) < 1e-3;
          const cell = { wall: w, body, mesh, mats: [...new Set(mats)], ...k, ex, ey, pier, start: body.position.clone(), stress: 0, joints: 0 };
          cells.push(cell);
          this.cells.push(cell);
        }
      }
      wallCells.set(w.id, cells);

      // Joints inside the wall.
      for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) {
        const A = cells[i], B = cells[j];
        const side = Math.abs(A.x1 - B.x0) < 1e-3 || Math.abs(B.x1 - A.x0) < 1e-3;
        const stack = Math.abs(A.y1 - B.y0) < 1e-3 || Math.abs(B.y1 - A.y0) < 1e-3;
        if (side && overlap(A.y0, A.y1, B.y0, B.y1) > 0.05) this.join(A, B, 'side');
        else if (stack && overlap(A.x0, A.x1, B.x0, B.x1) > 0.05) this.join(A, B, 'stack');
      }
      // Base blocks are fixed to the foundation.
      for (const cell of cells) if (cell.y0 < 1e-3) this.anchor(cell, w);
    }

    // Joints where walls meet.
    for (const w of p.walls) {
      const c = conn.get(w.id);
      const mine = wallCells.get(w.id);
      if (!mine) continue;
      const L = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);
      for (const end of ['a', 'b']) {
        const e = c.ends[end];
        if (!e) continue;
        const o = p.walls.find((x) => x.id === e.by);
        const theirs = wallCells.get(o.id);
        if (!theirs) continue;
        const Lo = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z);
        const pt = w[end];
        const along = ((pt.x - o.a.x) * (o.b.x - o.a.x) + (pt.z - o.a.z) * (o.b.z - o.a.z)) / (Lo || 1);
        const edge = mine.filter((k) => (end === 'a' ? k.x0 <= Math.min(...mine.map((q) => q.x0)) + 1e-3 : k.x1 >= Math.max(...mine.map((q) => q.x1)) - 1e-3));
        const tol = w.t / 2 + 0.05;
        for (const A of edge) {
          let best = null, bestE = 0.05;
          for (const B of theirs) {
            if (along < B.x0 - tol || along > B.x1 + tol) continue;
            const ov = overlap(A.y0, A.y1, B.y0, B.y1);
            if (ov > bestE) { best = B; bestE = ov; }
          }
          // Each pair once: the wall with the lower index owns corner joints.
          if (best && !this.joints.some((j) => (j.a === A && j.b === best) || (j.a === best && j.b === A))) {
            this.join(A, best, 'side');
          }
        }
        void L;
      }
    }

    // Roof: one rigid diaphragm sitting on the walls that form the building.
    this.roof = null;
    const roofLine = roofLinePerMetre(p, s, conn);
    // Upper storeys ride on it too: their weight is part of roofLine.
    if (roofLine > 0) {
      const carriers = p.walls.filter((w) => conn.get(w.id).connected && wallCells.get(w.id));
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, H = 0;
      for (const w of carriers) {
        H = Math.max(H, w.h);
        for (const q of [w.a, w.b]) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z); }
      }
      const run = carriers.reduce((a, w) => a + Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z), 0);
      const tops = carriers.flatMap((w) => wallCells.get(w.id).filter((c) => Math.abs(c.y1 - w.h) < 1e-3));
      const topMass = tops.reduce((a, c) => a + c.body.mass, 0);
      // The roof body is kept light (a few times the top blocks) so the solver stays
      // stable; the rest of the weight above, which for a concrete upper storey can be
      // hundreds of tonnes, is applied to the top blocks as forces instead.
      const total = (roofLine * run) / G;
      const mass = Math.min(total, 3 * topMass);
      const extraPerMetre = ((total - mass) * G) / run;
      // The slab spans over openings onto the solid wall either side, so only blocks
      // that stand on solid wall all the way down take the weight.
      const bearing = tops.filter((c) => c.pier);
      const topRun = (bearing.length ? bearing : tops).reduce((a, c) => a + c.ex, 0) || 1;
      // The weight is added as real mass to each bearing strip, spread over its blocks:
      // gravity and earthquake inertia then come out of the physics, and neighbouring
      // blocks keep similar masses, which the solver needs to stay accurate.
      const allCells = [...wallCells.values()].flat();
      for (const c of bearing.length ? bearing : tops) {
        c.extraW = (extraPerMetre * run * c.ex) / topRun;
        const column = allCells.filter((k) => k.wall === c.wall && k.pier && Math.abs(k.x0 - c.x0) < 1e-3);
        for (const k of column) {
          k.body.mass += c.extraW / G / column.length;
          k.body.updateMassProperties();
        }
      }
      // Sideways loads from above go to the walls that resist them along their length:
      // each bearing block takes a share in proportion to its length and alignment.
      this.shareX = 0; this.shareZ = 0;
      for (const c of bearing.length ? bearing : tops) {
        const w = c.wall, L = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z) || 1;
        c.ax = ((w.b.x - w.a.x) / L) ** 2 * c.ex;
        c.az = ((w.b.z - w.a.z) / L) ** 2 * c.ex;
        this.shareX += c.ax; this.shareZ += c.az;
      }
      this.tops = tops;
      // Wind on the upper storeys reaches the walls through their tops.
      if (s.scenario === 'wind' && p.full) {
        const up = p.full.walls.filter((w) => w.level > 0);
        if (up.length) {
          let ux0 = Infinity, ux1 = -Infinity, uz0 = Infinity, uz1 = -Infinity;
          for (const w of up) for (const q of [w.a, w.b]) { ux0 = Math.min(ux0, q.x); ux1 = Math.max(ux1, q.x); uz0 = Math.min(uz0, q.z); uz1 = Math.max(uz1, q.z); }
          const levels = p.full.levels || [];
          const Hup = levels.slice(1).reduce((a, l) => a + l.h + l.slab, 0);
          const dir = (s.windDir * Math.PI) / 180;
          const wd = { x: Math.cos(dir), z: Math.sin(dir) };
          const q = 0.5 * 1.225 * s.wind * s.wind;
          const F = 1.3 * q * Hup * (Math.abs(wd.x) * (uz1 - uz0) + Math.abs(wd.z) * (ux1 - ux0));
          // Through the floor plate, which hands it to the walls that resist it in-plane.
          this.windUp = new CANNON.Vec3(wd.x * F, 0, wd.z * F);
        }
      }
      const roof = new CANNON.Body({
        mass,
        shape: new CANNON.Box(new CANNON.Vec3((x1 - x0) / 2, 0.06, (z1 - z0) / 2)),
        position: new CANNON.Vec3((x0 + x1) / 2, H + 0.06, (z0 + z1) / 2),
        linearDamping: 0.02, angularDamping: 0.1,
        collisionFilterGroup: GROUP_ROOF, collisionFilterMask: GROUP_GROUND,
      });
      world.addBody(roof);
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(x1 - x0, 0.12, z1 - z0),
        new THREE.MeshStandardMaterial({ color: '#7a8796', transparent: true, opacity: 0.18, depthWrite: false }),
      );
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), new THREE.LineBasicMaterial({ color: '#4d5967' }));
      mesh.add(edges);
      this.group.add(mesh);
      this.roof = { body: roof, mesh, start: roof.position.clone() };
      // Pin each top block to the roof; ties hold the roof's share plus a fixed strength.
      for (const w of carriers) for (const cell of wallCells.get(w.id)) {
        if (Math.abs(cell.y1 - w.h) > 1e-3) continue;
        const world0 = new CANNON.Vec3(cell.body.position.x, cell.y1, cell.body.position.z);
        const pa = new CANNON.Vec3(), pb = new CANNON.Vec3();
        cell.body.pointToLocalFrame(world0, pa);
        roof.pointToLocalFrame(world0, pb);
        const con = new CANNON.PointToPointConstraint(cell.body, pa, roof, pb, 1e9);
        world.addConstraint(con);
        const cap = 12000 * cell.ex + 2 * roofLine * cell.ex;
        this.joints.push({ con, a: cell, b: null, kind: 'roof', lever: null, capF: cap, capM: [Infinity, Infinity, Infinity], over: 0, broken: false });
        cell.joints++;
      }
    }

    // Wind loading per block, worked out once.
    if (s.scenario === 'wind') {
      const dir = (s.windDir * Math.PI) / 180;
      const wd = { x: Math.cos(dir), z: Math.sin(dir) };
      const q = 0.5 * 1.225 * s.wind * s.wind;
      for (const cell of this.cells) {
        const w = cell.wall;
        const L = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z) || 1;
        const facing = Math.abs((wd.x * -(w.b.z - w.a.z) + wd.z * (w.b.x - w.a.x)) / L);
        const pt = { x: cell.start.x, z: cell.start.z };
        const shield = shielded(pt, wd, p.walls, w.id) ? 0.35 : 1;
        const F = 1.3 * q * cell.ex * cell.ey * facing * shield;
        cell.wind = new CANNON.Vec3(wd.x * F, 0, wd.z * F);
      }
    }
    this.onUpdate?.(this.stats());
  }

  /**
   * Breakable lock between two blocks. kind 'stack': bed joint between courses;
   * 'side': head joint between neighbours or walls.
   *
   * Strengths have no safety factor: this asks "does it actually break". Bed joints
   * also gain friction and rocking resistance from the weight pressing on them, which
   * is read live from the solver (`lever`), so corners carrying a return wall or the
   * roof are as strong as that load makes them.
   */
  join(A, B, kind) {
    if (kind === 'stack' && A.y0 > B.y0) [A, B] = [B, A]; // A is the lower block
    const con = new CANNON.LockConstraint(A.body, B.body, { maxForce: 1e9 });
    this.world.addConstraint(con);
    const t = Math.min(A.wall.t, B.wall.t);
    const e = kind === 'stack' ? overlap(A.x0, A.x1, B.x0, B.x1) : overlap(A.y0, A.y1, B.y0, B.y1);
    this.pushJoint(con, A, B, kind, e, t, 1);
  }

  pushJoint(con, A, B, kind, e, t, nSign) {
    const { ft, tau } = this.m;
    const k = kind === 'side' ? 2.5 : 1; // head joints are interlocked by the bond
    // Torque limits about block-local x (along wall), y (up) and z (through the wall).
    const outOfPlane = k * ft * e * t * t / 6;
    const inPlane = k * ft * t * e * e / 6;
    const torsion = tau * e * t * t / 3;
    const bed = kind !== 'side';
    this.joints.push({
      con, a: A, b: B, kind, nSign,
      capF: Math.max(tau, ft) * e * t,
      capM: bed ? [outOfPlane, torsion, inPlane] : [torsion, outOfPlane, inPlane],
      // Extra capacity per newton of compression across a bed joint.
      lever: bed ? { f: 0.6, m: [t / 2, 0.3 * t, e / 2] } : null,
      over: 0, broken: false,
    });
    A.joints++;
    if (B) B.joints++;
  }

  anchor(cell, w) {
    const pivotW = new CANNON.Vec3(cell.body.position.x, 0, cell.body.position.z);
    const pa = new CANNON.Vec3(), pb = new CANNON.Vec3();
    cell.body.pointToLocalFrame(pivotW, pa);
    this.foundation.pointToLocalFrame(pivotW, pb);
    // A lock with the pivot at the base, so measured torque is the base moment.
    const con = new CANNON.LockConstraint(cell.body, this.foundation, { maxForce: 1e9 });
    con.pivotA.copy(pa);
    con.pivotB.copy(pb);
    this.world.addConstraint(con);
    this.pushJoint(con, cell, null, 'anchor', cell.ex, w.t, -1);
  }

  phase() {
    const t = this.time, hold = HOLD[this.s.scenario];
    if (t < SETTLE) return { name: 'Settling', k: 0 };
    if (t < SETTLE + RAMP) return { name: 'Loading', k: (t - SETTLE) / RAMP };
    if (t < SETTLE + RAMP + hold) return { name: 'Loaded', k: 1 };
    return { name: 'Aftermath', k: 0 };
  }

  applyLoads(k) {
    const { s } = this;
    const tmp = new CANNON.Vec3();
    if (s.scenario === 'wind' && k > 0) {
      // Gusting: 70–100 % of the design speed.
      const gust = 0.85 + 0.15 * Math.sin(this.time * 2.3) * Math.sin(this.time * 0.7 + 1);
      const f = k * gust * gust;
      for (const c of this.cells) if (c.wind) c.body.applyForce(c.wind.scale(f));
      if (this.windUp) this.pushTops(this.windUp.x * f, this.windUp.z * f);
    }
    if (s.scenario === 'quake') {
      // Ground motion: a 1.6 Hz sway along the wind direction plus a weaker cross sway.
      const a = s.pga * G * k;
      const w1 = 2 * Math.PI * 1.6, w2 = 2 * Math.PI * 2.3;
      const dir = (s.windDir * Math.PI) / 180;
      const v1 = (a / w1) * Math.sin(w1 * this.time);
      const v2 = ((0.5 * a) / w2) * Math.sin(w2 * this.time + 0.8);
      this.foundation.velocity.set(Math.cos(dir) * v1 - Math.sin(dir) * v2, 0, Math.sin(dir) * v1 + Math.cos(dir) * v2);
      if (k === 0) this.foundation.velocity.set(0, 0, 0);
      void tmp; // upper storeys shake as the extra mass carried by the bearing walls
    }
  }

  /** Spreads a sideways force from the storeys above over the in-line wall tops. */
  pushTops(fx, fz) {
    const v = new CANNON.Vec3();
    for (const c of this.tops || []) {
      if (!c.extraW) continue;
      v.set(this.shareX ? (fx * c.ax) / this.shareX : 0, 0, this.shareZ ? (fz * c.az) / this.shareZ : 0);
      c.body.applyForce(v);
    }
  }

  checkJoints(breaking) {
    const T = new CANNON.Vec3(), ax = new CANNON.Vec3();
    const AXES = [new CANNON.Vec3(1, 0, 0), new CANNON.Vec3(0, 1, 0), new CANNON.Vec3(0, 0, 1)];
    for (const j of this.joints) {
      if (j.broken) continue;
      const eq = j.con.equations;
      const fx = eq[0].multiplier, fy = eq[1].multiplier, fz = eq[2].multiplier;
      const N = j.lever ? Math.max(0, j.nSign * fy) : 0; // compression across a bed joint
      const shear = j.lever ? Math.hypot(fx, fz) : Math.hypot(fx, fy, fz);
      let u = shear / (j.capF + (j.lever ? j.lever.f * N : 0));
      if (j.lever && j.nSign * fy < 0) u = Math.max(u, -j.nSign * fy / j.capF); // pulled apart
      if (eq.length === 6) {
        // Rotational equations hold torque about world z, x and y; express it in the
        // block's own frame (along the wall, up, through the wall).
        T.set(eq[4].multiplier, eq[5].multiplier, eq[3].multiplier);
        for (let i = 0; i < 3; i++) {
          j.a.body.quaternion.vmult(AXES[i], ax);
          const cap = j.capM[i] + (j.lever ? j.lever.m[i] * N : 0);
          u = Math.max(u, Math.abs(T.dot(ax)) / cap);
        }
      }
      j.util = u;
      if (!breaking) continue;
      j.over = u > 1 ? j.over + 1 : 0;
      // A few consecutive overloaded steps (or one gross overload) breaks the joint;
      // this filters single-step solver spikes.
      if (j.over >= 4 || u > 3) this.breakJoint(j);
    }
  }

  breakJoint(j) {
    j.broken = true;
    this.world.removeConstraint(j.con);
    j.a.joints--;
    if (j.b) j.b.joints--;
  }

  /** Advance by real elapsed time; called once per animation frame. */
  update(dt) {
    if (this.done) return;
    this.acc += Math.min(dt, 0.05);
    let n = 0;
    while (this.acc >= STEP && n < 4) {
      const ph = this.phase();
      this.applyLoads(ph.k);
      this.world.step(STEP);
      // No cracking while the blocks first take up their own weight.
      this.checkJoints(this.time > SETTLE);
      this.time += STEP;
      this.acc -= STEP;
      n++;
    }
    if (n === 4) this.acc = 0; // running slow: drop time rather than spiral
    this.sync();
    if (this.time >= this.duration) {
      this.done = true;
      this.foundation.velocity.set(0, 0, 0);
    }
    this.onUpdate?.(this.stats());
  }

  sync() {
    const tmp = new THREE.Color();
    for (const j of this.joints) {
      if (j.broken) continue;
      const u = Math.min(1, j.util || 0);
      if (u > j.a.stress) j.a.stress = u;
      if (j.b && u > j.b.stress) j.b.stress = u;
    }
    for (const c of this.cells) {
      c.mesh.position.copy(c.body.position);
      c.mesh.quaternion.copy(c.body.quaternion);
      // A glow shows the worst joint on each block, fading slowly.
      const u = c.stress;
      if (u < 0.35) tmp.copy(STRESS[0]);
      else if (u < 0.7) tmp.copy(STRESS[0]).lerp(STRESS[1], (u - 0.35) / 0.35);
      else tmp.copy(STRESS[1]).lerp(STRESS[2], (u - 0.7) / 0.3);
      for (const m of c.mats) { m.emissive.copy(tmp); m.emissiveIntensity = 0.8; }
      c.stress *= 0.9;
    }
    if (this.roof) {
      this.roof.mesh.position.copy(this.roof.body.position);
      this.roof.mesh.quaternion.copy(this.roof.body.quaternion);
    }
  }

  stats() {
    const total = this.joints.length || 1;
    const broken = this.joints.filter((j) => j.broken).length;
    let fallen = 0;
    const up = new CANNON.Vec3(0, 1, 0), v = new CANNON.Vec3();
    for (const c of this.cells) {
      c.body.quaternion.vmult(up, v);
      const moved = c.body.position.vsub(c.start).length();
      if (moved > 0.3 || v.y < 0.95) fallen++;
    }
    const cells = this.cells.length || 1;
    const fell = fallen / cells;
    const cracked = broken / total;
    let verdict = 'Standing';
    if (fell > 0.4) verdict = 'Collapsed';
    else if (fell > 0.03) verdict = 'Partial collapse';
    else if (cracked > 0.02) verdict = 'Cracked but standing';
    const roofDrop = this.roof ? this.roof.start.y - this.roof.body.position.y : 0;
    if (roofDrop > 0.5 && verdict !== 'Collapsed') verdict = 'Roof came down';
    return {
      time: this.time, duration: this.duration, phase: this.phase().name, done: this.done,
      blocks: this.cells.length, joints: this.joints.length, broken, fallen, fell, cracked, verdict,
    };
  }

  dispose() {
    this.view.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) for (const m of [].concat(o.material)) m.dispose();
    });
    this.world = null;
  }
}
