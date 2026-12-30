// APEX HORIZON — camera rig: chase, cockpit, cinematic orbit with speed FOV, drift lag and shake

import * as THREE from 'three';
import { clamp, clamp01, damp, dampAngle, lerp, moveToward, smoothstep, wrapAngle } from '../core/utils.js';

const UP = new THREE.Vector3(0, 1, 0);

export class CameraRig {
  constructor(aspect = 16 / 9) {
    this.camera = new THREE.PerspectiveCamera(58, aspect, 0.06, 1500);
    this.mode = 'chase';
    this.cine = false;
    this.pos = new THREE.Vector3(0, 2.4, 7);
    this.look = new THREE.Vector3(0, 1, -6);
    this.yawS = 0;
    this.fovS = 58;
    this.rollS = 0;
    this.trauma = 0;
    this.time = 0;
    this.fovKick = 0;
    this.cineAngle = 0.6;
    this.lag = new THREE.Vector3();
    this.camPos = new THREE.Vector3();
    this.eye = new THREE.Vector3();
    this._tmp = new THREE.Vector3();
    this._tmp2 = new THREE.Vector3();
    this._lookAt = new THREE.Vector3();
    this.headBob = 0;
  }

  setAspect(aspect) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  cycle() {
    this.mode = this.mode === 'chase' ? 'cockpit' : 'chase';
    this.cine = false;
    return this.mode;
  }

  setMode(mode) {
    if (mode === 'chase' || mode === 'cockpit') this.mode = mode;
  }

  setCinematic(on, startAngle = null) {
    this.cine = !!on;
    if (on) this.cineAngle = startAngle ?? 0.7;
  }

  kick(amount = 1) {
    this.fovKick = Math.max(this.fovKick, amount);
  }

  addShake(amount) {
    this.trauma = clamp(this.trauma + amount, 0, 1.6);
  }

  // place immediately behind/inside car (race start / mode switch)
  snap(p, carPos) {
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    const fx = -sy, fz = -cy;
    this.yawS = p.yaw;
    this.pos.set(carPos.x - fx * 7, 2.6, carPos.z - fz * 7);
    this.look.set(carPos.x + fx * 12, 1.1, carPos.z + fz * 12);
    this.cineAngle = p.yaw + Math.PI * 0.72;
  }

  update(dt, p, carPos, opts = {}) {
    dt = Math.min(dt, 0.05);
    this.time += dt;
    const cam = this.camera;
    const speedKmh = p.speedKmh;
    const speedF = clamp01(speedKmh / 290);
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    const fx = -sy, fz = -cy;
    const rx = cy, rz = -sy;
    const t = this.time;

    this.fovKick = Math.max(0, this.fovKick - dt * 2.4);
    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    const shake = this.trauma * this.trauma;
    const shX = (Math.sin(t * 43.3) + Math.sin(t * 31.7 + 1.3)) * 0.5 * shake;
    const shY = (Math.sin(t * 37.9 + 0.4) + Math.sin(t * 53.1)) * 0.5 * shake;
    const shR = (Math.sin(t * 29.3 + 2.1) + Math.sin(t * 41.7)) * 0.5 * shake;

    if (this.cine) {
      // slow hero orbit (countdown / results)
      this.cineAngle += dt * 0.38;
      const r = 8.6 + Math.sin(t * 0.4) * 0.7;
      const h = 2.1 + Math.sin(t * 0.53) * 0.55;
      const a = this.cineAngle;
      this.camPos.set(carPos.x + Math.cos(a) * r, h, carPos.z + Math.sin(a) * r);
      this.pos.lerp(this.camPos, 1 - Math.exp(-6 * dt));
      cam.position.copy(this.pos);
      this._lookAt.set(carPos.x, 0.82, carPos.z);
      this.look.lerp(this._lookAt, 1 - Math.exp(-8 * dt));
      cam.lookAt(this.look);
      cam.fov = damp(cam.fov, 42, 5, dt);
      cam.updateProjectionMatrix();
      this.camPos.copy(cam.position);
      return cam;
    }

    if (this.mode === 'cockpit') {
      const M = opts.metrics;
      const cabin = M.cabin;
      const eyeLocalY = M.beltY + 0.3;
      const eyeLocalZ = cabin.zWs + 1.02;
      const eyeLocalX = -0.34;
      // small head inertia: shift with lateral g and drift, bob with speed
      const sway = clamp(-p.ay * 0.0035, -0.06, 0.06);
      const lagX = clamp(p.v * 0.004, -0.035, 0.035);
      this.headBob += dt * (3 + speedF * 12);
      const bob = Math.sin(this.headBob) * 0.004 * speedF + Math.sin(t * 71) * 0.003 * shake;
      this.eye.set(
        carPos.x + rx * (eyeLocalX + sway + lagX) + fx * eyeLocalZ,
        eyeLocalY + bob + shY * 0.03,
        carPos.z + rz * (eyeLocalX + sway + lagX) + fz * eyeLocalZ
      );
      cam.position.copy(this.eye);
      const lookSteer = -p.steerAngle * 2.4;
      const lookAhead = 14;
      const lx = carPos.x + fx * lookAhead + rx * (lookSteer + p.v * 0.22);
      const lz = carPos.z + fz * lookAhead + rz * (lookSteer + p.v * 0.22);
      const pitch = clamp(-p.ax * 0.09, -0.05, 0.05);
      this._lookAt.set(lx, eyeLocalY - 0.06 + pitch * 4 + shY * 0.04, lz);
      cam.up.copy(UP);
      cam.lookAt(this._lookAt);
      const roll = clamp(-p.ay * 0.0038, -0.05, 0.05) + shR * 0.012;
      cam.rotateZ(roll);
      cam.fov = damp(cam.fov, 67 + speedF * 12 + this.fovKick * 5, 5, dt);
      cam.updateProjectionMatrix();
      this.camPos.copy(cam.position);
      this.pos.copy(cam.position);
      return cam;
    }

    // ---- chase ----
    const heading = Math.atan2(-p.vx, -p.vz);
    const blend = speedKmh > 14 ? 0.52 : 0.0;
    const targetYaw = wrapAngle(p.yaw) + wrapAngle(heading - p.yaw) * blend * clamp01(speedKmh / 60);
    this.yawS = dampAngle(this.yawS, targetYaw, 5.2, dt);
    const csy = Math.sin(this.yawS), ccy = Math.cos(this.yawS);
    const cfx = -csy, cfz = -ccy;
    const crx = ccy, crz = -csy;

    const dist = 6.3 + speedF * 1.5 + (opts.zoom || 0);
    const height = 2.28 + speedF * 0.32;
    const side = clamp(-p.steerAngle * 1.3, -0.55, 0.55) - clamp(p.v * 0.02, -0.45, 0.45);

    const desiredX = carPos.x - cfx * dist + crx * side;
    const desiredZ = carPos.z - cfz * dist + crz * side;
    const desiredY = height + Math.abs(p.ay) * 0.008;
    const posL = 1 - Math.exp(-10.5 * dt);
    this.pos.x += (desiredX - this.pos.x) * posL;
    this.pos.y += (desiredY - this.pos.y) * (1 - Math.exp(-8 * dt));
    this.pos.z += (desiredZ - this.pos.z) * posL;

    const ahead = 6.5 + speedF * 8;
    const lookX = carPos.x + cfx * ahead + crx * (p.v * 0.12);
    const lookZ = carPos.z + cfz * ahead + crz * (p.v * 0.12);
    const lookY = 1.02 + speedF * 0.1;
    const lookL = 1 - Math.exp(-14 * dt);
    this.look.x += (lookX - this.look.x) * lookL;
    this.look.y += (lookY - this.look.y) * lookL;
    this.look.z += (lookZ - this.look.z) * lookL;

    cam.position.set(this.pos.x + crx * shX * 0.16, this.pos.y + shY * 0.14, this.pos.z + crz * shX * 0.16);
    cam.up.copy(UP);
    this._lookAt.set(this.look.x, this.look.y + shY * 0.1, this.look.z);
    cam.lookAt(this._lookAt);
    const targetRoll = clamp(p.ay * 0.0034, -0.045, 0.045) + clamp(p.v * 0.0016, -0.03, 0.03) + shR * 0.02;
    this.rollS = damp(this.rollS, targetRoll, 6, dt);
    cam.rotateZ(this.rollS);
    const targetFov = 57 + speedF * 17 + this.fovKick * 7;
    cam.fov = damp(cam.fov, targetFov, 4.5, dt);
    cam.updateProjectionMatrix();
    this.camPos.copy(cam.position);
    return cam;
  }
}
