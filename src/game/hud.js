// APEX HORIZON — in-race HUD (DOM overlay): instruments, rank, progress, rivals, drift, touch controls

import * as THREE from 'three';
import { clamp, clamp01, ordinal } from '../core/utils.js';

const RPM_TICKS = 26;
const MAX_RIVAL_LABELS = 6;

export class Hud {
  constructor({ input, audio } = {}) {
    this.input = input;
    this.audio = audio;
    this.root = document.getElementById('raceHud');
    if (!this.root) throw new Error('HUD: #raceHud missing');

    const $ = (id) => document.getElementById(id);
    this.el = {
      rankChip: $('hudRankChip'), rank: $('hudRank'), rankTotal: $('hudRankTotal'),
      mode: $('hudMode'), time: $('hudTime'),
      progressWrap: $('hudProgressWrap'), progressFill: $('hudProgressFill'), progressMe: $('hudProgressMe'),
      progressRivals: $('hudProgressRivals'), dist: $('hudDist'), distLabel: $('hudDistLabel'), progressEnd: $('hudProgressEnd'),
      rushWrap: $('hudRushWrap'), rushKm: $('hudRushKm'), rushCoins: $('hudRushCoins'),
      cash: $('hudCash'),
      scoreWrap: $('hudScoreWrap'), score: $('hudScore'), scoreLabel: $('hudScoreLabel'), combo: $('hudCombo'), best: $('hudBest'),
      speed: $('hudSpeed'), gear: $('hudGear'), rpm: $('hudRpm'), boostWrap: $('hudBoostWrap'), boostFill: $('hudBoostFill'),
      drift: $('hudDrift'), driftDeg: $('hudDriftDeg'), chain: $('hudChain'), driftCombo: $('hudDriftCombo'), driftBar: $('hudDriftBar'),
      countdown: $('hudCountdown'),
      popups: $('hudPopups'), toast: $('hudToast'), impact: $('hudImpact'),
      rivalLabels: $('rivalLabels'),
      steerZone: $('steerZone'), steerWheel: $('steerWheel'), driftBtn: $('driftBtn'),
      touch: $('touchControls'),
      btnPause: $('btnPauseHud'), btnCam: $('btnCamHud'), btnMute: $('btnMuteHud'),
      vignetteDrift: $('driftVignette')
    };

    // RPM ticks
    if (this.el.rpm) {
      this.el.rpm.innerHTML = '';
      this.rpmTicks = [];
      for (let i = 0; i < RPM_TICKS; i++) {
        const s = document.createElement('span');
        s.className = 'rpm-tick' + (i >= RPM_TICKS - 6 ? ' red' : '');
        this.el.rpm.appendChild(s);
        this.rpmTicks.push(s);
      }
    }

    // rival progress dots + floating nameplates
    this.progressDots = [];
    for (let i = 0; i < 5; i++) {
      const d = document.createElement('span');
      d.className = 'prog-rival';
      d.style.display = 'none';
      this.el.progressRivals?.appendChild(d);
      this.progressDots.push(d);
    }
    this.rivalLabelPool = [];
    for (let i = 0; i < MAX_RIVAL_LABELS; i++) {
      const d = document.createElement('div');
      d.className = 'rival-tag';
      d.innerHTML = '<i></i><b></b><em></em>';
      d.style.display = 'none';
      this.el.rivalLabels?.appendChild(d);
      this.rivalLabelPool.push(d);
    }

    this._v = new THREE.Vector3();
    this._lastCd = null;
    this._lastScore = -1;
    this._lastSpeed = -1;
    this._lastGear = '';
    this._lastRank = '';
    this._lastRpm = -1;
    this._lastBoost = -1;
    this._chiTimer = 0;
    this._toastTimer = null;
    this._lastRivalsKey = '';
    this._driftShow = false;
    this._firstRace = true;

    this._bind();
  }

  _bind() {
    this.el.btnPause?.addEventListener('click', () => this.input?.emit('pause'));
    this.el.btnCam?.addEventListener('click', () => this.input?.emit('camera'));
    this.el.btnMute?.addEventListener('click', () => this.input?.emit('mute'));
    if (this.input) {
      this.input.on('popup', (p) => this.popup(p));
      this.input.on('toast', (t) => this.toast(t));
      this.input.on('impactflash', (a) => this.impactFlash(a));
      this.input.on('camchange', (m) => this.setCamIcon(m));
    }
    // touch detection → show touch controls
    const enableTouch = () => document.body.classList.add('has-touch');
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) enableTouch();
    window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') enableTouch(); }, { passive: true });
  }

  setCamIcon(mode) {
    if (this.el.btnCam) this.el.btnCam.dataset.mode = mode;
  }

  show() {
    this.root.classList.remove('hidden');
    this.root.classList.add('is-live');
    this.clearTransient();
  }

  hide() {
    this.root.classList.add('hidden');
    this.root.classList.remove('is-live');
    this.clearTransient();
  }

  clearTransient() {
    if (this.el.popups) this.el.popups.innerHTML = '';
    if (this.el.toast) this.el.toast.classList.remove('show');
    if (this.el.driftBtn) this.el.driftBtn.classList.remove('is-down');
    for (const d of this.rivalLabelPool) d.style.display = 'none';
    this._lastCd = null;
    this._lastScore = -1;
    this._lastSpeed = -1;
    this._lastGear = '';
    this._lastRank = '';
    this._lastRpm = -1;
    this._lastBoost = -1;
    if (this.el.countdown) { this.el.countdown.textContent = ''; this.el.countdown.className = 'countdown'; }
  }

  // ------------------------------------------------------------------
  popup({ text, sub = '', kind = 'drift', big = false }) {
    if (!this.el.popups) return;
    const d = document.createElement('div');
    d.className = `popup popup-${kind}${big ? ' big' : ''}`;
    d.innerHTML = `<span class="popup-text">${text}</span>${sub ? `<span class="popup-sub">${sub}</span>` : ''}`;
    this.el.popups.appendChild(d);
    while (this.el.popups.children.length > 3) this.el.popups.firstChild.remove();
    const t = setTimeout(() => d.remove(), 1600);
    d.addEventListener('animationend', () => d.remove());
    void t;
  }

  toast(text) {
    const el = this.el.toast;
    if (!el) return;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 1400);
  }

  impactFlash(amount = 0.6) {
    const el = this.el.impact;
    if (!el) return;
    el.style.setProperty('--hit', String(clamp01(amount)));
    el.classList.remove('hit');
    void el.offsetWidth;
    el.classList.add('hit');
  }

  // ------------------------------------------------------------------
  update(st) {
    if (!st) return;
    const e = this.el;

    // countdown / GO
    if (e.countdown) {
      let cdText = '';
      let cls = 'countdown';
      if (st.phase === 'countdown') {
        if (st.countdown > 3.0) cdText = 'READY';
        else cdText = String(Math.max(1, Math.ceil(st.countdown)));
        cls += ' show';
      } else if (st.goFlash > 0) {
        cdText = 'GO!';
        cls += ' show go';
      }
      if (cdText !== this._lastCd) {
        this._lastCd = cdText;
        e.countdown.textContent = cdText;
        e.countdown.className = cls;
        if (cdText) {
          void e.countdown.offsetWidth;
          e.countdown.classList.add('pulse');
        }
      } else if (st.goFlash > 0) {
        e.countdown.style.opacity = String(clamp01(st.goFlash / 0.4));
      } else if (st.phase === 'racing' && e.countdown.classList.contains('go')) {
        e.countdown.textContent = '';
      }
    }

    // mode label
    const isRush = st.mode === 'rush';
    if (e.mode) e.mode.textContent = isRush ? 'HIGHWAY RUSH' : 'RIVAL RACE';
    if (e.time) e.time.textContent = st.timeLabel;

    // rank chip
    if (e.rankChip) e.rankChip.style.display = isRush ? 'none' : '';
    if (!isRush && this._lastRank !== st.rankLabel) {
      this._lastRank = st.rankLabel;
      if (e.rank) {
        e.rank.textContent = st.rankLabel;
        e.rank.dataset.rank = String(Math.min(3, st.rank));
        e.rank.classList.remove('bump');
        void e.rank.offsetWidth;
        e.rank.classList.add('bump');
      }
      if (e.rankTotal) e.rankTotal.textContent = `/${st.total || 6}`;
    }

    // progress bar
    if (e.progressWrap) e.progressWrap.style.display = isRush ? 'none' : '';
    if (e.rushWrap) e.rushWrap.style.display = isRush ? '' : 'none';
    if (!isRush) {
      const prog = clamp01(st.progress);
      if (e.progressFill) e.progressFill.style.width = `${(prog * 100).toFixed(2)}%`;
      if (e.progressMe) e.progressMe.style.left = `${(prog * 100).toFixed(2)}%`;
      if (e.dist) e.dist.textContent = st.remainingM >= 1000 ? `${(st.remainingM / 1000).toFixed(1)} KM` : `${Math.max(0, Math.round(st.remainingM / 10) * 10)} M`;
      if (e.distLabel) e.distLabel.textContent = 'TO FINISH';
      if (e.progressEnd) e.progressEnd.textContent = st.biomeName || '';
      // rival dots
      const rivals = st.rivals || [];
      for (let i = 0; i < this.progressDots.length; i++) {
        const d = this.progressDots[i];
        const r = rivals[i];
        if (!r) { d.style.display = 'none'; continue; }
        d.style.display = '';
        d.style.left = `${(clamp01(-r.z / (st.raceLength || 1)) * 100).toFixed(2)}%`;
        d.style.background = r.color;
        d.style.opacity = r.finished ? '0.45' : '1';
      }
    } else {
      if (e.rushKm) e.rushKm.textContent = `${st.distanceKm.toFixed(2)} KM`;
      if (e.rushCoins) e.rushCoins.textContent = `+${st.coinsLive}`;
    }

    // score
    if (e.scoreWrap) {
      if (e.scoreLabel) e.scoreLabel.textContent = isRush ? 'DRIFT SCORE' : 'STYLE SCORE';
      const s = st.score;
      if (s !== this._lastScore) {
        this._lastScore = s;
        e.score.textContent = s.toLocaleString('en-US');
      }
      const comboOn = st.chain > 40 && st.combo > 1.02;
      if (e.combo) {
        e.combo.textContent = `×${st.combo.toFixed(1)}`;
        e.combo.classList.toggle('show', comboOn);
      }
      if (e.best) e.best.textContent = st.bestDrift > 0 ? `BEST DRIFT ${st.bestDrift.toLocaleString('en-US')}` : '';
    }

    // speed / gear / rpm / boost
    const spd = Math.round(st.speedKmh);
    if (spd !== this._lastSpeed) {
      this._lastSpeed = spd;
      if (e.speed) e.speed.textContent = String(spd);
    }
    if (st.gearLabel !== this._lastGear) {
      this._lastGear = st.gearLabel;
      if (e.gear) e.gear.textContent = st.gearLabel;
    }
    const redline = st.redline || 7500;
    const rpmFrac = clamp01(st.rpm / redline);
    const rpmKey = Math.round(rpmFrac * 60);
    if (rpmKey !== this._lastRpm) {
      this._lastRpm = rpmKey;
      const lit = Math.round(rpmFrac * RPM_TICKS);
      for (let i = 0; i < this.rpmTicks.length; i++) {
        this.rpmTicks[i].classList.toggle('on', i < lit);
      }
      if (e.rpm) e.rpm.classList.toggle('redline', st.rpm > redline * 0.96);
    }
    const b = Math.round(st.boost * 20) / 20;
    if (b !== this._lastBoost) {
      this._lastBoost = b;
      if (e.boostFill) e.boostFill.style.width = `${(clamp01(b) * 100).toFixed(0)}%`;
      e.boostWrap?.classList.toggle('active', b > 0.05);
    }

    // drift widget
    const showDrift = st.isDrifting && st.speedKmh > 55;
    const driftVisible = showDrift || st.chain > 30;
    if (driftVisible !== this._driftShow) {
      this._driftShow = driftVisible;
      e.drift?.classList.toggle('show', driftVisible);
      e.vignetteDrift?.classList.toggle('show', driftVisible);
    }
    if (driftVisible) {
      if (e.driftDeg) e.driftDeg.textContent = `${Math.round(st.driftDeg)}°`;
      if (e.chain) e.chain.textContent = Math.round(st.chain).toLocaleString('en-US');
      if (e.driftCombo) e.driftCombo.textContent = `×${st.combo.toFixed(1)}`;
      if (e.driftBar) e.driftBar.style.width = `${(clamp01(st.driftDeg / 55) * 100).toFixed(0)}%`;
    }

    // steering wheel visual on touch
    if (e.steerWheel) {
      const ang = -st.steer * 130;
      e.steerWheel.style.transform = `rotate(${ang.toFixed(1)}deg)`;
    }
    e.driftBtn?.classList.toggle('active', !!showDrift);

    // floating rival nameplates
    this._updateRivalLabels(st);
  }

  _updateRivalLabels(st) {
    const cam = st.camera;
    const rivals = st.rivals || [];
    if (!cam) return;
    const w = window.innerWidth, h = window.innerHeight;
    for (let i = 0; i < this.rivalLabelPool.length; i++) {
      const el = this.rivalLabelPool[i];
      const r = rivals[i];
      if (!r) { el.style.display = 'none'; continue; }
      this._v.set(r.x, r.y, r.z);
      const dist = this._v.distanceTo(cam.position);
      this._v.project(cam);
      const behind = this._v.z > 1;
      const x = (this._v.x * 0.5 + 0.5) * w;
      const y = (-this._v.y * 0.5 + 0.5) * h;
      if (behind || this._v.x < -1.15 || this._v.x > 1.15 || this._v.y < -1.2 || this._v.y > 1.2 || dist > 260) {
        el.style.display = 'none';
        continue;
      }
      el.style.display = '';
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%) scale(${clamp(1.15 - dist / 300, 0.72, 1.05).toFixed(2)})`;
      el.style.opacity = String(clamp(1.25 - dist / 230, 0.25, 1));
      const dot = el.children[0], name = el.children[1], gap = el.children[2];
      if (dot.style.background !== r.color) dot.style.background = r.color;
      if (name.textContent !== r.name) name.textContent = r.name;
      const gapM = Math.round(r.dist);
      gap.textContent = r.ahead ? `${gapM} m ahead` : `${gapM} m behind`;
      gap.className = r.ahead ? 'ahead' : 'behind';
      el.classList.toggle('finished', !!r.finished);
    }
  }
}
