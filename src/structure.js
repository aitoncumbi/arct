// Structural checks for a project: rule-of-thumb engineering for load-bearing walls.
//
// This is a simplified screening model, not a substitute for an engineer. Each wall is
// treated as a plain panel of one material, loaded by its own weight, an optional roof,
// and either wind or an earthquake. The same material numbers drive the physics test
// in physics.js, so the two should broadly agree.
import { fitOpenings } from './build.js';

export const G = 9.81;

/**
 * density kg/m³; fc compressive, ft flexural tensile, tau shear strength in Pa;
 * slender: limit on effective height / thickness; gamma: safety factor on strength.
 */
export const MATERIALS = {
  brick: { name: 'Brick masonry', density: 1900, fc: 6e6, ft: 0.35e6, tau: 0.3e6, slender: 27, gamma: 2.5 },
  block: { name: 'Concrete block', density: 2000, fc: 5e6, ft: 0.25e6, tau: 0.25e6, slender: 27, gamma: 2.5 },
  concrete: { name: 'Reinforced concrete', density: 2400, fc: 25e6, ft: 3e6, tau: 1.2e6, slender: 40, gamma: 1.5 },
  timber: { name: 'Timber frame', density: 450, fc: 4e6, ft: 1.5e6, tau: 0.6e6, slender: 50, gamma: 1.5 },
  adobe: { name: 'Adobe / mud brick', density: 1600, fc: 1.2e6, ft: 0.05e6, tau: 0.06e6, slender: 10, gamma: 3 },
};

export const SCENARIOS = {
  gravity: 'Gravity only',
  wind: 'Wind storm',
  quake: 'Earthquake',
};

export const DEFAULT_STRUCTURE = {
  material: 'brick',
  roof: true, // walls tied together at the top by a roof or ceiling
  roofLoad: 1.2, // kN/m² of roof plan area
  scenario: 'wind',
  wind: 35, // m/s, a severe storm
  windDir: 0, // degrees, 0 = wind blowing towards +x
  pga: 0.3, // peak ground acceleration in g
};

export function structureSettings(project) {
  const s = project.settings.structure || {};
  return { ...DEFAULT_STRUCTURE, ...s };
}

const len = (w) => Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);

/** Distance from p to segment ab, and the position along it (0..L). */
function project(p, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const L2 = dx * dx + dz * dz || 1e-9;
  const s = Math.min(Math.max(((p.x - a.x) * dx + (p.z - a.z) * dz) / L2, 0), 1);
  const x = a.x + dx * s, z = a.z + dz * s;
  return { d: Math.hypot(p.x - x, p.z - z), along: s * Math.sqrt(L2), s };
}

/** For every wall: which other walls touch it, where, and whether its ends are braced. */
export function connectivity(walls) {
  const info = new Map(walls.map((w) => [w.id, { supports: [], ends: { a: null, b: null } }]));
  for (const w of walls) {
    const me = info.get(w.id);
    const L = len(w);
    for (const o of walls) {
      if (o === w) continue;
      const tol = Math.max(w.t, o.t) * 0.75 + 0.02;
      // o's endpoints landing on w (T junctions or corners)
      for (const end of ['a', 'b']) {
        const pr = project(o[end], w.a, w.b);
        if (pr.d < tol) me.supports.push({ along: pr.along, by: o.id });
      }
      // w's endpoints landing on o
      for (const end of ['a', 'b']) {
        const pr = project(w[end], o.a, o.b);
        if (pr.d < tol) {
          me.supports.push({ along: end === 'a' ? 0 : L, by: o.id });
          const corner = pr.s < 1e-3 || pr.s > 1 - 1e-3 || pr.along < tol || pr.along > len(o) - tol;
          me.ends[end] = { by: o.id, corner };
        }
      }
    }
    // A wall braces this one only if it is not collinear with it.
    me.supports = me.supports.filter((s) => {
      const o = walls.find((x) => x.id === s.by);
      const c = Math.abs(((w.b.x - w.a.x) * (o.b.z - o.a.z) - (w.b.z - w.a.z) * (o.b.x - o.a.x)) / (L * len(o) || 1));
      return c > 0.3;
    });
    me.supports.sort((p, q) => p.along - q.along);
    me.connected = me.supports.length > 0;
  }
  return info;
}

/**
 * The part of a project the checks look at: load-bearing (solid) walls on the ground
 * floor. Everything above (upper walls, screens, slabs) comes in as weight on top of
 * them; `full` keeps the whole project for that.
 */
export function groundStructure(project) {
  if (project.full) return project;
  const walls = project.walls.filter((w) => !w.level && !(w.type && w.type !== 'solid'));
  return { ...project, walls, full: project };
}

/** Weight in newtons of everything above the ground-floor walls except the roof finish. */
export function upperWeight(full, m) {
  let N = 0;
  for (const w of full.walls) {
    if (!w.level) continue;
    const screen = w.type && w.type !== 'solid';
    // Screens are mostly air; count about a third of a solid wall of the same size.
    N += m.density * G * w.t * w.h * len(w) * (screen ? 0.3 : 1);
  }
  for (const sl of full.slabs || []) N += 2400 * G * sl.w * sl.d * sl.t;
  return N;
}

/** Roof and upper-storey weight per metre of supporting wall, in N/m. */
export function roofLinePerMetre(project, s, conn) {
  const carriers = project.walls.filter((w) => conn.get(w.id).connected);
  if (!carriers.length) return 0;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const w of carriers) for (const p of [w.a, w.b]) {
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
  }
  const area = (x1 - x0) * (z1 - z0);
  const run = carriers.reduce((a, w) => a + len(w), 0);
  const roof = s.roof ? s.roofLoad * 1000 * area : 0;
  const upper = project.full ? upperWeight(project.full, MATERIALS[s.material] || MATERIALS.brick) : 0;
  return (roof + upper) / run;
}

/**
 * True when another wall stands between point p and the oncoming wind (dir is the
 * direction the wind blows towards). Sheltered walls only see internal pressure.
 */
export function shielded(p, dir, walls, selfId) {
  const rx = -dir.x, rz = -dir.z; // look upwind
  for (const o of walls) {
    if (o.id === selfId) continue;
    const sx = o.b.x - o.a.x, sz = o.b.z - o.a.z;
    const den = rx * sz - rz * sx;
    if (Math.abs(den) < 1e-9) continue;
    const qx = o.a.x - p.x, qz = o.a.z - p.z;
    const t = (qx * sz - qz * sx) / den; // distance along the ray
    const u = (qx * rz - qz * rx) / den; // position along the other wall
    if (t > 0.2 && u >= 0 && u <= 1) return true;
  }
  return false;
}

/** Lateral pressure on a wall face in Pa for the chosen scenario. */
function lateralPressure(s, wall, m, walls) {
  if (s.scenario === 'wind') {
    const q = 0.5 * 1.225 * s.wind * s.wind; // dynamic pressure
    const dir = (s.windDir * Math.PI) / 180;
    const wd = { x: Math.cos(dir), z: Math.sin(dir) };
    const nx = -(wall.b.z - wall.a.z), nz = wall.b.x - wall.a.x;
    const n = Math.hypot(nx, nz) || 1;
    const facing = Math.abs((wd.x * nx + wd.z * nz) / n);
    const mid = { x: (wall.a.x + wall.b.x) / 2, z: (wall.a.z + wall.b.z) / 2 };
    const shield = shielded(mid, wd, walls, wall.id) ? 0.35 : 1;
    // 1.3: windward pressure plus leeward suction on a free wall.
    return 1.3 * q * Math.max(facing, 0.3) * shield;
  }
  if (s.scenario === 'quake') return s.pga * m.density * G * wall.t * 2.0; // 2.0: dynamic amplification
  return 0;
}

const status = (u) => (u >= 1 ? 'fail' : u >= 0.7 ? 'warn' : 'ok');

/**
 * Runs every check. Returns
 * { walls: Map(id -> {status, util, checks:[{name, util, text}]}), global: [...], status, util }
 */
export function analyse(whole) {
  const project = groundStructure(whole);
  const s = structureSettings(project);
  const m = MATERIALS[s.material] || MATERIALS.brick;
  const conn = connectivity(project.walls);
  const roofLine = roofLinePerMetre(project, s, conn);
  const fcd = m.fc / m.gamma, ftd = m.ft / m.gamma, taud = m.tau / m.gamma;
  const walls = new Map();

  const byWall = new Map();
  for (const o of project.openings) {
    if (!byWall.has(o.wall)) byWall.set(o.wall, []);
    byWall.get(o.wall).push(o);
  }

  let weightTotal = 0;
  const shear = { x: 0, z: 0 };

  for (const w of project.walls) {
    const L = len(w), t = w.t, h = w.h;
    const c = conn.get(w.id);
    const checks = [];
    const add = (name, util, text) => checks.push({ name, util, text });
    const ops = fitOpenings(w, byWall.get(w.id) || []);
    const topTied = s.roof && c.connected;
    const roof = topTied ? roofLine : 0;

    // ---- weight and vertical load ----
    const holeArea = ops.reduce((a, { o }) => a + o.w * Math.max(0, Math.min(o.sill + o.h, h) - o.sill), 0);
    const selfW = m.density * G * t * (L * h - holeArea);
    weightTotal += selfW + roof * L;

    // Piers: solid wall between openings at door/window level; each carries its own
    // width of roof plus half of each neighbouring opening, and the wall above them.
    const edges = [0, ...ops.flatMap(({ o, c: cc }) => [cc - o.w / 2, cc + o.w / 2]), L];
    let worstPier = 0, narrowest = Infinity;
    for (let i = 0; i < edges.length; i += 2) {
      const x0 = edges[i], x1 = edges[i + 1];
      const pw = Math.max(x1 - x0, 1e-3);
      const left = i > 0 ? (edges[i] - edges[i - 1]) / 2 : 0;
      const right = i + 2 < edges.length ? (edges[i + 2] - edges[i + 1]) / 2 : 0;
      const trib = pw + left + right;
      const load = roof * trib + m.density * G * t * h * trib;
      const sigma = load / (t * pw);
      worstPier = Math.max(worstPier, sigma / fcd);
      // End piers against a braced corner are helped by the return wall.
      const braced = (i === 0 && c.ends.a) || (i + 2 >= edges.length && c.ends.b);
      if (ops.length && !braced) narrowest = Math.min(narrowest, pw);
    }
    add('Compression', worstPier, `Most loaded pier at ${(worstPier * 100).toFixed(0)}% of design crushing strength.`);
    if (narrowest < Infinity) {
      const need = Math.max(0.3, 2 * t);
      const u = need / narrowest;
      if (u > 0.7) add('Pier width', u, `Narrowest pier is ${narrowest.toFixed(2)} m; keep at least ${need.toFixed(2)} m of solid wall between openings.`);
    }

    // ---- slenderness ----
    const sup = c.supports;
    const spans = [];
    let prev = c.ends.a ? 0 : null;
    for (const p of sup) {
      if (prev != null && p.along - prev > 0.05) spans.push(p.along - prev);
      prev = p.along;
    }
    const bothEnds = sup.length >= 2;
    const panel = spans.length ? Math.max(...spans) : Infinity;
    let hEff;
    if (topTied) hEff = bothEnds ? 0.75 * h : h;
    else hEff = 2 * h;
    // Closely spaced cross walls also stiffen the wall.
    const lEff = bothEnds ? panel : sup.length === 1 ? 2 * Math.max(sup[0].along, L - sup[0].along) : Infinity;
    const eff = Math.min(hEff, lEff);
    const slender = eff / t / m.slender;
    add('Slenderness', slender, `Effective height ${eff.toFixed(2)} m over ${(t * 100).toFixed(0)} cm thickness = ${(eff / t).toFixed(1)} (limit ${m.slender}).`);

    // ---- out-of-plane bending from wind or quake ----
    const p = lateralPressure(s, w, m, project.walls);
    if (p > 0) {
      const Nbase = m.density * G * t * h + roof; // per metre run
      // Vertical strip: cantilever from the base, or propped at the top by the roof.
      const Mv = topTied ? (p * h * h) / 8 : (p * h * h) / 2;
      const capV = ftd * (t * t) / 6 + Nbase * t / 2;
      // Horizontal strip spanning between cross walls (masonry is ~2.5x stronger this way).
      let uH = Infinity;
      if (bothEnds) uH = ((p * panel * panel) / 8) / (2.5 * ftd * (t * t) / 6);
      else if (sup.length === 1) uH = ((p * lEff * lEff) / 8) / (2.5 * ftd * (t * t) / 6);
      // Load shares between both directions in a two-way panel; take the better path.
      const u = Math.min(Mv / capV, uH);
      const what = s.scenario === 'wind' ? `${s.wind} m/s wind` : `${s.pga} g shaking`;
      add('Bending', u, `${what} pushes ${(p / 1000).toFixed(2)} kPa on the face; wall uses ${(u * 100).toFixed(0)}% of its bending capacity.`);
    }

    // ---- wide openings ----
    for (const { o } of ops) {
      const above = h - Math.min(o.sill + o.h, h);
      if (o.w > 2.4 && s.material !== 'concrete' && s.material !== 'timber') {
        add('Lintel', 0.8, `${o.w.toFixed(1)} m opening: needs a steel or reinforced-concrete beam over it.`);
      } else if (above < 0.1 && o.w > 1.0 && topTied) {
        add('Lintel', 0.75, `Only ${(above * 100).toFixed(0)} cm of wall above a ${o.w.toFixed(1)} m opening; the roof bears directly on the lintel.`);
      }
    }

    // In-plane shear capacity, by direction, for the whole-building check.
    const solid = edges.reduce((a, _, i) => (i % 2 ? a : a + Math.max(0, edges[i + 1] - edges[i])), 0);
    const cap = taud * t * solid + 0.4 * (selfW + roof * L) * (solid / Math.max(L, 1e-3));
    const ux = Math.abs(w.b.x - w.a.x) / (L || 1), uz = Math.abs(w.b.z - w.a.z) / (L || 1);
    shear.x += cap * ux * ux;
    shear.z += cap * uz * uz;

    if (!c.connected) add('Bracing', 0.75, 'Freestanding: no wall braces it, so it acts as a garden wall.');

    const util = Math.max(0, ...checks.map((k) => k.util));
    walls.set(w.id, { status: status(util), util, checks });
  }

  // ---- whole-building racking ----
  const global = [];
  if (project.walls.length && s.scenario !== 'gravity') {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, H = 0;
    for (const w of project.walls) {
      H = Math.max(H, w.h);
      for (const p of [w.a, w.b]) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
    }
    for (const axis of ['x', 'z']) {
      let V;
      if (s.scenario === 'wind') {
        const q = 0.5 * 1.225 * s.wind * s.wind;
        const dir = (s.windDir * Math.PI) / 180;
        const comp = Math.abs(axis === 'x' ? Math.cos(dir) : Math.sin(dir));
        const face = (axis === 'x' ? z1 - z0 : x1 - x0) * H;
        V = 1.3 * q * face * comp;
      } else {
        V = s.pga * weightTotal;
      }
      if (V < 1) continue;
      const u = V / Math.max(shear[axis], 1);
      const dirName = axis === 'x' ? 'east–west' : 'north–south';
      global.push({
        name: `Racking ${dirName}`, util: u,
        text: `${(V / 1000).toFixed(0)} kN sideways load against ${(shear[axis] / 1000).toFixed(0)} kN of wall shear capacity running ${dirName}.`,
      });
    }
  }

  const util = Math.max(0, ...[...walls.values()].map((w) => w.util), ...global.map((g) => g.util));
  return { walls, global, util, status: project.walls.length ? status(util) : 'ok', settings: s, material: m, roofLine, conn };
}

export const STATUS_COLORS = { ok: '#3f9d5a', warn: '#e0a030', fail: '#d64545' };
