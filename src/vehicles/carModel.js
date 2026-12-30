import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PARTS, brandById } from '../data/parts.js';
import { clamp01, lerp, TAU, easeOutCubic } from '../core/utils.js';
import { plateTexture } from '../render/textures.js';

// ---------------------------------------------------------------------------
// Small geometry helpers
// ---------------------------------------------------------------------------

export function xform(geo, { pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1] } = {}) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
  m.compose(new THREE.Vector3(...pos), q, new THREE.Vector3(...scale));
  g.applyMatrix4(m);
  return g;
}

function mesh(geo, mat) {
  return new THREE.Mesh(geo, mat);
}

function addBox(g, mat, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  g.add(m);
  return m;
}

function addCyl(g, mat, rTop, rBot, h, seg, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  g.add(m);
  return m;
}

function addSphere(g, mat, r, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
  const m = mesh(new THREE.SphereGeometry(r, 14, 10), mat);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  m.rotation.set(rx, ry, rz);
  g.add(m);
  return m;
}

function addTorus(g, mat, r, tube, x, y, z, rx = 0, ry = 0, rz = 0, arc = TAU) {
  const m = mesh(new THREE.TorusGeometry(r, tube, 8, 26, arc), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  g.add(m);
  return m;
}

function addRod(g, mat, a, b, radius = 0.01) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const m = mesh(new THREE.CylinderGeometry(radius, radius, len, 8), mat);
  m.position.copy(va).add(vb).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  g.add(m);
  return m;
}

// Extrudes a side profile [z, y] across the car's width (centered on x=0).
export function profileGeometry(points, width, bevel = 0.06, bevelSegments = 2) {
  const shape = new THREE.Shape();
  points.forEach(([z, y], i) => {
    if (i === 0) shape.moveTo(z, y);
    else shape.lineTo(z, y);
  });
  shape.closePath();
  const depth = Math.max(0.001, width - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments,
    curveSegments: 4
  });
  geo.rotateY(-Math.PI / 2);
  geo.translate(width / 2 - bevel, 0, 0);
  return geo;
}

function quadPts(p0, c, p1, n = 8) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const d = t * t;
    out.push([a * p0[0] + b * c[0] + d * p1[0], a * p0[1] + b * c[1] + d * p1[1]]);
  }
  return out;
}

function arcPts(cx, cy, r, a0, a1, n = 12) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = lerp(a0, a1, i / n);
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

export function disposeGeometries(root) {
  root.traverse((o) => {
    if (o.isMesh && o.geometry) o.geometry.dispose();
  });
}

// ---------------------------------------------------------------------------
// Vehicle metrics
// ---------------------------------------------------------------------------

export function getMetrics(vehicle) {
  const { lengthM: L, widthM: W, heightM: H, wheelbaseM: WB, wheelRadiusM: wheelR } = vehicle;
  const halfW = W / 2;
  const zF = -WB / 2;
  const zR = WB / 2;
  const archR = wheelR + 0.085;
  const yBot = wheelR * 0.62;
  const beltY = H * 0.655;
  const hoodFrontY = H * 0.565;
  const hoodRearY = beltY - 0.02;
  const noseY = H * 0.47;
  const tailY = beltY - 0.055;
  const cabin =
    vehicle.style === 'fastback'
      ? { zWs: -0.64, roofStart: -0.08, roofEnd: 0.74, zRg: 1.62, roofY: H - 0.012, wF: 0.8 }
      : { zWs: -0.98, roofStart: -0.32, roofEnd: 0.62, zRg: 1.46, roofY: H - 0.02, wF: 0.82 };
  return {
    L, W, H, WB, wheelR, track: vehicle.trackM, halfW, zF, zR, archR, yBot, beltY,
    hoodFrontY, hoodRearY, noseY, tailY, cabin, cabinW: W * cabin.wF, style: vehicle.style
  };
}

// ---------------------------------------------------------------------------
// Hero car shell
// ---------------------------------------------------------------------------

function shellProfilePoints(M) {
  const { L, wheelR, zF, zR, archR, yBot, beltY, hoodFrontY, hoodRearY, tailY, cabin } = M;
  const pts = [];
  pts.push([-L / 2 + 0.08, yBot + 0.02]);
  pts.push([-L / 2 - 0.005, yBot + 0.14]);
  pts.push([-L / 2 - 0.015, M.noseY]);
  pts.push([-L / 2 + 0.06, hoodFrontY]);
  pts.push([-L / 2 + 0.5, hoodFrontY + (hoodRearY - hoodFrontY) * 0.45]);
  pts.push([cabin.zWs, hoodRearY]);
  pts.push([cabin.zWs + 0.9, beltY + 0.012]);
  pts.push([cabin.zRg, beltY]);
  pts.push([L / 2 - 0.12, tailY]);
  pts.push([L / 2 + 0.005, tailY - 0.17]);
  pts.push([L / 2, yBot + 0.16]);
  pts.push([L / 2 - 0.06, yBot + 0.02]);
  // bottom edge rear → front with wheel arches cut out
  pts.push([zR + archR, yBot + 0.015]);
  pts.push([zR + archR, wheelR]);
  pts.push(...arcPts(zR, wheelR, archR, 0, Math.PI, 14).slice(1));
  pts.push([zR - archR, yBot + 0.015]);
  pts.push([zF + archR, yBot + 0.015]);
  pts.push([zF + archR, wheelR]);
  pts.push(...arcPts(zF, wheelR, archR, 0, Math.PI, 14).slice(1));
  pts.push([zF - archR, yBot + 0.015]);
  return pts;
}

function cabinProfilePoints(M) {
  const { beltY, cabin } = M;
  const { zWs, roofStart, roofEnd, zRg, roofY } = cabin;
  const pts = [];
  pts.push(...quadPts([zWs, beltY - 0.05], [zWs + 0.1, roofY - 0.02], [roofStart + 0.06, roofY - 0.015], 7));
  pts.push([roofEnd - 0.1, roofY]);
  pts.push(...quadPts([roofEnd, roofY - 0.02], [roofEnd + (zRg - roofEnd) * 0.32, roofY - 0.06], [zRg, beltY - 0.02], 8).slice(1));
  pts.push([zRg - 0.05, beltY - 0.07]);
  pts.push([zWs + 0.05, beltY - 0.07]);
  return pts;
}

function buildShell(g, vehicle, M, mats) {
  const paint = mats.paint(vehicle.paintHex);

  const body = mesh(profileGeometry(shellProfilePoints(M), M.W, 0.075, 3), paint);
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  const glass = mesh(profileGeometry(cabinProfilePoints(M), M.cabinW, 0.055, 2), mats.glass);
  glass.castShadow = true;
  g.add(glass);

  const { roofStart, roofEnd, roofY, zRg, zWs } = M.cabin;
  const roofPts = [
    [roofStart + 0.08, roofY - 0.035],
    [roofStart + 0.16, roofY + 0.018],
    [roofEnd - 0.08, roofY + 0.018],
    [roofEnd + 0.02, roofY - 0.026]
  ];
  const roof = mesh(profileGeometry(roofPts, M.cabinW * 0.86, 0.022, 2), paint);
  roof.castShadow = true;
  g.add(roof);

  for (const s of [-1, 1]) {
    const x = s * M.cabinW * 0.455;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(x, M.beltY + 0.015, zWs + 0.03),
      new THREE.Vector3(x, roofY - 0.025, roofStart + 0.04),
      new THREE.Vector3(x, roofY - 0.005, roofEnd),
      new THREE.Vector3(x * 0.97, M.beltY - 0.005, zRg)
    ]);
    const rail = mesh(new THREE.TubeGeometry(curve, 22, 0.032, 7, false), paint);
    rail.castShadow = true;
    g.add(rail);
  }

  // dark wheel-well blockers
  for (const axle of [M.zF, M.zR]) {
    addBox(g, mats.accent, M.W * 0.82, M.archR * 1.5, M.archR * 2.02, 0, M.wheelR + M.archR * 0.62, axle);
  }
  // wheel arch trims
  for (const side of [-1, 1]) {
    for (const axle of [M.zF, M.zR]) {
      addTorus(g, mats.accent, M.archR + 0.006, 0.03, side * (M.halfW + 0.002), M.wheelR, axle, 0, Math.PI / 2, 0, Math.PI);
    }
  }
  addBox(g, mats.accent, M.W * 0.86, 0.07, M.zR - M.zF - M.archR * 1.5, 0, M.yBot + 0.02, 0);

  // mirrors
  for (const s of [-1, 1]) {
    const mx = s * (M.halfW + 0.085);
    const my = M.beltY + 0.06;
    const mz = M.cabin.zWs + 0.16;
    addBox(g, mats.accent, 0.11, 0.03, 0.05, s * (M.halfW + 0.025), my - 0.02, mz);
    addBox(g, paint, 0.17, 0.095, 0.085, mx, my, mz);
    addBox(g, mats.chrome, 0.125, 0.062, 0.012, mx, my, mz + 0.047);
  }

  // door handles
  for (const s of [-1, 1]) {
    addBox(g, mats.accent, 0.016, 0.028, 0.16, s * (M.halfW + 0.012), M.beltY - 0.11, M.zR - 0.72);
  }

  // hard-surface detailing: panel shut lines, cowl wipers, antenna, fuel flap, tow hook
  {
    const seamMat = mats.accent;
    const y0 = M.yBot + 0.17;
    const yTop = M.beltY - 0.075;
    const h = Math.max(0.25, yTop - y0);
    const yc = y0 + h * 0.5;
    const zDF = M.cabin.zWs + 0.24;
    const zDR = M.cabin.zRg - 0.74;
    for (const s of [-1, 1]) {
      const x = s * (M.halfW + 0.009);
      addBox(g, seamMat, 0.011, h, 0.013, x, yc, zDF);
      addBox(g, seamMat, 0.011, h * 0.94, 0.013, x, yc, zDR);
      addBox(g, seamMat, 0.011, 0.012, Math.max(0.5, zDR - zDF), x, y0 + 0.035, (zDF + zDR) / 2);
      // hood shut lines on the top surface
      addBox(g, seamMat, 0.012, 0.008, Math.max(0.5, M.cabin.zWs + M.L / 2 - 0.42), s * (M.halfW * 0.56), (M.hoodFrontY + M.hoodRearY) * 0.5 + 0.028, (M.cabin.zWs - M.L / 2 + 0.42) * 0.5, 0.048, 0, 0);
      // side repeater lamps on the front fenders
      const rep = addBox(g, mats.gunmetal, 0.02, 0.035, 0.115, s * (M.halfW + 0.012), M.beltY - 0.18, M.zF - M.archR * 0.15);
      rep.castShadow = false;
      // trunk shut line
      addBox(g, seamMat, 0.012, 0.008, s === 1 ? 0.014 : 0.014, s * (M.halfW * 0.58), M.tailY + 0.012, M.zRg - 0.86, 0, 0, 0);
      // fuel filler flap on the left rear quarter
      if (s === 1) addBox(g, mats.chrome, 0.012, 0.15, 0.17, s * (M.halfW + 0.004), M.beltY - 0.17, M.zR - 0.18);
    }
    // trunk lid seam (horizontal)
    addBox(g, seamMat, M.W * 0.72, 0.009, 0.014, 0, M.tailY + 0.02, M.zRg - 0.86);
    // cowl wipers resting on the windscreen base
    for (const s of [-1, 1]) {
      addBox(g, mats.gunmetal, 0.5, 0.012, 0.02, s * 0.36, M.beltY + 0.045, M.cabin.zWs + 0.16, -0.12, s * 0.22, 0);
      addBox(g, mats.gunmetal, 0.04, 0.03, 0.06, s * 0.14, M.beltY + 0.03, M.cabin.zWs + 0.12);
    }
    // shark-fin antenna on the roof rear
    addBox(g, paint, 0.045, 0.075, 0.17, 0, M.cabin.roofY + 0.05, M.cabin.roofEnd - 0.2, 0.35, 0, 0);
    addBox(g, mats.accent, 0.055, 0.018, 0.22, 0, M.cabin.roofY + 0.048, M.cabin.roofEnd - 0.22);
    // front tow hook + rear tow eye
    addBox(g, mats.redAccent, 0.075, 0.055, 0.09, 0.46, M.yBot + 0.14, -M.L / 2 - 0.075);
    addBox(g, mats.redAccent, 0.07, 0.05, 0.08, -0.42, M.yBot + 0.16, M.L / 2 + 0.07);
  }

  // rear plate
  const plateMat = new THREE.MeshBasicMaterial({ map: plateTexture(vehicle.plate), toneMapped: true });
  addBox(g, mats.accent, 0.6, 0.17, 0.02, 0, M.yBot + 0.2, M.L / 2 + 0.075);
  const plate = mesh(new THREE.PlaneGeometry(0.54, 0.135), plateMat);
  plate.position.set(0, M.yBot + 0.2, M.L / 2 + 0.088);
  g.add(plate);
}

// ---------------------------------------------------------------------------
// Wheels
// ---------------------------------------------------------------------------

function buildWheel(vehicle, M, mats, side) {
  const steer = new THREE.Group();
  const spin = new THREE.Group();
  steer.add(spin);
  const r = M.wheelR;
  const rimR = r * 0.655;
  const tireW = 0.255;
  const rimMat = mats.rim(vehicle.rimColor);
  const lipMat = mats.lip(vehicle.lipColor);

  const tire = mesh(new THREE.CylinderGeometry(r, r, tireW, 28), mats.tire);
  tire.rotation.z = Math.PI / 2;
  tire.castShadow = true;
  spin.add(tire);

  for (const q of [-1, 1]) {
    const shoulder = mesh(new THREE.TorusGeometry(r - 0.018, 0.028, 7, 26), mats.tire);
    shoulder.rotation.y = Math.PI / 2;
    shoulder.position.x = q * (tireW / 2 - 0.01);
    spin.add(shoulder);
  }

  const barrel = mesh(new THREE.CylinderGeometry(rimR, rimR, tireW * 0.92, 24, 1, true), rimMat);
  barrel.rotation.z = Math.PI / 2;
  spin.add(barrel);
  const barrelInner = mesh(new THREE.CylinderGeometry(rimR * 0.92, rimR * 0.92, tireW * 0.9, 20), mats.darkMetal);
  barrelInner.rotation.z = Math.PI / 2;
  spin.add(barrelInner);

  const lip = mesh(new THREE.TorusGeometry(rimR + 0.012, 0.03, 8, 30), lipMat);
  lip.rotation.y = Math.PI / 2;
  lip.position.x = side * (tireW / 2 + 0.004);
  spin.add(lip);
  const innerLip = mesh(new THREE.TorusGeometry(rimR - 0.02, 0.02, 6, 26), rimMat);
  innerLip.rotation.y = Math.PI / 2;
  innerLip.position.x = side * (tireW / 2 - 0.055);
  spin.add(innerLip);
  const dish = mesh(new THREE.CylinderGeometry(rimR - 0.012, rimR - 0.012, 0.02, 24), rimMat);
  dish.rotation.z = Math.PI / 2;
  dish.position.x = side * 0.045;
  spin.add(dish);

  const spokeCount = vehicle.rimStyle === 'twin5' ? 10 : 5;
  const spokeLen = rimR - 0.05;
  for (let i = 0; i < spokeCount; i++) {
    const angle = (i / spokeCount) * TAU;
    const g = new THREE.BoxGeometry(0.036, spokeLen, vehicle.rimStyle === 'twin5' ? 0.055 : 0.086);
    g.translate(0, spokeLen / 2 + 0.03, 0);
    const sp = mesh(g, lipMat);
    sp.position.x = side * (tireW / 2 - 0.032);
    sp.rotation.x = angle;
    spin.add(sp);
  }

  const hub = mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.07, 18), lipMat);
  hub.rotation.z = Math.PI / 2;
  hub.position.x = side * (tireW / 2 - 0.015);
  spin.add(hub);
  const cap = mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.02, 12), mats.accent);
  cap.rotation.z = Math.PI / 2;
  cap.position.x = side * (tireW / 2 + 0.02);
  spin.add(cap);

  const disc = mesh(new THREE.CylinderGeometry(rimR * 0.8, rimR * 0.8, 0.025, 22), mats.darkMetal);
  disc.rotation.z = Math.PI / 2;
  disc.position.x = -side * 0.02;
  spin.add(disc);
  const caliper = mesh(new THREE.BoxGeometry(0.06, 0.15, 0.1), mats.redAccent);
  caliper.position.set(0, 0.07, -rimR * 0.6);
  steer.add(caliper);

  return { steer, spin, side };
}

// ---------------------------------------------------------------------------
// Customisation parts
// ---------------------------------------------------------------------------

function brandMat(mats, brand) {
  const key = `brand_${brand.id}`;
  if (!mats.paintCache.has(key)) {
    mats.paintCache.set(
      key,
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(brand.color), metalness: 0.65, roughness: 0.3,
        emissive: new THREE.Color(brand.color), emissiveIntensity: 0.18, envMapIntensity: 1.1
      })
    );
  }
  return mats.paintCache.get(key);
}

function styleMat(mats, vehicle, name) {
  switch (name) {
    case 'paint': return mats.paint(vehicle.paintHex);
    case 'carbon': return mats.carbon;
    case 'carbon_gold': return mats.carbonGold;
    case 'gold': return mats.gold;
    case 'accent': return mats.accent;
    case 'gloss_black': return mats.glossBlack;
    default: return mats.accent;
  }
}

function buildFrontBody(g, M, vehicle, style, brand, mats) {
  const bodyMat = styleMat(mats, vehicle, style.material);
  const bm = brandMat(mats, brand);
  const L = M.L;
  const halfW = M.halfW * 0.93 + style.width;
  const yB = M.yBot;
  addBox(g, bodyMat, halfW * 2, 0.34, 0.2, 0, yB + 0.23, -L / 2 + 0.05);
  addBox(g, bodyMat, halfW * 1.9, 0.11, 0.26, 0, M.hoodFrontY - 0.075, -L / 2 + 0.16);

  const openW = 0.62 + style.aggr * 0.16;
  addBox(g, mats.grille, openW, 0.2, 0.07, 0, yB + 0.2, -L / 2 - 0.045);
  for (let i = 0; i < 3; i++) {
    addBox(g, mats.darkMetal, openW * 0.9, 0.014, 0.02, 0, yB + 0.135 + i * 0.062, -L / 2 - 0.082);
  }
  for (let i = 0; i < 5; i++) {
    addBox(g, mats.grille, 0.012, 0.17, 0.02, -openW * 0.38 + i * openW * 0.19, yB + 0.2, -L / 2 - 0.083);
  }
  addBox(g, mats.silverTrim, openW + 0.06, 0.018, 0.025, 0, yB + 0.31, -L / 2 - 0.085);

  for (const s of [-1, 1]) {
    addBox(g, mats.grille, 0.24 + style.aggr * 0.06, 0.135, 0.06, s * (halfW - 0.24), yB + 0.2, -L / 2 - 0.045);
    addBox(g, mats.grille, 0.07, 0.17, 0.06, s * (halfW - 0.035), yB + 0.21, -L / 2 + 0.04, 0, s * -0.45, 0);
    if (style.fangs) {
      addBox(g, bm, 0.022, 0.155, 0.035, s * (halfW - 0.32), yB + 0.2, -L / 2 - 0.078);
    }
    if (style.aggr > 0.6) {
      addBox(g, mats.carbon, 0.2, 0.018, 0.1, s * (halfW + 0.055), yB + 0.36, -L / 2 + 0.15, -0.32, 0, s * 0.2);
      addBox(g, bm, 0.05, 0.02, 0.1, s * (halfW + 0.15), yB + 0.375, -L / 2 + 0.15, -0.32, 0, s * 0.2);
    }
  }
  addBox(g, style.lip === 'gold' ? mats.gold : mats.carbon, halfW * 2 + 0.03, 0.05, 0.11, 0, yB + 0.02, -L / 2 - 0.05);
  addBox(g, bm, 0.11, 0.028, 0.02, halfW * 0.55, yB + 0.33, -L / 2 - 0.05);
  addBox(g, mats.redAccent, 0.05, 0.04, 0.05, -halfW * 0.42, yB + 0.1, -L / 2 - 0.06);
}

function buildRearBody(g, M, vehicle, style, brand, mats) {
  const paint = mats.paint(vehicle.paintHex);
  const flatMat = style.material === 'paint' ? paint : styleMat(mats, vehicle, style.material);
  const bm = brandMat(mats, brand);
  const L = M.L;
  const halfW = M.halfW * 0.94;
  const yB = M.yBot;

  addBox(g, flatMat, halfW * 2, 0.34, 0.17, 0, yB + 0.23, L / 2 - 0.015);
  addBox(g, mats.accent, halfW * 1.86, 0.03, 0.05, 0, yB + 0.07, L / 2 + 0.045);

  const diffLen = 0.32 + style.diffuser * 0.28;
  addBox(g, mats.carbon, M.W * 0.66, 0.026, diffLen, 0, yB + 0.035, L / 2 - 0.08, -0.3);
  for (let i = -2; i <= 2; i++) {
    addBox(g, mats.carbon, 0.02, 0.105, diffLen * 0.82, i * M.W * 0.085, yB + 0.035, L / 2 - 0.07, -0.3);
  }
  addBox(g, bm, M.W * 0.2, 0.028, 0.02, 0, yB + 0.095, L / 2 - 0.01);

  const xs = style.exhaust === 2 ? [-0.34, 0.34] : [-0.5, -0.28, 0.28, 0.5];
  for (const x of xs) {
    if (style.exhaustShape === 'square') {
      addBox(g, mats.chrome, 0.1, 0.07, 0.17, x, yB + 0.075, L / 2 + 0.05);
      addBox(g, mats.grille, 0.075, 0.048, 0.02, x, yB + 0.075, L / 2 + 0.135);
    } else {
      addCyl(g, mats.chrome, 0.05, 0.05, 0.18, 14, x, yB + 0.075, L / 2 + 0.05, Math.PI / 2);
      addCyl(g, mats.grille, 0.038, 0.038, 0.02, 12, x, yB + 0.075, L / 2 + 0.142, Math.PI / 2);
      addCyl(g, mats.darkMetal, 0.056, 0.056, 0.03, 14, x, yB + 0.075, L / 2 + 0.125, Math.PI / 2);
    }
  }

  const deckZ = L / 2 - 0.52;
  const deckY = M.tailY - 0.01;
  const wingMat = style.wing === 'active' || style.material === 'carbon_gold' ? mats.carbonGold : mats.carbon;
  if (style.wing === 'gt' || style.wing === 'swan' || style.wing === 'active') {
    const bladeW = M.W * (style.wing === 'swan' ? 0.9 : style.wing === 'active' ? 0.84 : 0.86);
    const bladeZ = deckZ + 0.16;
    const bladeY = deckY + style.height;
    for (const s of [-1, 1]) {
      const ux = s * M.W * 0.32;
      if (style.wing === 'gt') {
        addBox(g, wingMat, 0.028, style.height + 0.02, style.chord * 0.55, ux, deckY + style.height / 2, deckZ + 0.03);
      } else if (style.wing === 'swan') {
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(ux, deckY - 0.02, deckZ - 0.12),
          new THREE.Vector3(ux, deckY + style.height * 0.55, deckZ - 0.06),
          new THREE.Vector3(ux, deckY + style.height * 0.98, bladeZ + 0.12),
          new THREE.Vector3(ux, bladeY + 0.035, bladeZ + 0.02)
        ]);
        g.add(mesh(new THREE.TubeGeometry(curve, 14, 0.023, 7, false), wingMat));
      } else {
        addBox(g, wingMat, 0.03, style.height, style.chord * 0.6, ux, deckY + style.height / 2, deckZ + 0.1);
      }
    }
    const blade = addBox(g, wingMat, bladeW, 0.036, style.chord, 0, bladeY, bladeZ, -0.1);
    blade.castShadow = true;
    addBox(g, bm, bladeW, 0.014, 0.028, 0, bladeY - 0.028, bladeZ + style.chord / 2 - 0.005, -0.1);
    if (style.material === 'carbon_gold') {
      addBox(g, mats.gold, bladeW * 0.98, 0.012, 0.025, 0, bladeY + 0.024, bladeZ - style.chord / 2 + 0.02, -0.1);
    }
    for (const s of [-1, 1]) {
      addBox(g, wingMat, 0.03, 0.15, style.chord * 1.12, s * (bladeW / 2 - 0.015), bladeY + 0.01, bladeZ, -0.1);
      addBox(g, bm, 0.034, 0.028, style.chord * 1.12, s * (bladeW / 2 - 0.015), bladeY + 0.08, bladeZ, -0.1);
    }
  } else if (style.wing === 'lip') {
    addBox(g, wingMat, M.W * 0.86, 0.038, 0.2, 0, M.tailY + 0.05, L / 2 - 0.24, -0.2);
    for (const s of [-1, 1]) {
      addBox(g, wingMat, 0.035, 0.07, 0.22, s * M.W * 0.42, M.tailY + 0.035, L / 2 - 0.26, -0.2);
      addBox(g, bm, 0.038, 0.016, 0.22, s * M.W * 0.42, M.tailY + 0.07, L / 2 - 0.26, -0.2);
    }
  }
}

function buildSideBody(g, M, vehicle, style, brand, mats) {
  const paint = mats.paint(vehicle.paintHex);
  const bm = brandMat(mats, brand);
  const skirtMat = style.material === 'paint' ? paint : styleMat(mats, vehicle, style.material);
  const flareMat = style.material === 'carbon' || style.material === 'carbon_gold' ? styleMat(mats, vehicle, style.material) : paint;
  const zA = M.zF + M.archR + 0.03;
  const zB = M.zR - M.archR - 0.03;
  const len = zB - zA;
  const zc = (zA + zB) / 2;
  for (const s of [-1, 1]) {
    const x = s * (M.halfW * 0.93 + style.flare * 0.5);
    addBox(g, skirtMat, 0.075, 0.095 + style.skirt * 0.45, len, x, M.yBot - 0.005, zc);
    addBox(g, bm, 0.078, 0.018, len * 0.94, x, M.yBot + 0.06, zc);
    if (style.material === 'carbon_gold') {
      addBox(g, mats.gold, 0.08, 0.014, len * 0.96, x, M.yBot - 0.045, zc);
    }
    if (style.fins) {
      for (const zf of [zA + 0.07, zB - 0.07]) {
        addBox(g, mats.carbon, 0.028, 0.16, 0.18, x + s * 0.03, M.yBot + 0.05, zf);
      }
    }
    for (const axle of [M.zF, M.zR]) {
      addTorus(g, flareMat, M.archR + 0.025, 0.032 + style.flare * 0.36, s * (M.halfW + style.flare * 0.32), M.wheelR, axle, 0, Math.PI / 2, 0, Math.PI);
    }
    if (style.vents) {
      const vz = M.zR - M.archR - 0.36;
      addBox(g, mats.grille, 0.03, 0.17, 0.36, s * (M.halfW + 0.004), M.beltY - 0.28, vz);
      for (let i = 0; i < 2; i++) {
        addBox(g, mats.carbon, 0.034, 0.026, 0.34, s * (M.halfW + 0.014), M.beltY - 0.24 - i * 0.075, vz);
      }
      addBox(g, bm, 0.036, 0.022, 0.05, s * (M.halfW + 0.016), M.beltY - 0.17, vz - 0.13);
    }
    addBox(g, bm, 0.02, 0.035, 0.1, s * (M.halfW + 0.012), M.beltY - 0.24, M.zF - M.archR - 0.18);
  }
}

function buildLights(g, M, vehicle, style, brand, mats, lightMats) {
  const bm = brandMat(mats, brand);
  const tailMat = lightMats.tailMat;
  const headMat = lightMats.headMat;
  const indL = lightMats.indL;
  const indR = lightMats.indR;
  const indMat = lightMats.indMat;
  const dark = mats.glossBlack;

  const yHead = M.hoodFrontY - 0.065;
  const zHead = -M.L / 2 - 0.005;
  const hx = M.halfW - 0.3;
  const smoky = style.head === 'smoked';

  for (const s of [-1, 1]) {
    const x = s * hx;
    if (style.head === 'round') {
      addCyl(g, mats.chrome, 0.115, 0.115, 0.06, 18, x, yHead, zHead, Math.PI / 2);
      addTorus(g, mats.chrome, 0.105, 0.015, x, yHead, zHead - 0.03);
      const lens = addCyl(g, headMat, 0.092, 0.092, 0.04, 18, x, yHead, zHead - 0.025, Math.PI / 2);
      lens.userData.light = 'head';
    } else if (style.head === 'twin') {
      for (const dx of [-0.105, 0.105]) {
        addCyl(g, mats.chrome, 0.072, 0.072, 0.06, 14, x + dx, yHead, zHead, Math.PI / 2);
        const lens = addCyl(g, headMat, 0.055, 0.055, 0.04, 14, x + dx, yHead, zHead - 0.025, Math.PI / 2);
        lens.userData.light = 'head';
      }
    } else if (style.head === 'led') {
      addBox(g, dark, 0.38, 0.11, 0.06, x, yHead, zHead + 0.005, 0, 0, s * 0.08);
      const bar = addBox(g, headMat, 0.31, 0.032, 0.03, x, yHead + 0.02, zHead - 0.028, 0, 0, s * 0.08);
      bar.userData.light = 'head';
      const proj = addSphere(g, headMat, 0.058, x - s * 0.1, yHead - 0.03, zHead - 0.02, 1, 0.85, 0.55);
      proj.userData.light = 'head';
    } else {
      const lensMat = smoky ? mats.glassLens : headMat;
      addBox(g, dark, 0.42, 0.12, 0.05, x, yHead, zHead + 0.015, 0, s * -0.16, 0);
      const lens = addSphere(g, lensMat, 0.13, x + s * 0.02, yHead, zHead - 0.005, 1.45, 0.5, 0.42, 0, s * -0.18, s * -0.1);
      lens.userData.light = 'head';
      if (smoky) {
        const strip = addBox(g, headMat, 0.3, 0.02, 0.03, x, yHead - 0.055, zHead - 0.025, 0, 0, s * 0.1);
        strip.userData.light = 'head';
      }
    }
    addBox(g, s < 0 ? indL : indR, 0.1, 0.03, 0.03, s * (M.halfW - 0.1), M.yBot + 0.36, -M.L / 2 + 0.015);
  }

  const yTail = M.beltY - 0.085;
  const zTail = M.L / 2 + 0.075;
  addBox(g, dark, M.W * 0.86, 0.185, 0.06, 0, yTail, zTail - 0.028);
  if (style.tail === 'classic') {
    for (const s of [-1, 1]) {
      for (let i = 0; i < 2; i++) {
        const m = addBox(g, tailMat, 0.25, 0.062, 0.03, s * (M.halfW - 0.29 - i * 0.255), yTail + 0.018, zTail);
        m.userData.light = 'tail';
        const m2 = addBox(g, tailMat, 0.25, 0.05, 0.03, s * (M.halfW - 0.29 - i * 0.255), yTail - 0.052, zTail);
        m2.userData.light = 'tail';
      }
    }
    const c = addBox(g, tailMat, 0.42, 0.055, 0.028, 0, yTail, zTail - 0.002);
    c.userData.light = 'tail';
  } else if (style.tail === 'bar') {
    const bar = addBox(g, tailMat, M.W * 0.8, 0.05, 0.03, 0, yTail + 0.02, zTail);
    bar.userData.light = 'tail';
    for (const s of [-1, 1]) {
      const v = addBox(g, tailMat, 0.045, 0.14, 0.03, s * (M.halfW - 0.11), yTail - 0.03, zTail, 0, 0, s * 0.08);
      v.userData.light = 'tail';
    }
  } else {
    for (const s of [-1, 1]) {
      const blade = addBox(g, tailMat, 0.4, 0.036, 0.03, s * (M.halfW - 0.36), yTail + 0.035, zTail, 0, 0, s * 0.16);
      blade.userData.light = 'tail';
      const corner = addBox(g, tailMat, 0.036, 0.17, 0.03, s * (M.halfW - 0.135), yTail - 0.04, zTail, 0, 0, s * 0.12);
      corner.userData.light = 'tail';
      const dot = addBox(g, tailMat, 0.06, 0.036, 0.03, s * (M.halfW - 0.6), yTail + 0.025, zTail, 0, 0, s * 0.16);
      dot.userData.light = 'tail';
    }
    const c = addBox(g, tailMat, 0.56, 0.02, 0.026, 0, yTail - 0.015, zTail);
    c.userData.light = 'tail';
  }
  for (const s of [-1, 1]) {
    addBox(g, s < 0 ? indL : indR, 0.09, 0.028, 0.03, s * (M.halfW - 0.07), yTail - 0.095, zTail + 0.008);
  }
  // small brand badge between tail lights
  addBox(g, bm, 0.07, 0.045, 0.02, 0, yTail, zTail + 0.004);
  if (indMat) g.userData.indMat = indMat;
  g.userData.tailMat = tailMat;
  g.userData.headMat = headMat;
}

function buildHood(g, M, vehicle, style, brand, mats) {
  const bm = brandMat(mats, brand);
  const z0 = -M.L / 2 + 0.34;
  const z1 = M.cabin.zWs - 0.04;
  const len = z1 - z0;
  const zc = (z0 + z1) / 2;
  const y0 = M.hoodFrontY + 0.018;
  const y1 = M.hoodRearY + 0.018;
  const yc = (y0 + y1) / 2;
  const slope = Math.atan2(y1 - y0, len);
  const w = M.W * 0.72;
  const mat = styleMat(mats, vehicle, style.material);
  const panel = addBox(g, mat, w, 0.034, len, 0, yc, zc, slope);
  panel.castShadow = true;

  if (style.scoop === 'low' || style.scoop === 'high') {
    const h = style.scoop === 'high' ? 0.085 : 0.045;
    const bulgeMat = style.material === 'paint' ? mats.paint(vehicle.paintHex) : mat;
    addBox(g, bulgeMat, style.scoop === 'high' ? 0.56 : 0.62, h, style.scoop === 'high' ? 0.78 : 0.66, 0, yc + 0.03 + h * 0.3, zc + 0.04, slope);
    if (style.scoop === 'high') {
      addBox(g, mats.grille, 0.44, 0.05, 0.03, 0, yc + 0.035, zc + 0.04 - 0.37, slope);
    }
  }
  const ventPos = style.vents === 4 ? [[-0.42, -0.15], [0.42, -0.15], [-0.42, 0.42], [0.42, 0.42]] : [[-0.46, 0.1], [0.46, 0.1]];
  for (const [vx, vzT] of ventPos) {
    const vz = zc + vzT * len * 0.8;
    const vy = yc + (vz - zc) * Math.tan(slope) + 0.028;
    addBox(g, mats.grille, 0.22, 0.02, 0.3, vx, vy, vz, slope);
    const slats = style.louvers ? 5 : 2;
    for (let i = 0; i < slats; i++) {
      addBox(g, mats.carbon, 0.2, 0.014, 0.035, vx, vy + 0.012, vz - 0.11 + i * (0.22 / (slats - 1)), slope);
    }
  }
  if (style.material === 'carbon_gold') {
    for (const sx of [-0.27, 0.27]) {
      addBox(g, mats.gold, 0.025, 0.037, len * 0.86, sx, yc + 0.006, zc, slope);
    }
  }
  addBox(g, bm, 0.1, 0.036, 0.03, -w * 0.36, yc + 0.014, z0 + 0.1, slope);
}

function buildSplitter(g, M, vehicle, style, brand, mats) {
  const bm = brandMat(mats, brand);
  const mat = style.material === 'carbon_gold' ? mats.carbonGold : mats.carbon;
  const depth = 0.13 + style.length;
  const lipY = M.yBot - 0.012;
  const frontZ = -M.L / 2 - 0.01;
  const halfWid = M.halfW + 0.025;
  addBox(g, mat, halfWid * 2, 0.034, depth, 0, lipY, frontZ - depth / 2 + 0.09);
  for (const s of [-1, 1]) {
    addBox(g, mat, 0.34, 0.03, 0.15, s * (halfWid - 0.16), lipY + 0.005, frontZ - depth * 0.32, 0, s * 0.35, 0);
    addBox(g, mat, 0.026, 0.1, depth * 0.75, s * (halfWid + 0.012), lipY + 0.04, frontZ - depth * 0.28);
    addBox(g, bm, 0.03, 0.02, depth * 0.75, s * (halfWid + 0.012), lipY + 0.085, frontZ - depth * 0.28);
  }
  addBox(g, bm, halfWid * 0.46, 0.036, 0.022, 0, lipY, frontZ - depth + 0.085);
  if (style.material === 'carbon_gold') {
    addBox(g, mats.gold, halfWid * 1.7, 0.012, 0.03, 0, lipY + 0.02, frontZ - depth + 0.1);
  }
  if (style.canards > 0) {
    const levels = style.canards === 4 ? [0, 1] : [0];
    for (const s of [-1, 1]) {
      for (const lv of levels) {
        addBox(g, mat, 0.25, 0.02, 0.115, s * (halfWid + 0.085), M.yBot + 0.2 + lv * 0.1, -M.L / 2 + 0.12 + lv * 0.03, -0.3, 0, s * 0.22);
        addBox(g, bm, 0.06, 0.022, 0.115, s * (halfWid + 0.19), M.yBot + 0.235 + lv * 0.1, -M.L / 2 + 0.12 + lv * 0.03, -0.3, 0, s * 0.22);
      }
    }
  }
  if (style.rods) {
    for (const s of [-1, 1]) {
      addRod(g, mats.silverTrim, [s * M.halfW * 0.55, lipY + 0.015, frontZ - depth + 0.11], [s * M.halfW * 0.52, M.yBot + 0.33, -M.L / 2 + 0.07], 0.008);
    }
  }
}

function makeLightMats(mats, style) {
  const tailMat = mats.makeTail(new THREE.Color(style?.tail === 'classic' ? '#ff2a1f' : '#ff2024'), 0x220303);
  const headMat = mats.makeHead(new THREE.Color(style?.tint || '#fff2dc'));
  const indMat = new THREE.MeshStandardMaterial({ color: 0x332000, emissive: new THREE.Color('#ff9800'), emissiveIntensity: 0.12, roughness: 0.3 });
  const indL = indMat.clone();
  const indR = indMat.clone();
  return { tailMat, headMat, indL, indR, indMat };
}

function buildPartInternal(vehicle, M, slot, brandId, mats, lightMats) {
  const part = PARTS[slot]?.[brandId];
  const g = new THREE.Group();
  if (!part) return g;
  const brand = brandById(brandId);
  const style = part.style;
  const lm = lightMats || makeLightMats(mats, style);
  switch (slot) {
    case 'front_body': buildFrontBody(g, M, vehicle, style, brand, mats); break;
    case 'rear_body': buildRearBody(g, M, vehicle, style, brand, mats); break;
    case 'side_body': buildSideBody(g, M, vehicle, style, brand, mats); break;
    case 'lights': buildLights(g, M, vehicle, style, brand, mats, lm); break;
    case 'hood': buildHood(g, M, vehicle, style, brand, mats); break;
    case 'splitter': buildSplitter(g, M, vehicle, style, brand, mats); break;
    default: break;
  }
  g.name = `${slot}_${brandId}`;
  g.userData.slot = slot;
  g.userData.brandId = brandId;
  return g;
}

// Standalone part builder (garage thumbnails + hero car)
export function buildPart(vehicle, slot, brandId, mats) {
  return buildPartInternal(vehicle, getMetrics(vehicle), slot, brandId, mats, null);
}

// ---------------------------------------------------------------------------
// Hero car
// ---------------------------------------------------------------------------

export function buildHeroCar(vehicle, equipped, mats) {
  const M = getMetrics(vehicle);
  const group = new THREE.Group();
  const shell = new THREE.Group();
  buildShell(shell, vehicle, M, mats);
  group.add(shell);

  const lightMats = {
    tailMat: mats.makeTail(new THREE.Color('#ff2024'), 0x220303),
    headMat: mats.makeHead(new THREE.Color('#fff2dc')),
    indMat: new THREE.MeshStandardMaterial({ color: 0x332000, emissive: new THREE.Color('#ff9800'), emissiveIntensity: 0.12, roughness: 0.3 }),
    indL: null,
    indR: null
  };
  lightMats.indL = lightMats.indMat.clone();
  lightMats.indR = lightMats.indMat.clone();

  // soft contact shadow
  const shadow = mesh(new THREE.PlaneGeometry(M.W * 1.7, M.L * 1.22), mats.blobShadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.018;
  shadow.renderOrder = 1;
  group.add(shadow);

  const wheels = {};
  for (const [key, isFront, side] of [['fl', true, -1], ['fr', true, 1], ['rl', false, -1], ['rr', false, 1]]) {
    const w = buildWheel(vehicle, M, mats, side);
    w.isFront = isFront;
    wheels[key] = w;
    group.add(w.steer);
  }

  const mounts = {};
  const current = {};
  let flare = 0;

  function layoutWheels() {
    const xOut = M.track / 2 + flare * 0.55;
    for (const key of ['fl', 'fr', 'rl', 'rr']) {
      const w = wheels[key];
      w.steer.position.set(w.side * xOut, M.wheelR, w.isFront ? M.zF : M.zR);
    }
  }

  function rebuildPart(slot, brandId, animate = false) {
    if (!PARTS[slot]?.[brandId]) return;
    const prev = mounts[slot];
    if (prev) {
      group.remove(prev);
      disposeGeometries(prev);
    }
    const mount = new THREE.Group();
    mount.name = `mount_${slot}`;
    mount.add(buildPartInternal(vehicle, M, slot, brandId, mats, lightMats));
    group.add(mount);
    mounts[slot] = mount;
    current[slot] = brandId;
    if (slot === 'side_body') {
      flare = PARTS.side_body[brandId]?.style.flare || 0;
      layoutWheels();
    }
    if (animate) {
      const frontSlot = slot === 'front_body' || slot === 'splitter' || slot === 'hood' || slot === 'lights';
      mount.userData.anim = { t: 0, dur: 0.24, dir: frontSlot ? -1 : 1 };
      mount.position.z = (frontSlot ? -1 : 1) * 0.07;
      mount.position.y = 0.025;
    }
    return mount;
  }

  for (const slot of Object.keys(equipped)) rebuildPart(slot, equipped[slot], false);
  layoutWheels();

  const state = { time: 0, night: false, braking: false };
  const tailNormal = 2.5;

  const api = {
    group,
    metrics: M,
    vehicle,
    wheels,
    mounts,
    current,
    rebuildPart,
    setEquipped(next, animate = true) {
      for (const slot of Object.keys(next)) rebuildPart(slot, next[slot], animate);
    },
    setNight(n) {
      state.night = n;
      lightMats.tailMat.emissiveIntensity = n ? 3.4 : tailNormal;
    },
    setBraking(b) {
      state.braking = !!b;
    },
    setIndicator(dir) {
      state.indicator = dir;
    },
    update(dt, st = {}) {
      state.time += dt;
      const speed = st.speed ?? 0;
      const steer = st.steer ?? 0;
      const night = st.night ?? state.night;
      const braking = st.braking ?? state.braking;
      const spinDelta = -(speed / M.wheelR) * dt;
      const slipSpin = (st.spin ?? 0) * 34 * dt;
      const driftSpin = clamp01((st.driftDeg ?? 0) / 30) * 0.6;
      for (const key of ['fl', 'fr', 'rl', 'rr']) {
        const w = wheels[key];
        const wDelta = w.isFront ? spinDelta : spinDelta - slipSpin * (1 + driftSpin);
        w.spin.rotation.x = (w.spin.rotation.x + wDelta) % TAU;
        if (w.isFront) w.steer.rotation.y = -steer * 0.44;
      }
      for (const slot of Object.keys(mounts)) {
        const m = mounts[slot];
        if (m.userData.anim) {
          const a = m.userData.anim;
          a.t += dt;
          const k = clamp01(a.t / a.dur);
          const e = easeOutCubic(k);
          m.position.z = a.dir * 0.07 * (1 - e);
          m.position.y = 0.025 * (1 - e) * Math.cos(k * 8);
          if (k >= 1) {
            m.position.set(0, 0, 0);
            m.userData.anim = null;
          }
        }
      }
      const nightBoost = night ? 3.2 : 1.0;
      lightMats.headMat.emissiveIntensity = 1.5 * nightBoost;
      lightMats.tailMat.emissiveIntensity = (night ? 2.7 : 1.6) * (braking ? 3.0 : 1.0);
      const indOn = state.indicator && state.indicator !== 'off' && Math.floor(state.time * 2.7) % 2 === 0;
      const leftOn = indOn && (state.indicator === 'left' || state.indicator === 'hazard');
      const rightOn = indOn && (state.indicator === 'right' || state.indicator === 'hazard');
      lightMats.indL.emissiveIntensity = leftOn ? 3.8 : 0.1;
      lightMats.indR.emissiveIntensity = rightOn ? 3.8 : 0.1;
    },
    dispose() {
      disposeGeometries(group);
    }
  };
  api.state = state;
  api.lightMats = lightMats;
  api.setNight(false);
  return api;
}

// ---------------------------------------------------------------------------
// Traffic vehicles (merged geometry for low draw calls)
// ---------------------------------------------------------------------------

const CAR_KINDS = {
  hatch: {
    L: 3.95, W: 1.76, H: 1.52, wheelR: 0.31, wheelZ: [-1.22, 1.24], bottom: 0.4, cabinW: 0.82,
    roof: [-0.3, 1.05, 1.54], tailW: 0.3, tailH: 0.1,
    taillight: 0.86,
    body: [[-1.98, 0.4], [-1.97, 0.6], [-1.86, 0.78], [-1.2, 0.9], [-0.82, 0.97], [0.85, 0.99], [1.75, 1.0], [1.97, 0.92], [1.98, 0.48], [1.9, 0.4]],
    cabin: [[-0.9, 0.94], [-0.42, 1.5], [1.05, 1.52], [1.84, 1.0], [1.0, 0.95], [-0.6, 0.93]]
  },
  sedan: {
    L: 4.7, W: 1.82, H: 1.44, wheelR: 0.32, wheelZ: [-1.45, 1.42], bottom: 0.41, cabinW: 0.8,
    roof: [-0.42, 0.62, 1.46], tailW: 0.36, tailH: 0.09,
    taillight: 0.84,
    body: [[-2.35, 0.41], [-2.34, 0.6], [-2.22, 0.76], [-1.3, 0.88], [-0.9, 0.95], [0.9, 0.97], [1.65, 0.98], [2.33, 0.9], [2.35, 0.5], [2.26, 0.41]],
    cabin: [[-1.02, 0.92], [-0.45, 1.41], [0.62, 1.43], [1.56, 0.95], [0.8, 0.93], [-0.7, 0.9]]
  },
  coupe: {
    L: 4.45, W: 1.88, H: 1.3, wheelR: 0.34, wheelZ: [-1.36, 1.34], bottom: 0.43, cabinW: 0.78,
    roof: [-0.16, 0.56, 1.32], tailW: 0.4, tailH: 0.075,
    taillight: 0.86,
    body: [[-2.22, 0.43], [-2.21, 0.58], [-2.08, 0.72], [-1.2, 0.8], [-0.82, 0.86], [0.85, 0.88], [1.6, 0.9], [2.2, 0.84], [2.22, 0.5], [2.14, 0.43]],
    cabin: [[-0.86, 0.83], [-0.2, 1.27], [0.56, 1.29], [1.58, 0.86], [0.7, 0.84], [-0.5, 0.82]]
  },
  suv: {
    L: 4.6, W: 1.9, H: 1.72, wheelR: 0.36, wheelZ: [-1.4, 1.4], bottom: 0.45, cabinW: 0.84,
    roof: [-0.45, 1.32, 1.75], tailW: 0.32, tailH: 0.12,
    taillight: 1.08,
    body: [[-2.3, 0.46], [-2.3, 0.72], [-2.15, 0.96], [-1.2, 1.06], [-0.95, 1.1], [0.9, 1.12], [1.75, 1.11], [2.29, 1.02], [2.3, 0.58], [2.2, 0.46]],
    cabin: [[-1.0, 1.06], [-0.5, 1.69], [1.32, 1.71], [1.95, 1.1], [1.1, 1.08], [-0.7, 1.05]]
  },
  van: {
    L: 5.35, W: 2.02, H: 2.2, wheelR: 0.36, wheelZ: [-1.75, 1.72], bottom: 0.46, cabinW: 0.88,
    roof: [-1.78, 2.5, 2.2], tailW: 0.17, tailH: 0.5,
    taillight: 1.62,
    body: [[-2.67, 0.48], [-2.67, 0.8], [-2.5, 1.0], [-2.2, 1.14], [-0.9, 1.18], [0.8, 1.2], [2.62, 1.17], [2.66, 0.6], [2.56, 0.46]],
    cabin: [[-2.2, 1.12], [-1.82, 2.12], [2.55, 2.16], [2.62, 1.17], [1.2, 1.14], [-1.6, 1.1]]
  }
};

export const TRAFFIC_KINDS = ['hatch', 'sedan', 'coupe', 'suv', 'van', 'taxi', 'boxtruck', 'semi'];

function mergeInto(group, geos, mat) {
  if (!geos.length) return null;
  const merged = mergeGeometries(geos, false);
  if (!merged) return null;
  const m = new THREE.Mesh(merged, mat);
  group.add(m);
  return m;
}

function wheelGeos(wheelR, width, x, z) {
  const g = new THREE.CylinderGeometry(wheelR, wheelR, width, 16);
  g.rotateZ(Math.PI / 2);
  g.translate(x, wheelR, z);
  return g.toNonIndexed();
}

function archGeos(wheelR, x, z) {
  const t = new THREE.TorusGeometry(wheelR + 0.045, 0.028, 5, 12, Math.PI);
  t.rotateY(Math.PI / 2);
  t.translate(x, wheelR + 0.01, z);
  return t.toNonIndexed();
}

function assembleCar(kind, colorHex, mats, opts = {}) {
  const spec = CAR_KINDS[kind] || CAR_KINDS.sedan;
  const { L, W, H, wheelR, wheelZ, bottom } = spec;
  const paint = mats.trafficPaint(colorHex);
  const bodyGeos = [];
  const glassGeos = [];
  const darkGeos = [];
  const tailGeos = [];
  const headGeos = [];
  const carbonGeos = [];

  bodyGeos.push(profileGeometry(spec.body, W, 0.05, 2).toNonIndexed());
  const [rz0, rz1, ry] = spec.roof;
  bodyGeos.push(xform(new THREE.BoxGeometry(W * spec.cabinW * 0.9, 0.045, rz1 - rz0), { pos: [0, ry + 0.01, (rz0 + rz1) / 2] }));
  glassGeos.push(profileGeometry(spec.cabin, W * spec.cabinW, 0.05, 2).toNonIndexed());

  darkGeos.push(xform(new THREE.BoxGeometry(W * 0.8, 0.22, L * 0.86), { pos: [0, bottom - 0.02, 0] }));
  darkGeos.push(xform(new THREE.BoxGeometry(W * 0.93, 0.13, 0.13), { pos: [0, bottom + 0.09, L / 2 - 0.005] }));
  darkGeos.push(xform(new THREE.BoxGeometry(W * 0.93, 0.13, 0.13), { pos: [0, bottom + 0.09, -L / 2 + 0.005] }));
  darkGeos.push(xform(new THREE.BoxGeometry(W * 0.4, 0.085, 0.05), { pos: [0, bottom + 0.27, -L / 2 - 0.005] }));

  for (const z of wheelZ) {
    for (const s of [-1, 1]) {
      darkGeos.push(wheelGeos(wheelR, 0.24, s * (W / 2 - 0.12), z));
      darkGeos.push(archGeos(wheelR, s * (W / 2 + 0.004), z));
    }
  }

  const tailY = spec.taillight;
  for (const s of [-1, 1]) {
    tailGeos.push(xform(new THREE.BoxGeometry(spec.tailW, spec.tailH, 0.03), { pos: [s * (W / 2 - 0.12 - spec.tailW / 2), tailY, L / 2 + 0.028] }));
    headGeos.push(xform(new THREE.BoxGeometry(0.3, 0.075, 0.03), { pos: [s * (W / 2 - 0.25), spec.body[2][1] + 0.02, -L / 2 - 0.022] }));
  }

  if (kind === 'taxi') {
    const sign = xform(new THREE.BoxGeometry(0.52, 0.14, 0.2), { pos: [0, spec.roof[2] + 0.12, 0.1] });
    bodyGeos.push(xform(new THREE.BoxGeometry(0.5, 0.2, 0.18), { pos: [0, spec.roof[2] + 0.11, 0.1] }));
    void sign;
  }
  if (opts.wing) {
    const wingY = H * 0.86 + 0.16;
    carbonGeos.push(xform(new THREE.BoxGeometry(W * 0.82, 0.035, 0.26), { pos: [0, wingY, L / 2 - 0.42], rot: [-0.1, 0, 0] }));
    for (const s of [-1, 1]) {
      carbonGeos.push(xform(new THREE.BoxGeometry(0.03, 0.17, 0.14), { pos: [s * W * 0.3, wingY - 0.085, L / 2 - 0.42] }));
      carbonGeos.push(xform(new THREE.BoxGeometry(0.035, 0.13, 0.28), { pos: [s * (W * 0.41 - 0.015), wingY + 0.01, L / 2 - 0.42], rot: [-0.1, 0, 0] }));
    }
  }

  const group = new THREE.Group();
  mergeInto(group, bodyGeos, paint);
  mergeInto(group, glassGeos, mats.trafficGlass);
  mergeInto(group, darkGeos, mats.darkMetal);
  if (carbonGeos.length) mergeInto(group, carbonGeos, mats.carbon);
  mergeInto(group, tailGeos, mats.trafficTail);
  mergeInto(group, headGeos, mats.trafficHead);
  return { group, length: L, width: W, height: H, kind };
}

function assembleBoxTruck(colorHex, mats) {
  const paint = mats.trafficPaint(colorHex);
  const W = 2.25, L = 6.4, H = 3.45, wheelR = 0.42;
  const bodyGeos = [];
  const glassGeos = [];
  const darkGeos = [];
  const tailGeos = [];
  const headGeos = [];
  const cargoGeos = [];

  const cab = [[-3.2, 0.55], [-3.22, 1.25], [-3.05, 1.6], [-2.6, 1.78], [-1.0, 1.82], [-0.92, 0.55]];
  bodyGeos.push(profileGeometry(cab, 2.08, 0.05, 2).toNonIndexed());
  const cabGlass = [[-3.06, 1.62], [-2.86, 2.42], [-1.25, 2.46], [-1.1, 1.8]];
  glassGeos.push(profileGeometry(cabGlass, 1.94, 0.045, 2).toNonIndexed());

  // cargo box
  cargoGeos.push(xform(new THREE.BoxGeometry(2.3, 2.55, 4.05), { pos: [0, 0.95 + 2.55 / 2, 1.1] }));
  // cargo ribs
  for (const z of [-0.5, 0.25, 1.0, 1.75, 2.5]) {
    bodyGeos.push(xform(new THREE.BoxGeometry(2.34, 2.5, 0.06), { pos: [0, 2.225, z] }));
  }
  // roof + rear door frame
  bodyGeos.push(xform(new THREE.BoxGeometry(2.34, 2.6, 0.1), { pos: [0, 2.225, 3.1] }));
  bodyGeos.push(xform(new THREE.BoxGeometry(2.34, 2.6, 0.1), { pos: [0, 2.225, -0.9] }));

  // chassis
  darkGeos.push(xform(new THREE.BoxGeometry(1.9, 0.26, 5.6), { pos: [0, 0.78, 0.4] }));
  darkGeos.push(xform(new THREE.BoxGeometry(2.2, 0.18, 0.16), { pos: [0, 0.68, 3.2] }));
  // wheels: front, rear dual
  for (const s of [-1, 1]) {
    darkGeos.push(wheelGeos(wheelR, 0.3, s * 0.95, -2.3));
    darkGeos.push(archGeos(wheelR, s * 1.05, -2.3));
    darkGeos.push(wheelGeos(wheelR, 0.56, s * 0.82, 1.75));
    darkGeos.push(wheelGeos(wheelR, 0.56, s * 0.82, 2.0));
  }
  // lights
  for (const s of [-1, 1]) {
    tailGeos.push(xform(new THREE.BoxGeometry(0.3, 0.14, 0.04), { pos: [s * 0.86, 1.05, 3.35] }));
    tailGeos.push(xform(new THREE.BoxGeometry(0.1, 0.05, 0.04), { pos: [s * 0.45, 3.28, 3.35] }));
    headGeos.push(xform(new THREE.BoxGeometry(0.34, 0.13, 0.04), { pos: [s * 0.72, 1.0, -3.23] }));
  }
  const group = new THREE.Group();
  mergeInto(group, bodyGeos, paint);
  mergeInto(group, cargoGeos, paint);
  mergeInto(group, glassGeos, mats.trafficGlass);
  mergeInto(group, darkGeos, mats.darkMetal);
  mergeInto(group, tailGeos, mats.trafficTail);
  mergeInto(group, headGeos, mats.trafficHead);
  return { group, length: L, width: W, height: H, kind: 'boxtruck' };
}

function assembleSemi(colorHex, mats) {
  const paint = mats.trafficPaint(colorHex);
  const W = 2.5, L = 12.5, H = 4.25, wheelR = 0.5;
  const bodyGeos = [];
  const glassGeos = [];
  const darkGeos = [];
  const tailGeos = [];
  const headGeos = [];
  const trailerGeos = [];

  const cab = [[-6.25, 0.7], [-6.27, 1.5], [-6.1, 2.1], [-5.7, 2.75], [-5.2, 3.15], [-3.7, 3.2], [-3.55, 1.1], [-3.55, 0.7]];
  bodyGeos.push(profileGeometry(cab, 2.42, 0.06, 2).toNonIndexed());
  const cabGlass = [[-6.06, 1.95], [-5.82, 2.9], [-5.2, 3.02], [-4.0, 3.04], [-3.78, 1.95]];
  glassGeos.push(profileGeometry(cabGlass, 2.28, 0.05, 2).toNonIndexed());
  // roof deflector
  bodyGeos.push(xform(new THREE.BoxGeometry(2.2, 0.12, 1.0), { pos: [0, 3.35, -4.4], rot: [0.3, 0, 0] }));

  // trailer
  trailerGeos.push(xform(new THREE.BoxGeometry(2.55, 2.95, 9.5), { pos: [0, 1.3 + 2.95 / 2, 1.45] }));
  // trailer side skirts + rails
  for (const s of [-1, 1]) {
    darkGeos.push(xform(new THREE.BoxGeometry(0.05, 0.5, 7.0), { pos: [s * 1.27, 0.95, 1.5] }));
  }
  // doors seam
  darkGeos.push(xform(new THREE.BoxGeometry(0.04, 2.85, 0.06), { pos: [0, 2.775, 6.22] }));
  // chassis
  darkGeos.push(xform(new THREE.BoxGeometry(1.9, 0.26, 11.4), { pos: [0, 1.02, 0.1] }));
  darkGeos.push(xform(new THREE.BoxGeometry(2.5, 0.16, 0.14), { pos: [0, 0.85, 6.2] }));
  // fairings between tractor & trailer
  for (const s of [-1, 1]) {
    darkGeos.push(xform(new THREE.BoxGeometry(0.08, 0.95, 0.9), { pos: [s * 1.16, 2.0, -3.1] }));
  }
  // wheels
  for (const s of [-1, 1]) {
    darkGeos.push(wheelGeos(wheelR, 0.34, s * 1.05, -4.9));
    darkGeos.push(archGeos(wheelR, s * 1.18, -4.9));
    for (const z of [-2.5, -1.35, 4.25, 5.4]) {
      darkGeos.push(wheelGeos(wheelR, 0.62, s * 0.92, z));
    }
  }
  // lights
  for (const s of [-1, 1]) {
    tailGeos.push(xform(new THREE.BoxGeometry(0.32, 0.16, 0.04), { pos: [s * 0.95, 1.1, 6.27] }));
    tailGeos.push(xform(new THREE.BoxGeometry(0.12, 0.06, 0.04), { pos: [s * 0.4, 4.1, 6.27] }));
    tailGeos.push(xform(new THREE.BoxGeometry(0.12, 0.06, 0.04), { pos: [s * 1.1, 1.45, 6.27] }));
    headGeos.push(xform(new THREE.BoxGeometry(0.38, 0.14, 0.04), { pos: [s * 0.82, 1.15, -6.29] }));
  }
  const group = new THREE.Group();
  mergeInto(group, bodyGeos, paint);
  mergeInto(group, trailerGeos, paint);
  mergeInto(group, glassGeos, mats.trafficGlass);
  mergeInto(group, darkGeos, mats.darkMetal);
  mergeInto(group, tailGeos, mats.trafficTail);
  mergeInto(group, headGeos, mats.trafficHead);
  return { group, length: L, width: W, height: H, kind: 'semi' };
}

export function buildTrafficCar(kind, colorHex, mats, opts = {}) {
  if (kind === 'boxtruck') return assembleBoxTruck(colorHex, mats);
  if (kind === 'semi') return assembleSemi(colorHex, mats);
  if (kind === 'taxi') return assembleCar('taxi', '#E8B21C', mats, opts);
  return assembleCar(kind, colorHex, mats, opts);
}
