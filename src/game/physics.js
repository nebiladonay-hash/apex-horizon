// APEX HORIZON — pure-math vehicle dynamics (no three.js import; testable in Node)
// ISO body frame: x = forward, y = left, yaw positive = left (CCW from above).
// World frame: forward(yaw) = (-sin yaw, -cos yaw), right(yaw) = (cos yaw, -sin yaw).

import { clamp, clamp01, lerp, smoothstep, moveToward, TAU, DEG } from '../core/utils.js';

const G = 9.81;
const RHO = 1.225;
const FRONT_WEIGHT = 0.54;
const REAR_WEIGHT = 0.46;

function tire(alpha, peak) {
  // Simplified Pacejka: sin(C * atan(B * alpha)), B = 5.2, C = 1.9 → peak at ~12°.
  return peak * Math.sin(1.9 * Math.atan(5.2 * alpha));
}

export class CarPhysics {
  constructor(vehicle, stats, biome, opts = {}) {
    this.vehicle = vehicle;
    this.stats = stats;
    this.biome = biome;
    this.mu = biome.frictionMu * (0.8 + stats.grip * 0.0025);
    this.m = stats.weight;
    this.wb = vehicle.wheelbaseM;
    this.lf = this.wb * (1 - FRONT_WEIGHT);
    this.lr = this.wb * FRONT_WEIGHT;
    this.Iz = this.m * this.wb * this.wb * 0.24;
    this.wheelR = vehicle.wheelRadiusM;
    this.CdA = vehicle.dragCdA + stats.drag * 0.012;
    this.ClA = Math.max(0, stats.downforce) * 0.012;
    this.gearRatios = vehicle.gearRatios;
    this.finalDrive = vehicle.finalDrive;
    this.redline = vehicle.redlineRpm;
    this.idle = vehicle.idleRpm;
    this.shiftUpRpm = vehicle.shiftUpRpm;
    this.shiftDownRpm = vehicle.shiftDownRpm;
    this.peakRpm = vehicle.torquePeakRpm;
    const omegaPeak = (this.peakRpm * TAU) / 60;
    this.maxTorque = (vehicle.baseHp * 745.7) / Math.max(1, omegaPeak);
    this.driveEff = 0.88;

    this.inputs = { steer: 0, throttle: 0, brake: 0, handbrake: false };
    this.steerAngle = 0;
    this.steerRateMax = 4.2;
    this.steerReturnMax = 6.5;

    // state
    this.x = opts.x ?? 0;
    this.z = opts.z ?? 0;
    this.yaw = opts.yaw ?? 0;
    this.u = opts.u ?? 0; // forward speed m/s
    this.v = opts.v ?? 0; // lateral-left speed m/s
    this.r = opts.r ?? 0; // yaw rate rad/s
    this.gear = 0;
    this.rpm = this.idle;
    this.shiftTimer = 0;
    this.shiftDir = 0;
    this.boost = 0;
    this.revLimiter = 0;

    // derived telemetry
    this.speedKmh = 0;
    this.alphaF = 0;
    this.alphaR = 0;
    this.driftDeg = 0;
    this.isDrifting = false;
    this.slipRatio = 0;
    this.skidFront = 0;
    this.skidRear = 0;
    this.ax = 0;
    this.ay = 0;
    this.wheelSpin = 0;
    this.odos = 0;
    this.upShiftEvent = 0;
    this.downShiftEvent = 0;
    this.reverse = false;

    // rigid-body / suspension model
    this.hCg = 0.44 * (vehicle.heightM || 1.3);
    this.trackW = (vehicle.widthM || 1.9) * 0.9;
    this.bodyPitch = 0; // + = nose up (squat under accel)
    this.bodyRoll = 0;  // + = right side down
    this.bodyHeave = 0; // + = body up
    this.bodyPitchVel = 0;
    this.bodyRollVel = 0;
    this.bodyHeaveVel = 0;
    this.FzF = this.m * G * FRONT_WEIGHT;
    this.FzR = this.m * G * REAR_WEIGHT;
    this.tractionSlip = 0;
    this.spinVisual = 0;
    this.latG = 0;
    this.longG = 0;
    this.dynGrip = 1;
    this.collisionKick = 0;
  }

  reset(x, z, yaw = 0, speed = 0) {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.u = speed;
    this.v = 0;
    this.r = 0;
    this.gear = 0;
    this.rpm = Math.max(this.idle, this.rpmForGear(0, speed));
    this.shiftTimer = 0;
    this.boost = 0;
    this.steerAngle = 0;
    this.reverse = false;
    this.revLimiter = 0;
    this.shiftDir = 0;
    this.speedKmh = Math.abs(speed) * 3.6;
    this.driftDeg = 0;
    this.isDrifting = false;
    this.bodyPitch = this.bodyRoll = this.bodyHeave = 0;
    this.bodyPitchVel = this.bodyRollVel = this.bodyHeaveVel = 0;
    this.tractionSlip = 0;
    this.spinVisual = 0;
    this.collisionKick = 0;
  }

  // Apply a world-space impulse J = (jx, jz) at body-relative point (rx, rz) from the CG.
  // Converts into forward / lateral / yaw rates and kicks the suspension.
  applyImpulseWorld(jx, jz, rx = 0, rz = 0) {
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    const fx = -sy, fz = -cy;
    const rgx = cy, rgz = -sy;
    const jF = jx * fx + jz * fz;
    const jR = jx * rgx + jz * rgz;
    this.u += jF / this.m;
    this.v += jR / this.m;
    const torque = rz * jx - rx * jz;
    this.r = clamp(this.r + torque / this.Iz, -3.8, 3.8);
    const mag = Math.hypot(jx, jz) / this.m;
    this.bodyPitchVel += clamp(jF / this.m * 0.09, -1.7, 1.7);
    this.bodyRollVel += clamp(jR / this.m * 0.14, -2.4, 2.4);
    this.bodyHeaveVel -= clamp(mag * 0.055, 0, 1.3);
    this.collisionKick = Math.max(this.collisionKick, clamp01(mag / 9));
  }

  rpmForGear(gear, u) {
    const ratio = this.gearRatios[clamp(gear, 0, this.gearRatios.length - 1)];
    const wheelOmega = Math.abs(u) / this.wheelR;
    return wheelOmega * ratio * this.finalDrive * (60 / TAU);
  }

  torqueAt(rpm) {
    const t = clamp01(rpm / this.redline);
    const tp = clamp01(this.peakRpm / this.redline);
    let f;
    if (t <= tp) f = 0.72 + 0.28 * (t / tp);
    else f = 1 - 0.62 * Math.pow((t - tp) / (1 - tp), 2);
    return this.maxTorque * f;
  }

  step(dt, inputs, world = null) {
    dt = Math.min(dt, 1 / 30);
    const inp = this.inputs;
    inp.steer = clamp(inputs.steer ?? 0, -1, 1);
    inp.throttle = clamp01(inputs.throttle ?? 0);
    inp.brake = clamp01(inputs.brake ?? 0);
    inp.handbrake = !!inputs.handbrake;

    const u = this.u;
    const au = Math.abs(u);
    const speedKmh = au * 3.6;

    // ---- steering -----------------------------------------------------------
    const limit = lerp(0.58, 0.085, smoothstep(2, 62, au));
    const target = -inp.steer * limit; // input +1 = right → ISO δ negative
    const returning = Math.abs(target) < Math.abs(this.steerAngle) || Math.sign(target) !== Math.sign(this.steerAngle);
    const rate = (returning ? this.steerReturnMax : this.steerRateMax) * (0.55 + 0.45 * (1 - smoothstep(20, 70, au)));
    this.steerAngle = moveToward(this.steerAngle, target, rate * dt);
    const delta = this.steerAngle;

    // ---- gearbox ------------------------------------------------------------
    let rpmWheel = this.rpmForGear(this.gear, u);
    if (this.gear === 0) rpmWheel = Math.max(rpmWheel, this.idle + inp.throttle * 1400 * (1 - clamp01(au / 4)));
    let rpm = Math.max(this.idle, rpmWheel);
    const shifting = this.shiftTimer > 0;
    if (shifting) {
      this.shiftTimer -= dt;
      if (this.shiftTimer <= 0) {
        this.shiftTimer = 0;
        this.shiftDir = 0;
      }
    } else if (!this.reverse) {
      if (rpm > this.shiftUpRpm && this.gear < this.gearRatios.length - 1 && inp.throttle > 0.1) {
        this.gear++;
        this.shiftTimer = 0.15;
        this.shiftDir = 1;
        this.upShiftEvent = 1;
        rpm = this.rpmForGear(this.gear, u);
      } else if (rpm > this.redline) {
        // bounce off the limiter
        this.revLimiter = 1;
        rpm = this.redline - 120;
      } else {
        this.revLimiter = Math.max(0, this.revLimiter - dt * 6);
      }
      if (this.gear > 0 && rpm < this.shiftDownRpm && this.rpmForGear(this.gear - 1, u) < this.shiftUpRpm - 300) {
        this.gear--;
        this.downShiftEvent = 1;
      }
      if (this.gear > 0 && rpm < this.shiftDownRpm - 600 && this.rpmForGear(this.gear - 1, u) < this.shiftUpRpm - 300) {
        this.gear--;
      }
    }
    this.rpm = clamp(rpm, this.idle, this.redline + 150); // display rpm

    // ---- reverse logic ------------------------------------------------------
    if (this.reverse) {
      if (inp.throttle > 0.1 && au < 0.6) this.reverse = false;
    } else if (inp.brake > 0.1 && inp.throttle < 0.05 && au < 0.6) {
      this.reverse = true;
    }

    // ---- turbo --------------------------------------------------------------
    const spooling = inp.throttle > 0.35 && this.rpm > 2800 && !this.reverse && !shifting;
    const boostTarget = spooling ? 1 : 0;
    this.boost = lerp(this.boost, boostTarget, 1 - Math.exp(-dt / 0.35));

    // ---- engine force -------------------------------------------------------
    let driveForce = 0;
    let brakeForce = 0;
    const gearRatio = this.gearRatios[clamp(this.gear, 0, this.gearRatios.length - 1)];
    if (!shifting && !this.reverse && !(this.revLimiter > 0.5 && rpm >= this.redline - 200)) {
      const tq = this.torqueAt(this.rpm) * (1 + 0.28 * this.boost);
      driveForce = (inp.throttle * tq * gearRatio * this.finalDrive * this.driveEff) / this.wheelR;
    }
    if (this.reverse) {
      // reverse gear ~ -0.32 of first gear
      const revF = (inp.brake * this.maxTorque * 0.9 * gearRatio * this.finalDrive * 0.32 * this.driveEff) / this.wheelR;
      driveForce = -revF;
      if (u < -13) driveForce = 0;
      if (inp.throttle > 0.05) brakeForce += inp.throttle * 15000;
    } else {
      brakeForce += inp.brake * 14000;
    }
    if (inp.handbrake) brakeForce += 1500;

    // ---- axle loads (longitudinal + lateral load transfer, load sensitivity) --
    const aeroDf = 0.5 * RHO * this.ClA * u * u;
    const FzTotal = this.m * G + aeroDf;
    const axPrev = this.ax; // smoothed long. accel from last frame (m/s^2)
    const ayPrev = this.ay;
    const dFzLong = clamp((this.m * axPrev * this.hCg) / this.wb, -0.36 * FzTotal, 0.36 * FzTotal);
    const FzF = Math.max(0.14 * FzTotal, FzTotal * FRONT_WEIGHT - dFzLong);
    const FzR = Math.max(0.14 * FzTotal, FzTotal * REAR_WEIGHT + dFzLong);
    const dFzLat = (this.m * Math.abs(ayPrev) * this.hCg) / Math.max(0.8, this.trackW);
    const gripF = 1 - 0.15 * clamp01(dFzLat / FzF);
    const gripR = 1 - 0.15 * clamp01(dFzLat / FzR);
    this.FzF = FzF;
    this.FzR = FzR;
    this.dynGrip = (gripF + gripR) * 0.5;
    const mu = this.mu;
    const rearGripScale = inp.handbrake ? 0.5 : 1;

    // ---- tire lateral forces ------------------------------------------------
    const uSafe = Math.max(au, 1.4);
    const slipF = Math.atan2(this.v + this.lf * this.r, uSafe);
    const slipR = Math.atan2(this.v - this.lr * this.r, uSafe);
    const alphaF = delta - slipF * Math.sign(u >= 0 ? 1 : -1);
    const alphaR = -slipR * Math.sign(u >= 0 ? 1 : -1);
    let Fyf = tire(alphaF, mu * FzF * gripF);
    let Fyr = tire(alphaR, mu * FzR * rearGripScale * gripR);
    // self-aligning / stability assist at very low speed
    const lowSpeed = 1 - smoothstep(0, 3.5, au);
    Fyf *= 1 - lowSpeed * 0.65;
    Fyr *= 1 - lowSpeed * 0.65;

    // ---- longitudinal forces ------------------------------------------------
    const isForward = u >= -0.2;
    // traction limited by rear friction circle
    const FyrFrac = clamp01(Math.abs(Fyr) / Math.max(1, mu * FzR * rearGripScale * gripR));
    const rearCap = Math.sqrt(Math.max(0, 1 - FyrFrac * FyrFrac)) * mu * FzR * (inp.handbrake ? 0.28 : 1);
    let tractionSlip = 0;
    if (driveForce > 0) {
      // soft top-speed governor (parts can raise the vehicle's rated top speed)
      const over = speedKmh - (this.stats.topSpeed - 10);
      if (over > 0) driveForce *= clamp01(1 - over / 16);
      const demanded = driveForce;
      driveForce = Math.min(driveForce, rearCap);
      tractionSlip = clamp01((demanded - driveForce) / Math.max(1200, rearCap));
    }
    if (driveForce < 0) driveForce = -Math.min(-driveForce, rearCap * 0.9);
    if (inp.handbrake && au > 3) tractionSlip = Math.max(tractionSlip, 0.75);
    // wet / low-grip conditions trigger power-oversteer more readily
    const wetFactor = 1 - clamp01((this.mu - 0.78) / 0.5) * 0.55;
    tractionSlip = clamp01(tractionSlip * (1 + wetFactor * 0.8));
    this.tractionSlip = lerp(this.tractionSlip, tractionSlip, 1 - Math.exp(-dt * 9));

    // brakes (front-biased, capped by friction circle)
    let Fxb = 0;
    if (brakeForce > 0) {
      const capF = Math.sqrt(Math.max(0, 1 - clamp01(Math.abs(Fyf) / Math.max(1, mu * FzF)) ** 2)) * mu * FzF * 0.78;
      const capR = Math.sqrt(Math.max(0, 1 - FyrFrac * FyrFrac)) * mu * FzR * 0.42;
      Fxb = Math.min(brakeForce, capF + capR + (inp.handbrake ? mu * FzR * 0.25 : 0));
      if (au > 0.3) Fxb *= -Math.sign(u);
      else Fxb = 0;
    }

    // rolling resistance, aero drag, engine braking
    const drag = 0.5 * RHO * this.CdA * u * au;
    const roll = 0.014 * this.m * G * Math.tanh(u * 2);
    const engineBrake = (inp.throttle < 0.05 && !this.reverse ? 1 : 0.1) * (au > 0.2 ? (this.rpm / this.redline) * 420 : 0) * Math.sign(u);
    const Fx = driveForce + Fxb - drag - roll - (inp.handbrake ? 0 : engineBrake);

    // ---- integrate ----------------------------------------------------------
    const FyTotal = Fyf * Math.cos(delta) + Fyr;
    let du = Fx / this.m + this.r * this.v;
    let dv = FyTotal / this.m - this.r * u;
    const dr = (this.lf * Fyf * Math.cos(delta) - this.lr * Fyr) / this.Iz;

    // low-speed settling so the car doesn't creep or jitter at rest
    if (au < 1.0 && inp.throttle < 0.03 && !this.reverse) {
      const settle = 1 - Math.exp(-dt * 5);
      du -= this.u * settle;
      dv -= this.v * settle * 2.2;
    }
    // aero yaw damping (subtle stability at speed)
    const yawDamp = 1 - Math.exp(-dt * (0.25 + au * 0.03));
    this.r += dr * dt;
    this.r *= 1 - yawDamp * 0.25;
    this.u += du * dt;
    this.v += dv * dt;
    // tire scrub bleed: hard lateral slip scrubs speed
    const scrub = Math.abs(this.v) * 0.16 + Math.abs(this.r) * 0.5 * clamp01(au / 10);
    if (au > 0.5) this.u -= Math.sign(this.u) * scrub * dt;
    if (this.reverse) {
      if (this.u > 0.5 && inp.brake > 0) this.u = Math.max(0, this.u - 14 * dt);
      if (this.u < -0.2 && inp.brake < 0.02) this.u = lerp(this.u, 0, 1 - Math.exp(-dt * 3));
      if (this.u < -1 && this.reverse) {
        // keep lots of lateral grip in reverse
      }
    } else {
      this.u = Math.max(0, this.u);
    }
    if (Math.abs(this.v) < 0.02) this.v = 0;

    // world-space kinematics
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    const fx = -sy;
    const fz = -cy;
    const rx = cy;
    const rz = -sy;
    let vx = fx * this.u + rx * this.v;
    let vz = fz * this.u + rz * this.v;
    if (world) {
      // optional lateral drift (wind/current/camber) — unused by default
      vx += (world.pushX || 0) * dt;
      vz += (world.pushZ || 0) * dt;
    }
    this.x += vx * dt;
    this.z += vz * dt;
    this.yaw += this.r * dt;
    if (this.yaw > Math.PI) this.yaw -= TAU;
    if (this.yaw < -Math.PI) this.yaw += TAU;

    // ---- suspension (visual body pitch / roll / heave, spring-damper) --------
    const tgtPitch = clamp(this.ax * 0.0044, -0.052, 0.042);
    const tgtRoll = clamp(-this.ay * 0.0056, -0.075, 0.075);
    this.bodyPitchVel += ((tgtPitch - this.bodyPitch) * 140 - this.bodyPitchVel * 15) * dt;
    this.bodyPitch += this.bodyPitchVel * dt;
    this.bodyRollVel += ((tgtRoll - this.bodyRoll) * 170 - this.bodyRollVel * 16) * dt;
    this.bodyRoll += this.bodyRollVel * dt;
    this.bodyHeaveVel += (-this.bodyHeave * 190 - this.bodyHeaveVel * 15) * dt;
    this.bodyHeave += this.bodyHeaveVel * dt;
    this.bodyHeave = clamp(this.bodyHeave, -0.09, 0.06);
    if (this.collisionKick > 0) this.collisionKick = Math.max(0, this.collisionKick - dt * 2.6);

    // ---- telemetry ----------------------------------------------------------
    this.speedKmh = au * 3.6;
    this.alphaF = alphaF;
    this.alphaR = alphaR;
    this.driftDeg = Math.atan2(Math.abs(this.v), Math.max(0.1, au)) / DEG;
    this.isDrifting = this.driftDeg > 13 && speedKmh > 55 && au > 4;
    this.slipRatio = clamp01(Math.abs(this.v) / Math.max(2, au));
    const slideF = clamp01((Math.abs(alphaF) - 0.12) / 0.22);
    const slideR = clamp01((Math.abs(alphaR) - 0.12) / 0.22);
    this.skidFront = slideF * clamp01(au / 8);
    this.skidRear = clamp01(slideR * clamp01(au / 8) * (inp.handbrake ? 1 : 0.85) + this.tractionSlip * 0.9);
    this.ax = lerp(this.ax, Fx / this.m, 0.2);
    this.ay = lerp(this.ay, FyTotal / this.m, 0.2);
    this.longG = this.ax / G;
    this.latG = this.ay / G;
    this.spinVisual = lerp(this.spinVisual, clamp01(this.tractionSlip * 1.15 + (inp.handbrake ? 0.5 : 0)), 1 - Math.exp(-dt * 12));
    this.wheelSpin += (this.u / this.wheelR) * dt;
    this.odos += au * dt;
    if (this.upShiftEvent > 0) this.upShiftEvent = Math.max(0, this.upShiftEvent - dt * 7);
    if (this.downShiftEvent > 0) this.downShiftEvent = Math.max(0, this.downShiftEvent - dt * 7);
    this.gearLabel = this.reverse ? 'R' : 'D' + (this.gear + 1);
    return this;
  }

  // velocity vector in world space (for cameras, particles)
  get vx() {
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    return -sy * this.u + cy * this.v;
  }
  get vz() {
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    return -cy * this.u - sy * this.v;
  }
  // display steering (-1..1 for car model wheel animation; wheel rotation.y = -steer*0.44)
  get visualSteer() {
    return clamp(-this.steerAngle / 0.44, -1, 1);
  }
}
