// APEX HORIZON — race session: physics, traffic/rivals, collisions, drift scoring, countdown, finish

import * as THREE from 'three';
import { World } from '../world/world.js';
import { TrafficSystem } from './traffic.js';
import { CarPhysics } from './physics.js';
import { CameraRig } from './camera.js';
import { Cockpit } from './cockpit.js';
import { Particles, Weather } from '../render/particles.js';
import { CSM, installCSMHook } from '../render/csm.js';
import { PlanarReflection, bindReflection } from '../render/reflections.js';
import { buildHeroCar } from '../vehicles/carModel.js';
import { materials as mats } from '../render/materials.js';
import { getBiome } from '../data/biomes.js';
import { ECONOMY } from '../data/strings.js';
import { computeStats } from '../data/parts.js';
import { save } from '../core/save.js';
import { clamp, clamp01, lerp, dampAngle, wrapAngle, fmtTime, ordinal, Rng } from '../core/utils.js';

const HERO_LEN = 4.55;
const HERO_HALF_W = 0.96;

export class Race {
  constructor({ renderer, input, audio, biomeId, vehicle, equipped, mode, onEvent, quality = 'auto' }) {
    this.renderer = renderer;
    this.raw = renderer.renderer;
    this.input = input;
    this.audio = audio;
    this.biome = getBiome(biomeId);
    this.biomeId = this.biome.id;
    this.vehicle = vehicle;
    this.equipped = equipped;
    this.mode = mode === 'rush' ? 'rush' : 'rival';
    this.onEvent = onEvent || (() => {});
    this.quality = quality;
    this.rng = new Rng(77);

    this.scene = new THREE.Scene();
    this.world = new World({ renderer: this.raw, scene: this.scene, biome: this.biome });
    this.raceLength = this.biome.raceLengthM;
    this.finishZ = -this.raceLength;

    // player car
    const stats = this._computeStats();
    this.car = buildHeroCar(vehicle, equipped, mats);
    this.car.group.rotation.order = 'YXZ';
    this.scene.add(this.car.group);
    this.physics = new CarPhysics(vehicle, stats, this.biome);
    this.playerLane = Math.min(1, this.biome.lanes - 1);
    const startX = this.world.laneX(this.playerLane);
    this.physics.reset(startX, 0, 0, 0);

    this.cockpit = new Cockpit({ scene: this.scene, renderer: this.raw, vehicle, biome: this.biome });
    this.particles = new Particles(this.scene, this.biome);
    this.weather = new Weather(this.scene, this.biome);
    this.traffic = new TrafficSystem({ scene: this.scene, world: this.world, biome: this.biome, rngSeed: 500 + this.biome.id.length * 37 });
    this.traffic.setup({ mode: this.mode, startZ: 0, playerLane: this.playerLane, raceLength: this.raceLength });

    this.rig = new CameraRig(window.innerWidth / Math.max(1, window.innerHeight));
    this.rig.setCinematic(true);
    this.rig.snap(this.physics, { x: this.physics.x, z: this.physics.z });

    // night light pools attached under the car (headlights + tail glow on wet tarmac)
    this._buildCarLightPools();

    // ---- advanced rendering: cascaded shadows + planar road reflections + camera FX
    installCSMHook();
    this.csm = new CSM(this.raw, { sunDir: this.world.sunDir, intensity: this.biome.shadowIntensity ?? 0.86 });
    this.reflection = new PlanarReflection(this.raw, { y: 0.012, scale: 0.5 });
    this.reflection.setSize(Math.max(2, this.renderer.width * this.renderer.baseDpr * this.renderer.dprScale), Math.max(2, this.renderer.height * this.renderer.baseDpr * this.renderer.dprScale));
    this._reflHide = [this.cockpit.group, this.particles.speed.mesh, this.lightPoolGroup, this.world.road];
    for (const h of this.world.hazeSlots) this._reflHide.push(h.mesh);
    this.cockpit.group.traverse((o) => { if (o.isMesh) o.userData.noShadow = true; });
    this._camPrev = { init: false, yaw: 0, pitch: 0, dt: 0.016 };
    this._rotBlur = [0, 0];
    this._fwdBlur = 0;
    this._foe = [0.5, 0.5];
    this._sunUv = [0.5, 0.6];
    this._sunVis = 1;
    this._sunColorLin = new THREE.Color(this.biome.sunColor);
    this._hazeColorLin = new THREE.Color(this.biome.hazeColor || this.biome.fogColor);
    this._backfireCd = 0;
    this._tmpFwd = new THREE.Vector3();
    this._tmpP = new THREE.Vector3();
    this._tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

    // state
    this.phase = 'countdown';
    this.countdown = 3.7;
    this.lastCountInt = 4;
    this.raceTime = 0;
    this.goFlash = 0;
    this.totalTime = 0;
    this.score = 0;
    this.banked = 0;
    this.chain = 0;
    this.combo = 1;
    this.driftTimer = 0;
    this.wasDrifting = false;
    this.nearMissCount = 0;
    this.collisions = 0;
    this.bestChain = 0;
    this.wallCd = 0;
    this.bumpCd = 0;
    this.driftTick = 0;
    this.finished = false;
    this.result = null;
    this.paused = false;
    this.finishedTime = 0;
    this.rank = 1;
    this.rivalSnapshot = [];
    this.frame = 0;
    this.fpsAvg = 60;
    this.dprTimer = 0;
    this.hud = {
      speedKmh: 0, rpm: vehicle.idleRpm, redline: vehicle.redlineRpm, gearLabel: 'D1', boost: 0,
      driftDeg: 0, isDrifting: false, score: 0, chain: 0, combo: 1, rank: 1, rankLabel: '1ST', total: 6,
      progress: 0, remainingM: this.raceLength, time: 0, timeLabel: '0:00.0', countdown: 3, goFlash: 0,
      phase: 'countdown', mode: this.mode, distanceKm: 0, coinsLive: 0, rivals: [], hints: true
    };

    this.traffic.onNearMiss = (e, gap, dz) => this._onNearMiss(e, gap);
    this.traffic.onRivalLaneBlip = () => {};

    this._onCameraKey = () => this.cycleCamera();
    this._onResetKey = () => this.resetCar();
    this.input.on('camera', this._onCameraKey);
    this.input.on('reset', this._onResetKey);

    this.input.setEnabled(true);
    this.input.clear();
    this.audio?.stopMusic?.();
  }

  _computeStats() {
    return computeStats(this.vehicle, this.equipped);
  }

  _buildCarLightPools() {
    this.lightPoolGroup = null;
    if (!this.biome.night) return;
    const g = new THREE.Group();
    const headMat = mats.lightPool('#fff0d0');
    headMat.opacity = 0.42;
    const headGeo = new THREE.PlaneGeometry(4.4, 15);
    headGeo.rotateX(-Math.PI / 2);
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(headGeo, headMat);
      m.position.set(s * 0.62, 0.045, -9.5);
      m.renderOrder = 3;
      g.add(m);
    }
    g.add(this._makeQuadPool(headGeo, mats.lightPool('#ff3030'), 2.8, 5.5, 0, 0.045, 3.8, 0.26));
    this.scene.add(g);
    this.lightPoolGroup = g;
    this._lightHeadGeo = headGeo;
    // soft cool key light so the hero car reads against the dark road at night
    this.heroLight = new THREE.PointLight(0xa9c2f0, 34, 26, 2);
    this.scene.add(this.heroLight);
  }

  _makeQuadPool(geo, mat, w, l, x, y, z, opacity) {
    const m = new THREE.Mesh(geo, mat);
    m.scale.set(w / 4.4, 1, l / 15);
    m.position.set(x, y, z);
    m.renderOrder = 3;
    return m;
  }

  // ---------------------------------------------------------------------
  cycleCamera() {
    const m = this.rig.cycle();
    this.input.emit('camchange', m);
    this.input.emit('toast', m === 'cockpit' ? 'COCKPIT CAM' : 'CHASE CAM');
  }

  resetCar() {
    if (this.phase !== 'racing') return;
    const lane = clamp(Math.round((this.physics.x + (this.biome.lanes * this.biome.laneWidth) / 2) / this.biome.laneWidth - 0.5), 0, this.biome.lanes - 1);
    this.physics.reset(this.world.laneX(lane), this.physics.z - 1, 0, 0);
    this.score = Math.max(0, this.banked);
    this.chain = 0;
    this.combo = 1;
    this.rig.snap(this.physics, { x: this.physics.x, z: this.physics.z });
    this.input.emit('toast', 'CAR RESET');
  }

  setPaused(p) {
    this.paused = !!p;
    if (this.paused) {
      this.input.clear();
      this.input.setEnabled(false);
    } else {
      this.input.setEnabled(true);
      this.input.clear();
      if (this.audio) this.audio.init();
    }
  }

  resize() {
    this.rig.setAspect(window.innerWidth / Math.max(1, window.innerHeight));
    if (this.reflection) {
      this.reflection.setSize(
        Math.max(2, this.renderer.width * this.renderer.baseDpr * this.renderer.dprScale),
        Math.max(2, this.renderer.height * this.renderer.baseDpr * this.renderer.dprScale)
      );
    }
  }

  // ---------------------------------------------------------------------
  update(rawDt) {
    const dt = Math.min(rawDt, 0.05);
    this.totalTime += dt;
    this.frame++;

    // fps-driven auto resolution
    if (this.quality === 'auto') {
      this.fpsAvg = lerp(this.fpsAvg, 1 / Math.max(0.001, rawDt), 0.05);
      this.dprTimer += dt;
      if (this.dprTimer > 1.6) {
        this.dprTimer = 0;
        const cur = this.renderer.dprScale;
        if (this.fpsAvg < 42 && cur > 0.6) this.renderer.setAutoDpr(cur - 0.1);
        else if (this.fpsAvg > 57 && cur < 1) this.renderer.setAutoDpr(cur + 0.1);
      }
    }

    const p = this.physics;
    const inp = this.input.update(dt);
    const carPos = this._carPos || (this._carPos = new THREE.Vector3(p.x, 0, p.z));
    carPos.set(p.x, 0, p.z);

    if (this.phase === 'countdown') {
      this._updateCountdown(dt, inp);
    } else if (this.phase === 'racing') {
      this._updateRacing(dt, inp);
    } else if (this.phase === 'finished') {
      this._updateFinished(dt);
    }

    // ---- car visuals (body follows the suspension states from physics) ----
    carPos.set(p.x, 0, p.z);
    const g = this.car.group;
    g.position.set(p.x, p.bodyHeave * 0.75, p.z);
    g.rotation.y = p.yaw;
    g.rotation.x = clamp(p.bodyPitch + p.bodyPitchVel * 0.012, -0.085, 0.085);
    g.rotation.z = clamp(p.bodyRoll + p.bodyRollVel * 0.012, -0.11, 0.11);
    this.car.update(dt, {
      speed: p.u,
      steer: p.visualSteer,
      night: this.biome.night,
      braking: p.inputs.brake > 0.05 || p.inputs.handbrake || p.reverse,
      spin: p.spinVisual,
      slip: p.tractionSlip,
      driftDeg: p.driftDeg
    });

    // night light pool follows car
    if (this.lightPoolGroup) {
      this.lightPoolGroup.position.set(p.x, 0, p.z);
      this.lightPoolGroup.rotation.y = p.yaw;
    }
    if (this.heroLight) {
      this.heroLight.position.set(p.x, 6.2, p.z + 4.5);
    }

    // ---- world & fx ----
    const cam = this.rig.update(dt, p, carPos, { metrics: this.car.metrics });
    this.world.update(dt, cam.position, p.z, this.totalTime);
    this.particles.emitFromCar(p, carPos, this.rig.mode === 'cockpit' ? 0.55 : 1);
    // exhaust backfire on upshifts under boost + overrun crackle
    this._backfireCd = Math.max(0, this._backfireCd - dt);
    if (p.upShiftEvent > 0.86 && this._backfireCd <= 0) {
      this.particles.backfire(carPos, p, 0.75 + p.boost * 0.55);
      this._backfireCd = 0.12;
    } else if (this._backfireCd <= 0 && p.rpm > 5400 && p.inputs.throttle < 0.06 && p.speedKmh > 80 && this.phase === 'racing' && this.rng.next() < dt * 2.4) {
      this.particles.backfire(carPos, p, 0.5 + p.boost * 0.3);
      this._backfireCd = 0.28;
    }
    this.particles.update(dt, cam.position, p);
    this.weather.update(dt, cam.position, p.u);

    // cockpit mirror + gauges + visibility
    const cockpitOn = this.rig.mode === 'cockpit' && !this.rig.cine;
    this.cockpit.setVisible(cockpitOn);
    this.car.group.visible = !cockpitOn;
    if (this.lightPoolGroup) this.lightPoolGroup.visible = !cockpitOn;
    if (cockpitOn) {
      this.cockpit.update(dt, p, carPos, p.yaw, {
        heroGroup: this.car.group,
        score: Math.round(this.banked + this.chain),
        combo: this.combo,
        rankLabel: this.hud.rankLabel,
        timeLabel: this.hud.timeLabel,
        progress: this.hud.progress
      });
    }

    // engine audio
    if (this.audio) {
      this.audio.updateEngine({
        rpm: p.rpm, throttle: p.inputs.throttle, speedKmh: p.speedKmh, boost: p.boost,
        skidRear: p.skidRear, skidFront: p.skidFront, drifting: p.isDrifting,
        active: this.phase !== 'countdown' || true, snow: this.biome.snow
      });
    }

    this._buildHudState(dt);
  }

  _updateCountdown(dt, inp) {
    const p = this.physics;
    const prev = this.countdown;
    this.countdown -= dt;
    const ci = Math.ceil(this.countdown);
    if (ci !== this.lastCountInt && ci <= 3 && ci >= 1) {
      this.lastCountInt = ci;
      this.audio?.beep?.(false);
      this.input.emit('countdown');
    }
    // allow revving while pinned on the grid
    p.step(dt, { steer: 0, throttle: inp.throttle, brake: 1, handbrake: true });
    p.x = this.world.laneX(this.playerLane);
    p.z = 0;
    p.yaw = 0;
    p.r = 0;
    p.v = 0;
    p.speedKmh = 0;
    if (prev > 0 && this.countdown <= 0) {
      this.phase = 'racing';
      this.countdown = 0;
      this.goFlash = 1.1;
      this.audio?.beep?.(true);
      this.input.emit('go');
      this.rig.setCinematic(false);
      const wantCam = save.data.settings.camera === 'cockpit' ? 'cockpit' : 'chase';
      this.rig.setMode(wantCam);
      this.rig.snap(p, { x: p.x, z: p.z });
      this.rig.kick(0.6);
    }
  }

  _updateRacing(dt, inp) {
    const p = this.physics;
    this.raceTime += dt;
    this.goFlash = Math.max(0, this.goFlash - dt);

    // inputs to physics
    p.step(dt, {
      steer: inp.steer, throttle: inp.throttle, brake: inp.brake, handbrake: inp.handbrake
    });

    // wall collisions
    this._wallCollisions(dt);

    // traffic & rivals
    const carPos = this._carPos;
    this.traffic.update(dt, p, carPos, this.raceTime);
    this._vehicleCollisions(dt);

    // drift scoring
    this._updateDrift(dt);

    // shift audio events
    if (p.upShiftEvent > 0.85) { this.audio?.shift?.(true); this.audio?.blowoff?.(); this.rig.kick(0.35); }
    if (p.downShiftEvent > 0.9) this.audio?.shift?.(false);

    // ranks / finish
    let ahead = 0;
    const total = this.traffic.rivals.length + 1;
    for (const e of this.traffic.rivals) {
      if (e.finished || -e.z > -p.z) ahead++;
    }
    this.rank = ahead + 1;
    this.hud.total = total;

    if (this.mode === 'rival' && p.z <= this.finishZ) {
      this._finishRace();
    }
  }

  _updateFinished(dt) {
    const p = this.physics;
    this.finishedTime += dt;
    this.goFlash = Math.max(0, this.goFlash - dt);
    // coast to a stop
    p.step(dt, { steer: 0, throttle: 0, brake: p.speedKmh > 4 ? 0.32 : 1, handbrake: false });
    this._wallCollisions(dt);
    this.traffic.update(dt, p, this._carPos, this.raceTime + this.finishedTime);
    this._updateDrift(dt);
    // let rivals finish after the player (for the results board)
    for (const e of this.traffic.rivals) {
      if (!e.finished && -e.z >= this.raceLength) {
        e.finished = true;
        e.finishTime = this.raceTime + this.finishedTime + (e.z + this.raceLength) / Math.max(5, e.speed);
      }
    }
  }

  _wallCollisions(dt) {
    const p = this.physics;
    this.wallCd = Math.max(0, this.wallCd - dt);
    const limit = this.world.wallHalf;
    if (Math.abs(p.x) <= limit) return;
    const s = Math.sign(p.x) || 1; // +1 = right wall
    const excess = Math.abs(p.x) - limit;
    p.x = s * limit;

    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    const fx = -sy, fz = -cy;
    const rgx = cy, rgz = -sy;
    // wall normal pushing the car back onto the road
    const nx = -s, nz = 0;
    // contact point: leading corner on the wall side
    const fOff = (p.u >= 0 ? 1 : -1) * 0.95;
    const rx = rgx * (s * HERO_HALF_W) + fx * fOff;
    const rz = rgz * (s * HERO_HALF_W) + fz * fOff;
    // contact velocity (linear + rotational)
    const vpx = p.vx + p.r * rz;
    const vpz = p.vz - p.r * rx;
    const vn = vpx * nx + vpz * nz;
    if (vn < -0.05) {
      const rn = rz * nx - rx * nz; // r × n (y component)
      const invM = 1 / p.m;
      const denom = invM + (rn * rn) / p.Iz;
      const e = 0.16;
      const j = -(1 + e) * vn / Math.max(1e-5, denom);
      p.applyImpulseWorld(nx * j, nz * j, rx, rz);
      // keep the yaw from twisting into the wall too hard
      const intoWall = Math.sin(p.yaw) * -s; // heading toward the wall
      if (intoWall > 0.06) p.yaw = dampAngle(p.yaw, 0, 1.5, dt * 6);
    }
    // scrape friction while sliding along the barrier
    p.u *= Math.max(0, 1 - dt * 0.45);
    p.v *= Math.max(0, 1 - dt * 3.2);
    p.r *= Math.max(0, 1 - dt * 2.2);

    if (this.wallCd <= 0 && (excess > 0.002 || p.speedKmh > 30)) {
      const hit = clamp01(-vn / 12);
      this.wallCd = 0.1;
      const cz = p.z + fz * (p.speedKmh > 60 ? 1.2 : 0.2);
      const cx = s * (this.world.halfW + 0.05);
      this.particles.emitSparks(cx, 0.45, cz, (p.speedKmh > 80 ? 7 : 3) + Math.round(hit * 8), -s * 1.5, fz * p.u * 0.25, 0.8 + hit * 0.4);
      if (hit > 0.35) {
        this.particles.emitDebris(cx, 0.5, cz, -s, 0.25, 0.7 + hit * 0.5, 2 + Math.round(hit * 4), null);
        this.rig.addShake(0.3 + hit * 0.4);
      }
      if (p.speedKmh > 80) this.rig.addShake(0.3);
      if (this.frame % 6 === 0) this.audio?.impact?.(0.3 + hit * 0.3);
    }
  }

  _vehicleCollisions(dt) {
    const p = this.physics;
    this.bumpCd = Math.max(0, this.bumpCd - dt);
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    const fx = -sy, fz = -cy;
    const rx = cy, rz = -sy;
    const halfLenP = HERO_LEN / 2;
    const invMP = 1 / p.m;
    const invIP = 1 / p.Iz;
    const restitution = 0.26;

    for (const e of this.traffic.entities) {
      if (!e.active) continue;
      if (e.hitCd === undefined) e.hitCd = 0;
      if (e.hitCd > 0) { e.hitCd -= dt; continue; }
      const dx = e.x - p.x;
      const dz = e.z - p.z;
      if (Math.abs(dx) > 4.6 || Math.abs(dz) > 9.2) continue;
      const fwd = dx * fx + dz * fz; // + = entity ahead of player
      const right = dx * rx + dz * rz; // + = entity to the player's right
      const sumLen = halfLenP + e.length / 2;
      const sumWid = HERO_HALF_W + e.width / 2;
      const absF = Math.abs(fwd), absR = Math.abs(right);
      if (absF >= sumLen * 0.95 || absR >= sumWid * 0.94) continue;

      const penF = sumLen - absF;
      const penR = sumWid - absR;
      const sideHit = penR < penF * 1.15;

      // world normal (unit) pointing from the entity into the player (pushes player)
      let nx, nz, pen, contactX, contactZ;
      if (sideHit) {
        const s = Math.sign(right) || 1; // entity on player's right (s=1) → player pushed left
        nx = -rx * s; nz = -rz * s;
        pen = penR;
        const edge = HERO_HALF_W * 0.88;
        contactX = p.x + rx * s * edge + fx * (fwd * 0.42);
        contactZ = p.z + rz * s * edge + fz * (fwd * 0.42);
      } else if (fwd > 0) {
        // player rear-ends the entity ahead → normal pushing player backwards
        nx = -fx; nz = -fz;
        pen = penF;
        contactX = p.x + fx * halfLenP * 0.9 + rx * (right * 0.4);
        contactZ = p.z + fz * halfLenP * 0.9 + rz * (right * 0.4);
      } else {
        // entity behind rams the player → normal pushing player forward
        nx = fx; nz = fz;
        pen = penF;
        contactX = p.x - fx * halfLenP * 0.9 - rx * (right * 0.4);
        contactZ = p.z - fz * halfLenP * 0.9 - rz * (right * 0.4);
      }

      // contact offsets from each body's centre of gravity
      const rPx = contactX - p.x, rPz = contactZ - p.z;
      const rEx = contactX - e.x, rEz = contactZ - e.z;
      // velocities at contact: player (linear + yaw rate) and entity (knock + yawVel)
      const pvx = p.vx + p.r * rPz, pvz = p.vz - p.r * rPx;
      const evx = e.latV + e.knockVx + e.yawVel * rEz;
      const evz = -e.speed + e.knockVz - e.yawVel * rEx;
      const relVn = (pvx - evx) * nx + (pvz - evz) * nz;

      const invME = 1 / e.mass;
      const invIE = 1 / e.inertia;
      const rPn = rPz * nx - rPx * nz;
      const rEn = rEz * nx - rEx * nz;
      const denom = invMP + invME + (rPn * rPn) * invIP + (rEn * rEn) * invIE;
      let j = 0;
      if (relVn < 0) {
        const eRest = e.kind === 'semi' ? 0.1 : e.kind === 'boxtruck' ? 0.16 : restitution;
        j = (-(1 + eRest) * relVn) / Math.max(1e-6, denom);
        // respect truck bumpers: clamp extreme impulses
        j = Math.min(j, 42000);
        // player gets +J, entity gets -J
        p.applyImpulseWorld(nx * j, nz * j, rPx, rPz);
        this.traffic.applyImpulse(e, -nx * j, -nz * j, rEx, rEz);
        // speed loss / gain feel: heavy vehicles barely slow the player's scalar
        if (e.kind === 'semi' || e.kind === 'boxtruck') p.u *= 0.94;
      }

      // positional de-penetration proportional to inverse mass
      const invSum = invMP + invME;
      const pushP = pen * (invMP / invSum) * 0.96;
      const pushE = pen * (invME / invSum) * 0.96;
      p.x += nx * pushP;
      p.z += nz * pushP;
      e.x -= nx * pushE;
      e.z -= nz * pushE;
      if (sideHit) {
        // keep the AI target lane sane after a shove
        e.latV *= 0.4;
      }

      e.hitCd = 0.36;
      e.nearCounted = true;
      this.collisions++;
      const impact = clamp01(j / 14000 + Math.abs(relVn) / 26);

      // feedback: sparks, debris, shake, audio, flash
      const hitY = sideHit ? 0.62 : 0.55;
      this.particles.emitSparks(contactX, hitY, contactZ, 8 + Math.round(impact * 18), nx * (1.5 + impact * 3), nz * (1.5 + impact * 3), 0.75 + impact * 0.7);
      if (impact > 0.18) {
        this.particles.emitDebris(contactX, hitY + 0.1, contactZ, nx, nz, 0.55 + impact * 0.7, 2 + Math.round(impact * 8), e.colorHex);
        this.particles.emitDust(contactX, contactZ, [0.62, 0.6, 0.58], 2 + Math.round(impact * 3), 0.8 + impact * 0.5);
      }
      this.rig.addShake(0.22 + impact * 0.72);
      this.audio?.impact?.(clamp01(0.3 + impact * 0.7));
      this.input.emit('impactflash', clamp01(0.25 + impact * 0.65));
      if (impact > 0.42 && p.isDrifting) {
        this._bankChain(false);
      }
      if (this.bumpCd <= 0) this.bumpCd = 0.2;
    }
  }

  _updateDrift(dt) {
    const p = this.physics;
    const hud = this.hud;
    if (this.phase !== 'racing') {
      if (this.chain > 0) this._bankChain(false);
      return;
    }
    if (p.isDrifting && p.speedKmh > 55) {
      this.driftTimer = 0.8;
      this.combo = Math.min(5, this.combo + dt * 0.26);
      const rate = (p.driftDeg * 3.6 + p.speedKmh * 0.5) * (0.75 + 0.25 * clamp01(p.skidRear));
      this.chain += rate * dt * this.combo;
      this.bestChain = Math.max(this.bestChain, this.chain);
      this.driftTick -= dt;
      if (this.driftTick <= 0) {
        this.driftTick = 0.22;
        this.audio?.driftTick?.(clamp01(this.combo / 5));
      }
      if (!this.wasDrifting) {
        this.input.emit('driftstart');
        this.rig.kick(0.3);
      }
      this.wasDrifting = true;
    } else {
      this.driftTimer -= dt;
      if (this.driftTimer <= 0 && this.chain > 0.5) {
        this._bankChain(true);
      }
      if (this.driftTimer <= 0) {
        this.combo = 1;
        this.wasDrifting = false;
      }
    }
    hud.score = Math.round(this.banked + this.chain);
    hud.chain = Math.round(this.chain);
    hud.combo = this.combo;
  }

  _bankChain(showPopup) {
    const pts = Math.round(this.chain);
    this.banked += pts;
    this.score = Math.round(this.banked);
    if (showPopup && pts >= 40) {
      const sub = this.combo >= 1.5 ? `×${this.combo.toFixed(1)} CHAIN` : 'DRIFT';
      this.input.emit('popup', { text: `+${pts.toLocaleString('en-US')}`, sub, kind: 'drift', big: pts > 900 });
    }
    if (showPopup && pts >= 40) this.audio?.cash?.();
    this.chain = 0;
    this.driftTimer = 0;
    this.combo = 1;
    this.wasDrifting = false;
  }

  _onNearMiss(e, gap) {
    if (this.phase !== 'racing') return;
    this.nearMissCount++;
    const pts = Math.round(180 * (1 + (this.combo - 1) * 0.5));
    if (this.driftTimer > 0 && this.chain > 10) this.chain += pts;
    else this.banked += pts;
    this.combo = Math.min(5, this.combo + 0.2);
    this.rig.kick(0.5);
    this.rig.addShake(0.12);
    this.audio?.nearMiss?.();
    this.input.emit('popup', { text: `NEAR MISS +${pts}`, sub: e.name || 'TRAFFIC', kind: 'near', big: false });
    if (e.isRival) e.nearCounted = true;
  }

  _finishRace() {
    if (this.finished) return;
    this.finished = true;
    this.phase = 'finished';
    this.finishedTime = 0;
    this._bankChain(false);
    const p = this.physics;
    const time = this.raceTime;
    const rank = this.rank;
    const win = rank === 1;
    const cash = win ? ECONOMY.raceWinCash : rank <= 3 ? ECONOMY.racePodiumCash : ECONOMY.raceFinishCash;
    const styleCash = Math.round((this.banked / 1000) * ECONOMY.styleScoreCashPer1000);
    const coins = win ? 60 : rank <= 3 ? 35 : 20;
    const distanceKm = this.raceLength / 1000;

    // rival result board
    const board = [];
    for (const e of this.traffic.rivals) {
      if (!e.finished) {
        e.finished = true;
        // estimate their finish time from remaining distance
        e.finishTime = time + Math.max(0, e.z - this.finishZ) / Math.max(10, e.speed);
      }
      board.push({ name: e.name, color: e.rival.iconColor, carColor: e.rival.carColor, time: e.finishTime, isPlayer: false });
    }
    board.push({ name: 'YOU', color: '#FFB020', carColor: this.vehicle.paintHex, time, isPlayer: true });
    board.sort((a, b) => a.time - b.time);

    const result = {
      mode: 'rival', biomeId: this.biomeId, vehicleKey: save.data.vehicle, vehicleId: this.vehicle.id, vehicleName: this.vehicle.displayName, time, rank, win, score: this.banked,
      cash, styleCash, coins, distanceKm, board, nearMisses: this.nearMissCount,
      bestDrift: Math.round(this.bestChain), totalRacers: board.length
    };

    // rewards + save
    save.addCash(cash + styleCash);
    save.addCoins(coins);
    save.data.stats.races++;
    if (win) save.data.stats.wins++;
    save.data.stats.totalKm = (save.data.stats.totalKm || 0) + distanceKm;
    save.data.stats.bestDrift = Math.max(save.data.stats.bestDrift || 0, Math.round(this.bestChain));
    const prevBest = save.data.best[this.biomeId] || {};
    const better = !prevBest.time || time < prevBest.time;
    save.data.best[this.biomeId] = {
      time: better ? time : prevBest.time,
      rank: better ? rank : Math.min(prevBest.rank || 99, rank),
      score: Math.max(prevBest.score || 0, this.banked),
      newRecord: better
    };
    save.persist();

    this.result = result;
    this.rig.setCinematic(true, p.yaw + 0.9);
    this.audio?.finish?.(win);
    this.input.setEnabled(false);
    this.onEvent('finish', result);
  }

  // called from pause menu in rush mode
  finishRush() {
    if (this.mode !== 'rush' || this.phase === 'finished') return;
    this._bankChain(false);
    this.phase = 'finished';
    this.finished = true;
    this.finishedTime = 0;
    this._bankChain(false);
    const distanceKm = this.physics.odos / 1000;
    const styleCash = Math.round((this.banked / 1000) * ECONOMY.styleScoreCashPer1000);
    const coins = Math.round(distanceKm * ECONOMY.rushCoinsPerKm) + Math.round(this.banked / 400);
    const result = {
      mode: 'rush', biomeId: this.biomeId, vehicleKey: save.data.vehicle, vehicleId: this.vehicle.id, vehicleName: this.vehicle.displayName, time: this.raceTime, rank: 0, win: false,
      score: this.banked, cash: styleCash, styleCash: 0, coins, distanceKm, nearMisses: this.nearMissCount,
      bestDrift: Math.round(this.bestChain), board: []
    };
    save.addCash(styleCash);
    save.addCoins(coins);
    save.data.stats.races++;
    save.data.stats.totalKm = (save.data.stats.totalKm || 0) + distanceKm;
    save.data.stats.bestDrift = Math.max(save.data.stats.bestDrift || 0, Math.round(this.bestChain));
    const prevBest = save.data.best[this.biomeId] || {};
    save.data.best[this.biomeId] = {
      time: prevBest.time || 0,
      rank: prevBest.rank || 0,
      score: Math.max(prevBest.score || 0, this.banked),
      rushBest: Math.max(prevBest.rushBest || 0, this.banked)
    };
    save.persist();
    this.result = result;
    this.rig.setCinematic(true, this.physics.yaw + 0.9);
    this.audio?.finish?.(false);
    this.input.setEnabled(false);
    this.onEvent('finish', result);
  }

  _buildHudState(dt) {
    const p = this.physics;
    const h = this.hud;
    h.speedKmh = p.speedKmh;
    h.rpm = p.rpm;
    h.redline = p.redline;
    h.gearLabel = p.gearLabel;
    h.boost = p.boost;
    h.driftDeg = p.driftDeg;
    h.isDrifting = p.isDrifting;
    h.score = Math.round(this.banked + this.chain);
    h.chain = Math.round(this.chain);
    h.combo = this.combo;
    h.rank = this.rank;
    h.rankLabel = ordinal(this.rank);
    h.phase = this.phase;
    h.mode = this.mode;
    h.time = this.raceTime;
    h.timeLabel = fmtTime(this.raceTime);
    h.countdown = this.phase === 'countdown' ? Math.max(0, this.countdown) : 0;
    h.goFlash = this.goFlash;
    h.distanceKm = p.odos / 1000;
    h.coinsLive = Math.round((p.odos / 1000) * ECONOMY.rushCoinsPerKm) + Math.round(this.banked / 400);
    h.biomeName = this.biome.name;
    h.bestDrift = Math.round(this.bestChain);
    const prog = clamp01(-p.z / this.raceLength);
    h.progress = this.mode === 'rival' ? prog : 1 - prog;
    h.raceLength = this.raceLength;
    h.steer = p.visualSteer;
    h.remainingM = Math.max(0, this.raceLength + p.z);

    // rival markers projected in the HUD
    const cam = this.rig.camera;
    const out = [];
    for (const e of this.traffic.rivals) {
      if (!e.active) continue;
      const travel = -e.z;
      out.push({
        name: e.name,
        color: e.rival.iconColor,
        x: e.x, y: e.height + 0.65, z: e.z,
        finished: e.finished,
        ahead: travel > -p.z,
        dist: Math.abs(e.z - p.z)
      });
    }
    h.rivals = out;
    h.camera = cam;
    this.hudState = h;
  }

  render() {
    const b = this.biome;
    const p = this.physics;
    const cam = this.rig.camera;
    const dtR = 1 / 60;
    cam.updateMatrixWorld();
    // ---- camera kinematics → motion blur flow field
    const eul = this._tmpEuler;
    eul.setFromQuaternion(cam.quaternion, 'YXZ');
    const cp = this._camPrev;
    if (!cp.init) { cp.yaw = eul.y; cp.pitch = eul.x; cp.init = true; }
    const dyaw = wrapAngle(eul.y - cp.yaw);
    const dpitch = eul.x - cp.pitch;
    cp.yaw = eul.y; cp.pitch = eul.x;
    const asp = cam.aspect || 1.7;
    const tanV = Math.tan((cam.fov * Math.PI / 180) * 0.5);
    const tanH = tanV * asp;
    const kBlur = 0.55;
    const rxTgt = clamp((dyaw / Math.max(0.2, tanH)) * kBlur * 0.5, -0.045, 0.045);
    const ryTgt = clamp(-(dpitch / Math.max(0.2, tanV)) * kBlur * 0.5, -0.038, 0.038);
    const rbK = 1 - Math.exp(-14 * dtR);
    this._rotBlur[0] = lerp(this._rotBlur[0], rxTgt, rbK);
    this._rotBlur[1] = lerp(this._rotBlur[1], ryTgt, rbK);

    // focus of expansion = projection of the camera's forward ray
    cam.getWorldDirection(this._tmpFwd);
    const foe = this._tmpP.copy(cam.position).addScaledVector(this._tmpFwd, 600).project(cam);
    this._foe[0] = foe.x * 0.5 + 0.5;
    this._foe[1] = foe.y * 0.5 + 0.5;

    const speedF = clamp01(p.speedKmh / 280);
    const cockpit = this.rig.mode === 'cockpit' && !this.rig.cine;
    const fwdTgt = (speedF * 0.038 + p.boost * 0.016 + (p.isDrifting ? 0.006 : 0)) * (cockpit ? 1.1 : 0.85);
    this._fwdBlur = lerp(this._fwdBlur, fwdTgt, 1 - Math.exp(-4 * dtR));

    // sun on screen (for god rays / glare) — visibility from camera forward dot sun dir
    const sd = this.world.sunDir;
    const facing = this._tmpFwd.x * sd.x + this._tmpFwd.y * Math.max(0, sd.y) * 0.4 + this._tmpFwd.z * sd.z;
    const sunVis = clamp01((facing - 0.02) / 0.42);
    this._sunVis = lerp(this._sunVis, sunVis, 1 - Math.exp(-5 * dtR));
    const sunP = this._tmpP.copy(cam.position).addScaledVector(sd, 600).project(cam);
    if (sunP.z < 1.0) {
      this._sunUv[0] = clamp(sunP.x * 0.5 + 0.5, -0.35, 1.35);
      this._sunUv[1] = clamp(sunP.y * 0.5 + 0.5, -0.35, 1.35);
    }
    const rayBase = b.rayStrength ?? 0;
    const rayStrength = rayBase * this._sunVis * (b.night ? 0.85 : 1.0) * (cockpit ? 0.7 : 1.0);

    // ---- 1) cascaded shadow maps  2) planar road reflection
    if (this.csm) this.csm.update(this.scene, cam, { intensity: 1 });
    if (this.reflection && this.world.roadRefl) {
      this.reflection.render(this.scene, cam, this._reflHide);
      bindReflection(this.world.roadRefl, this.reflection, { strength: b.reflStrength ?? 0.4 });
    }

    const fx = {
      exposure: b.exposure,
      bloomStrength: b.bloomStrength,
      bloomThreshold: b.bloomThreshold,
      bloomRadius: 0.5,
      speedBlur: clamp01(speedF * 0.42 + p.boost * 0.14 + (p.isDrifting ? 0.06 : 0) - (cockpit ? 0.1 : 0)),
      vignette: b.night ? 0.34 : 0.26,
      time: this.totalTime,
      delta: 0.016,
      aspect: asp,
      foe: this._foe,
      fwdBlur: this._fwdBlur,
      rotBlur: this._rotBlur,
      sunUv: this._sunUv,
      sunColor: [this._sunColorLin.r, this._sunColorLin.g, this._sunColorLin.b],
      rayStrength,
      rayThreshold: b.rayThreshold ?? 0.82,
      hazeColor: [this._hazeColorLin.r, this._hazeColorLin.g, this._hazeColorLin.b],
      hazeStrength: b.hazeStrength ?? 0.1,
      shadowTint: b.shadowTint || [1, 1, 1],
      highTint: b.highTint || [1, 1, 1],
      sat: b.sat ?? 1.0
    };
    this.renderer.render(this.scene, cam, fx);
  }

  dispose() {
    this.input.setEnabled(false);
    this.input.off('camera', this._onCameraKey);
    this.input.off('reset', this._onResetKey);
    this.audio?.stopEngine?.();
    this.car.dispose();
    this.particles.dispose();
    this.weather.dispose();
    this.cockpit.dispose();
    this.traffic.dispose();
    this.world.dispose();
    if (this.reflection) this.reflection.dispose();
    if (this.csm) this.csm.dispose();
    if (this._lightHeadGeo) this._lightHeadGeo.dispose();
    if (this.heroLight) this.scene.remove(this.heroLight);
    this.rig.camera = null;
    this.scene.clear();
  }
}

