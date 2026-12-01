// Renderer, cameras, ground and the HTML dimension labels drawn over the canvas.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GROUNDS, disposeTree } from './build.js';
import { TEXTURES, texturedMaterial, metricUV } from './textures.js';

const SKY = '#d5e6f2';

export class Viewport {
  constructor(stage) {
    this.stage = stage;
    this.canvas = stage.querySelector('canvas');
    this.labelLayer = stage.querySelector('.labels');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Filmic response so bright sky and sunlit render keep detail instead of clipping.
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.75;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(SKY);
    this.scene.fog = new THREE.Fog(SKY, 35, 220);

    // Flat fill until the sky image arrives; then the sky lights the scene itself.
    this.hemi = new THREE.HemisphereLight('#ffffff', '#9aa48f', 1.5);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff1dc', 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.025;
    this.scene.add(this.sun, this.sun.target);
    this.sunDir = new THREE.Vector3(0.55, 1.25, 0.75).normalize();
    this.shadowR = 20;
    this.loadSky();

    // Presentation view: ambient occlusion through a post-processing chain.
    this.presentation = false;
    this.composer = null;

    this.ground = new THREE.Group();
    this.content = new THREE.Group();
    this.overlay = new THREE.Group();
    this.scene.add(this.ground, this.content, this.overlay);

    this.persp = new THREE.PerspectiveCamera(45, 1, 0.1, 1500);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 600);
    this.ortho.position.set(0, 200, 0);
    this.ortho.up.set(0, 0, -1);
    this.ortho.lookAt(0, 0, 0);

    this.ctl3 = new OrbitControls(this.persp, this.canvas);
    this.ctl3.maxPolarAngle = Math.PI / 2 - 0.03;
    this.ctl3.minDistance = 1.5;
    this.ctl3.maxDistance = 400;
    this.ctl3.zoomToCursor = true;

    this.ctl2 = new OrbitControls(this.ortho, this.canvas);
    this.ctl2.enableRotate = false;
    this.ctl2.zoomToCursor = true;
    this.ctl2.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.ctl2.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    this.ctl2.minZoom = 0.3;
    this.ctl2.maxZoom = 30;

    this.mode = '3d';
    this.ctl2.enabled = false;
    this.halfH = 10;
    this.plot = { w: 20, d: 20 };
    this.labelSets = {};
    this.labelPool = [];
    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.ndc = new THREE.Vector2();
    this.tmp = new THREE.Vector3();

    new ResizeObserver(() => this.resize()).observe(stage);
    this.resize();
    this.onFrame = null; // (dt seconds) => void, for the physics test
    let last = performance.now();
    const loop = (now = performance.now()) => {
      requestAnimationFrame(loop);
      const dt = (now - last) / 1000;
      last = now;
      if (this.onFrame) this.onFrame(dt);
      this.render();
    };
    loop();
  }

  get camera() { return this.mode === '3d' ? this.persp : this.ortho; }
  get controls() { return this.mode === '3d' ? this.ctl3 : this.ctl2; }

  setMode(mode) {
    this.mode = mode;
    this.ctl3.enabled = mode === '3d';
    this.ctl2.enabled = mode === '2d';
    // Horizon haze belongs to the 3D view; the plan camera looks down from 200 m.
    if (!this.fogObj) this.fogObj = this.scene.fog;
    this.scene.fog = mode === '2d' ? null : this.fogObj;
  }

  resize() {
    const w = Math.max(1, this.stage.clientWidth), h = Math.max(1, this.stage.clientHeight);
    this.renderer.setSize(w, h, false);
    if (this.composer) { this.composer.setSize(w, h); this.aoPass.setSize(w, h); }
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    this.fitOrtho();
  }

  fitOrtho() {
    const aspect = this.stage.clientWidth / Math.max(1, this.stage.clientHeight);
    this.halfH = (Math.max(this.plot.d, this.plot.w / aspect) / 2) * 1.2;
    Object.assign(this.ortho, { left: -this.halfH * aspect, right: this.halfH * aspect, top: this.halfH, bottom: -this.halfH });
    this.ortho.updateProjectionMatrix();
  }

  /** Rebuilds the ground for a plot and points lights and cameras at it. */
  setPlot(plot, recenter) {
    this.plot = { w: plot.w, d: plot.d };
    disposeTree(this.ground);
    this.ground.clear();
    const { w, d } = plot;

    const aroundGeo = new THREE.CircleGeometry(900, 64);
    metricUV(aroundGeo, 5);
    const around = new THREE.Mesh(aroundGeo, texturedMaterial('lawn'));
    around.receiveShadow = true;
    around.rotation.x = -Math.PI / 2;
    around.position.y = -0.03;
    this.ground.add(around);

    const tex = (GROUNDS[plot.ground] || GROUNDS.grass).tex;
    const lotGeo = new THREE.PlaneGeometry(w, d, 1, 1);
    metricUV(lotGeo, TEXTURES[tex].size);
    const lot = new THREE.Mesh(lotGeo, texturedMaterial(tex));
    lot.rotation.x = -Math.PI / 2;
    lot.receiveShadow = true;
    this.ground.add(lot);

    const pts = [];
    for (let x = Math.ceil(-w / 2); x <= w / 2; x++) pts.push(x, 0, -d / 2, x, 0, d / 2);
    for (let z = Math.ceil(-d / 2); z <= d / 2; z++) pts.push(-w / 2, 0, z, w / 2, 0, z);
    const grid = this.grid = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)),
      new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.12 }),
    );
    grid.position.y = 0.006;
    this.ground.add(grid);

    const b = [-w / 2, -d / 2, w / 2, -d / 2, w / 2, d / 2, -w / 2, d / 2, -w / 2, -d / 2];
    const edge = [];
    for (let i = 0; i < b.length; i += 2) edge.push(b[i], 0.012, b[i + 1]);
    this.edge = new THREE.Line(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(edge, 3)),
      new THREE.LineBasicMaterial({ color: '#ffffff' }),
    );
    this.ground.add(this.edge);
    grid.visible = this.edge.visible = !this.presentation;

    const r = Math.hypot(w, d) / 2 + 4;
    this.shadowR = r;
    this.sun.position.copy(this.sunDir).multiplyScalar(r * 2);
    Object.assign(this.sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: r * 4 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.fitOrtho();
    if (recenter) this.recenter();
  }

  recenter() {
    const { w, d } = this.plot;
    const span = Math.max(w, d);
    this.ctl3.target.set(0, 0, 0);
    this.persp.position.set(span * 0.42, span * 0.6, span * 0.72 + d * 0.12);
    this.ctl3.update();
    this.ctl2.target.set(0, 0, 0);
    this.ortho.position.set(0, 200, 0);
    this.ortho.zoom = 1;
    this.ortho.updateProjectionMatrix();
    this.ctl2.update();
  }

  clearContent() {
    disposeTree(this.content);
    this.content.clear();
  }

  setRay(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.raycaster.ray;
  }

  /** Point under the pointer on the horizontal plane at the given height. */
  groundPoint(clientX, clientY, height = 0) {
    this.groundPlane.constant = -height;
    const hit = this.setRay(clientX, clientY).intersectPlane(this.groundPlane, new THREE.Vector3());
    return hit && hit.length() < 2000 ? hit : null;
  }

  raycast(clientX, clientY, objects) {
    this.setRay(clientX, clientY);
    return this.raycaster.intersectObjects(objects, true);
  }

  /** labels: [{x, y, z, text, kind?}] in world metres. */
  setLabels(key, labels) {
    this.labelSets[key] = labels;
  }

  drawLabels() {
    const all = Object.values(this.labelSets).flat();
    const w = this.stage.clientWidth, h = this.stage.clientHeight;
    while (this.labelPool.length < all.length) {
      const el = document.createElement('div');
      el.className = 'dim';
      this.labelLayer.appendChild(el);
      this.labelPool.push(el);
    }
    this.labelPool.forEach((el, i) => {
      const l = all[i];
      if (!l) { el.hidden = true; return; }
      this.tmp.set(l.x, l.y || 0, l.z).project(this.camera);
      if (this.tmp.z > 1 || Math.abs(this.tmp.x) > 1.1 || Math.abs(this.tmp.y) > 1.1) { el.hidden = true; return; }
      el.hidden = false;
      if (el.textContent !== l.text) el.textContent = l.text;
      el.dataset.kind = l.kind || '';
      el.style.transform = `translate(-50%,-50%) translate(${((this.tmp.x + 1) / 2) * w}px,${((1 - this.tmp.y) / 2) * h}px)`;
    });
  }

  // ---- sky and lighting ----

  /** Loads the sky HDRI as background and image-based light, and aims the sun at it. */
  loadSky() {
    const url = `${import.meta.env.BASE_URL || './'}sky/sky_2k.hdr`;
    new HDRLoader().setDataType(THREE.FloatType).load(url, (tex) => {
      tex.mapping = THREE.EquirectangularReflectionMapping;
      this.scene.background = tex;
      this.scene.environment = tex;
      this.scene.environmentIntensity = 0.7;
      // A clear-sky HDRI has nothing below the horizon, so add the warm light that
      // real walls get bounced up off the ground; shaded faces turn grey, not blue.
      this.hemi.color.set('#dfe6ee');
      this.hemi.groundColor.set('#c9b48f');
      this.hemi.intensity = 1.0;
      const { dir, horizon } = skyInfo(tex);
      this.sunDir.copy(dir);
      this.scene.fog.color.copy(horizon);
      this.sun.position.copy(this.sunDir).multiplyScalar(this.shadowR * 2);
    }, undefined, () => { /* no sky file: keep the flat sky and fill light */ });
  }

  setPresentation(on) {
    this.presentation = on;
    if (this.grid) this.grid.visible = !on;
    if (this.edge) this.edge.visible = !on;
    this.labelLayer.hidden = on;
    if (on && !this.composer) this.makeComposer();
  }

  makeComposer() {
    const w = Math.max(1, this.stage.clientWidth), h = Math.max(1, this.stage.clientHeight);
    const target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
    const composer = new EffectComposer(this.renderer, target);
    composer.setPixelRatio(this.renderer.getPixelRatio());
    composer.setSize(w, h);
    this.aoPass = new GTAOPass(this.scene, this.persp, w, h);
    this.aoPass.blendIntensity = 0.85;
    this.aoPass.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.4, thickness: 1.2, scale: 1.0 });
    composer.addPass(new RenderPass(this.scene, this.persp));
    composer.addPass(this.aoPass);
    composer.addPass(new OutputPass());
    this.composer = composer;
  }

  draw() {
    if (this.presentation && this.composer && this.mode === '3d') this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  render() {
    this.controls.update();
    this.draw();
    if (!this.presentation) this.drawLabels();
  }

  snapshot() {
    this.draw();
    return this.canvas.toDataURL('image/png');
  }
}

/**
 * Finds the sun in an equirectangular HDR sky (its brightest pixel) and the average
 * colour just above the horizon, used for fog so the ground fades into the sky.
 */
function skyInfo(tex) {
  const { data, width: w, height: h } = tex.image;
  let best = -1, bx = 0, by = 0;
  for (let y = 0; y < h / 2; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const l = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
      if (l > best) { best = l; bx = x; by = y; }
    }
  }
  // Row 0 is the top of the sky; three maps u = atan(z, x) / 2pi + 0.5, v = asin(y) / pi + 0.5.
  const u = (bx + 0.5) / w, v = 1 - (by + 0.5) / h;
  const phi = (u - 0.5) * Math.PI * 2, lat = (v - 0.5) * Math.PI;
  const dir = new THREE.Vector3(Math.cos(phi) * Math.cos(lat), Math.sin(lat), Math.sin(phi) * Math.cos(lat)).normalize();
  // Keep the sun high enough to light the plot, even for a low-sun sky.
  if (dir.y < 0.35) { dir.y = 0.35; dir.normalize(); }
  const row = Math.floor(h * 0.47);
  const c = [0, 0, 0];
  for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) c[k] += data[(row * w + x) * 4 + k];
  return { dir, horizon: new THREE.Color(c[0] / w, c[1] / w, c[2] / w), sunPixel: [bx, by] };
}
