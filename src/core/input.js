// APEX HORIZON — unified input: multi-touch (steering wheel, pedals, drift) + keyboard

import { clamp, damp } from './utils.js';

export class Input {
  constructor() {
    this.state = { steer: 0, throttle: 0, brake: 0, handbrake: false };
    this.keys = new Set();
    this.pointerSteer = 0;
    this.wheelDrag = null;
    this.pedalPointers = new Map();
    this.driftPointers = new Set();
    this.steerPointers = new Map();
    this.enabled = false;
    this.listeners = {};
    this.touchSteerTarget = 0;
    this.smoothSteer = 0;
    this.isTouch = false;
    this._bind();
  }

  on(name, fn) {
    (this.listeners[name] ||= []).push(fn);
  }

  emit(name, arg) {
    for (const fn of (this.listeners[name] || []).slice()) fn(arg);
  }

  off(name, fn) {
    const arr = this.listeners[name];
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  }

  setEnabled(v) {
    this.enabled = !!v;
    if (!v) this.clear();
  }

  clear() {
    this.keys.clear();
    this.wheelDrag = null;
    this.pedalPointers.clear();
    this.driftPointers.clear();
    this.steerPointers.clear();
    this.touchSteerTarget = 0;
    this.pointerSteer = 0;
    this.smoothSteer = 0;
    this.state.steer = 0;
    this.state.throttle = 0;
    this.state.brake = 0;
    this.state.handbrake = false;
    document.querySelectorAll('.pedal.is-down,.steer-btn.is-down,.drift-btn.is-down').forEach((el) => el.classList.remove('is-down'));
  }

  _bind() {
    window.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const k = e.code;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(k)) {
        if (this.enabled) e.preventDefault();
      }
      if (e.repeat) return;
      this.keys.add(k);
      if (this.enabled) {
        if (k === 'KeyC') this.emit('camera');
        else if (k === 'KeyP' || k === 'Escape') this.emit('pause');
        else if (k === 'KeyR') this.emit('reset');
        else if (k === 'KeyM') this.emit('mute');
        else if (k === 'Enter') this.emit('confirm');
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => this.clear());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clear();
    });
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') this.isTouch = true;
    }, { passive: true });

    this._bindTouchControls();
  }

  _bindTouchControls() {
    const get = (id) => document.getElementById(id);

    const pedal = (id, field) => {
      const el = get(id);
      if (!el) return;
      const down = (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        this.isTouch = true;
        this.pedalPointers.set(e.pointerId, { field, el });
        el.classList.add('is-down');
        try { el.setPointerCapture(e.pointerId); } catch (err) {}
      };
      const up = (e) => {
        const cur = this.pedalPointers.get(e.pointerId);
        if (cur) {
          this.pedalPointers.delete(e.pointerId);
          cur.el.classList.remove('is-down');
        }
      };
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('lostpointercapture', up);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    pedal('brakePedal', 'brake');
    pedal('gasPedal', 'throttle');

    const drift = get('driftBtn');
    if (drift) {
      const down = (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        this.driftPointers.add(e.pointerId);
        drift.classList.add('is-down');
        try { drift.setPointerCapture(e.pointerId); } catch (err) {}
      };
      const up = (e) => {
        this.driftPointers.delete(e.pointerId);
        if (this.driftPointers.size === 0) drift.classList.remove('is-down');
      };
      drift.addEventListener('pointerdown', down);
      drift.addEventListener('pointerup', up);
      drift.addEventListener('pointercancel', up);
      drift.addEventListener('lostpointercapture', up);
      drift.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    // steering buttons (tap & hold)
    document.querySelectorAll('.steer-btn').forEach((btn) => {
      const dir = parseFloat(btn.dataset.dir || '0');
      const down = (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        this.steerPointers.set(e.pointerId, dir);
        btn.classList.add('is-down');
        try { btn.setPointerCapture(e.pointerId); } catch (err) {}
      };
      const up = (e) => {
        if (this.steerPointers.delete(e.pointerId)) btn.classList.remove('is-down');
      };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('lostpointercapture', up);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });

    // steering wheel drag
    const zone = get('steerZone');
    if (zone) {
      zone.addEventListener('pointerdown', (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        this.isTouch = true;
        this.wheelDrag = { id: e.pointerId, x: e.clientX, startX: e.clientX, moved: false, t: performance.now() };
        zone.classList.add('is-grabbed');
        try { zone.setPointerCapture(e.pointerId); } catch (err) {}
      });
      zone.addEventListener('pointermove', (e) => {
        if (!this.wheelDrag || this.wheelDrag.id !== e.pointerId) return;
        const dx = e.clientX - this.wheelDrag.startX;
        if (Math.abs(dx) > 6) this.wheelDrag.moved = true;
        const range = Math.min(130, Math.max(70, zone.clientWidth * 0.42));
        this.touchSteerTarget = clamp(dx / range, -1, 1);
      });
      const end = (e) => {
        if (!this.wheelDrag || this.wheelDrag.id !== e.pointerId) return;
        this.wheelDrag = null;
        zone.classList.remove('is-grabbed');
        this.touchSteerTarget = 0;
      };
      zone.addEventListener('pointerup', end);
      zone.addEventListener('pointercancel', end);
      zone.addEventListener('lostpointercapture', end);
      zone.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  update(dt) {
    const k = this.keys;
    let steer = 0;
    let throttle = 0;
    let brake = 0;
    let handbrake = false;

    if (k.has('ArrowLeft') || k.has('KeyA')) steer -= 1;
    if (k.has('ArrowRight') || k.has('KeyD')) steer += 1;
    if (k.has('ArrowUp') || k.has('KeyW')) throttle = 1;
    if (k.has('ArrowDown') || k.has('KeyS')) brake = 1;
    if (k.has('Space')) handbrake = true;

    // touch steering
    let tSteer = this.touchSteerTarget;
    if (this.wheelDrag && !this.wheelDrag.moved) {
      // quick tap on the wheel's left/right half steers while held
      const zx = document.getElementById('steerZone');
      if (zx) {
        const rect = zx.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        tSteer = this.wheelDrag.x < cx ? -0.62 : 0.62;
      }
    }
    if (this.steerPointers.size) {
      tSteer = 0;
      for (const dir of this.steerPointers.values()) tSteer += dir;
      tSteer = clamp(tSteer, -1, 1);
    }
    if (this.isTouch || this.wheelDrag || this.steerPointers.size) {
      this.smoothSteer = damp(this.smoothSteer, tSteer, 16, dt);
      steer = clamp(steer + this.smoothSteer, -1, 1);
    } else {
      this.smoothSteer = damp(this.smoothSteer, 0, 20, dt);
    }

    for (const { field } of this.pedalPointers.values()) {
      if (field === 'throttle') throttle = 1;
      else brake = 1;
    }
    if (this.driftPointers.size) handbrake = true;

    if (!this.enabled) {
      steer = 0; throttle = 0; brake = 0; handbrake = false;
    }
    this.state.steer = steer;
    this.state.throttle = throttle;
    this.state.brake = brake;
    this.state.handbrake = handbrake;
    return this.state;
  }
}
