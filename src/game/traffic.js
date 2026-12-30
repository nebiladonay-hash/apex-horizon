// APEX HORIZON — traffic & rival racers: pooled vehicles, lane AI, overtakes, rubber-banding

import * as THREE from 'three';
import { buildTrafficCar, disposeGeometries } from '../vehicles/carModel.js';
import { materials as mats } from '../render/materials.js';
import { RIVALS } from '../data/rivals.js';
import { clamp, clamp01, lerp, smoothstep, moveToward, Rng } from '../core/utils.js';

const TRAFFIC_COLORS = [
  '#d9dde2', '#c4c9cf', '#8d949c', '#565c64', '#2a2e34', '#f1f2f4', '#1d2a44', '#7d1f24',
  '#3d5a45', '#c8b08a', '#4a6078', '#9aa3ad', '#20242a', '#b7b2a6'
];
const TRUCK_COLORS = ['#e9eaec', '#d7d9db', '#b9bec4', '#5c6f86', '#8a2f2f', '#2f4b6e', '#e0d6c2'];
const TAXI_COLOR = '#E8B21C';

const KIND_WEIGHTS = [
  ['sedan', 0.24], ['hatch', 0.17], ['suv', 0.16], ['coupe', 0.1],
  ['van', 0.1], ['taxi', 0.06], ['boxtruck', 0.09], ['semi', 0.08]
];

// kerb-mass (kg) per vehicle kind — drives rigid-body collision response
const KIND_MASS = {
  hatch: 1150, sedan: 1400, coupe: 1350, suv: 1900, van: 2100,
  taxi: 1500, boxtruck: 3500, semi: 9000
};

export class TrafficSystem {
  constructor({ scene, world, biome, rngSeed = 2024 }) {
    this.scene = scene;
    this.world = world;
    this.biome = biome;
    this.rng = new Rng(rngSeed);
    this.group = new THREE.Group();
    this.group.name = 'traffic';
    scene.add(this.group);
    this.entities = [];
    this.pool = [];
    this.rivals = [];
    this.onNearMiss = null;
    this.onRivalLaneBlip = null;
    this.shadowGeo = new THREE.PlaneGeometry(1, 1);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.shadowMat = this._makeShadowMat();
    this.trafficCount = biome.trafficCount;
    this.rushMode = false;
    this.playerLane = 1;
    this.spawnCursor = 0;
    this.rivalBaseSpeed = 44;
  }

  _makeShadowMat() {
    return mats.blobShadowMat;
  }

  pickKind() {
    const r = this.rng.next();
    let acc = 0;
    for (const [kind, w] of KIND_WEIGHTS) {
      acc += w;
      if (r <= acc) return kind;
    }
    return 'sedan';
  }

  _buildEntity(kind, colorHex, opts = {}) {
    const car = buildTrafficCar(kind, colorHex, mats, opts);
    const wrap = new THREE.Group();
    car.group.position.y = 0;
    wrap.add(car.group);
    const shadow = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    shadow.scale.set(car.width * 1.75, car.length * 1.22, 1);
    shadow.position.y = 0.025;
    shadow.renderOrder = 1;
    wrap.add(shadow);
    wrap.rotation.order = 'YXZ';
    wrap.visible = false;
    this.group.add(wrap);
    const mass = KIND_MASS[kind] || 1450;
    const inertia = mass * (car.length * car.length + car.width * car.width) / 12;
    return {
      wrap, carGroup: car.group, length: car.length, width: car.width, height: car.height, kind,
      x: 0, z: 0, yaw: 0, speed: 0, baseSpeed: 26, lane: 0, targetLane: 0, latV: 0,
      active: false, isRival: false, rival: null, name: '', plate: '', colorHex,
      changeCd: 1 + Math.random() * 2, nearCounted: false, passed: false, finished: false, launch: 0,
      mass, inertia, yawVel: 0, spinYaw: 0, knockVx: 0, knockVz: 0, stunned: 0, hitFlash: 0
    };
  }

  // world-space velocity of an entity (m/s)
  entityVel(e) {
    return { vx: e.latV + e.knockVx, vz: -e.speed + e.knockVz };
  }

  // apply a world-space impulse J=(jx,jz) at body-relative offset (rx,rz) from the CG
  applyImpulse(e, jx, jz, rx = 0, rz = 0) {
    if (!e.active) return;
    e.knockVx += jx / e.mass;
    e.knockVz += jz / e.mass;
    const torque = rz * jx - rx * jz;
    e.yawVel = clamp(e.yawVel + torque / e.inertia, -3.2, 3.2);
    e.stunned = Math.max(e.stunned, 0.9);
    e.hitFlash = 1;
  }

  _spawnTrafficAt(playerZ, aheadMin, aheadMax) {
    const biome = this.biome;
    const lanes = biome.lanes;
    const kind = this.pickKind();
    const truck = kind === 'semi' || kind === 'boxtruck';
    let lane;
    if (truck) lane = this.rng.chance(0.75) ? lanes - 1 : Math.max(0, lanes - 2);
    else lane = this.rng.int(0, lanes - 1);
    // find a free z slot in this lane
    for (let tries = 0; tries < 12; tries++) {
      const z = playerZ - lerp(aheadMin, aheadMax, this.rng.next());
      if (this._laneFree(lane, z, truck ? 26 : 16)) {
        const colorHex = kind === 'taxi' ? TAXI_COLOR : truck ? this.rng.pick(TRUCK_COLORS) : this.rng.pick(TRAFFIC_COLORS);
        const e = this._acquire(kind, colorHex, {});
        if (!e) return;
        e.isRival = false;
        e.rival = null;
        e.name = '';
        e.lane = lane;
        e.targetLane = lane;
        e.x = this.world.laneX(lane) + this.rng.range(-0.25, 0.25);
        e.z = z;
        e.yaw = 0;
        const base = truck ? (kind === 'semi' ? this.rng.range(18.5, 22) : this.rng.range(21.5, 25.5)) : this.rng.range(24, 34);
        e.baseSpeed = base * (biome.snow ? 0.86 : 1);
        e.speed = e.baseSpeed;
        e.latV = 0;
        e.yawVel = 0; e.spinYaw = 0; e.knockVx = 0; e.knockVz = 0; e.stunned = 0;
        e.nearCounted = false;
        e.passed = false;
        e.finished = false;
        e.changeCd = this.rng.range(1.5, 4.5);
        e.wrap.visible = true;
        e.active = true;
        this._place(e);
        return;
      }
    }
  }

  _acquire(kind, colorHex, opts) {
    // reuse a pooled entity of the same kind (and same colour when possible)
    let idx = this.pool.findIndex((e) => e.kind === kind && e.colorHex === colorHex);
    if (idx < 0) idx = this.pool.findIndex((e) => e.kind === kind);
    if (idx >= 0) {
      const e = this.pool.splice(idx, 1)[0];
      return e;
    }
    if (this.entities.length > 34) return null;
    const e = this._buildEntity(kind, colorHex, opts);
    this.entities.push(e);
    return e;
  }

  _release(e) {
    if (e.isRival) return;
    e.active = false;
    e.wrap.visible = false;
    this.pool.push(e);
  }

  _laneFree(lane, z, gap) {
    for (const e of this.entities) {
      if (!e.active) continue;
      if (e.lane !== lane && e.targetLane !== lane) continue;
      if (Math.abs(e.z - z) < gap) return false;
    }
    return true;
  }

  _place(e) {
    e.wrap.position.set(e.x, 0, e.z);
    const kmag = Math.hypot(e.knockVx, e.knockVz);
    const roll = clamp(-(e.knockVx * 0.02) - e.yawVel * e.speed * 0.0016, -0.16, 0.16) * clamp01(kmag / 2 + Math.abs(e.yawVel) * 0.3);
    const pitch = clamp(e.knockVz * 0.012, -0.09, 0.09);
    e.wrap.rotation.set(pitch, e.yaw + e.spinYaw, roll);
    if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - 0.02);
  }

  // ---------------------------------------------------------------------
  // setup
  // ---------------------------------------------------------------------
  setup({ mode, startZ, playerLane = 1, raceLength = 4200 }) {
    this.mode = mode;
    this.startZ = startZ;
    this.playerLane = playerLane;
    this.raceLength = raceLength;
    this.rushMode = mode === 'rush';
    // return everything to the pool
    this.pool = [];
    for (const e of this.entities) {
      e.active = false;
      e.wrap.visible = false;
      e.isRival = false;
      e.rival = null;
      e.finished = false;
      e.yawVel = 0; e.spinYaw = 0; e.knockVx = 0; e.knockVz = 0; e.stunned = 0;
      this.pool.push(e);
    }
    this.rivals = [];
    this.trafficCount = this.biome.trafficCount + (this.rushMode ? 5 : 0);
    this.spawnCursor = startZ - 60;

    if (mode === 'rival') {
      const lanes = this.biome.lanes;
      const n = Math.min(RIVALS.length, 5);
      for (let i = 0; i < n; i++) {
        const r = RIVALS[i];
        const kind = r.carKind;
        const opts = { wing: !!r.wing && r.wing !== 'lip' };
        const e = this._acquire(kind, r.carColor, opts);
        if (!e) continue;
        e.isRival = true;
        e.rival = r;
        e.name = r.name;
        e.plate = r.plate;
        // grid rows in front of the player (player starts at startZ, in the middle)
        const lane = clamp(r.lane, 0, lanes - 1);
        e.lane = lane;
        e.targetLane = lane;
        e.x = this.world.laneX(lane);
        e.z = startZ - (11 + i * 6.2);
        e.yaw = 0;
        e.latV = 0;
        e.yawVel = 0; e.spinYaw = 0; e.knockVx = 0; e.knockVz = 0; e.stunned = 0;
        e.baseSpeed = r.targetSpeedKmh / 3.6;
        e.speed = 0;
        e.launch = 0.12 + i * 0.07; // staggered launch
        e.active = true;
        e.finished = false;
        e.nearCounted = true;
        e.changeCd = 1.0 + i * 0.4;
        e.wrap.visible = true;
        this._place(e);
        this.rivals.push(e);
      }
    }
    // initial ambient traffic
    const aheadMin = mode === 'rival' ? 62 : 70;
    for (let i = 0; i < this.trafficCount; i++) {
      this._spawnTrafficAt(startZ, aheadMin, 560);
    }
  }

  // ---------------------------------------------------------------------
  // per-frame simulation
  // ---------------------------------------------------------------------
  update(dt, p, carPos, time) {
    const playerZ = carPos.z;
    const lanes = this.biome.lanes;
    const laneW = this.biome.laneWidth;
    const halfLane = (lanes * laneW) / 2;

    // ---- ambient traffic: keep density ahead, recycle behind/far ahead ----
    let activeCount = 0;
    for (const e of this.entities) {
      if (!e.active || e.isRival) continue;
      activeCount++;
      const rel = playerZ - e.z; // >0 means entity is ahead of player
      if (rel < -85 || rel > 600) {
        this._release(e);
        continue;
      }
      if (rel < 80) {
        // passed behind — free for reuse
        this._release(e);
        continue;
      }

      // AI: look ahead in lane for slower cars
      let blocker = null;
      let blockerDist = 999;
      for (const o of this.entities) {
        if (o === e || !o.active) continue;
        if (o.lane !== e.lane && o.targetLane !== e.lane) continue;
        const dz = e.z - o.z; // >0 → o ahead
        if (dz > 0 && dz < 34 && o.speed < e.speed + 2 && dz < blockerDist) {
          blocker = o;
          blockerDist = dz;
        }
      }
      e.changeCd -= dt;
      if (blocker && e.changeCd <= 0) {
        // try to overtake
        const candidates = [];
        for (const dl of [-1, 1]) {
          const nl = e.lane + dl;
          if (nl < 0 || nl >= lanes) continue;
          let ok = true;
          for (const o of this.entities) {
            if (o === e || !o.active) continue;
            if (o.lane !== nl && o.targetLane !== nl) continue;
            const dz = e.z - o.z;
            if (dz > -14 && dz < 30) { ok = false; break; }
          }
          if (ok) candidates.push(nl);
        }
        if (candidates.length) {
          const pref = e.kind === 'semi' || e.kind === 'boxtruck' ? candidates.sort((a, b) => b - a)[0] : candidates[0];
          e.targetLane = pref;
          e.lane = pref;
          e.changeCd = this.rng.range(3.5, 7);
        } else {
          e.changeCd = 0.8;
        }
      }
      let targetSpeed = e.baseSpeed;
      if (blocker && blockerDist < 26) {
        targetSpeed = Math.min(targetSpeed, Math.max(8, blocker.speed - lerp(0, 3.5, clamp01(blockerDist / 26))));
      }
      const acc = targetSpeed > e.speed ? 2.2 : 6.5;
      e.speed = moveToward(e.speed, targetSpeed, acc * dt);

      // lane-centre following
      const tx = this.world.laneX(e.lane);
      const dx = tx - e.x;
      const maxLat = 1.9 + e.speed * 0.02;
      const desiredLat = clamp(dx * 1.6, -maxLat, maxLat);
      const stunned = e.stunned > 0;
      if (stunned) e.stunned -= dt;
      e.latV = lerp(e.latV, stunned ? 0 : desiredLat, 1 - Math.exp(-3.5 * dt));
      // rigid-body knock + spin integration (decays back to AI control)
      const kd = Math.exp(-dt * 1.25);
      e.knockVx *= kd; e.knockVz *= kd;
      e.x += (e.latV + e.knockVx) * dt;
      e.z -= e.speed * dt;
      e.z += e.knockVz * dt;
      if (Math.abs(dx) < 0.08 && !stunned) e.x = tx;
      e.yawVel += (-e.spinYaw * 1.7 - e.yawVel * 1.8) * dt;
      e.spinYaw = clamp(e.spinYaw + e.yawVel * dt, -1.6, 1.6);
      e.yaw = clamp(-e.latV / Math.max(6, e.speed), -0.22, 0.22);
      this._place(e);
    }

    // spawn replacements ahead
    if (activeCount < this.trafficCount) {
      const rel = playerZ - this.spawnCursor;
      if (rel > 560 || rel < 90) this.spawnCursor = playerZ - 300;
      const n = Math.min(2, this.trafficCount - activeCount);
      for (let i = 0; i < n; i++) {
        this._spawnTrafficAt(playerZ, 300, 580);
      }
    }

    // ---- rivals ----
    if (this.rivals.length) {
      const playerProgress = this.startZ - playerZ; // metres travelled
      for (const e of this.rivals) {
        if (!e.active) continue;
        e.launch -= dt;
        const r = e.rival;
        const rivalProgress = this.startZ - e.z;
        const aheadOfPlayer = rivalProgress - playerProgress; // >0 rival ahead
        // rubber band: rivals ahead ease off, rivals behind push harder
        let factor = 1 - aheadOfPlayer / 260;
        factor = clamp(factor, r.rubberMin, r.rubberMax);
        // slipstream / difficulty: if player far ahead, rivals find extra pace
        if (e.finished) factor = 0.55;
        let target = e.baseSpeed * factor;
        if (e.launch > 0) target = 0;

        // AI: avoid traffic ahead
        let blocker = null;
        let blockerDist = 999;
        for (const o of this.entities) {
          if (o === e || !o.active) continue;
          if (o.lane !== e.lane && o.targetLane !== e.lane) continue;
          const dz = e.z - o.z;
          if (dz > 0 && dz < 42 && o.speed < e.speed + 3 && dz < blockerDist) {
            blocker = o;
            blockerDist = dz;
          }
        }
        e.changeCd -= dt;
        if (blocker && e.changeCd <= 0) {
          const order = e.x < 0 ? [1, -1] : [-1, 1];
          for (const dl of order) {
            const nl = e.lane + dl;
            if (nl < 0 || nl >= lanes) continue;
            let ok = true;
            for (const o of this.entities) {
              if (o === e || !o.active) continue;
              if (o.lane !== nl && o.targetLane !== nl) continue;
              const dz = e.z - o.z;
              if (dz > -16 && dz < 36) { ok = false; break; }
            }
            if (ok) {
              e.targetLane = nl;
              e.lane = nl;
              e.changeCd = 1.6 + Math.random() * 1.2 * (1.3 - r.aggression);
              if (this.onRivalLaneBlip) this.onRivalLaneBlip(e);
              break;
            }
          }
          if (e.changeCd <= 0) e.changeCd = 0.5;
        }
        if (blocker && blockerDist < 34) {
          target = Math.min(target, Math.max(14, blocker.speed - lerp(0, 4, clamp01(blockerDist / 34))));
          // aggression: dive to the side if very close
          if (blockerDist < 18 && e.changeCd <= 0) e.changeCd = 0.05;
        }
        const accel = target > e.speed ? (6.2 + r.aggression * 2.0) : 12;
        e.speed = moveToward(e.speed, target, accel * dt);
        const tx = this.world.laneX(e.lane);
        const dx = tx - e.x;
        const desiredLat = clamp(dx * 1.9, -3.4, 3.4);
        const stunned = e.stunned > 0;
        if (stunned) e.stunned -= dt;
        e.latV = lerp(e.latV, stunned ? 0 : desiredLat, 1 - Math.exp(-4.5 * dt));
        const kd = Math.exp(-dt * 1.25);
        e.knockVx *= kd; e.knockVz *= kd;
        e.x += (e.latV + e.knockVx) * dt;
        e.z -= e.speed * dt;
        e.z += e.knockVz * dt;
        if (Math.abs(dx) < 0.06 && !stunned) e.x = tx;
        e.yawVel += (-e.spinYaw * 1.7 - e.yawVel * 1.8) * dt;
        e.spinYaw = clamp(e.spinYaw + e.yawVel * dt, -1.8, 1.8);
        e.yaw = clamp(-e.latV / Math.max(8, e.speed), -0.3, 0.3);
        this._place(e);
      }
    }

    // ---- near-miss detection ----
    if (this.onNearMiss) {
      const pvx = p.vx, pvz = p.vz;
      for (const e of this.entities) {
        if (!e.active) continue;
        const dz = carPos.z - e.z;
        const dx = carPos.x - e.x;
        const distZ = Math.abs(dz);
        const lateralGap = Math.abs(dx) - (e.width + 1.92) / 2;
        if (distZ > 8) {
          if (distZ > 16) e.nearCounted = false;
          continue;
        }
        if (e.nearCounted) continue;
        const overlapping = Math.abs(dx) < (e.width + 1.92) / 2 - 0.05 && distZ < (e.length + 4.55) / 2 - 0.1;
        if (overlapping) {
          e.nearCounted = true; // collision system owns this
          continue;
        }
        if (lateralGap > 0 && lateralGap < 1.25 && distZ < 4.5) {
          const closing = Math.abs(pvz - -e.speed) + Math.abs(pvx);
          if (closing > 8) {
            e.nearCounted = true;
            this.onNearMiss(e, lateralGap, Math.abs(dz));
          }
        }
      }
    }
    void halfLane; void time;
  }

  // returns nearest active entity to a world point (for HUD/projection helpers)
  forEachActive(cb) {
    for (const e of this.entities) if (e.active) cb(e);
  }

  dispose() {
    for (const e of this.entities) {
      this.group.remove(e.wrap);
      disposeGeometries(e.carGroup);
    }
    this.scene.remove(this.group);
    this.shadowGeo.dispose();
  }
}
