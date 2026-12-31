// APEX HORIZON — procedural biome world builder (endless, streaming strips, low draw calls)

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { materials as mats, makeEnvMap } from '../render/materials.js';
import {
  createRoadTextures,
  createSky,
  createEnvCanvas,
  billboardTexture,
  skylineTexture,
  facadeTexture,
  glowTexture,
  hazeTexture
} from '../render/textures.js';
import { makeReflectiveMaterial } from '../render/reflections.js';
import { Rng, clamp, lerp, smoothstep, TAU } from '../core/utils.js';

const STRIP_STEP = 144;
const STRIP_LEN = 1008;
const PERIOD = 144;
const STRIP_BACK = 120;

// ---------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------

function ni(geo) {
  return geo.index ? geo.toNonIndexed() : geo;
}
function xf(geo, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  if (sx !== 1 || sy !== 1 || sz !== 1) geo.scale(sx, sy, sz);
  if (rx) geo.rotateX(rx);
  if (rz) geo.rotateZ(rz);
  if (ry) geo.rotateY(ry);
  geo.translate(x, y, z);
  return geo;
}
function box(list, w, h, d, x, y, z, ry = 0, rx = 0, rz = 0) {
  list.push(xf(ni(new THREE.BoxGeometry(w, h, d)), x, y, z, ry, rx, rz));
}
function cyl(list, rt, rb, h, x, y, z, seg = 8, rx = 0, rz = 0, ry = 0, open = false) {
  list.push(xf(ni(new THREE.CylinderGeometry(rt, rb, h, seg, 1, open)), x, y, z, ry, rx, rz));
}
function cone(list, r, h, x, y, z, seg = 7, ry = 0, rz = 0, rx = 0) {
  list.push(xf(ni(new THREE.ConeGeometry(r, h, seg)), x, y, z, ry, rx, rz));
}
function sphere(list, r, x, y, z, ws = 9, hs = 7, sy = 1) {
  list.push(xf(ni(new THREE.SphereGeometry(r, ws, hs)), x, y, z, 0, 0, 0, 1, sy, 1));
}
function quad(list, w, h, x, y, z, rx = -Math.PI / 2, ry = 0) {
  list.push(xf(ni(new THREE.PlaneGeometry(w, h)), x, y, z, ry, rx, 0));
}
function merge(list) {
  if (!list || !list.length) return null;
  const m = mergeGeometries(list, false);
  for (const g of list) g.dispose();
  list.length = 0;
  return m;
}
function addMerged(group, list, material, opts = {}) {
  const geo = merge(list);
  if (!geo) return null;
  const m = new THREE.Mesh(geo, material);
  m.frustumCulled = false;
  if (opts.renderOrder) m.renderOrder = opts.renderOrder;
  group.add(m);
  return m;
}
function towerGeo(list, w, h, d, x, y0, z, ry = 0, unitW = 7, unitH = 4.2) {
  const g = ni(new THREE.BoxGeometry(w, h, d));
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    let u0 = uv.getX(i), v0 = uv.getY(i);
    if (ny > 0.5) {
      uv.setXY(i, u0 * (w / unitW), v0 * (d / unitW));
    } else {
      const hor = nx > 0.5 ? d : w;
      uv.setXY(i, u0 * (hor / unitW), v0 * (h / unitH));
    }
  }
  xf(g, x, y0 + h / 2, z, ry);
  list.push(g);
}

// ---------------------------------------------------------------------------
// World
// ---------------------------------------------------------------------------

export class World {
  constructor({ renderer, scene, biome }) {
    this.renderer = renderer;
    this.scene = scene;
    this.biome = biome;
    this.group = new THREE.Group();
    this.group.name = 'world';
    scene.add(this.group);

    this.lanes = biome.lanes;
    this.laneWidth = biome.laneWidth;
    this.shoulder = biome.shoulder;
    this.roadWidth = biome.lanes * biome.laneWidth + 2 * biome.shoulder;
    this.halfW = this.roadWidth / 2;
    this.wallHalf = this.halfW - 1.02;
    this.isNight = !!biome.night;
    this.time = 0;
    this.rotors = [];
    this.towers = [];
    this.towerSlots = [];
    this.envRT = null;
    this._disposables = [];
    this.sunDir = new THREE.Vector3(...biome.sunPos).normalize();
    this.carZ = 0;
    this._prevCarZ = null;
    this.procSlots = [];
    this.procPool = [];
    this.hazeSlots = [];

    scene.fog = new THREE.FogExp2(new THREE.Color(biome.fogColor), biome.fogDensity);

    this._buildLights();
    this._buildSky();
    this._buildRoad();
    this._buildBackdrop();
    this._markNoShadow();
    this._buildInfra();
    this._buildDecor();
    this._buildProc();
    this._buildAtmos();

    this.update(0, { x: 0, y: 2, z: 0 }, 0, 0);
  }

  laneX(i) {
    return (i + 0.5) * this.laneWidth - (this.lanes * this.laneWidth) / 2;
  }

  _track(obj) {
    this._disposables.push(obj);
    return obj;
  }

  _buildLights() {
    const b = this.biome;
    const hemi = new THREE.HemisphereLight(b.ambientSky, b.ambientGround, b.ambientIntensity * 1.35);
    this.group.add(hemi);
    this.hemi = hemi;
    const sun = new THREE.DirectionalLight(b.sunColor, b.sunIntensity);
    this.sunDir.set(...b.sunPos).normalize();
    sun.position.copy(this.sunDir).multiplyScalar(220);
    // The sun's own shadow map is a tiny placeholder: the CSM system replaces the
    // directional shadow lookup with 3 cascaded PCF maps. It only has to exist so that
    // three.js compiles the shadow sampling path (USE_SHADOWMAP / NUM_DIR_LIGHT_SHADOWS).
    sun.castShadow = b.shadow !== false;
    sun.shadow.mapSize.set(128, 128);
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far = 420;
    sun.shadow.bias = 0;
    sun.shadow.normalBias = 0;
    sun.shadow.autoUpdate = false;
    sun.shadow.needsUpdate = true;
    this.group.add(sun);
    this.group.add(sun.target);
    this.sun = sun;
    // soft fill from behind so car rears and barriers stay readable
    const fillInt = this.isNight ? 0.85 : b.id === 'sunset_overpass' ? 0.9 : 0.7;
    const fill = new THREE.DirectionalLight(b.ambientSky, fillInt);
    fill.position.set(-30, 70, 140);
    this.group.add(fill);
    this.fill = fill;
    if (this.isNight) {
      this.group.add(new THREE.AmbientLight(b.ambientSky, 0.28));
    }
  }

  _markNoShadow() {
    const list = [this.sky, this.sunGlow, this.sunDisc, this.dome, this.mountainRing, this.water];
    if (this.rings) list.push(...this.rings);
    if (this.towerSlots) list.push(...this.towerSlots);
    for (const o of list) {
      if (!o) continue;
      o.traverse((c) => {
        if (c.isMesh) c.userData.noShadow = true;
      });
    }
    if (this.groundGroup) {
      this.groundGroup.traverse((c) => {
        if (c.isMesh) c.userData.noShadowCast = true;
      });
    }
    if (this.road) this.road.userData.noShadowCast = true;
  }

  _buildSky() {
    const b = this.biome;
    const sky = createSky(b);
    const skyMat = new THREE.MeshBasicMaterial({
      map: sky.texture, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: true
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(880, 48, 24), skyMat);
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    this.sky.rotation.y = 0.0;
    this.group.add(this.sky);
    this._track(skyMat);

    // glowing sun disc + halo sprite that tracks the sun direction in the sky
    const glowMat = new THREE.SpriteMaterial({
      map: glowTexture(), color: new THREE.Color(b.sunColor), transparent: true,
      opacity: this.isNight ? 0.3 : 0.9, depthWrite: false, depthTest: true,
      blending: THREE.AdditiveBlending, fog: false
    });
    this._track(glowMat);
    this.sunGlow = new THREE.Sprite(glowMat);
    this.sunGlow.scale.setScalar((118 + 66 * (b.sunGlow ?? 0.8)) * (this.isNight ? 0.7 : 1));
    this.sunGlow.renderOrder = -9;
    this.group.add(this.sunGlow);
    const discMat = new THREE.SpriteMaterial({
      map: glowTexture(), color: new THREE.Color(b.sunColor).lerp(new THREE.Color('#ffffff'), 0.55),
      transparent: true, opacity: this.isNight ? 0.5 : 0.98, depthWrite: false, depthTest: true,
      blending: THREE.AdditiveBlending, fog: false
    });
    this._track(discMat);
    this.sunDisc = new THREE.Sprite(discMat);
    this.sunDisc.scale.setScalar((34 + 22 * (b.sunGlow ?? 0.8)) * (this.isNight ? 0.72 : 1));
    this.sunDisc.renderOrder = -9;
    this.group.add(this.sunDisc);

    const envCanvas = createEnvCanvas(b, sky.canvas);
    this.envRT = makeEnvMap(this.renderer, envCanvas);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = this.isNight ? 0.7 : 0.85;
  }

  _buildRoad() {
    const b = this.biome;
    const rt = createRoadTextures(b);
    this.roadTileM = rt.tileMeters;
    const lenTiles = 40;
    const len = rt.tileMeters * lenTiles; // 720 m
    rt.map.repeat.set(1, lenTiles);
    rt.roughnessMap.repeat.set(1, lenTiles);
    const wet = !!b.wet;
    const roadMat = new THREE.MeshStandardMaterial({
      map: rt.map,
      roughnessMap: rt.roughnessMap,
      roughness: 1.0,
      metalness: wet ? 0.34 : 0.04,
      envMapIntensity: wet ? 1.1 : 0.22,
      color: 0xffffff
    });
    this._track(roadMat);
    const reflTint = wet ? [0.94, 0.98, 1.07]
      : b.id === 'sunset_overpass' ? [1.07, 0.95, 0.83]
        : b.snow ? [0.95, 0.99, 1.05] : [1, 1, 1];
    makeReflectiveMaterial(roadMat, { strength: b.reflStrength ?? 0.4, tint: reflTint });
    this.roadRefl = roadMat.userData.refl;
    const geo = new THREE.PlaneGeometry(this.roadWidth, len, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.road = new THREE.Mesh(geo, roadMat);
    this.road.receiveShadow = true;
    this.road.userData.noShadowCast = true;
    this.road.renderOrder = 0;
    this.group.add(this.road);
    this._track(geo);
    this.roadLen = len;

    // under-shadow edge blend strips so the road doesn't float
    const edgeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(b.fogColor).multiplyScalar(0.28), transparent: true, opacity: 0.85, depthWrite: false });
    this._track(edgeMat);
    for (const s of [-1, 1]) {
      const eg = new THREE.PlaneGeometry(3.2, len);
      eg.rotateX(-Math.PI / 2);
      const em = new THREE.Mesh(eg, edgeMat);
      em.position.set(s * (this.halfW + 1.55), 0.012, 0);
      em.renderOrder = 1;
      this.road.add(em);
      this._track(eg);
    }
  }

  _buildBackdrop() {
    const b = this.biome;
    const id = b.id;

    // ---- far skyline rings ----
    const ringCfg = {
      sunset_overpass: [
        { seed: 3, lit: 0.42, color: '#3b2e4d', warm: 0.9, r: 330, h: 120, rep: 4, fog: true, opacity: 0.95, y: -8 },
        { seed: 8, lit: 0.3, color: '#5a4358', warm: 0.9, r: 520, h: 160, rep: 6, fog: true, opacity: 0.85, y: -14 }
      ],
      metro_night: [
        { seed: 11, lit: 0.82, color: '#04070d', warm: 0.68, r: 300, h: 150, rep: 5, fog: false, opacity: 0.95, y: -6 },
        { seed: 27, lit: 0.62, color: '#060b15', warm: 0.6, r: 470, h: 200, rep: 7, fog: false, opacity: 0.8, y: -10 }
      ],
      bridge_night: [
        { seed: 31, lit: 0.72, color: '#03060c', warm: 0.62, r: 330, h: 150, rep: 5, fog: false, opacity: 0.95, y: -10 },
        { seed: 44, lit: 0.5, color: '#050a13', warm: 0.55, r: 520, h: 190, rep: 7, fog: false, opacity: 0.75, y: -14 }
      ],
      canyon_construction: [{ seed: 5, lit: 0.25, color: '#7a5a45', warm: 0.8, r: 420, h: 100, rep: 6, fog: true, opacity: 0.85, y: -6 }],
      coastal_day: [{ seed: 14, lit: 0.2, color: '#6f8fa8', warm: 0.7, r: 430, h: 110, rep: 6, fog: true, opacity: 0.8, y: -8 }]
    };
    this.rings = [];
    for (const cfg of ringCfg[id] || []) {
      const tex = skylineTexture({ seed: cfg.seed, lit: cfg.lit, color: cfg.color, warm: cfg.warm }).clone();
      tex.wrapS = THREE.RepeatWrapping;
      tex.repeat.set(cfg.rep, 1);
      tex.needsUpdate = true;
      const mat = new THREE.MeshBasicMaterial({
        map: tex, transparent: true, side: THREE.BackSide, depthWrite: false, fog: cfg.fog,
        opacity: cfg.opacity, toneMapped: true
      });
      const geo = new THREE.CylinderGeometry(cfg.r, cfg.r, cfg.h, 64, 1, true);
      const ring = new THREE.Mesh(geo, mat);
      ring.position.y = cfg.y + cfg.h / 2;
      ring.renderOrder = -8;
      ring.frustumCulled = false;
      this.group.add(ring);
      this._track(tex); this._track(mat); this._track(geo);
      this.rings.push(ring);
    }

    // ---- mountains (snow / canyon / coastal) ----
    if (id === 'snow_expressway' || id === 'canyon_construction' || id === 'coastal_day') {
      const cfg = {
        snow_expressway: { rock: '#9fb2c4', snow: '#f2f6fa', count: 22, rMin: 250, rMax: 360, hMin: 60, hMax: 150, seed: 71 },
        canyon_construction: { rock: '#c08552', snow: null, count: 26, rMin: 280, rMax: 400, hMin: 55, hMax: 135, seed: 43 },
        coastal_day: { rock: '#7c9fb5', snow: null, count: 18, rMin: 300, rMax: 420, hMin: 50, hMax: 120, seed: 19 }
      }[id];
      const rng = new Rng(cfg.seed);
      const rockGeos = [];
      const capGeos = [];
      const group = new THREE.Group();
      for (let i = 0; i < cfg.count; i++) {
        const a = (i / cfg.count) * TAU + rng.range(-0.1, 0.1);
        const r = rng.range(cfg.rMin, cfg.rMax);
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        const h = rng.range(cfg.hMin, cfg.hMax);
        const rad = h * rng.range(0.55, 0.85);
        const seg = 5 + rng.int(0, 2);
        const g = ni(new THREE.ConeGeometry(rad, h, seg, 3));
        const pos = g.attributes.position;
        for (let v = 0; v < pos.count; v++) {
          const jitter = 1 + Math.sin(pos.getX(v) * 0.12 + pos.getZ(v) * 0.09 + i) * 0.12;
          pos.setX(v, pos.getX(v) * jitter);
          pos.setZ(v, pos.getZ(v) * jitter);
        }
        g.computeVertexNormals();
        g.translate(x, h / 2 - 4, z);
        rockGeos.push(g);
        if (cfg.snow) {
          const cap = ni(new THREE.ConeGeometry(rad * 0.42, h * 0.34, seg, 1));
          cap.translate(x, h - 4 - h * 0.17, z);
          capGeos.push(cap);
        }
      }
      const rockMat = new THREE.MeshStandardMaterial({ color: cfg.rock, roughness: 0.95, metalness: 0, flatShading: true });
      this._track(rockMat);
      const rm = addMerged(group, rockGeos, rockMat);
      if (rm) rm.renderOrder = -7;
      if (cfg.snow) {
        const snowMat = new THREE.MeshStandardMaterial({ color: cfg.snow, roughness: 0.9, metalness: 0, flatShading: true });
        this._track(snowMat);
        const sm = addMerged(group, capGeos, snowMat);
        if (sm) sm.renderOrder = -7;
      }
      this.mountainRing = group;
      this.group.add(group);
    }

    // ---- ground / water ----
    if (id === 'bridge_night') {
      const wMat = new THREE.MeshStandardMaterial({ color: 0x040a14, metalness: 0.72, roughness: 0.12, envMapIntensity: 1.7 });
      const wGeo = new THREE.PlaneGeometry(1400, 1400);
      wGeo.rotateX(-Math.PI / 2);
      this.water = new THREE.Mesh(wGeo, wMat);
      this.water.position.y = -24;
      this.group.add(this.water);
      this._track(wMat); this._track(wGeo);
    } else {
      const groundCfg = {
        sunset_overpass: { base: '#6b5647', rough: 0.94 },
        snow_expressway: { base: '#e7edf2', rough: 0.9 },
        canyon_construction: { base: '#c3925f', rough: 0.96 },
        metro_night: { base: '#0f1116', rough: 0.6 },
        coastal_day: { base: '#e4cfa4', rough: 0.92 }
      }[id];
      const gMat = new THREE.MeshStandardMaterial({ color: groundCfg.base, roughness: groundCfg.rough, metalness: 0.02 });
      this._track(gMat);
      this.groundGroup = new THREE.Group();
      const gw = 520;
      for (const s of [-1, 1]) {
        const gg = new THREE.PlaneGeometry(gw, 1400);
        gg.rotateX(-Math.PI / 2);
        const gm = new THREE.Mesh(gg, gMat);
        gm.position.set(s * (this.halfW + 2.6 + gw / 2), id === 'coastal_day' && s > 0 ? -1.9 : -0.045, 0);
        this.groundGroup.add(gm);
        this._track(gg);
      }
      this.group.add(this.groundGroup);
      // snow banks / verges texture look: add snow shoulder strip
      if (id === 'snow_expressway') {
        const shoulderMat = new THREE.MeshStandardMaterial({ color: 0xf2f6f9, roughness: 0.92 });
        this._track(shoulderMat);
        for (const s of [-1, 1]) {
          const sg = new THREE.PlaneGeometry(4.5, 1400);
          sg.rotateX(-Math.PI / 2);
          const sm = new THREE.Mesh(sg, shoulderMat);
          sm.position.set(s * (this.halfW + 2.2), 0.004, 0);
          this.groundGroup.add(sm);
          this._track(sg);
        }
      }
      // ocean for coastal
      if (id === 'coastal_day') {
        const wMat = new THREE.MeshStandardMaterial({ color: 0x1a7fa6, metalness: 0.25, roughness: 0.16, envMapIntensity: 1.55 });
        const wGeo = new THREE.PlaneGeometry(600, 1400);
        wGeo.rotateX(-Math.PI / 2);
        this.water = new THREE.Mesh(wGeo, wMat);
        this.water.position.set(this.halfW + 30 + 300, -1.02, 0);
        this.groundGroup.add(this.water);
        this._track(wMat); this._track(wGeo);
        // foam shoreline strip
        const foamMat = new THREE.MeshBasicMaterial({ color: 0xeaf6fa, transparent: true, opacity: 0.55, depthWrite: false });
        const fGeo = new THREE.PlaneGeometry(1.4, 1400);
        fGeo.rotateX(-Math.PI / 2);
        const foam = new THREE.Mesh(fGeo, foamMat);
        foam.position.set(this.halfW + 29.6, -0.95, 0);
        this.groundGroup.add(foam);
        this._track(foamMat); this._track(fGeo);
      }
    }

    // ---- dynamic landmarks placed at fixed world z (stationary, hidden in fog until passed) ----
    if (id === 'snow_expressway') this._buildDome();
    if (id === 'bridge_night') this._buildBridgeTowers();
  }

  _buildDome() {
    const g = new THREE.Group();
    const shellMat = new THREE.MeshStandardMaterial({ color: 0xdde7ee, roughness: 0.42, metalness: 0.35, flatShading: true, envMapIntensity: 0.8 });
    this._track(shellMat);
    const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(42, 1), shellMat);
    this._track(shell.geometry);
    shell.scale.y = 0.72;
    g.add(shell);
    const wireMat = new THREE.LineBasicMaterial({ color: 0x5c7186, transparent: true, opacity: 0.85 });
    this._track(wireMat);
    const wireGeo = new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(42.1, 1));
    const wire = new THREE.LineSegments(wireGeo, wireMat);
    wire.scale.y = 0.72;
    g.add(wire);
    this._track(wireGeo);
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x8fa0ae, roughness: 0.8 });
    this._track(baseMat);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(45, 47, 6, 24), baseMat);
    base.position.y = -2;
    g.add(base);
    this._track(base.geometry);
    g.position.set(-92, 0, -260);
    g.rotation.y = 0.6;
    this.group.add(g);
    this.dome = g;
  }

  _buildBridgeTowers() {
    const mk = () => {
      const g = new THREE.Group();
      const conc = [];
      const metal = [];
      const red = [];
      const tw = 2.2;
      const topY = 56;
      // A-frame legs
      for (const s of [-1, 1]) {
        box(conc, 2.6, 60, 2.8, s * (this.halfW + 4.6), 25, 0, 0, 0, s * -0.105);
        box(conc, 2.0, 1.1, 2.2, s * (this.halfW + 4.0), 22, 0);
        box(conc, 2.0, 1.1, 2.2, s * (this.halfW + 2.6), 44, 0);
      }
      box(conc, this.halfW * 2 + 8, 2.4, 3.2, 0, topY - 2, 0);
      box(conc, this.halfW * 2 + 4, 1.2, 2.6, 0, 8, 0);
      box(conc, this.halfW * 2 + 14, 2.6, 6.0, 0, -1.2, 0);
      // supports / piers
      for (const s of [-1, 1]) {
        box(conc, 3.4, 24, 4.2, s * (this.halfW + 0.6), -12, 0);
      }
      // towers under-deck beams
      box(conc, this.halfW * 2 + 16, 1.4, 4.2, 0, -2.6, 0);
      // beacons
      for (const s of [-1, 1]) box(red, 0.5, 0.5, 0.5, s * (this.halfW + 0.3), topY + 1.2, 0);
      const cMat = this._track(new THREE.MeshStandardMaterial({ color: 0x596272, roughness: 0.72, metalness: 0.25 }));
      const mM = this._track(new THREE.MeshStandardMaterial({ color: 0x7b8798, roughness: 0.4, metalness: 0.8 }));
      const rM = this._track(new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2a2a').multiplyScalar(2.4), toneMapped: true, fog: false }));
      addMerged(g, conc, cMat);
      addMerged(g, metal, mM);
      addMerged(g, red, rM);

      // stay cables + lights
      const pts = [];
      const lights = [];
      const topXs = [-1, 1];
      for (const s of [-1, 1]) {
        for (let i = 0; i < 7; i++) {
          for (const dir of [-1, 1]) {
            const deckZ = dir * (10 + i * 8.5);
            const deckX = s * (this.halfW + 0.15);
            const topX = s * (this.halfW + 0.25);
            const topYy = topY - 3 - i * 0.4;
            const N = 10;
            for (let k = 0; k < N; k++) {
              const t0 = k / N;
              const t1 = (k + 1) / N;
              const cat = (t) => {
                const sag = Math.sin(t * Math.PI) * 1.6;
                return [lerp(topX, deckX, t), lerp(topYy, 0.6, t) - sag, lerp(0, deckZ, t)];
              };
              const a = cat(t0), b = cat(t1);
              pts.push(a[0], a[1], a[2], b[0], b[1], b[2]);
              if (k % 2 === 0) lights.push(a[0], a[1], a[2], 1.0, 0.94, 0.82);
            }
          }
        }
      }
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const lm = this._track(new THREE.LineBasicMaterial({ color: 0xaebdd6, transparent: true, opacity: 0.5 }));
      const lines = new THREE.LineSegments(lg, lm);
      lines.frustumCulled = false;
      g.add(lines);
      this._track(lg);
      const pgeo = new THREE.BufferGeometry();
      pgeo.setAttribute('position', new THREE.Float32BufferAttribute(lights, 3));
      const pmat = new THREE.PointsMaterial({
        map: glowTexture(),
        color: 0xfff0d2, size: 2.3, sizeAttenuation: true, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.95, fog: false
      });
      const ptsm = new THREE.Points(pgeo, pmat);
      ptsm.frustumCulled = false;
      ptsm.renderOrder = 6;
      g.add(ptsm);
      this._track(pgeo); this._track(pmat);
      return g;
    };
    const template = mk();
    this.towerSlots = [];
    for (let i = 0; i < 5; i++) {
      const c = i === 0 ? template : template.clone(true);
      c.visible = false;
      this.group.add(c);
      this.towerSlots.push(c);
    }
  }

  _buildInfra() {
    const b = this.biome;
    const id = b.id;
    const halfW = this.halfW;
    const H = STRIP_LEN;
    const group = new THREE.Group();
    group.name = 'infra';
    this.strip = group;
    this.group.add(group);

    const concreteList = [];
    const metalList = [];
    const lampList = [];
    const glowList = [];
    const streakList = [];
    const redList = [];
    const whiteList = [];

    const concreteBase = {
      sunset_overpass: '#9b9184', snow_expressway: '#8d98a4', canyon_construction: '#b7aa97',
      metro_night: '#454b56', coastal_day: '#d2cabb', bridge_night: '#57606e'
    }[id];
    const concreteMat = this._track(mats.concrete(concreteBase, 5, [1, 1]));
    const metalMat = this._track(new THREE.MeshStandardMaterial({ color: 0x4c525c, metalness: 0.82, roughness: 0.42, envMapIntensity: 0.9 }));

    const lampColor = {
      sunset_overpass: '#ffbe78', snow_expressway: '#dfeaff', canyon_construction: '#fff0d0',
      metro_night: '#ffb060', coastal_day: '#fff4e0', bridge_night: '#dfe9ff'
    }[id];
    const lampsOn = id !== 'snow_expressway' && id !== 'canyon_construction' && id !== 'coastal_day';

    // ---- barriers / guardrails ----
    const style = id === 'snow_expressway' ? 'guard' : id === 'bridge_night' ? 'parapet' : 'jersey';
    if (style === 'jersey') {
      for (let z = 2; z < H; z += 4) {
        for (const s of [-1, 1]) {
          const x = s * (halfW + 0.28);
          box(concreteList, 0.66, 0.32, 3.9, x, 0.16, z);
          box(concreteList, 0.34, 0.64, 3.9, x, 0.64, z);
        }
      }
    } else if (style === 'guard') {
      for (let z = 2; z < H; z += 4) {
        for (const s of [-1, 1]) {
          const x = s * (halfW + 0.42);
          box(metalList, 0.1, 0.78, 0.14, x, 0.39, z - 1.8);
          box(metalList, 0.08, 0.3, 3.98, x, 0.66, z);
        }
      }
    } else {
      for (let z = 2; z < H; z += 4) {
        for (const s of [-1, 1]) {
          const x = s * (halfW + 0.3);
          box(concreteList, 0.52, 0.5, 3.96, x, 0.25, z);
          box(metalList, 0.07, 0.07, 3.98, x, 1.08, z + 2);
          box(metalList, 0.09, 0.56, 0.09, x, 0.78, z - 1.95);
        }
      }
      // deck slab + girders + piers
      box(concreteList, this.roadWidth + 3.4, 1.5, H, 0, -0.79, H / 2);
      for (const s of [-1, 1]) {
        box(concreteList, 0.5, 1.2, H, s * (halfW + 1.55), -0.45, H / 2);
        box(concreteList, 3.2, 22, 4.6, s * (halfW - 0.6), -11.5, 0);
      }
      for (let z = 0; z < H; z += 72) {
        for (const s of [-1, 1]) box(concreteList, 3.0, 23, 4.4, s * (halfW - 0.9), -12.1, z + 36);
      }
    }

    // ---- lamps (period 36 m, alternating sides) ----
    const nLamps = H / 36;
    for (let n = 0; n < nLamps; n++) {
      const z = 18 + n * 36;
      const s = n % 2 === 0 ? -1 : 1;
      const px = s * (halfW + 1.55);
      cyl(metalList, 0.075, 0.12, 8.6, px, 4.3, z, 7);
      box(metalList, 2.5, 0.09, 0.12, px - s * 1.15, 8.62, z);
      box(metalList, 0.9, 0.12, 0.34, px - s * 2.25, 8.5, z);
      if (lampsOn) {
        box(lampList, 0.72, 0.07, 0.26, px - s * 2.25, 8.42, z);
        const lx = px - s * 2.25;
        // glow pool on road + wet streak
        quad(glowList, 9.5, 17, clamp(lx, -halfW + 2, halfW - 2), 0.035, z);
        if (b.wet) quad(streakList, 2.4, 11, clamp(lx, -halfW + 1.5, halfW - 1.5), 0.042, z + 1.5);
        // barrier reflectors
        for (const rs of [-1, 1]) {
          const rx = rs * (halfW + 0.03);
          for (const dz of [-12, 0, 12]) {
            if (style === 'guard') {
              box(lampList, 0.05, 0.1, 0.18, rs * (halfW + 0.35), 0.76, z + dz);
            } else {
              box(lampList, 0.05, 0.12, 0.2, rx, style === 'parapet' ? 0.42 : 0.72, z + dz);
            }
          }
        }
      }
    }

    // ---- billboards: 1 per 144 m period, alternating sides ----
    this.billboardMats = [];
    const bbGeo = new THREE.PlaneGeometry(11.2, 4.2);
    this._track(bbGeo);
    for (let p = 0; p < H / PERIOD; p++) {
      const z = 100 + p * PERIOD;
      const s = p % 2 === 0 ? 1 : -1;
      const x = s * (halfW + 5.4);
      const ry = -s * 0.3;
      const idx = (p * 3 + (id.length % 5)) % 7;
      const tex = billboardTexture(idx);
      const panelMat = this._track(new THREE.MeshBasicMaterial({ map: tex, toneMapped: true, fog: true }));
      const panel = new THREE.Mesh(bbGeo, panelMat);
      panel.position.set(x, 7.7, z);
      panel.rotation.y = ry;
      group.add(panel);
      const pz = Math.cos(ry), pxr = Math.sin(ry);
      // frame + posts (build in local then rotate around y at (x,z))
      const localFrame = [];
      box(localFrame, 11.8, 4.7, 0.22, 0, 7.7, -0.16);
      for (const lx of [-3.6, 3.6]) box(localFrame, 0.38, 5.6, 0.38, lx, 2.8, -0.2);
      for (const lx of [-2.2, 2.2]) box(localFrame, 0.2, 0.2, 0.2, lx, 9.7, 0.2);
      for (const g of localFrame) {
        g.rotateY(ry);
        g.translate(x, 0, z);
        metalList.push(g);
      }
      void pz; void pxr;
    }

    // ---- bridge towers (dynamic, fixed world z) ----
    this.concreteMat = concreteMat;
    this.metalMat = metalMat;
    this.lampColor = lampColor;
    this.stripMeshes = {};

    this.stripMeshes.concrete = addMerged(group, concreteList, concreteMat);
    this.stripMeshes.metal = addMerged(group, metalList, metalMat);
    if (lampList.length) {
      const lm = this._track(mats.lamp(lampColor, 2.5));
      this.stripMeshes.lamps = addMerged(group, lampList, lm);
    }
    if (glowList.length) {
      const gm = this._track(mats.lightPool(lampColor));
      gm.opacity = 0.42;
      this.stripMeshes.glow = addMerged(group, glowList, gm, { renderOrder: 3 });
    }
    if (streakList.length) {
      const sm = this._track(mats.streak(lampColor, 0.42));
      this.stripMeshes.streak = addMerged(group, streakList, sm, { renderOrder: 3 });
    }
    void redList; void whiteList;
    for (const k of Object.keys(this.stripMeshes)) {
      if (this.stripMeshes[k]) this.stripMeshes[k].frustumCulled = false;
    }
  }

  _buildDecor() {
    const id = this.biome.id;
    if (id === 'sunset_overpass') this._decorSunset();
    else if (id === 'snow_expressway') this._decorSnow();
    else if (id === 'canyon_construction') this._decorCanyon();
    else if (id === 'metro_night') this._decorMetro();
    else if (id === 'coastal_day') this._decorCoastal();
    else if (id === 'bridge_night') this._decorBridge();
  }

  // ---------- shared decor helpers ----------
  _facadeMat(opts) {
    const ft = requireFacade(opts);
    const m = new THREE.MeshStandardMaterial({
      map: ft.map,
      emissiveMap: opts.night ? ft.emissive : null,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: opts.night ? 0.6 : 0,
      roughness: 0.56,
      metalness: 0.08,
      envMapIntensity: 0.5
    });
    return this._track(m);
  }

  _addDecorList(group, list, mat, renderOrder = 0) {
    const m = addMerged(group, list, mat, { renderOrder });
    if (m) m.frustumCulled = false;
    return m;
  }

  // ======================================================================
  // SUNSET OVERPASS
  // ======================================================================
  _decorSunset() {
    const g = new THREE.Group();
    this.strip.add(g);
    const rng = new Rng(101);
    const halfW = this.halfW;
    const H = STRIP_LEN;

    const facadeA = this._facadeMat({ night: false, base: '#93806f', seed: 3, lit: 0.2, warm: 0.8, glass: '#5f7488' });
    const facadeB = this._facadeMat({ night: false, base: '#7f766e', seed: 9, lit: 0.25, warm: 0.8, glass: '#6a7b8c' });
    const bA = [], bB = [], roof = [], conc = [], trees = [], trunks = [], accents = [], warmGlow = [];

    // low/mid-rise blocks set back from the road
    for (let p = 0; p < 7; p++) {
      const z0 = p * PERIOD;
      for (const s of [-1, 1]) {
        let z = z0 + rng.range(4, 16);
        while (z < z0 + PERIOD - 8) {
          const w = rng.range(9, 18);
          const d = rng.range(10, 18);
          const h = rng.range(6, 22) * (rng.chance(0.15) ? 1.5 : 1);
          const x = s * (halfW + 15 + rng.range(0, 16) + d / 2);
          const list = rng.chance(0.5) ? bA : bB;
          towerGeo(list, w, h, d, x, 0, z + d / 2, 0, 6, 4);
          box(roof, w + 0.6, 0.5, d + 0.6, x, h + 0.25, z + d / 2);
          if (rng.chance(0.4)) box(roof, 2.2, 1.1, 2.6, x + rng.range(-2, 2), h + 1.05, z + d / 2 + rng.range(-2, 2));
          z += d + rng.range(3, 9);
        }
      }
    }

    // concrete overpass ramps crossing above the highway (one complex per period)
    for (let p = 0; p < 7; p++) {
      const zc = p * PERIOD + 64 + rng.range(-10, 10);
      const ry = (p % 2 === 0 ? 1 : -1) * rng.range(0.22, 0.42);
      const span = 120;
      const y = 10.2 + rng.range(-0.5, 1.2);
      const cr = Math.cos(ry), sr = Math.sin(ry);
      conc.push(xf(ni(new THREE.BoxGeometry(span, 1.5, 9.2)), 0, y, zc, ry));
      conc.push(xf(ni(new THREE.BoxGeometry(span, 0.55, 0.35)), 0, y + 0.95, zc + 4.4 * cr, ry, 0, 0));
      conc.push(xf(ni(new THREE.BoxGeometry(span, 0.55, 0.35)), 0, y + 0.95, zc - 4.4 * cr, ry, 0, 0));
      // support piers: just outside the barriers + far out
      const near = (halfW + 5.0) / Math.max(0.7, Math.abs(cr));
      for (const off of [-near, near, -46, 46]) {
        const px = off * cr;
        const pz = zc - off * sr;
        box(conc, 1.9, y - 0.8, 2.5, px, (y - 1.55) / 2, pz);
        box(conc, 3.2, 0.7, 2.9, px, y - 1.15, pz);
      }
      // warm sodium strip lights under the deck edge
      for (const off of [-40, -20, 0, 20, 40]) {
        const lx = off * cr;
        const lz = zc - off * sr;
        box(accents, 0.7, 0.12, 0.3, lx, y - 0.86, lz + 3.6);
        quad(warmGlow, 6, 9, lx, 0.05, lz + 3.6);
      }
      // a second smaller ramp on alternate periods
      if (p % 2 === 1) {
        const zc2 = zc - 28;
        const ry2 = -ry * 1.25;
        const cr2 = Math.cos(ry2), sr2 = Math.sin(ry2);
        conc.push(xf(ni(new THREE.BoxGeometry(104, 1.3, 8.2)), 0, y + 3.4, zc2, ry2));
        conc.push(xf(ni(new THREE.BoxGeometry(104, 0.5, 0.32)), 0, y + 4.25, zc2 + 3.9 * cr2, ry2));
        conc.push(xf(ni(new THREE.BoxGeometry(104, 0.5, 0.32)), 0, y + 4.25, zc2 - 3.9 * cr2, ry2));
        for (const off of [-38, 38]) {
          box(conc, 1.7, y + 2.6, 2.2, off * cr2, (y + 2.6) / 2, zc2 - off * sr2);
        }
      }
    }

    // silhouette trees (cypress + canopy)
    for (let i = 0; i < 96; i++) {
      const z = rng.range(0, H);
      const s = rng.sign();
      const x = s * (halfW + rng.range(4.2, 12.5));
      const h = rng.range(3.4, 6.6);
      const tall = rng.chance(0.45);
      cyl(trunks, 0.13, 0.18, h * 0.42, x, h * 0.21, z, 6);
      if (tall) {
        cone(trees, rng.range(0.8, 1.15), h * 0.95, x, h * 0.42 + h * 0.46, z, 9, rng.range(0, 3));
      } else {
        sphere(trees, rng.range(1.3, 2.0), x, h * 0.72, z, 9, 6, 0.82);
        sphere(trees, rng.range(0.9, 1.35), x + rng.range(-0.9, 0.9), h * 0.9, z + rng.range(-0.9, 0.9), 8, 5, 0.8);
      }
    }

    const mFacadeA = facadeA, mFacadeB = facadeB;
    const roofMat = this._track(new THREE.MeshStandardMaterial({ color: 0x51443d, roughness: 0.9 }));
    const treeMat = this._track(new THREE.MeshStandardMaterial({ color: 0x3c372f, roughness: 0.95, flatShading: true }));
    const trunkMat = this._track(new THREE.MeshStandardMaterial({ color: 0x352a23, roughness: 0.95 }));
    const accentMat = this._track(mats.lamp('#ffb468', 2.2));
    const glowMat = this._track(mats.lightPool('#ff9e55'));
    glowMat.opacity = 0.34;
    this._addDecorList(g, bA, mFacadeA);
    this._addDecorList(g, bB, mFacadeB);
    this._addDecorList(g, roof, roofMat);
    this._addDecorList(g, conc, this.concreteMat);
    this._addDecorList(g, trees, treeMat);
    this._addDecorList(g, trunks, trunkMat);
    this._addDecorList(g, accents, accentMat);
    this._addDecorList(g, warmGlow, glowMat, 3);
  }

  // ======================================================================
  // SNOW EXPRESSWAY
  // ======================================================================
  _decorSnow() {
    const g = new THREE.Group();
    this.strip.add(g);
    const rng = new Rng(202);
    const halfW = this.halfW;
    const H = STRIP_LEN;

    const facade = this._facadeMat({ night: false, base: '#93a4b5', seed: 4, lit: 0.1, warm: 0.35, glass: '#a9c1d6' });
    const blds = [], roofs = [], pines = [], caps = [], banks = [], panels = [], posts = [], conMet = [];
    const snowMat = this._track(new THREE.MeshStandardMaterial({ color: 0xeef3f7, roughness: 0.88, flatShading: true }));
    const pineMat = this._track(new THREE.MeshStandardMaterial({ color: 0x2a453c, roughness: 0.92, flatShading: true }));
    const barkMat = this._track(new THREE.MeshStandardMaterial({ color: 0x3d2f2a, roughness: 0.95 }));
    const panelMat = this._track(new THREE.MeshStandardMaterial({ color: 0x7d93a8, roughness: 0.6, metalness: 0.25, side: THREE.DoubleSide }));

    // monolith office towers
    for (let p = 0; p < 7; p++) {
      const z0 = p * PERIOD;
      for (const s of [-1, 1]) {
        for (let i = 0; i < 2; i++) {
          if (rng.chance(0.3)) { rng.next(); continue; }
          const w = rng.range(12, 19);
          const d = rng.range(12, 20);
          const h = rng.range(24, 62);
          const x = s * (halfW + 26 + rng.range(0, 22) + d / 2);
          const z = z0 + rng.range(12, PERIOD - 14);
          towerGeo(blds, w, h, d, x, 0, z, 0, 6, 3.8);
          box(roofs, w + 0.8, 0.7, d + 0.8, x, h + 0.35, z);
          box(roofs, w * 0.5, 0.8, d * 0.4, x, h + 0.95, z);
        }
      }
    }

    // snow pines
    for (let i = 0; i < 110; i++) {
      const z = rng.range(0, H);
      const s = rng.sign();
      const far = rng.chance(0.35);
      const x = s * (halfW + (far ? rng.range(12, 34) : rng.range(5.5, 11)));
      const h = rng.range(4.5, 10);
      cyl(conMet, 0.16, 0.24, h * 0.35, x, h * 0.175, z, 6);
      const tiers = 3;
      for (let t = 0; t < tiers; t++) {
        const k = t / tiers;
        const rad = lerp(h * 0.3, h * 0.12, k);
        const y = h * (0.3 + k * 0.48);
        cone(pines, rad, h * 0.42, x, y + h * 0.1, z, 7, rng.range(0, 3));
        cone(caps, rad * 0.82, h * 0.2, x, y + h * 0.24, z, 7, rng.range(0, 3));
      }
    }
    // snowbanks along shoulders
    for (let i = 0; i < 130; i++) {
      const z = rng.range(0, H);
      const s = rng.sign();
      const x = s * (halfW + rng.range(1.0, 2.6));
      const r = rng.range(1.0, 2.2);
      sphere(banks, r, x, 0.1, z, 8, 5, rng.range(0.28, 0.42));
    }
    // sound barrier sections
    for (let p = 0; p < 7; p++) {
      const s = p % 2 === 0 ? -1 : 1;
      const z0 = p * PERIOD + 22;
      const len = 64;
      for (let z = 0; z < len; z += 4) {
        box(panels, 0.16, 4.0, 3.9, s * (halfW + 2.6), 2.0, z0 + z);
        box(posts, 0.24, 4.4, 0.2, s * (halfW + 2.6), 2.2, z0 + z - 1.95);
      }
      box(posts, 0.3, 0.22, len, s * (halfW + 2.6), 4.1, z0 + len / 2);
    }

    this._addDecorList(g, blds, facade);
    const snowFlat = this._track(new THREE.MeshStandardMaterial({ color: 0xf1f5f8, roughness: 0.85 }));
    this._addDecorList(g, roofs, snowFlat);
    this._addDecorList(g, pines, pineMat);
    this._addDecorList(g, caps, snowMat);
    this._addDecorList(g, banks, snowMat);
    this._addDecorList(g, panels, panelMat);
    this._addDecorList(g, posts, this._track(new THREE.MeshStandardMaterial({ color: 0x5a6673, metalness: 0.6, roughness: 0.5 })));
    this._addDecorList(g, conMet, barkMat);

    // wind turbines (dynamic rotors)
    const towerMat = this._track(new THREE.MeshStandardMaterial({ color: 0xd7dfe6, roughness: 0.55, metalness: 0.2 }));
    const bladeMat = this._track(new THREE.MeshStandardMaterial({ color: 0xeef3f7, roughness: 0.5, metalness: 0.1 }));
    for (let i = 0; i < 4; i++) {
      const z = 26 + i * 252;
      const s = i % 2 === 0 ? 1 : -1;
      const x = s * (halfW + 52 + (i % 2) * 14);
      const tg = [];
      cyl(tg, 0.55, 1.15, 46, 0, 23, 0, 10);
      box(tg, 1.4, 1.2, 3.2, 0, 46, -0.6);
      const tm = new THREE.Mesh(merge(tg), towerMat);
      tm.position.set(x, 0, z);
      g.add(tm);
      const rg = new THREE.Group();
      const blades = [];
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * TAU;
        const bl = new THREE.BoxGeometry(0.75, 15.5, 0.24);
        bl.translate(0, 8.6, 0);
        bl.rotateZ(a);
        blades.push(ni(bl));
      }
      cyl(blades, 0.55, 0.55, 0.9, 0, 0, 0, 10, Math.PI / 2);
      const rm = new THREE.Mesh(merge(blades), bladeMat);
      rg.add(rm);
      rg.position.set(x, 46, z - 2.1);
      g.add(rg);
      this.rotors.push({ rotor: rg, speed: 0.5 + (i % 3) * 0.16 });
    }
  }

  // ======================================================================
  // CANYON CONSTRUCTION
  // ======================================================================
  _decorCanyon() {
    const g = new THREE.Group();
    this.strip.add(g);
    const rng = new Rng(303);
    const halfW = this.halfW;
    const H = STRIP_LEN;

    const rockA = [], rockB = [], blds = [], roofs = [], craneM = [], craneY = [], barrels = [], signs = [], sandMatList = [];
    const rockMatA = this._track(new THREE.MeshStandardMaterial({ color: 0xb47a4a, roughness: 0.96, metalness: 0, flatShading: true }));
    const rockMatB = this._track(new THREE.MeshStandardMaterial({ color: 0xca9663, roughness: 0.96, metalness: 0, flatShading: true }));
    const facade = this._facadeMat({ night: false, base: '#a3a39a', seed: 12, lit: 0.05, warm: 0.5, glass: '#5f666d' });
    const craneMat = this._track(mats.concrete('#c7c2b6', 11, [1, 1]));
    const yellowMat = this._track(new THREE.MeshStandardMaterial({ color: 0xe8b21c, roughness: 0.5, metalness: 0.3 }));
    const barrelMat = this._track(new THREE.MeshStandardMaterial({ color: 0xe2621e, roughness: 0.6 }));
    const whiteMat = this._track(new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.7 }));

    // canyon rock cliffs (both sides, chunky low-poly formations)
    for (let p = 0; p < 7; p++) {
      const z0 = p * PERIOD;
      for (const s of [-1, 1]) {
        for (let z = z0; z < z0 + PERIOD; z += rng.range(9, 15)) {
          const n = rng.int(2, 4);
          for (let k = 0; k < n; k++) {
            const list = rng.chance(0.5) ? rockA : rockB;
            const rad = rng.range(5, 13);
            const h = rng.range(10, 34) * (k === 0 ? 1 : 0.6);
            const x = s * (halfW + 13 + k * rng.range(5, 9) + rng.range(0, 5));
            const geo = ni(new THREE.IcosahedronGeometry(1, 0));
            const pos = geo.attributes.position;
            for (let v = 0; v < pos.count; v++) {
              const jx = 1 + Math.sin(v * 2.1 + z + k) * 0.16;
              const jy = 1 + Math.cos(v * 1.7 + s + k) * 0.2;
              pos.setXYZ(v, pos.getX(v) * rad * jx, pos.getY(v) * h * 0.62 * jy, pos.getZ(v) * rad * rng.range(0.85, 1.15));
            }
            geo.computeVertexNormals();
            geo.rotateY(rng.range(0, 3));
            geo.translate(x, h * 0.36, z + rng.range(-3, 3));
            list.push(geo);
          }
        }
      }
    }

    // half-built concrete towers + tower cranes
    for (let p = 0; p < 7; p++) {
      const z0 = p * PERIOD;
      for (const s of [-1, 1]) {
        for (let i = 0; i < 2; i++) {
          const w = rng.range(11, 16);
          const d = rng.range(11, 16);
          const h = rng.range(16, 44);
          const x = s * (halfW + 40 + rng.range(0, 18) + d / 2);
          const z = z0 + rng.range(14, PERIOD - 16);
          towerGeo(blds, w, h, d, x, 0, z, 0, 5, 3.6);
          // exposed rebar columns on top
          for (const cx of [-w * 0.32, w * 0.32]) {
            for (const cz of [-d * 0.32, d * 0.32]) {
              cyl(roofs, 0.22, 0.24, rng.range(2.2, 4.5), x + cx, h + 1.4, z + cz, 5);
            }
          }
          if (rng.chance(0.75)) {
            const ch = h + rng.range(16, 24);
            cyl(craneM, 0.55, 0.6, ch, x + w * 0.2, ch / 2, z + d * 0.2, 6);
            // jib
            box(yellowMat, 30, 0.75, 0.75, x + w * 0.2 + rng.range(6, 10), ch + 0.2, z + d * 0.2, rng.range(-0.6, 0.6));
            box(yellowMat, 9, 0.8, 0.8, x + w * 0.2 - 6, ch + 0.2, z + d * 0.2, 0.8);
            box(craneM, 2.4, 2.2, 2.0, x + w * 0.2, ch - 1.2, z + d * 0.2);
            // cable lines
            box(yellowMat, 0.09, 13, 0.09, x + w * 0.2 + 12, ch - 6, z + d * 0.2 + 4, 0.4, 0.35);
          }
        }
      }
    }

    // roadside: barrels, chevron boards
    for (let i = 0; i < 54; i++) {
      const z = rng.range(4, H - 4);
      const s = rng.sign();
      const x = s * (halfW + rng.range(0.9, 1.5));
      cyl(barrels, 0.32, 0.38, 0.95, x, 0.48, z, 9);
      cyl(barrels, 0.39, 0.39, 0.14, x, 0.38, z, 9);
      cyl(barrels, 0.39, 0.39, 0.14, x, 0.74, z, 9);
    }
    for (let p = 0; p < 7; p++) {
      const z = p * PERIOD + 70;
      const s = p % 2 === 0 ? -1 : 1;
      box(signs, 0.14, 2.2, 0.14, s * (halfW + 1.6), 1.1, z);
      box(whiteMat, 1.9, 1.1, 0.12, s * (halfW + 1.25), 2.2, z, -s * 0.5);
    }

    this._addDecorList(g, rockA, rockMatA);
    this._addDecorList(g, rockB, rockMatB);
    this._addDecorList(g, blds, facade);
    this._addDecorList(g, roofs, this._track(new THREE.MeshStandardMaterial({ color: 0x4f4a44, metalness: 0.5, roughness: 0.6 })));
    this._addDecorList(g, craneM, craneMat);
    this._addDecorList(g, craneY, yellowMat);
    this._addDecorList(g, barrels, barrelMat);
    this._addDecorList(g, signs, whiteMat);
    void sandMatList;
  }

  // ======================================================================
  // METRO NIGHT
  // ======================================================================
  _decorMetro() {
    const g = new THREE.Group();
    this.strip.add(g);
    const rng = new Rng(404);
    const halfW = this.halfW;
    const H = STRIP_LEN;

    const fA = [], fB = [], neonAmber = [], neonCyan = [], neonPink = [], neonPurple = [], redBeacons = [], podium = [], roof = [];
    const neonMap = { amber: neonAmber, cyan: neonCyan, pink: neonPink, purple: neonPurple };
    const neonColors = ['amber', 'amber', 'amber', 'cyan', 'amber', 'cyan'];
    const facadeA = this._facadeMat({ night: true, base: '#1b202b', seed: 21, lit: 0.64, warm: 0.78, glass: '#3a4c6c' });
    const facadeB = this._facadeMat({ night: true, base: '#21252f', seed: 33, lit: 0.52, warm: 0.72, glass: '#44577a' });

    for (let p = 0; p < 7; p++) {
      const z0 = p * PERIOD;
      for (const s of [-1, 1]) {
        let z = z0 + rng.range(0, 6);
        while (z < z0 + PERIOD - 6) {
          const w = rng.range(12, 22);
          const d = rng.range(14, 26);
          const h = rng.range(28, 96) * (rng.chance(0.18) ? 1.35 : 1);
          const x = s * (halfW + 9 + rng.range(0, 10) + d / 2);
          const zc = z + d / 2;
          const list = rng.chance(0.5) ? fA : fB;
          towerGeo(list, w, h, d, x, 0, zc, 0, 6.5, 3.6);
          // roof cap + mechanical box
          box(roof, w * 0.96, 1.2, d * 0.96, x, h + 0.6, zc);
          box(roof, w * 0.4, 3.2, d * 0.4, x, h + 2.6, zc);
          // red beacon on tall ones
          if (h > 55) box(redBeacons, 0.4, 0.4, 0.4, x, h + 4.5, zc);
          // slim vertical light fin on a few towers
          if (rng.chance(0.2)) {
            const key = rng.chance(0.8) ? 'amber' : 'cyan';
            const edgeX = x - s * (w / 2 + 0.25);
            const colH = rng.range(10, Math.min(h * 0.45, 28));
            box(neonMap[key], 0.16, colH, 0.34, edgeX, rng.range(12, 18) + colH / 2, zc + rng.range(-d * 0.35, d * 0.35));
          }
          // storefront podium + warm fascia strip
          box(podium, 0.5, 4.2, d * 0.92, s * (halfW + 4.0), 2.1, zc);
          if (rng.chance(0.42)) {
            const key = rng.chance(0.75) ? 'amber' : 'cyan';
            box(neonMap[key], 0.1, 0.2, d * 0.8, s * (halfW + 3.7), rng.range(3.0, 3.7), zc);
          }
          z += d + rng.range(0.8, 3.0);
        }
      }
    }

    // street-level retaining walls along the road (continuous)
    for (let z = 0; z < H; z += 12) {
      for (const s of [-1, 1]) {
        box(podium, 0.6, 2.6, 11.9, s * (halfW + 4.3), 1.3, z + 6);
      }
    }

    this._addDecorList(g, fA, facadeA);
    this._addDecorList(g, fB, facadeB);
    this._addDecorList(g, roof, this._track(new THREE.MeshStandardMaterial({ color: 0x14161c, roughness: 0.85 })));
    this._addDecorList(g, podium, this._track(mats.concrete('#3c4049', 7, [1, 1])));
    this._addDecorList(g, neonAmber, this._track(mats.lamp('#ffb35a', 1.9)));
    this._addDecorList(g, neonCyan, this._track(mats.lamp('#5fd6f2', 1.6)));
    this._addDecorList(g, neonPink, this._track(mats.lamp('#ff4d86', 1.4)));
    this._addDecorList(g, neonPurple, this._track(mats.lamp('#8b5cf6', 1.4)));
    this._addDecorList(g, redBeacons, this._track(mats.lamp('#ff2a2a', 2.8)));
  }

  // ======================================================================
  // COSTA PALMA (coastal day)
  // ======================================================================
  _decorCoastal() {
    const g = new THREE.Group();
    this.strip.add(g);
    const rng = new Rng(505);
    const halfW = this.halfW;
    const H = STRIP_LEN;

    const stuccoA = [], stuccoB = [], roofs = [], trunks = [], fronds = [], fronds2 = [], accents = [], huts = [];
    const facadeA = this._facadeMat({ night: false, base: '#dcb488', seed: 41, lit: 0.1, warm: 0.8, glass: '#6e98b2' });
    const facadeB = this._facadeMat({ night: false, base: '#d6c9b2', seed: 47, lit: 0.1, warm: 0.8, glass: '#7aa4bc' });
    const roofMat = this._track(new THREE.MeshStandardMaterial({ color: 0xc26a44, roughness: 0.85 }));
    const trunkMat = this._track(new THREE.MeshStandardMaterial({ color: 0x8b7355, roughness: 0.92 }));
    const frondMat = this._track(new THREE.MeshStandardMaterial({ color: 0x3f8f4f, roughness: 0.85, flatShading: true }));
    const frondMat2 = this._track(new THREE.MeshStandardMaterial({ color: 0x5aa35c, roughness: 0.85, flatShading: true }));
    const accentMat = this._track(new THREE.MeshStandardMaterial({ color: 0x2f8fb5, roughness: 0.6 }));

    // pastel stucco buildings (left side, set back) + a few on the right behind the beach
    for (let p = 0; p < 7; p++) {
      const z0 = p * PERIOD;
      for (const s of [-1, 1]) {
        let z = z0 + rng.range(2, 10);
        while (z < z0 + PERIOD - 10) {
          const w = rng.range(9, 16);
          const d = rng.range(9, 14);
          const floors = rng.chance(0.22) ? rng.int(6, 9) : rng.int(2, 5);
          const h = floors * 3.1 + 0.6;
          const baseX = s < 0 ? halfW + 12 + rng.range(0, 8) : halfW + 34 + rng.range(0, 12);
          const x = s * (baseX + d / 2);
          const list = rng.chance(0.5) ? stuccoA : stuccoB;
          towerGeo(list, w, h, d, x, 0, z + w / 2, 0, 5, 3.1);
          // terracotta roof slab + awning
          box(roofs, w + 1.1, 0.5, d + 1.1, x, h + 0.25, z + w / 2);
          box(roofs, w * 0.55, 0.9, d * 0.55, x, h + 0.8, z + w / 2);
          // balconies facing road
          for (let f = 1; f < floors; f++) {
            box(accents, 0.5, 0.14, w * 0.6, x - s * (d / 2 + 0.25), f * 3.1 + 0.9, z + w / 2);
            box(accents, 0.06, 0.7, w * 0.6, x - s * (d / 2 + 0.5), f * 3.1 + 1.3, z + w / 2);
          }
          z += w + rng.range(2, 7);
        }
      }
    }

    // palms — both sides of the road
    const addPalm = (x, z, h) => {
      const lean = rng.range(-0.5, 0.5);
      cyl(trunks, 0.13, 0.24, h, x + lean * 0.3, h / 2, z, 7, 0, -lean * 0.12);
      const topX = x + lean * 0.9;
      const topY = h - 0.15;
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU + rng.range(-0.2, 0.2);
        const droop = rng.range(0.35, 0.75);
        const len = rng.range(3.2, 4.4);
        const leaf = ni(new THREE.ConeGeometry(0.42, len, 4));
        leaf.scale(1, 0.35, 1);
        // lay the cone horizontally pointing outward, then droop the tip
        leaf.rotateZ(-Math.PI / 2); // tip toward +x
        leaf.translate(len / 2, 0, 0);
        leaf.rotateZ(-droop);
        leaf.rotateY(a);
        leaf.translate(topX, topY - 0.1, z);
        (k % 2 === 0 ? fronds : fronds2).push(leaf);
      }
      sphere(fronds, 0.42, topX, topY + 0.1, z, 6, 4);
    };
    for (let i = 0; i < 62; i++) {
      const z = rng.range(2, H - 2);
      const s = rng.sign();
      const x = s * (halfW + rng.range(4.0, 8.5));
      addPalm(x, z, rng.range(6.5, 10.5));
    }
    // beach huts on the right (sea side)
    for (let i = 0; i < 22; i++) {
      const z = rng.range(4, H - 4);
      const x = halfW + rng.range(15, 24);
      box(huts, 2.8, 2.2, 2.6, x, 1.1, z);
      cone(roofs, 2.4, 1.4, x, 2.9, z, 4, Math.PI / 4);
    }

    this._addDecorList(g, stuccoA, facadeA);
    this._addDecorList(g, stuccoB, facadeB);
    this._addDecorList(g, roofs, roofMat);
    this._addDecorList(g, trunks, trunkMat);
    this._addDecorList(g, fronds, frondMat);
    this._addDecorList(g, fronds2, frondMat2);
    this._addDecorList(g, accents, accentMat);
    this._addDecorList(g, huts, this._track(new THREE.MeshStandardMaterial({ color: 0xf2ece0, roughness: 0.8 })));
  }

  // ======================================================================
  // AURORA BRIDGE (bridge_night)
  // ======================================================================
  _decorBridge() {
    const g = new THREE.Group();
    this.strip.add(g);
    const rng = new Rng(606);
    const halfW = this.halfW;
    const H = STRIP_LEN;
    const red = [], cyan = [], white = [], nav = [];

    // low navigation / warning lights along the parapet and deck edge
    for (let z = 6; z < H; z += 18) {
      for (const s of [-1, 1]) {
        box(cyan, 0.12, 0.12, 0.3, s * (halfW + 0.62), 0.62, z);
        if (rng.chance(0.4)) box(white, 0.16, 0.1, 0.24, s * (halfW + 0.55), 0.56, z + 9);
      }
      if (rng.chance(0.35)) {
        const s = rng.sign();
        box(red, 0.14, 0.14, 0.26, s * (halfW + 0.62), 0.62, z + 4.5);
      }
    }
    // neon edge strip under the parapet, reflecting on the water
    for (let z = 0; z < H; z += 24) {
      for (const s of [-1, 1]) {
        box(nav, 0.08, 0.1, 22, s * (halfW + 1.72), -0.3, z + 12);
      }
    }
    this._addDecorList(g, red, this._track(mats.lamp('#ff3b3b', 2.4)));
    this._addDecorList(g, cyan, this._track(mats.lamp('#7fe6ff', 2.2)));
    this._addDecorList(g, white, this._track(mats.lamp('#eaf2ff', 2.2)));
    this._addDecorList(g, nav, this._track(mats.lamp('#ffb020', 1.9)));
  }

  // ---------------------------------------------------------------------------
  // per-frame update
  // ---------------------------------------------------------------------------
  // ---------------------------------------------------------------------------
  // procedural set pieces: gantries, overpasses, billboards, light masts, work zones
  // (pre-built merged variants recycled endlessly along the road by a seeded stream)
  // ---------------------------------------------------------------------------
  _buildProcVariant(kind, M) {
    const g = new THREE.Group();
    const hw = this.halfW;
    const rw = this.roadWidth;
    const strip = [];
    const add = (list, mat) => {
      const m = addMerged(g, list, mat);
      if (m) {
        m.frustumCulled = false;
        this._track(m.geometry);
      }
      return m;
    };

    if (kind === 'gantry') {
      const steel = [], conc = [], dk = [], lamp = [], sg = [];
      for (const s of [-1, 1]) {
        box(steel, 0.6, 7.0, 0.6, s * (hw + 1.15), 3.5, 0);
        box(conc, 1.15, 0.5, 1.15, s * (hw + 1.15), 0.25, 0);
        box(steel, 0.16, 2.3, 0.16, s * (hw + 1.15), 5.0, 0.5, 0, 0.52, 0);
      }
      box(steel, rw + 3.6, 0.72, 0.62, 0, 7.05, 0);
      box(steel, rw + 3.6, 0.18, 0.92, 0, 6.64, 0);
      box(dk, 6.4, 1.42, 0.16, 0, 6.98, 0.42);
      box(sg, 5.9, 1.08, 0.06, 0, 6.98, 0.52);
      for (let i = -1; i <= 1; i++) box(lamp, 0.62, 0.2, 0.36, i * (this.lanes * this.laneWidth * 0.29), 6.52, 0.14);
      box(lamp, 1.25, 0.2, 0.3, 0, 7.44, 0.0);
      // lane signage ticks on the beam
      for (let i = 0; i < this.lanes; i++) {
        const lx = this.laneX(i);
        box(strip, 0.09, 0.36, 0.05, lx, 6.98, 0.56);
      }
      add(steel, M.steel); add(conc, M.concrete); add(dk, M.dark); add(lamp, M.lamp); add(sg, M.signA); add(strip, M.stripe);
    } else if (kind === 'overpass') {
      const conc = [], dk = [], lamp = [], sg = [], steel = [];
      box(conc, rw + 32, 0.95, 4.7, 0, 7.8, 0);
      box(conc, rw + 32, 0.82, 0.22, 0, 8.68, 2.2);
      box(conc, rw + 32, 0.82, 0.22, 0, 8.68, -2.2);
      box(dk, rw + 6, 0.18, 3.8, 0, 7.24, 0);
      for (const s of [-1, 1]) {
        box(conc, 1.5, 7.35, 2.8, s * (hw + 3.9), 3.67, 0);
        box(conc, 2.4, 0.62, 3.5, s * (hw + 3.9), 0.31, 0);
      }
      for (const k of [-1, 0, 1]) box(lamp, (this.lanes * this.laneWidth) * 0.16, 0.12, 0.44, k * rw * 0.3, 7.38, 0.5);
      for (const k of [-1, 1]) box(lamp, (this.lanes * this.laneWidth) * 0.14, 0.12, 0.4, k * rw * 0.28, 7.38, -0.5);
      // deck signage + barrier posts
      box(sg, 2.8, 0.95, 0.1, hw + 6.2, 9.75, 2.15);
      box(steel, 0.1, 1.2, 0.1, hw + 5.0, 9.2, 2.1);
      box(steel, 0.1, 1.2, 0.1, hw + 7.4, 9.2, 2.1);
      for (let i = -4; i <= 4; i++) box(steel, 0.12, 0.6, 0.12, i * (rw / 8) + rw / 16, 9.4, 2.2);
      add(conc, M.concrete); add(dk, M.dark); add(lamp, M.lamp); add(sg, M.signA); add(steel, M.steel);
    } else if (kind === 'billboard') {
      const steel = [], dk = [], sgA = [], sgB = [], stripe = [], lamp = [];
      box(steel, 0.36, 8.8, 0.36, -2.9, 4.4, -0.18);
      box(steel, 0.36, 8.8, 0.36, 2.9, 4.4, -0.18);
      box(steel, 0.16, 2.6, 0.16, -2.9, 2.0, -0.9, 0, 0.6, 0);
      box(steel, 0.16, 2.6, 0.16, 2.9, 2.0, -0.9, 0, -0.6, 0);
      box(dk, 10.7, 5.2, 0.42, 0, 9.7, 0);
      box(sgA, 10.0, 4.5, 0.08, 0, 9.7, 0.25);
      box(sgB, 7.2, 0.55, 0.05, -1.2, 11.0, 0.31);
      box(stripe, 5.0, 0.34, 0.05, -2.0, 8.15, 0.31);
      box(stripe, 3.2, 0.2, 0.05, -2.9, 8.62, 0.31);
      box(dk, 0.5, 1.5, 0.32, 0, 6.8, -0.1);
      box(steel, 10.9, 0.16, 0.5, 0, 12.5, 0.08);
      for (let i = -2; i <= 2; i++) box(lamp, 0.56, 0.14, 0.3, i * 2.1, 12.44, 0.34);
      add(steel, M.steel); add(dk, M.dark); add(sgA, M.signA); add(sgB, M.signB); add(stripe, M.stripe); add(lamp, M.lamp);
    } else if (kind === 'pylon') {
      const steel = [], conc = [], lamp = [], sgA = [], sgB = [];
      box(conc, 1.05, 0.6, 1.05, 0, 0.3, 0);
      box(steel, 0.3, 10.4, 0.3, 0, 5.2, 0);
      box(steel, 3.1, 0.16, 0.16, -1.4, 10.05, 0);
      box(steel, 1.5, 0.12, 0.12, -0.75, 9.5, 0, 0, 0, 0.72);
      box(lamp, 0.98, 0.26, 0.52, -2.62, 9.9, 0);
      box(sgA, 1.8, 1.08, 0.1, 0, 2.75, 0.24);
      box(sgB, 1.34, 0.72, 0.05, 0, 2.75, 0.31);
      box(steel, 0.2, 1.7, 0.2, 0, 1.75, 0.05);
      box(steel, 0.2, 0.2, 0.2, -0.25, 9.3, 0);
      add(steel, M.steel); add(conc, M.concrete); add(lamp, M.lamp); add(sgA, M.signA); add(sgB, M.signB);
    } else {
      // roadside work zone: barriers, cones, barrels, warning board
      const conc = [], dk = [], orange = [], steel = [], sgB = [], stripe = [];
      for (const zz of [-3.3, 0, 3.3]) {
        box(conc, 0.56, 0.56, 2.95, 0, 0.28, zz);
        box(conc, 0.36, 0.42, 2.95, 0, 0.77, zz);
        box(stripe, 0.05, 0.15, 1.3, 0.2, 0.84, zz);
      }
      for (let i = 0; i < 5; i++) {
        const cx = -0.7 - (i % 2) * 0.42;
        const cz = -5.2 + i * 2.35;
        cone(orange, 0.22, 0.64, cx, 0.32, cz, 8);
        box(dk, 0.44, 0.045, 0.44, cx, 0.025, cz);
      }
      cyl(orange, 0.3, 0.3, 0.92, 0.85, 0.46, 1.6, 10);
      cyl(stripe, 0.31, 0.31, 0.14, 0.85, 0.56, 1.6, 10);
      cyl(orange, 0.3, 0.3, 0.92, 1.55, 0.46, 2.35, 10);
      box(steel, 0.12, 2.25, 0.12, -0.9, 1.12, -6.0);
      box(steel, 0.12, 2.25, 0.12, 0.9, 1.12, -6.0);
      box(sgB, 2.3, 1.35, 0.09, 0, 2.2, -5.94);
      box(steel, 2.5, 0.12, 0.16, 0, 2.95, -5.96);
      add(conc, M.concrete); add(dk, M.dark); add(orange, M.orange); add(steel, M.steel); add(sgB, M.signB); add(stripe, M.stripe);
    }
    return g;
  }

  _buildProc() {
    const b = this.biome;
    const hw = this.halfW;
    const M = {
      steel: this._track(new THREE.MeshStandardMaterial({ color: '#3c434c', roughness: 0.5, metalness: 0.72 })),
      dark: this._track(new THREE.MeshStandardMaterial({ color: '#171b20', roughness: 0.72, metalness: 0.3 })),
      concrete: this._track(new THREE.MeshStandardMaterial({ color: b.id === 'canyon_construction' ? '#a39786' : b.snow ? '#9aa0a8' : '#868079', roughness: 0.92, metalness: 0.03 })),
      lamp: this._track(new THREE.MeshBasicMaterial({ color: new THREE.Color(b.night ? '#dfeaff' : '#ffd8a2').multiplyScalar(b.night ? 1.55 : 1.3) })),
      orange: this._track(new THREE.MeshStandardMaterial({ color: '#ff7a1a', roughness: 0.6, metalness: 0.1, emissive: '#ff5a00', emissiveIntensity: b.night ? 0.55 : 0.12 })),
      signA: this._track(new THREE.MeshStandardMaterial({ color: '#101216', roughness: 0.4, metalness: 0.35, emissive: b.night ? '#19c8ff' : '#ff5a24', emissiveIntensity: b.night ? 1.35 : 0.85 })),
      signB: this._track(new THREE.MeshStandardMaterial({ color: '#0f1115', roughness: 0.4, metalness: 0.35, emissive: b.night ? '#ff9d2e' : '#19b6ff', emissiveIntensity: b.night ? 1.25 : 0.8 })),
      stripe: this._track(new THREE.MeshStandardMaterial({ color: '#e9edf2', roughness: 0.55, metalness: 0.2 }))
    };
    const byBiome = {
      sunset_overpass: ['gantry', 'overpass', 'billboard', 'pylon', 'roadside', 'gantry', 'billboard'],
      snow_expressway: ['gantry', 'overpass', 'roadside', 'billboard', 'gantry'],
      canyon_construction: ['roadside', 'gantry', 'pylon', 'roadside', 'billboard'],
      metro_night: ['gantry', 'overpass', 'billboard', 'pylon', 'gantry', 'billboard'],
      coastal_day: ['gantry', 'billboard', 'overpass', 'pylon', 'gantry'],
      bridge_night: ['gantry', 'pylon', 'billboard', 'gantry']
    };
    const kinds = byBiome[b.id] || ['gantry', 'overpass', 'billboard', 'pylon', 'roadside'];
    const variants = {};
    for (const k of new Set(kinds)) variants[k] = this._buildProcVariant(k, M);
    for (const k of Object.keys(variants)) {
      for (let c = 0; c < 3; c++) {
        const grp = variants[k].clone(true);
        grp.visible = false;
        this.group.add(grp);
        this.procPool.push({ kind: k, group: grp });
      }
    }
    // seeded sequence of placements (one per recycled slot)
    this.procRng = new Rng(9001 + kinds.length * 131 + Math.floor(this.biome.raceLengthM || 0));
    const K = 10;
    for (let i = 0; i < K; i++) {
      const slot = {
        entry: null, d: 92 + i * 112, side: 1, jx: 0, jz: 0, ry: 0, scale: 1, lastKind: ''
      };
      // initial variant assignment biased to the biome sequence
      const order = kinds[(i + 1) % kinds.length];
      const cands = this.procPool.filter((p) => p.kind === order);
      slot.entry = cands[Math.floor(this.procRng.next() * cands.length)] || this.procRng.pick(this.procPool);
      slot.lastKind = slot.entry.kind;
      slot.side = i % 2 === 0 ? 1 : -1;
      slot.jx = this.procRng.range(-1, 1);
      slot.jz = this.procRng.range(-14, 14);
      slot.ry = this.procRng.range(-0.1, 0.1);
      slot.scale = this.procRng.range(0.95, 1.1);
      slot.entry.group.visible = true;
      this.procSlots.push(slot);
      this._placeProc(slot, 0);
    }
    void hw;
  }

  _assignProc(slot) {
    const used = new Set();
    for (const s2 of this.procSlots) if (s2.entry) used.add(s2.entry);
    let cands = this.procPool.filter((p) => !used.has(p) && p.kind !== slot.lastKind);
    if (!cands.length) cands = this.procPool.filter((p) => !used.has(p));
    if (!cands.length) cands = this.procPool;
    const pick = cands[Math.floor(this.procRng.next() * cands.length)];
    if (slot.entry) slot.entry.group.visible = false;
    slot.entry = pick;
    slot.lastKind = pick.kind;
    slot.side = this.procRng.sign();
    slot.jx = this.procRng.range(-1, 1);
    slot.jz = this.procRng.range(-14, 14);
    slot.ry = this.procRng.range(-0.1, 0.1);
    slot.scale = this.procRng.range(0.95, 1.1);
    pick.group.visible = true;
    this._placeProc(slot, this.carZ);
  }

  _placeProc(slot, carZ) {
    const e = slot.entry;
    if (!e) return;
    const g = e.group;
    const hw = this.halfW;
    let x = 0;
    let ry = slot.ry;
    if (e.kind === 'billboard') {
      x = slot.side * (hw + 5.6 + slot.jx * 0.7);
      ry += -slot.side * 0.26;
    } else if (e.kind === 'pylon') {
      x = slot.side * (hw + 1.75);
      ry += slot.side > 0 ? 0 : Math.PI;
    } else if (e.kind === 'roadside') {
      x = slot.side * (hw + 2.05 + slot.jx * 0.55);
      ry += slot.side > 0 ? 0.12 : Math.PI - 0.12;
    } else {
      x = slot.jx * 0.5;
      ry = slot.ry * 0.4;
    }
    g.position.set(x, 0, carZ - slot.d + slot.jz);
    g.rotation.y = ry;
    g.scale.setScalar(slot.scale);
    g.visible = slot.d < 900;
  }

  _buildAtmos() {
    const b = this.biome;
    const strength = b.hazeLayers ?? 0;
    if (strength <= 0.01) return;
    const tex = hazeTexture();
    const geo = this._track(new THREE.PlaneGeometry(1, 1));
    const col = new THREE.Color(b.hazeColor || b.fogColor);
    const K = 8;
    for (let i = 0; i < K; i++) {
      const mat = this._track(new THREE.MeshBasicMaterial({
        map: tex, color: col, transparent: true, opacity: 0,
        depthWrite: false, side: THREE.DoubleSide, fog: false
      }));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      mesh.scale.set(430 + (i % 3) * 40, 11 + (i % 2) * 6, 1);
      mesh.visible = false;
      this.group.add(mesh);
      this.hazeSlots.push({
        mesh, mat, d: 70 + i * 82, y: 2.2 + (i % 3) * 1.2,
        ph: i * 1.73, base: (0.2 - i * 0.012) * strength
      });
    }
  }

  _updateAtmos(dt, cam, carZ, time) {
    const t = this.time;
    // sun halo tracks the sun direction from the camera
    if (this.sunGlow) {
      const sp = this.sunDir;
      const dist = 800;
      const sx = cam.x + sp.x * dist;
      const sy = Math.max(26, sp.y * dist + 46);
      const sz = cam.z + sp.z * dist;
      this.sunGlow.position.set(sx, sy, sz);
      this.sunDisc.position.set(sx, sy, sz);
    }
    const delta = this._prevCarZ === null ? 0 : this._prevCarZ - carZ;
    this._prevCarZ = carZ;
    this.carZ = carZ;

    for (const h of this.hazeSlots) {
      h.d -= delta;
      const span = this.hazeSlots.length * 82;
      if (h.d < -32) h.d += span;
      const m = h.mesh;
      m.position.set(cam.x * 0.45 + Math.sin(t * 0.06 + h.ph) * 14, h.y, carZ - h.d);
      const fade = smoothstep(16, 76, h.d) * (1 - smoothstep(360, 620, h.d));
      h.mat.opacity = h.base * fade;
      m.visible = h.mat.opacity > 0.004;
    }

    if (this.procSlots.length) {
      const span = 112 * this.procSlots.length;
      for (const slot of this.procSlots) {
        slot.d -= delta;
        if (slot.d < -28) {
          slot.d += span;
          this._assignProc(slot);
        } else {
          this._placeProc(slot, carZ);
        }
      }
    }
    void time;
  }

  update(dt, cam, carZ, time) {
    this.time += dt;
    const t = this.time;
    this.sky.position.set(cam.x, 0, cam.z);
    this.road.position.z = Math.round((carZ + 90) / 18) * 18 - this.roadLen / 2;
    if (this.groundGroup) this.groundGroup.position.z = 0; // ground is 1400m, centred on camera z below
    if (this.groundGroup) {
      // recentre the long ground planes around the car in 72 m steps
      this.groundGroup.position.z = Math.round((carZ + 80) / 72) * 72 - 80;
    }
    if (this.water && this.biome.id === 'bridge_night') {
      this.water.position.x = cam.x;
      this.water.position.z = cam.z;
    }
    const frontZ = Math.round((carZ + STRIP_BACK) / STRIP_STEP) * STRIP_STEP;
    this.strip.position.z = frontZ - STRIP_LEN;
    for (const r of this.rings) {
      r.position.x = cam.x;
      r.position.z = cam.z;
    }
    if (this.mountainRing) {
      this.mountainRing.position.x = 0;
      this.mountainRing.position.z = Math.round((carZ - 120) / 288) * 288;
    }
    if (this.dome) {
      this.dome.position.z = -Math.ceil((-carZ + 150) / 640) * 640;
    }
    if (this.towerSlots.length) {
      const spacing = 288;
      const k0 = Math.floor((-carZ - 120) / spacing);
      for (let i = 0; i < this.towerSlots.length; i++) {
        const tw = this.towerSlots[i];
        const z = -(k0 + i) * spacing - 72;
        tw.visible = true;
        tw.position.z = z;
      }
    }
    for (const r of this.rotors) {
      r.rotor.rotation.z -= dt * r.speed;
    }
    this._updateAtmos(dt, cam, carZ, time);
  }

  dispose() {
    for (const d of this._disposables) {
      if (d && d.dispose) d.dispose();
    }
    if (this.envRT) this.envRT.dispose();
    this.scene.environment = null;
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.isMesh && o.geometry && !o.geometry._keep) {
        // keep shared/static geometries safe — dispose only unique ones tracked
      }
    });
    this.scene.fog = null;
  }
}

// facade textures are cached inside textures.js; return {map, emissive}
function requireFacade(opts) {
  return facadeTexture({
    night: !!opts.night, base: opts.base, seed: opts.seed ?? 1, lit: opts.lit ?? 0.4,
    warm: opts.warm ?? 0.6, glass: opts.glass ?? '#7d98b6'
  });
}
