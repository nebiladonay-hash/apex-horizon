// APEX HORIZON — application shell: screens, setup, garage hosting, race lifecycle, results, settings

import { ApexRenderer } from './render/renderer.js';
import { Input } from './core/input.js';
import { audio } from './core/audio.js';
import { save } from './core/save.js';
import { Hud } from './game/hud.js';
import { Garage } from './game/garage.js';
import { Race } from './game/race.js';
import { VEHICLES, VEHICLE_ORDER } from './data/vehicles.js';
import { BIOMES, BIOME_ORDER, getBiome } from './data/biomes.js';
import { RIVALS } from './data/rivals.js';
import { APP, ECONOMY } from './data/strings.js';
import { fmt, fmtTime, ordinal, clamp } from './core/utils.js';

const $ = (id) => document.getElementById(id);
const show = (el) => el && el.classList.remove('hidden');
const hide = (el) => el && el.classList.add('hidden');
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

let renderer, input, hud, garage;
let race = null;
let state = 'boot';

const sel = { biome: 'sunset_overpass', mode: 'rival' };
let garageReturn = 'title';
let settingsReturn = 'title';
let lastTs = 0;
let resetArmed = 0;

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
function boot() {
  const canvas = $('gl');
  try {
    renderer = new ApexRenderer(canvas);
  } catch (err) {
    return showFatal(err, 'WebGL is required to run APEX HORIZON. Enable hardware acceleration or try Chrome.');
  }
  renderer.setQuality(save.data.settings.quality || 'auto');

  input = new Input();
  hud = new Hud({ input, audio });
  garage = new Garage({
    renderer, audio, input,
    onEvent: (type, payload) => {
      if (type === 'garageback') {
        audio.click();
        if (garageReturn === 'setup') {
          showSetup();
        } else {
          showTitle();
        }
      }
    }
  });
  garage.resize();

  window.addEventListener('resize', () => {
    garage?.resize();
    race?.resize();
  });
  window.addEventListener('orientationchange', () => setTimeout(() => { garage?.resize(); race?.resize(); }, 160));

  // global game-keys
  input.on('pause', () => { if (state === 'race') pauseRace(); });
  input.on('mute', () => toggleMute());
  input.on('confirm', () => {
    if (state === 'race' && race && race.mode === 'rush') race.finishRush();
  });
  window.addEventListener('keydown', (e) => {
    if (state === 'paused' && (e.code === 'Escape' || e.code === 'KeyP')) {
      e.preventDefault();
      resumeRace();
    } else if (state === 'paused' && e.code === 'KeyC') {
      input.emit('camera');
    }
  });

  // first gesture unlocks WebAudio
  const unlock = () => {
    audio.init();
    applyMute();
    if (['title', 'setup', 'garage'].includes(state)) audio.startMusic();
  };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });

  bindStaticUI();
  applyMute();
  renderer.setQuality(save.data.settings.quality || 'auto');

  // showroom backdrop + title
  garage.open(false);
  showTitle();

  const _swOff = ['localhost', '127.0.0.1'].includes(location.hostname) || location.hostname.endsWith('.androidplatform.net') || new URLSearchParams(location.search).has('nosw') || new URLSearchParams(location.search).has('debug');
  if (_swOff && navigator.serviceWorker) {
    navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
    if (window.caches) caches.keys().then((ks) => ks.forEach((k) => caches.delete(k))).catch(() => {});
  }
  if ('serviceWorker' in navigator && !_swOff) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
  lastTs = performance.now();
  requestAnimationFrame(loop);
}

function loop(ts) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, Math.max(0.0005, (ts - lastTs) / 1000 || 0.016));
  lastTs = ts;
  if (state === 'boot' || state === 'error') return;

  if (state === 'title' || state === 'setup' || state === 'garage') {
    garage.update(dt);
    return;
  }
  if (!race) return;
  if (state === 'paused') {
    race.render();
    return;
  }
  race.update(dt);
  race.render();
  if (state === 'race' && hud) hud.update(race.hudState);
}

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------
function refreshWallets() {
  const cash = fmt(save.data.cash);
  const coins = fmt(save.data.coins);
  for (const id of ['titleCash', 'setupCash']) {
    const el = $(id);
    if (el) el.textContent = cash;
  }
  for (const id of ['titleCoins', 'setupCoins']) {
    const el = $(id);
    if (el) el.textContent = coins;
  }
  const hc = $('hudCash');
  if (hc) hc.textContent = `$${cash}`;
  garage?.refresh?.();
}

function applyMute() {
  const sound = save.data.settings.sound !== false;
  audio.setMuted(!sound);
  document.body.classList.toggle('is-muted', !sound);
}

function toggleMute() {
  save.data.settings.sound = save.data.settings.sound === false;
  save.persist();
  applyMute();
  $('btnMuteHud')?.classList.toggle('off', save.data.settings.sound === false);
  if (['title', 'setup', 'garage'].includes(state) && save.data.settings.sound) audio.init();
}

function hideAllScreens() {
  hide($('titleScreen'));
  hide($('setupScreen'));
  hide($('garageScreen'));
  hide($('pauseScreen'));
  hide($('resultsScreen'));
  hide($('settingsModal'));
}

// ---------------------------------------------------------------------------
// Title
// ---------------------------------------------------------------------------
function showTitle() {
  state = 'title';
  hideAllScreens();
  show($('titleScreen'));
  garage.open(false);
  refreshWallets();
  renderTitleStats();
}

function renderTitleStats() {
  const el = $('titleStats');
  if (!el) return;
  const st = save.data.stats;
  const rows = [
    ['RACES', fmt(st.races || 0)],
    ['WINS', fmt(st.wins || 0)],
    ['BEST DRIFT', fmt(st.bestDrift || 0)],
    ['TOTAL KM', (st.totalKm || 0).toFixed(1)]
  ];
  el.innerHTML = rows.map(([k, v]) => `<div class="tstat"><span class="eyebrow">${k}</span><b>${v}</b></div>`).join('');
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------
function showSetup() {
  state = 'setup';
  hideAllScreens();
  show($('setupScreen'));
  garage.open(false);
  refreshWallets();
  renderSetup();
}

function renderSetup() {
  const list = $('biomeList');
  if (list) {
    list.innerHTML = BIOME_ORDER.map((id) => {
      const b = BIOMES[id];
      const best = save.data.best[id] || {};
      const grad = `linear-gradient(155deg, ${b.card[0]} 0%, ${b.card[1]} 58%, ${b.card[2]} 100%)`;
      const recs = [];
      if (best.time) recs.push(`BEST ${fmtTime(best.time)} · ${ordinal(best.rank)}`);
      if (best.rushBest) recs.push(`RUSH ${fmt(best.rushBest)}`);
      const recHtml = recs.length ? recs.map((r) => `<em>${r}</em>`).join('') : '<em class="none">NO RECORD</em>';
      return `<button class="biome-card${id === sel.biome ? ' selected' : ''}" data-biome="${id}" style="--bg:${grad};--accent:${b.card[2]}">
        <span class="biome-glow"></span>
        <span class="biome-top"><span class="biome-tag">${b.tag}</span><span class="biome-temp">${b.weather.toUpperCase()}</span></span>
        <span class="biome-name">${b.name}</span>
        <span class="biome-tags">${b.tags.map((t) => `<i>${t}</i>`).join('')}</span>
        <span class="biome-foot"><span>${(b.raceLengthM / 1000).toFixed(1)} KM</span><span class="biome-rec">${recHtml}</span></span>
        <span class="biome-pick">${id === sel.biome ? '✓ SELECTED' : 'SELECT'}</span>
      </button>`;
    }).join('');
  }

  const modes = $('modeList');
  if (modes) {
    modes.innerHTML = `
      <button class="mode-card${sel.mode === 'rival' ? ' selected' : ''}" data-mode="rival">
        <span class="mode-ico"><svg viewBox="0 0 24 24"><path d="M4 17l3-9h10l3 9M7 17v2M17 17v2M8 12h8"/><circle cx="8.5" cy="14.5" r="1"/><circle cx="15.5" cy="14.5" r="1"/></svg></span>
        <span class="mode-copy"><b>RIVAL RACE</b><small>6-car grid duel. Beat the pack to the finish line.</small></span>
        <span class="mode-check">${sel.mode === 'rival' ? '✓' : ''}</span>
      </button>
      <button class="mode-card${sel.mode === 'rush' ? ' selected' : ''}" data-mode="rush">
        <span class="mode-ico"><svg viewBox="0 0 24 24"><path d="M3 12h4l2-5 4 10 2-5h6"/><path d="M17 15l4-3-4-3"/></svg></span>
        <span class="mode-copy"><b>HIGHWAY RUSH</b><small>Endless traffic. Chain drifts &amp; near misses for score.</small></span>
        <span class="mode-check">${sel.mode === 'rush' ? '✓' : ''}</span>
      </button>`;
  }

  const vKey = save.data.vehicle;
  const v = VEHICLES[vKey] || VEHICLES.suyna;
  const cn = $('setupCarName');
  if (cn) cn.textContent = `${v.displayName} · ${v.classBadge}`;
  const cd = $('setupCarDesc');
  if (cd) cd.textContent = `${v.baseHp} HP · ${v.drivetrain} · ${v.description.split('·')[0].trim()}`;
  renderBrief();
  refreshWallets();
}

function renderBrief() {
  const el = $('setupBrief');
  if (!el) return;
  const b = getBiome(sel.biome);
  const rivalCount = sel.mode === 'rival' ? (b.rivalTraffic || 4) + 1 : 0;
  const chips = [
    `<i>${b.lanes} LANES</i>`,
    `<i>${(b.raceLengthM / 1000).toFixed(1)} KM</i>`,
    `<i>${b.night ? 'NIGHT' : 'DAY'}</i>`,
    `<i>${b.weather.toUpperCase()}</i>`,
    `<i>GRIP μ ${b.frictionMu.toFixed(2)}</i>`,
    sel.mode === 'rival' ? `<i>${rivalCount} CARS</i>` : `<i>ENDLESS</i>`
  ];
  el.innerHTML = `
    <div class="brief-head"><span class="eyebrow">${b.tag}</span><b>${b.name}</b></div>
    <p>${b.desc}</p>
    <div class="brief-chips">${chips.join('')}</div>
    <div class="brief-reward">
      ${sel.mode === 'rival'
        ? `<span><i class="w-ico">$</i> WIN ${fmt(ECONOMY.raceWinCash)}</span><span><i class="coin-ico"></i> ${ECONOMY.rushCoinsPerKm}${''} + BONUS COINS</span>`
        : `<span><i class="coin-ico"></i> ${ECONOMY.rushCoinsPerKm} COINS / KM</span><span><i class="w-ico">$</i> STYLE SCORE PAYOUT</span>`}
    </div>`;
}

function bindStaticUI() {
  $('btnPlay')?.addEventListener('click', () => {
    audio.init(); audio.click(); audio.startMusic();
    showSetup();
  });
  $('btnGarage')?.addEventListener('click', () => {
    audio.init(); audio.click(); audio.startMusic();
    openGarage('title');
  });
  $('btnSettings')?.addEventListener('click', () => {
    audio.init(); audio.click(); audio.startMusic();
    openSettings('title');
  });
  $('btnMuteTitle')?.addEventListener('click', () => { audio.init(); toggleMute(); audio.click(); });
  $('setupBack')?.addEventListener('click', () => { audio.click(); showTitle(); });
  $('setupToGarage')?.addEventListener('click', () => { audio.click(); openGarage('setup'); });
  $('btnStartRace')?.addEventListener('click', () => { audio.click(); startRace(); });

  $('biomeList')?.addEventListener('click', (e) => {
    const card = e.target.closest('.biome-card');
    if (!card || card.dataset.biome === sel.biome) return;
    sel.biome = card.dataset.biome;
    audio.tab();
    renderSetup();
  });
  $('modeList')?.addEventListener('click', (e) => {
    const card = e.target.closest('.mode-card');
    if (!card || card.dataset.mode === sel.mode) return;
    sel.mode = card.dataset.mode;
    audio.tab();
    renderSetup();
  });

  // garage-from-setup return path should go to setup
  $('garageScreen')?.addEventListener('click', () => {}, { capture: true });

  // pause buttons
  $('btnResume')?.addEventListener('click', () => { audio.click(); resumeRace(); });
  $('btnRestart')?.addEventListener('click', () => { audio.click(); restartRace(); });
  $('btnPauseCam')?.addEventListener('click', () => { audio.click(); input.emit('camera'); });
  $('btnQuit')?.addEventListener('click', () => { audio.click(); quitToMenu(); });
  $('btnEndRun')?.addEventListener('click', () => {
    audio.click();
    if (race && race.mode === 'rush') {
      hide($('pauseScreen'));
      race.finishRush();
    }
  });
  $('btnSettingsPause')?.addEventListener('click', () => { audio.click(); openSettings('pause'); });
}

// ---------------------------------------------------------------------------
// Garage hosting
// ---------------------------------------------------------------------------
function openGarage(ret) {
  garageReturn = ret || 'title';
  state = 'garage';
  hideAllScreens();
  garage.open(true);
  refreshWallets();
}

// ---------------------------------------------------------------------------
// Race lifecycle
// ---------------------------------------------------------------------------
async function startRace() {
  if (state === 'loading' || state === 'race') return;
  const prevState = state;
  state = 'loading';
  hideAllScreens();
  garage.close();
  audio.init();

  const load = $('loadingScreen');
  const bar = $('loadingBar');
  const txt = $('loadingText');
  const sub = $('loadingSub');
  const pct = $('loadingPct');
  const setLoad = (p, t, s) => {
    if (bar) bar.style.width = `${p}%`;
    if (txt) txt.textContent = t;
    if (sub) sub.textContent = s;
    if (pct) pct.textContent = `${Math.round(p)}%`;
  };
  show(load);
  setLoad(10, 'PREPARING GRID', 'CALIBRATING TYRES');
  await nextFrame();
  await delay(90);
  setLoad(34, 'BUILDING HIGHWAY', 'SKYLINE · TRAFFIC · LIGHTING');
  await nextFrame();
  await delay(110);
  setLoad(58, 'GRIDDING RIVALS', 'SPOOLING TURBO');
  await nextFrame();

  const vehicleKey = save.data.vehicle;
  const vehicle = VEHICLES[vehicleKey] || VEHICLES.suyna;
  const equipped = { ...save.equippedFor(vehicleKey) };
  let r = null;
  try {
    r = new Race({
      renderer, input, audio,
      biomeId: sel.biome,
      vehicle, equipped,
      mode: sel.mode,
      quality: save.data.settings.quality || 'auto',
      onEvent: (type, payload) => handleRaceEvent(r, type, payload)
    });
    r.resize();
  } catch (err) {
    console.error('[APEX] race init failed', err);
    hide(load);
    state = prevState || 'title';
    if (state === 'setup') showSetup(); else showTitle();
    failToast(err);
    return;
  }
  race = r;
  setLoad(100, 'LIGHTS OUT', 'HOLD THROTTLE TO REV');
  await delay(260);
  hide(load);
  state = 'race';
  hud.show();
  hud.setCamIcon(save.data.settings.camera === 'cockpit' ? 'cockpit' : 'chase');
  hud.update(race.hudState);
  applyMute();
}

function handleRaceEvent(r, type, payload) {
  if (r !== race) return;
  if (type === 'finish') {
    state = 'results';
    audio.stopEngine();
    hud.hide();
    hide($('pauseScreen'));
    showResults(payload);
  }
}

function pauseRace() {
  if (state !== 'race' || !race) return;
  state = 'paused';
  race.setPaused(true);
  audio.updateEngine({ rpm: 900, throttle: 0, speedKmh: 0, boost: 0, skidRear: 0, skidFront: 0, drifting: false, active: false });
  const isRush = race.mode === 'rush';
  $('btnEndRun')?.classList.toggle('hidden', !isRush);
  const ps = $('pauseStats');
  if (ps) {
    const h = race.hudState;
    ps.innerHTML = `
      <div class="pstat"><span class="eyebrow">${isRush ? 'HIGHWAY RUSH' : 'RIVAL RACE'}</span><b>${h.biomeName}</b></div>
      <div class="pstat"><span class="eyebrow">${isRush ? 'DISTANCE' : 'POSITION'}</span><b>${isRush ? `${h.distanceKm.toFixed(2)} KM` : `${h.rankLabel} <i>/ ${h.total}</i>`}</b></div>
      <div class="pstat"><span class="eyebrow">${isRush ? 'DRIFT SCORE' : 'STYLE SCORE'}</span><b>${fmt(h.score)}</b></div>
      <div class="pstat"><span class="eyebrow">TIME</span><b>${h.timeLabel}</b></div>`;
  }
  show($('pauseScreen'));
}

function resumeRace() {
  if (state !== 'paused' || !race) return;
  state = 'race';
  hide($('pauseScreen'));
  hide($('settingsModal'));
  race.setPaused(false);
  audio.init();
}

function restartRace() {
  if (!race) return;
  hide($('pauseScreen'));
  disposeRace();
  startRace();
}

function quitToMenu() {
  disposeRace();
  hide($('pauseScreen'));
  hide($('resultsScreen'));
  showTitle();
  audio.init();
  audio.startMusic();
}

function disposeRace() {
  if (race) {
    try { race.dispose(); } catch (err) { console.warn(err); }
    race = null;
  }
  input?.setEnabled(false);
  hud?.hide();
  audio.stopEngine();
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------
function showResults(result) {
  const card = $('resultsCard');
  if (!card) return;
  const biome = getBiome(result.biomeId);
  const isRush = result.mode === 'rush';
  const best = save.data.best[result.biomeId] || {};
  const cash = fmt(save.data.cash);
  const coins = fmt(save.data.coins);
  let html = '';

  if (!isRush) {
    const win = result.win;
    const title = win ? 'VICTORY' : result.rank <= 3 ? 'PODIUM FINISH' : 'RACE COMPLETE';
    const rows = result.board.map((row, i) => {
      const gap = i === 0 ? row.time : row.time - result.board[0].time;
      return `<div class="board-row${row.isPlayer ? ' me' : ''}">
        <span class="board-pos">${i + 1}</span>
        <span class="board-dot" style="background:${row.color}"></span>
        <span class="board-name">${row.name}${row.isPlayer ? ' <i>YOU</i>' : ''}</span>
        <span class="board-time">${fmtTime(row.time)}</span>
        <span class="board-gap">${i === 0 ? '—' : `+${gap.toFixed(2)}`}</span>
      </div>`;
    }).join('');
    html = `
      <div class="res-head">
        <div class="res-head-copy">
          <span class="eyebrow">RIVAL RACE · ${biome.name.toUpperCase()}</span>
          <h2 class="${win ? 'win' : result.rank <= 3 ? 'podium' : ''}">${title}</h2>
          <div class="res-sub">${result.vehicleName} · ${fmtTime(result.time)} · ${result.nearMisses} NEAR MISSES</div>
        </div>
        <div class="res-rank"><span class="res-rank-num">${ordinal(result.rank)}</span><small>OF ${result.totalRacers}</small></div>
      </div>
      <div class="res-body">
        <div class="res-board">${rows}</div>
        <div class="res-side">
          ${best.newRecord ? '<div class="record-flag">★ NEW TRACK RECORD</div>' : ''}
          <div class="reward-list">
            <div><span>Prize money</span><b>+$${fmt(result.cash)}</b></div>
            <div><span>Style bonus · ${fmt(result.score)} pts</span><b>+$${fmt(result.styleCash)}</b></div>
            <div><span>Coins awarded</span><b class="gold">+${fmt(result.coins)}</b></div>
            <div><span>Best drift chain</span><b>${fmt(result.bestDrift)}</b></div>
          </div>
          <div class="res-wallet"><span>BALANCE</span><b>$${cash}</b><b class="gold"><i class="coin-ico"></i>${coins}</b></div>
        </div>
      </div>
      <div class="res-actions">
        <button id="btnResAgain" class="cta cta-primary"><span>RACE AGAIN</span></button>
        <button id="btnResSetup" class="cta cta-ghost"><span>CHANGE EVENT</span></button>
        <button id="btnResGarage" class="cta cta-ghost"><span>GARAGE</span></button>
        <button id="btnResHome" class="cta cta-ghost"><span>HOME</span></button>
      </div>`;
  } else {
    html = `
      <div class="res-head">
        <div class="res-head-copy">
          <span class="eyebrow">HIGHWAY RUSH · ${biome.name.toUpperCase()}</span>
          <h2 class="win">RUN COMPLETE</h2>
          <div class="res-sub">${result.vehicleName} · ${result.distanceKm.toFixed(2)} KM · ${fmtTime(result.time)}</div>
        </div>
        <div class="res-rank"><span class="res-rank-num score">${fmt(result.score)}</span><small>DRIFT SCORE</small></div>
      </div>
      <div class="res-body">
        <div class="res-board rush-board">
          <div class="board-row"><span class="board-name">Distance covered</span><span class="board-time">${result.distanceKm.toFixed(2)} km</span></div>
          <div class="board-row"><span class="board-name">Best drift chain</span><span class="board-time">${fmt(result.bestDrift)}</span></div>
          <div class="board-row"><span class="board-name">Near misses</span><span class="board-time">${result.nearMisses}</span></div>
          <div class="board-row"><span class="board-name">Rush record · ${biome.name}</span><span class="board-time">${fmt(best.rushBest || result.score)}</span></div>
        </div>
        <div class="res-side">
          <div class="reward-list">
            <div><span>Style payout · ${fmt(result.score)} pts</span><b>+$${fmt(result.cash)}</b></div>
            <div><span>Coins · ${result.distanceKm.toFixed(2)} km + chain bonus</span><b class="gold">+${fmt(result.coins)}</b></div>
          </div>
          <div class="res-wallet"><span>BALANCE</span><b>$${cash}</b><b class="gold"><i class="coin-ico"></i>${coins}</b></div>
        </div>
      </div>
      <div class="res-actions">
        <button id="btnResAgain" class="cta cta-primary"><span>RUN AGAIN</span></button>
        <button id="btnResSetup" class="cta cta-ghost"><span>CHANGE EVENT</span></button>
        <button id="btnResGarage" class="cta cta-ghost"><span>GARAGE</span></button>
        <button id="btnResHome" class="cta cta-ghost"><span>HOME</span></button>
      </div>`;
  }
  card.innerHTML = html;
  hideAllScreens();
  show($('resultsScreen'));
  refreshWallets();

  $('btnResAgain')?.addEventListener('click', () => { audio.click(); disposeRace(); startRace(); });
  $('btnResSetup')?.addEventListener('click', () => {
    audio.click();
    sel.biome = result.biomeId;
    sel.mode = result.mode;
    disposeRace();
    showSetup();
  });
  $('btnResGarage')?.addEventListener('click', () => {
    audio.click();
    disposeRace();
    openGarage('setup');
    sel.biome = result.biomeId;
    sel.mode = result.mode;
    garageReturn = 'setup';
  });
  $('btnResHome')?.addEventListener('click', () => { audio.click(); quitToMenu(); });
}

// ---------------------------------------------------------------------------
// Settings modal
// ---------------------------------------------------------------------------
function seg(key, options, current) {
  return options.map(([val, label]) => `<button class="seg-btn${val === current ? ' on' : ''}" data-key="${key}" data-val="${val}">${label}</button>`).join('');
}

function openSettings(from) {
  settingsReturn = from || 'title';
  const st = save.data.settings;
  const modal = $('settingsModal');
  if (!modal) return;
  modal.innerHTML = `
    <div class="modal-card settings-card">
      <header class="modal-head">
        <div><span class="eyebrow">APEX HORIZON</span><h3>SETTINGS</h3></div>
        <button class="icon-btn" id="btnCloseSettings" aria-label="Close">
          <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </header>
      <div class="set-list">
        <div class="set-row">
          <div class="set-copy"><b>SOUND</b><small>Engine, effects &amp; synthwave radio</small></div>
          <div class="seg" data-key="sound">${seg('sound', [['on', 'ON'], ['off', 'OFF']], st.sound !== false ? 'on' : 'off')}</div>
        </div>
        <div class="set-row">
          <div class="set-copy"><b>GRAPHICS</b><small>Resolution scale &amp; post-processing</small></div>
          <div class="seg" data-key="quality">${seg('quality', [['auto', 'AUTO'], ['low', 'LOW'], ['medium', 'MED'], ['high', 'HIGH']], st.quality || 'auto')}</div>
        </div>
        <div class="set-row">
          <div class="set-copy"><b>START CAMERA</b><small>View used when a race begins · C swaps mid-race</small></div>
          <div class="seg" data-key="camera">${seg('camera', [['chase', 'CHASE'], ['cockpit', 'COCKPIT']], st.camera || 'chase')}</div>
        </div>
        <div class="set-row danger-row">
          <div class="set-copy"><b>RESET PROGRESS</b><small>Restores wallet, owned parts, records &amp; settings</small></div>
          <button id="btnResetSave" class="mini-btn danger">RESET SAVE</button>
        </div>
      </div>
      <footer class="modal-foot">APEX HORIZON v${APP.version} · 100% OFFLINE · ${APP.tagline}</footer>
    </div>`;
  show(modal);
  resetArmed = 0;

  modal.querySelector('#btnCloseSettings')?.addEventListener('click', () => {
    audio.click();
    hide(modal);
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) { hide(modal); audio.click(); }
  });
  modal.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.key;
      const val = btn.dataset.val;
      audio.init();
      audio.tab();
      if (key === 'sound') {
        save.data.settings.sound = val === 'on';
        save.persist();
        applyMute();
      } else if (key === 'quality') {
        save.data.settings.quality = val;
        save.persist();
        renderer.setQuality(val);
      } else if (key === 'camera') {
        save.data.settings.camera = val;
        save.persist();
      }
      btn.parentElement.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b === btn));
      applyMute();
    });
  });
  modal.querySelector('#btnResetSave')?.addEventListener('click', (e) => {
    const btn = e.currentTarget;
    const now = performance.now();
    if (now - resetArmed > 2800) {
      resetArmed = now;
      btn.textContent = 'TAP AGAIN TO CONFIRM';
      btn.classList.add('armed');
      resetArmed = now;
      audio.deny();
      return;
    }
    // confirmed
    save.reset();
    renderer.setQuality(save.data.settings.quality || 'auto');
    applyMute();
    btn.textContent = 'SAVE RESET ✓';
    btn.classList.remove('armed');
    audio.buy();
    refreshWallets();
    renderTitleStats();
    renderSetup();
    sel.biome = 'sunset_overpass';
    sel.mode = 'rival';
    setTimeout(() => hide(modal), 650);
  });
}

// ---------------------------------------------------------------------------
// Error surfaces
// ---------------------------------------------------------------------------
function failToast(err) {
  const msg = String((err && err.message) || err || 'Unknown error');
  let el = document.querySelector('.toast-error');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast-error';
    document.body.appendChild(el);
  }
  el.textContent = `Race failed to start: ${msg}`;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 3800);
}

function showFatal(err, hint) {
  state = 'error';
  const el = $('fatalError');
  if (!el) return;
  el.innerHTML = `<div class="fatal-card"><h2>APEX HORIZON couldn't start</h2><p>${hint || String((err && err.message) || err)}</p><code>${String((err && err.stack) || err || '').slice(0, 600)}</code><button class="cta cta-primary" onclick="location.reload()"><span>RELOAD</span></button></div>`;
  el.classList.remove('hidden');
  console.error('[APEX] fatal', err);
}

// ---------------------------------------------------------------------------
// dev diagnostics (?debug=1) — remove before release
{
  const P = new URLSearchParams(location.search);
  if (P.has('glbg')) $('gl').style.background = '#803030';
  const mirrorMode = P.get('mirror');
  const showDbg = P.has('debug');
  if (showDbg || mirrorMode) {
    let mirrorCv = null, mirrorCtx = null;
    if (mirrorMode) {
      mirrorCv = document.createElement('canvas');
      const full = mirrorMode === 'full';
      mirrorCv.width = full ? Math.max(2, Math.round(innerWidth * 2)) : 480;
      mirrorCv.height = full ? Math.max(2, Math.round(innerHeight * 2)) : 320;
      mirrorCv.style.cssText = full
        ? 'position:fixed;inset:0;width:100%;height:100%;z-index:1;pointer-events:none;background:#000'
        : 'position:fixed;right:4px;top:4px;width:240px;height:160px;z-index:9998;border:1px solid #3f6;background:#000;pointer-events:none';
      const host = full ? document.body : document.body;
      host.insertBefore(mirrorCv, full ? document.body.firstChild : null);
      mirrorCtx = mirrorCv.getContext('2d');
    }
    let dbg = null; const lines = [];
    if (showDbg) {
      dbg = document.createElement('pre');
      dbg.style.cssText = 'position:fixed;left:4px;bottom:4px;z-index:9999;max-width:96vw;max-height:60vh;overflow:auto;margin:0;padding:6px 8px;background:rgba(0,0,0,.8);color:#7CFC9A;font:10px/1.3 monospace;border-radius:6px;pointer-events:none;white-space:pre-wrap';
      document.body.appendChild(dbg);
    }
    const push = (t) => { if (!dbg) return; lines.push(t); while (lines.length > 12) lines.shift(); dbg.textContent = lines.join('\n'); };
    const origErr = console.error.bind(console);
    console.error = (...a) => { push('ERR ' + a.map(String).join(' ').slice(0, 300)); origErr(...a); };
    window.addEventListener('error', (e) => push('ERR ' + (e.message || '') + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno));
    window.addEventListener('unhandledrejection', (e) => push('REJ ' + String(e.reason).slice(0, 300)));
    setInterval(() => {
      try {
        if (!renderer) return;
        if (state === 'title' || state === 'setup' || state === 'garage') {
          if (garage) renderer.render(garage.scene, garage.camera, { exposure: 1.06, bloomStrength: 0.52, bloomThreshold: 0.82, bloomRadius: 0.7, speedBlur: 0, vignette: 0.34, time: garage.time, delta: 0.016 });
        } else if (race) {
          if (state === 'race' && !race.paused) race.update(0.0001);
          race.render();
        }
        if (mirrorCtx) mirrorCtx.drawImage(renderer.renderer.domElement, 0, 0, mirrorCv.width, mirrorCv.height);
        const info = renderer.renderer.info.render;
        push(`b10 state=${state} calls=${info.calls} tris=${info.triangles} race=${race ? race.phase : '-'} dpr=${renderer.dprScale} sw=${navigator.serviceWorker && navigator.serviceWorker.controller ? 'ctl' : 'free'} pres=${renderer.renderer.getContextAttributes().preserveDrawingBuffer}`);
      } catch (err) { push('diag ' + err.message); }
    }, showDbg ? 800 : 220);

    // dev-only auto start for mechanic testing: ?race=<biomeId>&mode=rush&drive=1&clean=1
    const devBiome = P.get('race');
    if (devBiome) {
      sel.biome = devBiome;
      if (P.get('mode')) sel.mode = P.get('mode');
      const drive = P.has('drive');
      const clean = P.has('clean');
      setTimeout(() => {
        if (state !== 'title') return;
        startRace().then(() => {
          if (clean && race) {
            race.traffic._spawnTrafficAt = () => {};
            for (const e of race.traffic.entities) {
              if (!e.isRival) { e.active = false; e.wrap.visible = false; }
            }
          }
          if (!drive) return;
          setInterval(() => {
            if (!race || state !== 'race' || !race.physics) return;
            const k = input.keys;
            k.add('KeyW');
            const tx = race.world.laneX(race.playerLane);
            const diff = tx - race.physics.x;
            if (diff > 1.25) k.add('KeyD'); else k.delete('KeyD');
            if (diff < -1.25) k.add('KeyA'); else k.delete('KeyA');
            if (race.mode === 'rush' && race.raceTime > 26) race.finishRush();
          }, 50);
        });
      }, 700);
    }
  }
}

boot();

window.addEventListener('error', (e) => {
  if (state === 'boot') showFatal(e.error || e.message, 'A startup error occurred.');
});

// expose for debugging in devtools
window.__APEX__ = {
  get state() { return state; },
  get race() { return race; },
  get save() { return save; },
  get renderer() { return renderer; },
  get garage() { return garage; }
};
