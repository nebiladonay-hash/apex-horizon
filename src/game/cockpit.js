// APEX HORIZON — cockpit interior: dashboard, steering wheel, live gauges, center screen, rear-view mirror RT

import * as THREE from 'three';
import { materials as mats } from '../render/materials.js';
import { makeCanvas, clamp, clamp01, TAU, fmt } from '../core/utils.js';
import { APP } from '../data/strings.js';

export class Cockpit {
  constructor({ scene, renderer, vehicle, biome }) {
    this.scene = scene;
    this.renderer = renderer; // ApexRenderer
    this.vehicle = vehicle;
    this.biome = biome;
    this.group = new THREE.Group();
    this.group.name = 'cockpit';
    this.group.visible = false;
    scene.add(this.group);

    // metrics (same layout maths as carModel)
    const H = vehicle.heightM, W = vehicle.widthM;
    const M = {
      H, W, halfW: W / 2, beltY: H * 0.655, roofY: H - 0.014,
      cabin: vehicle.style === 'fastback'
        ? { zWs: -0.64, roofStart: -0.08, roofEnd: 0.74, zRg: 1.62, wF: 0.8 }
        : { zWs: -0.98, roofStart: -0.32, roofEnd: 0.62, zRg: 1.46, wF: 0.82 }
    };
    this.M = M;
    const beltY = M.beltY;
    const zWs = M.cabin.zWs;
    const cabinW = W * M.cabin.wF;

    const dark = mats.interiorDark;
    const soft = mats.interiorSoft;
    const trim = mats.silverTrim;
    const accentMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(vehicle.accentHex).getHex(), roughness: 0.5, metalness: 0.3 });
    const redStitch = mats.redAccent;

    const box = (w, h, d, x, y, z, mat, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      this.group.add(m);
      this._geos.push(m.geometry);
      return m;
    };
    this._geos = [];

    // ---- dashboard ----
    const dashZ = zWs + 0.74;
    box(cabinW * 1.02, 0.2, 0.62, 0, beltY + 0.0, dashZ, soft);
    box(cabinW * 1.0, 0.055, 0.34, 0, beltY + 0.135, dashZ - 0.1, dark, -0.16);
    // instrument binnacle (driver = left, x negative)
    const dX = -0.36;
    box(0.5, 0.05, 0.22, dX, beltY + 0.19, dashZ - 0.02, soft, 0.18);
    box(0.52, 0.035, 0.04, dX, beltY + 0.155, dashZ - 0.13, trim);
    // centre stack / screen surround
    box(0.34, 0.24, 0.08, 0.02, beltY + 0.03, dashZ - 0.27, dark);
    box(0.32, 0.02, 0.05, 0.02, beltY + 0.155, dashZ - 0.26, trim);
    // air vents
    for (const vx of [-0.02, 0.3, -0.62]) {
      box(0.12, 0.07, 0.03, vx, beltY + 0.115, dashZ - 0.2, mats.glossBlack || dark);
    }
    // console tunnel
    box(0.28, 0.34, 1.1, 0.0, beltY - 0.34, dashZ + 0.3, dark);
    box(0.1, 0.06, 0.2, 0.0, beltY - 0.12, dashZ + 0.12, trim); // shifter
    // door cards
    for (const s of [-1, 1]) {
      box(0.06, 0.52, 1.8, s * (M.halfW * 0.86), beltY - 0.2, zWs + 1.3, dark);
      box(0.07, 0.06, 0.6, s * (M.halfW * 0.84), beltY + 0.05, zWs + 1.0, trim);
      box(0.075, 0.04, 0.3, s * (M.halfW * 0.84), beltY - 0.08, zWs + 0.9, redStitch);
    }
    // A-pillars
    for (const s of [-1, 1]) {
      const p = box(0.075, 0.07, 1.02, s * (cabinW * 0.47), beltY + 0.27, zWs + 0.42, dark);
      p.rotation.x = -0.82;
      p.rotation.z = s * 0.1;
    }
    // roof header + sun visors
    box(cabinW * 0.95, 0.06, 0.3, 0, M.roofY - 0.035, M.cabin.roofStart + 0.14, soft);
    for (const s of [-1, 1]) box(0.26, 0.025, 0.14, s * 0.22, M.roofY - 0.085, M.cabin.roofStart + 0.2, dark, 0.15);

    // ---- steering wheel ----
    this.wheel = new THREE.Group();
    const wheelZ = dashZ - 0.42;
    const wheelY = beltY + 0.075;
    this.wheel.position.set(dX, wheelY, wheelZ);
    this.wheel.rotation.x = -0.34;
    this.group.add(this.wheel);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.021, 10, 34), mats.leather);
    this.wheel.add(rim);
    this._geos.push(rim.geometry);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.07, 0.045, 18), soft);
    hub.rotation.x = Math.PI / 2;
    this.wheel.add(hub);
    this._geos.push(hub.geometry);
    for (const s of [-1, 1]) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.036, 0.022), trim);
      spoke.position.set(s * 0.1, -0.006, -0.004);
      spoke.rotation.z = s * 0.06;
      this.wheel.add(spoke);
      this._geos.push(spoke.geometry);
    }
    const bottomSpoke = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.11, 0.022), trim);
    bottomSpoke.position.set(0, -0.1, -0.004);
    this.wheel.add(bottomSpoke);
    this._geos.push(bottomSpoke.geometry);
    // red 12 o'clock marker
    const marker = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.045, 0.026), redStitch);
    marker.position.set(0, 0.165, 0.004);
    this.wheel.add(marker);
    this._geos.push(marker.geometry);
    // column
    box(0.07, 0.07, 0.3, dX, wheelY - 0.04, wheelZ - 0.17, dark, 0.34);

    // ---- gauge cluster (canvas) ----
    const gc = makeCanvas(640, 200);
    this.gaugeCanvas = gc.canvas;
    this.gaugeCtx = gc.ctx;
    this.gaugeTex = new THREE.CanvasTexture(gc.canvas);
    this.gaugeTex.colorSpace = THREE.SRGBColorSpace;
    const gaugeMat = new THREE.MeshBasicMaterial({ map: this.gaugeTex, toneMapped: false });
    const gauge = new THREE.Mesh(new THREE.PlaneGeometry(0.27, 0.0844), gaugeMat);
    gauge.position.set(dX, beltY + 0.155, dashZ - 0.13);
    gauge.rotation.x = -0.12;
    this.group.add(gauge);
    this._geos.push(gauge.geometry);
    this._mats = [gaugeMat, accentMat];

    // ---- centre screen (canvas) ----
    const sc = makeCanvas(448, 288);
    this.screenCanvas = sc.canvas;
    this.screenCtx = sc.ctx;
    this.screenTex = new THREE.CanvasTexture(sc.canvas);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    const screenMat = new THREE.MeshBasicMaterial({ map: this.screenTex, toneMapped: false });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.265, 0.17), screenMat);
    screen.position.set(0.02, beltY + 0.025, dashZ - 0.305);
    screen.rotation.set(0.06, -0.19, 0);
    this.group.add(screen);
    this._geos.push(screen.geometry);
    this._mats.push(screenMat);

    // ---- rear-view mirror with live RT ----
    const mirrorLocal = new THREE.Vector3(0, M.roofY - 0.105, M.cabin.roofStart + 0.06);
    this.mirrorLocal = mirrorLocal;
    box(0.07, 0.05, 0.05, 0, mirrorLocal.y + 0.03, mirrorLocal.z - 0.01, dark);
    const housing = box(0.3, 0.1, 0.035, mirrorLocal.x, mirrorLocal.y, mirrorLocal.z, dark);
    housing.rotation.x = 0.06;
    this.mirrorRT = new THREE.WebGLRenderTarget(256, 88, {
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, stencilBuffer: false
    });
    this.mirrorRT.texture.colorSpace = THREE.SRGBColorSpace;
    const mirrorMat = new THREE.MeshBasicMaterial({ map: this.mirrorRT.texture, toneMapped: false });
    const mirror = new THREE.Mesh(new THREE.PlaneGeometry(0.27, 0.082), mirrorMat);
    mirror.position.set(mirrorLocal.x, mirrorLocal.y, mirrorLocal.z + 0.02);
    mirror.rotation.x = 0.06;
    this.group.add(mirror);
    this._geos.push(mirror.geometry);
    this._mats.push(mirrorMat);
    this.mirrorCam = new THREE.PerspectiveCamera(34, 256 / 88, 0.1, 220);
    this._v1 = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._v3 = new THREE.Vector3();

    this.uiAccum = 1;
    this.last = { speed: 0, gear: 'D1', rpm: 900, boost: 0, score: 0, combo: 1, time: 0, drift: 0, rank: 1 };
  }

  setVisible(v) {
    this.group.visible = !!v;
  }

  // world transform helper (local → world using yaw, car at y=0)
  _toWorld(lx, ly, lz, yaw, carPos, out) {
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    // local x = right, local z = rear (forward is -z)
    out.set(carPos.x + cy * lx - sy * lz, ly, carPos.z - sy * lx - cy * lz);
    return out;
  }

  update(dt, p, carPos, yaw, st = {}) {
    const pos = this.group.position;
    const damp = 1 - Math.exp(-30 * dt);
    pos.x += (carPos.x - pos.x) * damp;
    pos.z += (carPos.z - pos.z) * damp;
    this.group.rotation.y = yaw;
    this.group.rotation.z = clamp(-p.ay * 0.0022, -0.03, 0.03);
    this.group.rotation.x = clamp(p.ax * 0.0018, -0.025, 0.025);

    this.wheel.rotation.z = p.steerAngle * 2.35;

    this.last = { ...this.last, ...st };
    this.uiAccum += dt;
    if (this.uiAccum >= 0.03) {
      this.uiAccum = 0;
      this._drawGauge(p);
      this._drawScreen(p, this.last);
      this.gaugeTex.needsUpdate = true;
      this.screenTex.needsUpdate = true;
    }

    // ---- mirror render ----
    if (this.group.visible && this.renderer) {
      const mc = this.mirrorCam;
      const mp = this._toWorld(this.mirrorLocal.x, this.mirrorLocal.y - 0.015, this.mirrorLocal.z + 0.1, yaw, carPos, this._v1);
      mc.position.copy(mp);
      const tgt = this._toWorld(this.mirrorLocal.x, this.mirrorLocal.y - 0.6, this.mirrorLocal.z + 12, yaw, carPos, this._v2);
      mc.up.set(0, 1, 0);
      mc.lookAt(tgt);
      // hide cockpit + hero car while rendering mirror
      const wasVisible = this.group.visible;
      const hero = st.heroGroup;
      const heroVis = hero ? hero.visible : true;
      this.group.visible = false;
      if (hero) hero.visible = false;
      const r = this.renderer;
      const prevTarget = r.getRenderTarget ? r.getRenderTarget() : null;
      r.setRenderTarget(this.mirrorRT);
      r.render(this.scene, mc);
      r.setRenderTarget(prevTarget);
      this.group.visible = wasVisible;
      if (hero) hero.visible = heroVis;
    }
  }

  _drawGauge(p) {
    const ctx = this.gaugeCtx;
    const W = 640, H = 200;
    ctx.clearRect(0, 0, W, H);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0b0c10');
    g.addColorStop(1, '#05060a');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, W - 3, H - 3);

    // RPM arc (left half of cluster)
    const cx = 172, cy = 168, R = 132;
    const a0 = Math.PI * 1.02, a1 = Math.PI * 1.98;
    const redline = p.redline || 7800;
    const rpmF = clamp(p.rpm / redline, 0, 1.02);
    ctx.lineCap = 'round';
    ctx.lineWidth = 16;
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.beginPath(); ctx.arc(cx, cy, R, a0, a1); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,176,32,0.93)';
    ctx.beginPath(); ctx.arc(cx, cy, R, a0, a0 + (a1 - a0) * clamp01(rpmF / 0.84)); ctx.stroke();
    ctx.strokeStyle = '#ff3b30';
    ctx.beginPath(); ctx.arc(cx, cy, R, a0 + (a1 - a0) * 0.84, a1); ctx.stroke();
    // ticks
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    for (let i = 0; i <= 8; i++) {
      const a = a0 + (a1 - a0) * (i / 8);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (R - 16), cy + Math.sin(a) * (R - 16));
      ctx.lineTo(cx + Math.cos(a) * (R - 30), cy + Math.sin(a) * (R - 30));
      ctx.stroke();
    }
    // needle
    const na = a0 + (a1 - a0) * clamp(rpmF, 0, 1);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(na) * (R - 44), cy + Math.sin(na) * (R - 44));
    ctx.lineTo(cx + Math.cos(na) * (R - 8), cy + Math.sin(na) * (R - 8));
    ctx.stroke();
    ctx.fillStyle = '#ff4d4d';
    ctx.beginPath(); ctx.arc(cx, cy, 8, 0, TAU); ctx.fill();

    // speed (big, tabular)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 92px "Barlow Condensed", "Inter", sans-serif';
    ctx.fillText(String(Math.round(p.speedKmh)).padStart(0, ' '), 352, 130);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '600 22px "Inter", sans-serif';
    ctx.fillText('KM/H', 352, 160);
    ctx.fillStyle = '#FFB020';
    ctx.font = '700 24px "Rajdhani", "Inter", sans-serif';
    ctx.fillText(`RPM ${Math.round(p.rpm)}`, 352, 32);

    // gear box
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath(); ctx.roundRect(478, 42, 120, 116, 14); ctx.fill();
    ctx.fillStyle = '#FFB020';
    ctx.font = '700 84px "Barlow Condensed", "Inter", sans-serif';
    ctx.fillText(p.gearLabel || 'D1', 538, 132);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '600 15px "Inter", sans-serif';
    ctx.fillText(p.reverse ? 'REVERSE' : 'GEAR', 538, 172);

    // boost bar
    const bx = 352 - 70, by = 176, bw = 140, bh = 8;
    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 4); ctx.fill();
    ctx.fillStyle = '#38D9F5';
    ctx.beginPath(); ctx.roundRect(bx, by, bw * clamp01(p.boost), bh, 4); ctx.fill();
    if (p.rpm > p.redline - 350) {
      ctx.fillStyle = 'rgba(255,60,60,0.85)';
      ctx.beginPath(); ctx.roundRect(14, 10, 96, 26, 6); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '700 16px "Rajdhani", sans-serif';
      ctx.fillText('REDLINE', 62, 29);
    }
  }

  _drawScreen(p, st) {
    const ctx = this.screenCtx;
    const W = 448, H = 288;
    ctx.fillStyle = '#05070c';
    ctx.fillRect(0, 0, W, H);
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#0b1524');
    grad.addColorStop(1, '#060a12');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#FFB020';
    ctx.font = '800 italic 34px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(APP.name, 20, 42);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = '600 15px "Inter", sans-serif';
    ctx.fillText('VOLT FM 98.4  ·  LIVE', 20, 64);

    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(20, 80); ctx.lineTo(W - 20, 80); ctx.stroke();

    // drift score module
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '700 15px "Inter", sans-serif';
    ctx.fillText('DRIFT SCORE', 20, 112);
    ctx.fillStyle = p.isDrifting ? '#38E07B' : '#ffffff';
    ctx.font = '700 46px "Barlow Condensed", sans-serif';
    ctx.fillText(fmt(st.score || 0), 20, 160);
    ctx.fillStyle = '#38D9F5';
    ctx.font = '700 22px "Rajdhani", sans-serif';
    ctx.fillText(`×${(st.combo || 1).toFixed(1)}`, 20, 190);

    // boost + g meter
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '700 15px "Inter", sans-serif';
    ctx.fillText('TURBO', 250, 112);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath(); ctx.roundRect(250, 124, 172, 14, 7); ctx.fill();
    ctx.fillStyle = '#38D9F5';
    ctx.beginPath(); ctx.roundRect(250, 124, 172 * clamp01(p.boost), 14, 7); ctx.fill();

    // lateral / longitudinal g dot
    const gx = 336, gy = 196, gr = 44;
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(gx, gy, gr, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(gx - gr, gy); ctx.lineTo(gx + gr, gy); ctx.moveTo(gx, gy - gr); ctx.lineTo(gx, gy + gr); ctx.stroke();
    const dotX = gx + clamp(p.ay / 9.81, -1.15, 1.15) * (gr - 8);
    const dotY = gy + clamp(p.ax / 9.81, -1.15, 1.15) * (gr -8);
    ctx.fillStyle = '#FFB020';
    ctx.beginPath(); ctx.arc(dotX, dotY, 6, 0, TAU); ctx.fill();

    // position / time
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '700 15px "Inter", sans-serif';
    ctx.fillText('POSITION', W - 24, 218);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 50px "Barlow Condensed", sans-serif';
    ctx.fillText(st.rankLabel || '1ST', W - 24, 266);
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '600 17px "Rajdhani", sans-serif';
    ctx.fillText(st.timeLabel || '0:00.0', 250, 266);
    ctx.fillStyle = '#FFB020';
    ctx.fillRect(250, 274, 172 * clamp01(st.progress || 0), 4);
  }

  dispose() {
    this.scene.remove(this.group);
    for (const g of this._geos) g.dispose();
    for (const m of this._mats) m.dispose();
    this.gaugeTex.dispose();
    this.screenTex.dispose();
    this.mirrorRT.dispose();
    this.group.traverse((o) => { if (o.isMesh && o.geometry) o.geometry.dispose(); });
  }
}
