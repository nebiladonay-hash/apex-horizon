// APEX HORIZON — particle FX: tire smoke, sparks, dust + ambient snow/rain

import * as THREE from 'three';
import { puffsTexture, glowTexture } from './textures.js';
import { clamp01, lerp, Rng } from '../core/utils.js';

class PointPool {
  constructor(scene, { capacity, texture, additive = false, depthWrite = false }) {
    this.capacity = capacity;
    this.count = 0;
    this.pos = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.color = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.grow = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.grav = new Float32Array(capacity);
    this.baseAlpha = new Float32Array(capacity);
    this.baseSize = new Float32Array(capacity);
    this.depth = new Float32Array(capacity);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.color, 3));
    geo.setDrawRange(0, 0);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: texture },
        uScale: { value: 1 }
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 aColor;
        varying float vAlpha;
        varying vec3 vColor;
        uniform float uScale;
        void main() {
          vAlpha = aAlpha;
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale * (340.0 / max(1.0, -mv.z));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vec4 t = texture2D(uMap, gl_PointCoord);
          gl_FragColor = vec4(vColor * t.rgb, t.a * vAlpha);
          if (gl_FragColor.a < 0.004) discard;
        }
      `,
      transparent: true,
      depthWrite,
      depthTest: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
    this.geo = geo;
    this.mat = mat;
    scene.add(this.points);
  }

  spawn(x, y, z, vx, vy, vz, size, life, r, g, b, a = 0.7, grow = 1.6, drag = 1.4, grav = 0.4) {
    let i = this.count;
    if (i >= this.capacity) {
      // recycle the oldest-ish slot
      i = Math.floor(Math.random() * this.capacity);
    } else {
      this.count++;
    }
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.baseSize[i] = size;
    this.size[i] = size;
    this.baseAlpha[i] = a;
    this.alpha[i] = a;
    this.color[i * 3] = r; this.color[i * 3 + 1] = g; this.color[i * 3 + 2] = b;
    this.grow[i] = grow;
    this.drag[i] = drag;
    this.grav[i] = grav;
    this.depth[i] = 1;
    this.geo.setDrawRange(0, this.count);
  }

  update(dt) {
    const n = this.count;
    for (let i = 0; i < n; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const k = clamp01(this.life[i] / this.maxLife[i]);
      const d = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= d;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d + this.grav[i] * dt;
      this.vel[i * 3 + 2] *= d;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.02) {
        this.pos[i * 3 + 1] = 0.02;
        this.vel[i * 3 + 1] *= -0.2;
      }
      this.size[i] = this.baseSize[i] * lerp(1, this.grow[i], 1 - k);
      // quick fade in, long fade out
      const age = 1 - k;
      this.alpha[i] = this.baseAlpha[i] * Math.min(1, age * 9) * k * k * (0.6 + 0.4 * k);
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
  }

  dispose() {
    this.points.parent?.remove(this.points);
    this.geo.dispose();
    this.mat.dispose();
  }
}

// Rigid debris chunks (instanced): collision shards with gravity, bounce and spin
class Debris {
  constructor(scene) {
    this.capacity = 56;
    this.rng = new Rng(777);
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.35, flatShading: true });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    scene.add(this.mesh);
    this.items = [];
    for (let i = 0; i < this.capacity; i++) {
      this.items.push({ life: 0, maxLife: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, wx: 0, wy: 0, wz: 0, sx: 0.1, sy: 0.1, sz: 0.1 });
    }
    this.cursor = 0;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._c = new THREE.Color();
    for (let i = 0; i < this.capacity; i++) {
      this._m.makeScale(0, 0, 0);
      this.mesh.setMatrixAt(i, this._m);
      this.mesh.setColorAt(i, this._c.set(0x000000));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  emit(x, y, z, nx, nz, power = 1, count = 6, paint = null) {
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
      const it = this.items[i];
      it.life = it.maxLife = this.rng.range(0.7, 1.8);
      it.x = x + this.rng.range(-0.3, 0.3);
      it.y = Math.max(0.1, y + this.rng.range(0.05, 0.6));
      it.z = z + this.rng.range(-0.3, 0.3);
      const kick = this.rng.range(1.5, 6.5) * power;
      it.vx = nx * kick + this.rng.range(-3, 3);
      it.vz = nz * kick + this.rng.range(-3, 3);
      it.vy = this.rng.range(1.2, 5.2) * (0.6 + power * 0.5);
      it.wx = this.rng.range(-11, 11);
      it.wy = this.rng.range(-11, 11);
      it.wz = this.rng.range(-11, 11);
      it.rx = this.rng.range(0, 6.28); it.ry = this.rng.range(0, 6.28); it.rz = this.rng.range(0, 6.28);
      const big = this.rng.next() < 0.3;
      it.sx = big ? this.rng.range(0.05, 0.13) : this.rng.range(0.02, 0.07);
      it.sy = it.sx * this.rng.range(0.4, 1.4);
      it.sz = it.sx * this.rng.range(0.6, 1.8);
      const roll = this.rng.next();
      if (paint && roll < 0.28) {
        this._c.set(paint);
      } else if (roll < 0.55) {
        this._c.set(0xb9d2e2); // glass / chrome shard
      } else if (roll < 0.85) {
        this._c.set(0x30343a); // dark metal
      } else {
        this._c.set(0xffb020); // amber indicator
      }
      this.mesh.setColorAt(i, this._c);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt) {
    let dirty = false;
    for (let i = 0; i < this.capacity; i++) {
      const it = this.items[i];
      if (it.life <= 0) continue;
      dirty = true;
      it.life -= dt;
      it.vy -= 9.8 * dt;
      it.x += it.vx * dt;
      it.y += it.vy * dt;
      it.z += it.vz * dt;
      if (it.y < 0.045) {
        it.y = 0.045;
        if (Math.abs(it.vy) > 0.8) {
          it.vy *= -0.36;
          it.vx *= 0.68; it.vz *= 0.68;
          it.wx *= 0.6; it.wz *= 0.6;
        } else {
          it.vy = 0; it.vx *= 0.9; it.vz *= 0.9; it.wx *= 0.88; it.wy *= 0.88; it.wz *= 0.88;
        }
      }
      it.rx += it.wx * dt; it.ry += it.wy * dt; it.rz += it.wz * dt;
      const k = it.life <= 0 ? 0 : clamp01(it.life / 0.45);
      const sc = k * k;
      this._p.set(it.x, it.y, it.z);
      this._q.setFromEuler(this._e.set(it.rx, it.ry, it.rz));
      this._s.set(it.sx * sc, it.sy * sc, it.sz * sc);
      this._m.compose(this._p, this._q, this._s);
      this.mesh.setMatrixAt(i, this._m);
      if (it.life <= 0) {
        this._m.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this._m);
      }
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

// Speed streaks rushing past the camera (true parallax: relative motion is +z in camera space)
class SpeedLines {
  constructor(scene, biome) {
    this.count = 54;
    this.rng = new Rng(555);
    this.lines = [];
    this.pos = new Float32Array(this.count * 6);
    for (let i = 0; i < this.count; i++) this.lines.push({ x: 0, y: 0, z: 0, len: 1, f: 1 });
    for (let i = 0; i < this.count; i++) this._reset(i, true);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const col = biome.snow ? 0xe8f1ff : biome.night ? 0xd8e2f2 : 0xfff0dd;
    this.mat = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    this.mesh = new THREE.LineSegments(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.geo = geo;
    this.vis = 0;
  }

  _reset(i, anywhere = false) {
    const l = this.lines[i];
    const a = this.rng.range(0, Math.PI * 2);
    const r = this.rng.range(2.4, 14.5);
    l.x = Math.cos(a) * r;
    l.y = Math.max(0.15, 3.0 + Math.sin(a) * r * 0.5);
    l.z = anywhere ? this.rng.range(-85, 6) : -85 - this.rng.range(0, 12);
    l.len = this.rng.range(2.2, 7.0);
    l.f = this.rng.range(0.7, 1.35);
  }

  update(dt, camPos, speed, boost = 0) {
    const targetVis = clamp01((speed - 52) / 46) * 0.75 + clamp01(boost) * 0.35;
    this.vis = lerp(this.vis, Math.min(1, targetVis), 1 - Math.exp(-dt * 4));
    this.mesh.visible = this.vis > 0.025;
    if (!this.mesh.visible) return;
    this.mesh.position.set(camPos.x, 0, camPos.z);
    this.mat.opacity = this.vis * (0.16 + boost * 0.1);
    const rel = speed * 1.22 + 10 + boost * 24;
    for (let i = 0; i < this.count; i++) {
      const l = this.lines[i];
      l.z += rel * l.f * dt;
      if (l.z > 7) this._reset(i, false);
      const len = (0.7 + speed * 0.12) * l.f * (1 + boost * 0.6);
      const i6 = i * 6;
      this.pos[i6] = l.x; this.pos[i6 + 1] = l.y; this.pos[i6 + 2] = l.z - len;
      this.pos[i6 + 3] = l.x; this.pos[i6 + 4] = l.y; this.pos[i6 + 5] = l.z;
    }
    this.geo.attributes.position.needsUpdate = true;
  }

  dispose() {
    this.mesh.parent?.remove(this.mesh);
    this.geo.dispose();
    this.mat.dispose();
  }
}

// Ambient floating motes / dust / embers drifting around the camera
class Motes {
  constructor(scene, biome) {
    this.amount = biome.motes || 0;
    this.count = Math.round(90 * Math.min(1, this.amount));
    this.visible = this.count > 0;
    if (!this.visible) return;
    this.rng = new Rng(909);
    this.pos = new Float32Array(this.count * 3);
    this.seed = [];
    for (let i = 0; i < this.count; i++) {
      const s = {
        x: this.rng.range(-15, 15), y: this.rng.range(0.2, 7.5), z: this.rng.range(-28, 3),
        ph: this.rng.range(0, 6.28), f: this.rng.range(0.5, 1.6)
      };
      this.seed.push(s);
      this.pos[i * 3] = s.x; this.pos[i * 3 + 1] = s.y; this.pos[i * 3 + 2] = s.z;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const col = biome.snow ? 0xf2f7ff : biome.night ? 0xbfd4ff : biome.hazeColor ? new THREE.Color(biome.hazeColor).lerp(new THREE.Color(0xffffff), 0.55) : 0xffe0b0;
    this.mat = new THREE.PointsMaterial({
      map: glowTexture(), color: col, size: 0.13, sizeAttenuation: true, transparent: true,
      opacity: 0.34 * Math.min(1, 0.45 + this.amount * 0.55), depthWrite: false, blending: THREE.AdditiveBlending, fog: false
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    scene.add(this.points);
    this.geo = geo;
  }

  update(dt, camPos, speed) {
    if (!this.visible) return;
    const t = performance.now() * 0.001;
    this.points.position.set(camPos.x, 0, camPos.z);
    for (let i = 0; i < this.count; i++) {
      const s = this.seed[i];
      const i3 = i * 3;
      s.z += (1.2 + speed * 0.32 * s.f) * dt;
      s.x += Math.sin(t * 0.7 * s.f + s.ph) * 0.35 * dt;
      s.y += Math.cos(t * 0.9 * s.f + s.ph * 1.7) * 0.22 * dt;
      if (s.z > 4) { s.z = -28; s.x = this.rng.range(-15, 15); s.y = this.rng.range(0.2, 7.5); }
      if (s.y < 0.1) s.y = 0.1 + Math.abs(Math.sin(t + s.ph)) * 1.5;
      this.pos[i3] = s.x; this.pos[i3 + 1] = s.y; this.pos[i3 + 2] = s.z;
    }
    this.geo.attributes.position.needsUpdate = true;
  }

  dispose() {
    if (!this.visible) return;
    this.points.parent?.remove(this.points);
    this.geo.dispose();
    this.mat.dispose();
  }
}

export class Particles {
  constructor(scene, biome) {
    this.scene = scene;
    this.biome = biome;
    this.smoke = new PointPool(scene, { capacity: 240, texture: puffsTexture(), additive: false });
    this.sparks = new PointPool(scene, { capacity: 180, texture: glowTexture(), additive: true });
    this.debris = new Debris(scene);
    this.speed = new SpeedLines(scene, biome);
    this.motes = new Motes(scene, biome);
    this.rng = new Rng(1337);
    this.smokeColor = biome.snow ? [0.93, 0.96, 0.99] : biome.wet ? [0.62, 0.68, 0.74] : [0.68, 0.66, 0.64];
    this.sprayColor = biome.snow ? [0.9, 0.94, 0.99] : [0.72, 0.78, 0.84];
    this.smokeAccum = 0;
    this.sparkAccum = 0;
    this.sprayAccum = 0;
  }

  // called every frame with the player physics + car position
  emitFromCar(p, carPos, intensity = 1) {
    const speedF = clamp01(p.speedKmh / 160);
    const rearSlide = Math.max(p.skidRear, p.skidFront * 0.6);
    const launch = p.gear === 0 && p.inputs.throttle > 0.7 && p.speedKmh < 28 && p.revLimiter < 0.5 && rearSlide > 0.14 ? 0.28 : 0;
    const slide = Math.max(0, rearSlide - 0.24);
    const amt = (slide * speedF + launch) * intensity;

    // smoke at rear wheels
    this.smokeAccum += amt * 52 * 0.016;
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    const fx = -sy, fz = -cy;
    const rx = cy, rz = -sy;
    while (this.smokeAccum >= 1) {
      this.smokeAccum -= 1;
      const side = this.rng.sign();
      const lx = rx * side * 0.82 + fx * 1.45 * -1;
      const lz = rz * side * 0.82 + fz * 1.45 * -1;
      const jitter = this.rng.range(-0.15, 0.15);
      const c = this.smokeColor;
      const shade = this.rng.range(0.88, 1.06);
      this.smoke.spawn(
        carPos.x + lx + jitter, 0.16, carPos.z + lz + this.rng.range(-0.2, 0.2),
        rx * side * this.rng.range(0.5, 1.6) + fx * p.u * 0.12 + this.rng.range(-0.6, 0.6),
        this.rng.range(0.5, 1.4),
        rz * side * this.rng.range(0.5, 1.6) + fz * p.u * 0.12 + this.rng.range(-0.6, 0.6),
        this.rng.range(0.34, 0.62) * (0.8 + amt * 0.35),
        this.rng.range(0.7, 1.4),
        c[0] * shade, c[1] * shade, c[2] * shade,
        this.rng.range(0.2, 0.34) * (0.5 + amt * 0.5),
        this.rng.range(1.2, 2.0), 1.25, 0.14
      );
    }

    // wet / snowy road spray plume kicked up behind the wheels
    if ((this.biome.snow || (this.biome.wet && this.biome.weather === 'rain')) && p.speedKmh > 32) {
      this.sprayAccum += (speedF * 1.25 + 0.15) * 20 * 0.016 * intensity;
      while (this.sprayAccum >= 1) {
        this.sprayAccum -= 1;
        const side = this.rng.sign();
        const lx = rx * side * 0.86 + fx * 1.6 * -1;
        const lz = rz * side * 0.86 + fz * 1.6 * -1;
        const c = this.sprayColor;
        const shade = this.rng.range(0.92, 1.05);
        this.smoke.spawn(
          carPos.x + lx + this.rng.range(-0.2, 0.2), 0.14, carPos.z + lz + this.rng.range(-0.25, 0.25),
          fx * p.u * 0.16 + rx * side * this.rng.range(0.3, 1.4) + this.rng.range(-0.4, 0.4),
          this.rng.range(0.35, 1.2),
          fz * p.u * 0.16 + rz * side * this.rng.range(0.3, 1.4) + this.rng.range(-0.4, 0.4),
          this.rng.range(0.26, 0.5) * (0.7 + speedF * 0.3),
          this.rng.range(0.3, 0.6),
          c[0] * shade, c[1] * shade, c[2] * shade,
          this.rng.range(0.07, 0.14) * (0.5 + speedF * 0.5),
          this.rng.range(1.5, 2.3), 1.8, 0.12
        );
      }
    }
  }

  // exhaust backfire / afterburn on upshift or boost drop: flame burst + dark puffs
  backfire(carPos, p, strength = 1) {
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    const fx = -sy, fz = -cy;
    const rx = cy, rz = -sy;
    for (const side of [-1, 1]) {
      const ex = carPos.x - fx * 2.05 + rx * side * 0.42;
      const ez = carPos.z - fz * 2.05 + rz * side * 0.42;
      const n = 4 + Math.floor(this.rng.next() * 4 * strength);
      for (let i = 0; i < n; i++) {
        const back = p.u * 0.22 + this.rng.range(2, 6.5) * strength;
        const blue = this.rng.next() < 0.35;
        this.sparks.spawn(
          ex + this.rng.range(-0.08, 0.08), 0.3 + this.rng.range(-0.05, 0.08), ez + this.rng.range(-0.08, 0.08),
          -fx * back + rx * side * this.rng.range(0.1, 1.3) + this.rng.range(-0.5, 0.5),
          this.rng.range(0.2, 1.4),
          -fz * back + rz * side * this.rng.range(0.1, 1.3) + this.rng.range(-0.5, 0.5),
          this.rng.range(0.28, 0.55) * (0.7 + strength * 0.4),
          this.rng.range(0.08, 0.2),
          1.0, blue ? 0.55 : this.rng.range(0.5, 0.78), blue ? 0.95 : this.rng.range(0.14, 0.3),
          1.0, 1.9, 3.2, -0.6
        );
      }
      if (this.rng.next() < 0.85) {
        this.smoke.spawn(
          ex, 0.34, ez,
          -fx * (p.u * 0.12 + 1.2) + this.rng.range(-0.4, 0.4), this.rng.range(0.3, 0.9), -fz * (p.u * 0.12 + 1.2) + this.rng.range(-0.4, 0.4),
          0.3, 0.55, 0.2, 0.2, 0.22, 0.42, 2.4, 1.2, 0.2
        );
      }
    }
  }

  update(dt, camPos = null, p = null) {
    this.smoke.update(dt);
    this.sparks.update(dt);
    this.debris.update(dt);
    if (camPos) {
      const speed = p ? Math.abs(p.u) : 0;
      this.speed.update(dt, camPos, speed, p ? p.boost : 0);
      this.motes.update(dt, camPos, speed);
    }
  }

  emitSparks(x, y, z, count = 12, dirX = 0, dirZ = 0, power = 1) {
    for (let i = 0; i < count; i++) {
      const a = this.rng.range(0, Math.PI * 2);
      const sp = this.rng.range(1.5, 7) * power;
      this.sparks.spawn(
        x + this.rng.range(-0.3, 0.3), y + this.rng.range(-0.15, 0.35), z + this.rng.range(-0.3, 0.3),
        Math.cos(a) * sp + dirX, this.rng.range(0.8, 4.2) * power, Math.sin(a) * sp + dirZ,
        this.rng.range(0.1, 0.22) * (0.8 + power * 0.3),
        this.rng.range(0.25, 0.7),
        1.0, this.rng.range(0.62, 0.9), this.rng.range(0.18, 0.42),
        1.0, 0.6, 1.1, 4.6
      );
    }
  }

  // collision debris shards: (nx, nz) = direction the struck body is pushed toward
  emitDebris(x, y, z, nx = 0, nz = 0, power = 1, count = 6, paint = null) {
    this.debris.emit(x, y, z, nx, nz, power, count, paint);
  }

  emitDust(x, z, color = [0.72, 0.64, 0.5], n = 5, scale = 1) {
    for (let i = 0; i < n; i++) {
      const a = this.rng.range(0, Math.PI * 2);
      this.smoke.spawn(
        x, 0.2, z,
        Math.cos(a) * this.rng.range(1, 3.2) * scale, this.rng.range(0.6, 1.8) * scale, Math.sin(a) * this.rng.range(1, 3.2) * scale,
        this.rng.range(0.7, 1.3) * scale, this.rng.range(0.5, 1.1),
        color[0], color[1], color[2], 0.42, 2.2, 2.0, 0.3
      );
    }
  }

  dispose() {
    this.smoke.dispose();
    this.sparks.dispose();
    this.debris.dispose();
    this.speed.dispose();
    this.motes.dispose();
  }
}

// Ambient snow / rain field that follows the camera
export class Weather {
  constructor(scene, biome) {
    this.biome = biome;
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.rng = new Rng(4242);
    this.mode = biome.snow ? 'snow' : biome.weather === 'rain' ? 'rain' : null;
    if (!this.mode) return;

    if (this.mode === 'snow') {
      this.count = 1100;
      this.box = { x: 60, y: 24, z: 70 };
      this.positions = new Float32Array(this.count * 3);
      this.speeds = new Float32Array(this.count * 3);
      for (let i = 0; i < this.count; i++) this._seedSnow(i, true);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
      const mat = new THREE.PointsMaterial({
        map: glowTexture(), color: 0xffffff, size: 0.24, sizeAttenuation: true, transparent: true,
        opacity: 0.82, depthWrite: false, blending: THREE.NormalBlending, fog: true
      });
      this.points = new THREE.Points(geo, mat);
      this.points.frustumCulled = false;
      this.points.renderOrder = 7;
      this.group.add(this.points);
      this.geo = geo;
    } else if (this.mode === 'rain') {
      this.count = 700;
      this.box = { x: 46, y: 20, z: 56 };
      this.positions = new Float32Array(this.count * 2 * 3);
      this.seeds = [];
      for (let i = 0; i < this.count; i++) {
        this.seeds.push({
          x: this.rng.range(-this.box.x / 2, this.box.x / 2),
          y: this.rng.range(0, this.box.y),
          z: this.rng.range(-this.box.z, this.box.z * 0.3),
          v: this.rng.range(22, 34)
        });
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
      const mat = new THREE.LineBasicMaterial({ color: 0xa8c4e0, transparent: true, opacity: 0.3, depthWrite: false, fog: false });
      this.lines = new THREE.LineSegments(geo, mat);
      this.lines.frustumCulled = false;
      this.lines.renderOrder = 7;
      this.group.add(this.lines);
      this.geo = geo;
    }
  }

  _seedSnow(i, anywhere = false) {
    const b = this.box;
    this.positions[i * 3] = this.rng.range(-b.x / 2, b.x / 2);
    this.positions[i * 3 + 1] = anywhere ? this.rng.range(0, b.y) : b.y + this.rng.range(0, 2);
    this.positions[i * 3 + 2] = this.rng.range(-b.z, b.z * 0.3);
    this.speeds[i * 3] = this.rng.range(-1.6, 2.2);
    this.speeds[i * 3 + 1] = -this.rng.range(1.2, 3.4);
    this.speeds[i * 3 + 2] = this.rng.range(2.5, 6.5);
  }

  update(dt, camPos, carSpeed = 0) {
    if (!this.mode) return;
    const t = performance.now() * 0.001;
    this.group.position.set(camPos.x, 0, camPos.z);
    if (this.mode === 'snow') {
      const b = this.box;
      const p = this.positions;
      for (let i = 0; i < this.count; i++) {
        const i3 = i * 3;
        p[i3] += (this.speeds[i3] + Math.sin(t * 1.3 + i) * 0.5) * dt;
        p[i3 + 1] += this.speeds[i3 + 1] * dt;
        p[i3 + 2] += (this.speeds[i3 + 2] + carSpeed * 0.32) * dt;
        if (p[i3 + 1] < 0) { p[i3 + 1] = b.y; p[i3] = this.rng.range(-b.x / 2, b.x / 2); }
        if (p[i3 + 2] > b.z * 0.15) { p[i3 + 2] = -b.z; p[i3] = this.rng.range(-b.x / 2, b.x / 2); }
        if (p[i3] > b.x / 2) p[i3] -= b.x;
        if (p[i3] < -b.x / 2) p[i3] += b.x;
      }
      this.geo.attributes.position.needsUpdate = true;
    } else if (this.mode === 'rain') {
      const p = this.positions;
      const lenK = 0.032 + Math.min(0.05, carSpeed * 0.0012);
      for (let i = 0; i < this.count; i++) {
        const s = this.seeds[i];
        s.y -= s.v * dt;
        s.z += (carSpeed * 0.42) * dt;
        if (s.y < 0) { s.y += this.box.y; s.x = this.rng.range(-this.box.x / 2, this.box.x / 2); }
        if (s.z > 6) { s.z -= this.box.z; s.x = this.rng.range(-this.box.x / 2, this.box.x / 2); }
        const i6 = i * 6;
        p[i6] = s.x;
        p[i6 + 1] = s.y;
        p[i6 + 2] = s.z;
        p[i6 + 3] = s.x - s.v * lenK * 0.12;
        p[i6 + 4] = s.y + s.v * lenK;
        p[i6 + 5] = s.z + s.v * lenK * 0.22;
      }
      this.geo.attributes.position.needsUpdate = true;
    }
  }

  dispose() {
    this.scene.remove(this.group);
    this.geo?.dispose();
  }
}
