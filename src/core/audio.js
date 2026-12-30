// APEX HORIZON — fully synthesized WebAudio: engine, turbo, tires, wind, impacts, UI, menu music

import { clamp, clamp01 } from './utils.js';

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.musicOn = false;
    this.musicTimer = null;
    this.musicStep = 0;
    this.noiseBuf = null;
    this.engine = null;
    this._musicGain = null;
  }

  init() {
    if (this.ready) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch (e) {
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 22;
    comp.ratio.value = 6;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;
    this.master.connect(comp);
    comp.connect(ctx.destination);

    // shared noise buffer (2 s mono)
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      // pink-ish filtering
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.296517;
      b2 = 0.57 * b2 + white * 0.1848;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.32;
    }
    this.ready = true;
    this._buildEngine();
    this._buildLoops();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  setMuted(m) {
    this.muted = !!m;
    if (this.ready) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.04);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  _noiseSource() {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    src.loopStart = Math.random();
    return src;
  }

  _buildEngine() {
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = 0;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 1023) * 2 - 1;
      curve[i] = Math.tanh(x * 2.4) * 0.72;
    }
    shaper.curve = curve;
    shaper.oversample = '2x';

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 700;
    lp.Q.value = 1.1;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    const osc2 = ctx.createOscillator();
    osc2.type = 'square';
    const osc3 = ctx.createOscillator();
    osc3.type = 'sawtooth';
    const g1 = ctx.createGain();
    g1.gain.value = 0.5;
    const g2 = ctx.createGain();
    g2.gain.value = 0.34;
    const g3 = ctx.createGain();
    g3.gain.value = 0.22;
    osc1.connect(g1).connect(lp);
    osc2.connect(g2).connect(lp);
    osc3.connect(g3).connect(lp);
    lp.connect(shaper).connect(out).connect(this.master);

    // intake/exhaust rumble noise
    const n = this._noiseSource();
    const nlp = ctx.createBiquadFilter();
    nlp.type = 'bandpass';
    nlp.frequency.value = 140;
    nlp.Q.value = 0.9;
    const ng = ctx.createGain();
    ng.gain.value = 0.0;
    n.connect(nlp).connect(ng).connect(out);
    n.start();

    osc1.start(); osc2.start(); osc3.start();
    this.engine = { out, lp, osc1, osc2, osc3, noiseGain: ng, noiseFilter: nlp };
  }

  _buildLoops() {
    const ctx = this.ctx;
    // tire squeal
    const n = this._noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1500;
    bp.Q.value = 6.5;
    const g = ctx.createGain();
    g.gain.value = 0;
    n.connect(bp).connect(g).connect(this.master);
    n.start();
    this.tire = { bp, g };

    // wind
    const w = this._noiseSource();
    const wlp = ctx.createBiquadFilter();
    wlp.type = 'lowpass';
    wlp.frequency.value = 420;
    wlp.Q.value = 0.3;
    const wg = ctx.createGain();
    wg.gain.value = 0;
    w.connect(wlp).connect(wg).connect(this.master);
    w.start();
    this.wind = { lp: wlp, g: wg };

    // drift skid loop (broadband hiss)
    const d = this._noiseSource();
    const dbp = ctx.createBiquadFilter();
    dbp.type = 'bandpass';
    dbp.frequency.value = 780;
    dbp.Q.value = 1.6;
    const dg = ctx.createGain();
    dg.gain.value = 0;
    d.connect(dbp).connect(dg).connect(this.master);
    d.start();
    this.skid = { bp: dbp, g: dg };
  }

  updateEngine(st) {
    if (!this.ready || !this.engine) return;
    const t = this.ctx.currentTime;
    const { rpm = 900, throttle = 0, speedKmh = 0, boost = 0, skidRear = 0, skidFront = 0, drifting = false, active = true, snow = false } = st;
    const e = this.engine;
    const f = clamp((rpm / 60) * 2.0, 24, 420);
    e.osc1.frequency.setTargetAtTime(f, t, 0.03);
    e.osc2.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    e.osc3.frequency.setTargetAtTime(f * 2.02, t, 0.03);
    const load = clamp01(0.25 + throttle * 0.75 + boost * 0.15);
    const cutoff = 320 + rpm * 0.22 + throttle * 1100 + boost * 700;
    e.lp.frequency.setTargetAtTime(cutoff, t, 0.05);
    const vol = active ? clamp01(0.05 + load * 0.16 + (rpm / 7800) * 0.1) : 0;
    e.out.gain.setTargetAtTime(vol, t, 0.06);
    e.noiseGain.gain.setTargetAtTime(active ? clamp01(throttle * 0.12 + boost * 0.08) : 0, t, 0.08);
    e.noiseFilter.frequency.setTargetAtTime(90 + rpm * 0.03, t, 0.08);

    const slip = clamp01(Math.max(skidRear, skidFront) * 0.8 + (drifting ? 0.25 : 0));
    const speedF = clamp01(speedKmh / 200);
    this.tire.g.gain.setTargetAtTime(active ? slip * (snow ? 0.035 : 0.095) * clamp01(speedKmh / 40) : 0, t, 0.05);
    this.tire.bp.frequency.setTargetAtTime((snow ? 520 : 1150) + speedKmh * 4.2 + slip * 600, t, 0.08);
    this.skid.g.gain.setTargetAtTime(active ? slip * 0.13 : 0, t, 0.06);
    this.skid.bp.frequency.setTargetAtTime(420 + speedKmh * 3, t, 0.1);
    this.wind.g.gain.setTargetAtTime(active ? speedF * speedF * 0.22 : 0, t, 0.12);
    this.wind.lp.frequency.setTargetAtTime(280 + speedF * 1100, t, 0.12);
  }

  stopEngine() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    if (this.engine) this.engine.out.gain.setTargetAtTime(0, t, 0.08);
    this.tire.g.gain.setTargetAtTime(0, t, 0.08);
    this.skid.g.gain.setTargetAtTime(0, t, 0.08);
    this.wind.g.gain.setTargetAtTime(0, t, 0.12);
  }

  _burst({ freq = 800, q = 1, dur = 0.15, gain = 0.3, type = 'bandpass', sweepTo = null, delay = 0 }) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const src = this._noiseSource();
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t0);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(Math.max(30, sweepTo), t0 + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  _tone({ freq = 440, to = null, dur = 0.12, gain = 0.2, type = 'sine', delay = 0, attack = 0.006 }) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  click() {
    this._tone({ freq: 1250, to: 720, dur: 0.055, gain: 0.11, type: 'triangle' });
  }
  tab() {
    this._tone({ freq: 880, to: 1100, dur: 0.06, gain: 0.08, type: 'sine' });
  }
  equip() {
    this._burst({ freq: 2200, sweepTo: 500, dur: 0.2, gain: 0.16, q: 1.2 });
    this._tone({ freq: 180, to: 90, dur: 0.14, gain: 0.18, type: 'sine', delay: 0.03 });
  }
  buy() {
    [880, 1100, 1320, 1760].forEach((f, i) => this._tone({ freq: f, dur: 0.16, gain: 0.1, type: 'triangle', delay: i * 0.055 }));
    this._tone({ freq: 200, to: 120, dur: 0.2, gain: 0.16, type: 'sine', delay: 0.02 });
  }
  deny() {
    this._tone({ freq: 150, to: 110, dur: 0.16, gain: 0.16, type: 'square' });
  }
  beep(go = false) {
    this._tone({ freq: go ? 990 : 560, dur: go ? 0.5 : 0.16, gain: 0.2, type: 'square' });
    if (go) this._tone({ freq: 1480, dur: 0.45, gain: 0.1, type: 'triangle' });
  }
  shift(up = true) {
    this._burst({ freq: up ? 2600 : 1600, sweepTo: up ? 900 : 500, dur: 0.09, gain: 0.05, q: 2.2 });
  }
  blowoff() {
    this._burst({ freq: 3200, sweepTo: 1400, dur: 0.2, gain: 0.09, q: 1.4 });
  }
  impact(strength = 1) {
    const s = clamp(strength, 0.2, 1.6);
    this._burst({ freq: 900, sweepTo: 140, dur: 0.28, gain: 0.42 * s, q: 0.8, type: 'lowpass' });
    this._tone({ freq: 96, to: 36, dur: 0.3, gain: 0.42 * s, type: 'sine' });
    this._burst({ freq: 3400, to: 2200, dur: 0.12, gain: 0.14 * s, q: 2 });
  }
  nearMiss() {
    this._burst({ freq: 500, sweepTo: 2600, dur: 0.18, gain: 0.12, q: 1.2 });
  }
  driftTick(level = 1) {
    this._tone({ freq: 1200 + level * 320, dur: 0.045, gain: 0.035, type: 'triangle' });
  }
  cash() {
    this._tone({ freq: 1568, dur: 0.2, gain: 0.11, type: 'triangle', delay: 0.03 });
    this._tone({ freq: 2093, dur: 0.3, gain: 0.11, type: 'triangle', delay: 0.1 });
    this._burst({ freq: 5200, dur: 0.1, gain: 0.05, q: 1.5, delay: 0.02 });
  }
  finish(win = false) {
    const notes = win ? [523, 659, 784, 1047, 1319] : [392, 523, 659, 784];
    notes.forEach((f, i) => this._tone({ freq: f, dur: 0.42, gain: 0.14, type: 'sawtooth', delay: i * 0.11 }));
    notes.forEach((f, i) => this._tone({ freq: f * 2, dur: 0.34, gain: 0.05, type: 'sine', delay: i * 0.11 + 0.02 }));
  }

  // ---------- lightweight synthwave loop for menus / garage ----------
  startMusic() {
    if (!this.ready || this.musicOn) return;
    this.musicOn = true;
    const ctx = this.ctx;
    this._musicGain = ctx.createGain();
    this._musicGain.gain.value = 0.0001;
    this._musicGain.gain.setTargetAtTime(0.13, ctx.currentTime, 0.8);
    const dl = ctx.createDelay(0.6);
    dl.delayTime.value = 0.32;
    const fb = ctx.createGain();
    fb.gain.value = 0.28;
    dl.connect(fb).connect(dl);
    const wet = ctx.createGain();
    wet.gain.value = 0.32;
    dl.connect(wet).connect(this._musicGain);
    this._musicGain.connect(this.master);
    this._musicBus = { dry: this._musicGain, delay: dl };
    this.musicStep = 0;
    const bpm = 104;
    const stepMs = (60 / bpm / 4) * 1000;
    const bass = [45, 45, 45, 45, 48, 48, 48, 48, 43, 43, 43, 43, 50, 50, 50, 50];
    const chordRoots = [57, 60, 55, 62, 57, 60, 55, 62];
    const arp = [0, 7, 12, 16, 19, 16, 12, 7];
    const freqOf = (m) => 440 * Math.pow(2, (m - 69) / 12);
    this.musicTimer = setInterval(() => {
      if (!this.musicOn || !this.ready) return;
      const step = this.musicStep++;
      const t0 = ctx.currentTime + 0.02;
      // bass pluck every 8th note
      if (step % 2 === 0) {
        const note = bass[(step >> 1) % bass.length] - 12;
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = freqOf(note);
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.setValueAtTime(520, t0);
        f.frequency.exponentialRampToValueAtTime(140, t0 + 0.22);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.34, t0 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.26);
        o.connect(f).connect(g).connect(this._musicBus.dry);
        o.start(t0);
        o.stop(t0 + 0.3);
      }
      // pad chord each bar
      if (step % 16 === 0) {
        const root = chordRoots[(step / 16) % chordRoots.length];
        for (const iv of [0, 3, 7, 10]) {
          const o = ctx.createOscillator();
          o.type = 'triangle';
          o.frequency.value = freqOf(root + iv);
          o.detune.value = (Math.random() - 0.5) * 14;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.linearRampToValueAtTime(0.055, t0 + 0.6);
          g.gain.linearRampToValueAtTime(0.0001, t0 + 2.2);
          const f = ctx.createBiquadFilter();
          f.type = 'lowpass';
          f.frequency.value = 1100;
          o.connect(f).connect(g).connect(this._musicBus.dry);
          g.connect(this._musicBus.delay);
          o.start(t0);
          o.stop(t0 + 2.3);
        }
      }
      // arp sparkle every 4th 16th
      if (step % 4 === 2) {
        const root = chordRoots[Math.floor(step / 16) % chordRoots.length];
        const n = root + 12 + arp[(step >> 2) % arp.length];
        const o = ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = freqOf(n);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.035, t0 + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
        o.connect(g).connect(this._musicBus.dry);
        g.connect(this._musicBus.delay);
        o.start(t0);
        o.stop(t0 + 0.22);
      }
    }, stepMs);
  }

  stopMusic() {
    this.musicOn = false;
    if (this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    if (this._musicGain && this.ready) {
      this._musicGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.15);
    }
  }
}

export const audio = new GameAudio();
