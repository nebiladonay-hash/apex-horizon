// APEX HORIZON — garage / customs: 3D turntable showroom + part catalog UI (slots × brands)

import * as THREE from 'three';
import { materials as mats, makeEnvMap } from '../render/materials.js';
import { createStudioEnvCanvas, garageFloorTexture } from '../render/textures.js';
import { PlanarReflection, makeReflectiveMaterial, bindReflection } from '../render/reflections.js';
import { csmUniforms } from '../render/csm.js';
import { buildHeroCar } from '../vehicles/carModel.js';
import { VEHICLES, VEHICLE_ORDER } from '../data/vehicles.js';
import { SLOTS, SLOT_ORDER, BRANDS, BRAND_ORDER, PARTS, brandById, computeStats } from '../data/parts.js';
import { save } from '../core/save.js';
import { makeCanvas, clamp, lerp, fmt } from '../core/utils.js';

const ICONS = {
  front_body: '<svg viewBox="0 0 48 28"><path d="M6 19c2-6 8-9 18-9s16 3 18 9l-1 4H7z"/><path d="M13 17h9M26 17h9"/></svg>',
  rear_body: '<svg viewBox="0 0 48 28"><path d="M9 20h30l4 4h-8v-5M5 17h14"/><path d="M5 17v7M19 17v7"/></svg>',
  side_body: '<svg viewBox="0 0 48 28"><path d="M4 16h40v5H4z"/><path d="M10 21v4M38 21v4M12 12h24"/></svg>',
  lights: '<svg viewBox="0 0 48 28"><path d="M8 14c5-5 12-7 18-5 5 2 7 6 5 10-2 4-9 4-15 2-5-2-8-4-8-7z"/><circle cx="24" cy="15" r="3.5"/></svg>',
  hood: '<svg viewBox="0 0 48 28"><path d="M8 22c6-10 26-10 32 0"/><path d="M16 16l-3 4M21 13l-3 6M27 12l-3 7M33 14l-3 5"/></svg>',
  splitter: '<svg viewBox="0 0 48 28"><path d="M4 20h40l-3 5H8z"/><path d="M14 20v-6M34 20v-6"/></svg>'
};

const SLOT_DESC = {
  front_body: 'Front bumper, grille & aero lip',
  rear_body: 'Wing, diffuser & exhaust',
  side_body: 'Fender flares & side skirts',
  lights: 'Head & tail light signature',
  hood: 'Vented bonnet & scoop',
  splitter: 'Front splitter & canards'
};

function partDesc(slot, brand, part) {
  const s = part.style || {};
  let spec = '';
  if (slot === 'front_body') spec = `${s.vents || 0} vents · ${s.fangs ? 'fang ducts' : 'smooth intake'} · ${mm(s.width)} wide · ${matName(s.material)}`;
  else if (slot === 'rear_body') spec = `${s.wing} wing ${mm(s.height)} · ${s.exhaust}× ${s.exhaustShape} pipes · diffuser ${Math.round((s.diffuser || 0) * 100)}% · ${matName(s.material)}`;
  else if (slot === 'side_body') spec = `${mm(s.flare)} flare · ${mm(s.skirt)} skirt · ${s.vents ? 'vents' : 'clean'} · ${s.fins ? 'fins' : 'no fins'} · ${matName(s.material)}`;
  else if (slot === 'lights') spec = `${s.head} head · ${s.tail} tail · ${Math.round((s.intensity || 1) * 100)}% output · tint ${String(s.tint || '#fff').toUpperCase()}`;
  else if (slot === 'hood') spec = `${s.vents || 0} vents · ${s.scoop} scoop · ${s.louvers ? 'louvers' : 'smooth'} · ${matName(s.material)}`;
  else if (slot === 'splitter') spec = `${mm(s.length)} lip · ${s.canards || 0} canards · ${s.rods ? 'support rods' : 'no rods'} · ${matName(s.material)}`;
  return `${brand.short} ${slot.replace('_', ' ')} for the ${'APEX'} platform — ${spec}.`;
}
const mm = (v) => `${Math.round((v || 0) * 1000)}mm`;
const matName = (m) => ({ paint: 'body paint', carbon: 'carbon fibre', carbon_gold: 'gold carbon', gloss_black: 'gloss black', accent: 'accent trim', gold: 'gold' }[m] || 'composite');

export class Garage {
  constructor({ renderer, audio, input, onEvent }) {
    this.renderer = renderer;
    this.raw = renderer.renderer;
    this.audio = audio;
    this.input = input;
    this.onEvent = onEvent || (() => {});
    this.screen = document.getElementById('garageScreen');
    this.active = false;
    this.uiOpen = false;
    this.showcaseMode = false;

    this.vehicleKey = save.data.vehicle;
    this.vehicle = VEHICLES[this.vehicleKey] || VEHICLES.suyna;
    this.equipped = save.equippedFor(this.vehicleKey);
    this.selectedSlot = 'front_body';
    this.selectedBrand = {};
    for (const slot of SLOT_ORDER) this.selectedBrand[slot] = this.equipped[slot] || 'katanaku';
    this.previewSlot = null;
    this.statsAnim = 0;

    this.turnAngle = 0.6;
    this.turnVel = 0;
    this.dragging = false;
    this.dragX = 0;
    this.time = 0;
    this.noticeTimer = null;

    this._buildScene();
    this._buildUI();
    this._bindCanvasDrag();
    this._spawnCar();
    this._renderUI();
  }

  // ------------------------------------------------------------------ 3D
  _buildScene() {
    const scene = new THREE.Scene();
    this.scene = scene;
    scene.background = new THREE.Color('#0a0908');
    this.envRT = makeEnvMap(this.raw, createStudioEnvCanvas());
    scene.environment = this.envRT.texture;

    this.camera = new THREE.PerspectiveCamera(30, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 90);
    this.camera.position.set(0.25, 1.5, 7.6);
    this.camera.lookAt(0, 0.66, 0);

    // warm radial backdrop glow
    const { canvas, ctx } = makeCanvas(512, 512);
    const g = ctx.createRadialGradient(256, 300, 20, 256, 300, 340);
    g.addColorStop(0, 'rgba(255,156,62,0.55)');
    g.addColorStop(0.35, 'rgba(190,90,30,0.22)');
    g.addColorStop(0.7, 'rgba(60,30,12,0.08)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    this.glowTex = new THREE.CanvasTexture(canvas);
    this.glowTex.colorSpace = THREE.SRGBColorSpace;
    this.glowMat = new THREE.MeshBasicMaterial({ map: this.glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(26, 22), this.glowMat);
    glow.position.set(0, 2.6, -9);
    scene.add(glow);

    // studio wall panels (dark vertical slats)
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x141210, roughness: 0.82, metalness: 0.1 });
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(60, 22), wallMat);
    wall.position.set(0, 5, -12);
    scene.add(wall);
    this.wallMat = wallMat;

    // light bar strips on the wall
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xffb84a, fog: false });
    for (let i = -2; i <= 2; i++) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 5.2), stripMat);
      strip.position.set(i * 3.4, 2.9, -11.9);
      strip.material.opacity = 0.85;
      scene.add(strip);
    }
    const topStrip = new THREE.Mesh(new THREE.PlaneGeometry(22, 0.07), stripMat);
    topStrip.position.set(0, 5.6, -11.9);
    scene.add(topStrip);

    // floor
    const floorTex = garageFloorTexture();
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(9, 9);
    this.floorMat = new THREE.MeshStandardMaterial({ map: floorTex, color: 0x6b6762, roughness: 0.42, metalness: 0.42, envMapIntensity: 0.75 });
    makeReflectiveMaterial(this.floorMat, { strength: 0.62, tint: [1.05, 0.98, 0.9] });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(70, 70), this.floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);
    this.reflection = new PlanarReflection(this.raw, { y: 0.002, scale: 0.5 });
    this.floor = floor;

    // stage (turn table + car)
    this.stage = new THREE.Group();
    scene.add(this.stage);
    const platMat = new THREE.MeshStandardMaterial({ color: 0x111216, roughness: 0.32, metalness: 0.85, envMapIntensity: 0.9 });
    const plat = new THREE.Mesh(new THREE.CylinderGeometry(3.25, 3.3, 0.09, 72), platMat);
    plat.position.y = 0.045;
    plat.receiveShadow = true;
    this.stage.add(plat);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffb020, fog: false });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.22, 0.018, 8, 96), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.095;
    this.stage.add(ring);
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.008, 6, 80), ringMat);
    ring2.rotation.x = Math.PI / 2;
    ring2.position.y = 0.096;
    ring2.material = new THREE.MeshBasicMaterial({ color: 0x5a3d14, fog: false });
    this.stage.add(ring2);
    this.ringMat = ringMat;
    this.stageMats = [platMat, ringMat, ring2.material];

    // lights
    this.hemi = new THREE.HemisphereLight(0xfff0dc, 0x14110e, 0.55);
    scene.add(this.hemi);
    this.key = new THREE.DirectionalLight(0xfff1dd, 2.5);
    this.key.position.set(5.5, 8.5, 6.5);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.camera.left = -6.5;
    this.key.shadow.camera.right = 6.5;
    this.key.shadow.camera.top = 6.5;
    this.key.shadow.camera.bottom = -6.5;
    this.key.shadow.camera.near = 1;
    this.key.shadow.camera.far = 26;
    this.key.shadow.bias = -0.0006;
    this.key.shadow.normalBias = 0.02;
    scene.add(this.key);
    scene.add(this.key.target);
    this.key.target.position.set(0, 0.5, 0);

    this.rim = new THREE.SpotLight(0xffb44a, 110, 30, 0.6, 0.65, 1.4);
    this.rim.position.set(-6, 4.4, -4.5);
    this.rim.target.position.set(0, 0.6, 0);
    scene.add(this.rim);
    scene.add(this.rim.target);

    this.fill = new THREE.DirectionalLight(0x8fb9ff, 0.9);
    this.fill.position.set(6.5, 3.2, 3.5);
    scene.add(this.fill);

    this.under = new THREE.PointLight(0xff7a1a, 4.5, 7, 2);
    this.under.position.set(0, 0.25, 0);
    scene.add(this.under);

    this.car = null;
  }

  _spawnCar() {
    if (this.car) {
      this.stage.remove(this.car.group);
      this.car.dispose?.();
    }
    this.car = buildHeroCar(this.vehicle, this.equipped, mats);
    this.car.group.position.y = 0.09;
    this.car.group.traverse((o) => {
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; }
    });
    this.car.setNight(false);
    this.stage.add(this.car.group);
    this.previewSlot = null;
  }

  _bindCanvasDrag() {
    const cv = this.renderer.canvas;
    cv.addEventListener('pointerdown', (e) => {
      if (!this.uiOpen) return;
      if (e.target.closest && e.target.closest('.garage-ui')) return;
      this.dragging = true;
      this.dragX = e.clientX;
      this.turnVel = 0;
      this.audio?.init?.();
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.dragX;
      this.dragX = e.clientX;
      this.turnAngle += dx * 0.0095;
      this.turnVel = dx * 0.28;
    });
    const up = () => { this.dragging = false; };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  // ------------------------------------------------------------------ UI
  _buildUI() {
    const s = this.screen;
    if (!s) return;
    s.innerHTML = `
      <div class="garage-ui">
        <header class="garage-top">
          <div class="garage-top-left">
            <button id="garageBack" class="icon-btn" aria-label="Back">
              <svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>
            </button>
            <div class="garage-title"><span class="eyebrow">CUSTOMS</span><h2>GARAGE</h2></div>
          </div>
          <div class="garage-top-right">
            <div class="vehicle-switch" id="vehicleSwitch"></div>
            <div class="wallet">
              <div class="wallet-pill cash"><span class="w-ico">$</span><span id="garageCash">0</span></div>
              <div class="wallet-pill coins"><i class="coin-ico"></i><span id="garageCoins">0</span></div>
            </div>
          </div>
        </header>

        <div class="garage-left">
          <div class="g-carinfo">
            <div class="g-badges"><span class="badge class" id="gClass">C40</span><span class="badge rank" id="gRank">R44</span><span class="badge bonus" id="gBonus">+40</span></div>
            <h3 id="gVehName">Suyna</h3>
            <p id="gVehDesc"></p>
          </div>
          <div class="g-stats" id="gStats"></div>
        </div>

        <aside class="garage-right">
          <div class="g-panel">
            <div class="g-panel-head">
              <div>
                <span class="eyebrow" id="gSlotLabel">FRONT BODY</span>
                <h4 id="gBrandName">KATANAKU</h4>
              </div>
              <span class="rarity-pill" id="gRarity">STREET</span>
            </div>
            <p class="g-part-desc" id="gPartDesc"></p>
            <div class="g-deltas" id="gDeltas"></div>
            <button id="gAction" class="cta g-action">EQUIPPED</button>
          </div>
          <div class="g-brand-strip" id="gBrands"></div>
          <div class="g-slot-rail" id="gSlots"></div>
        </aside>

        <div class="garage-notice" id="gNotice"></div>
        <div class="garage-hint">DRAG TO ROTATE</div>
      </div>
    `;
    const $ = (id) => s.querySelector('#' + id);
    this.el = {
      back: $('garageBack'), vehicleSwitch: $('vehicleSwitch'), cash: $('garageCash'), coins: $('garageCoins'),
      cls: $('gClass'), rank: $('gRank'), bonus: $('gBonus'), name: $('gVehName'), desc: $('gVehDesc'),
      stats: $('gStats'), slotLabel: $('gSlotLabel'), brandName: $('gBrandName'), rarity: $('gRarity'),
      partDesc: $('gPartDesc'), deltas: $('gDeltas'), action: $('gAction'),
      brands: $('gBrands'), slots: $('gSlots'), notice: $('gNotice')
    };

    this.el.back.addEventListener('click', () => { this.audio?.click?.(); this.onEvent('garageback'); });

    this.el.vehicleSwitch.addEventListener('click', (e) => {
      const chip = e.target.closest('.v-chip');
      if (!chip || !chip.dataset.key || chip.dataset.key === this.vehicleKey) return;
      this.audio?.tab?.();
      this.switchVehicle(chip.dataset.key);
    });

    this.el.slots.addEventListener('click', (e) => {
      const card = e.target.closest('.slot-card');
      if (!card || card.dataset.slot === this.selectedSlot) return;
      this.audio?.tab?.();
      this.selectSlot(card.dataset.slot);
    });

    this.el.brands.addEventListener('click', (e) => {
      const card = e.target.closest('.brand-card');
      if (!card) return;
      if (card.dataset.brand === this.selectedBrand[this.selectedSlot]) return;
      this.audio?.tab?.();
      this.selectedBrand[this.selectedSlot] = card.dataset.brand;
      this._preview();
      this._renderUI();
    });

    this.el.action.addEventListener('click', () => this._actionClick());
  }

  _renderUI() {
    const e = this.el;
    if (!e) return;
    const v = this.vehicle;
    const key = this.vehicleKey;
    const slot = this.selectedSlot;
    const brandId = this.selectedBrand[slot];
    const brand = brandById(brandId);
    const part = PARTS[slot][brandId];
    const slotInfo = SLOTS.find((s) => s.id === slot);

    // vehicle chips
    e.vehicleSwitch.innerHTML = VEHICLE_ORDER.map((k) => {
      const vv = VEHICLES[k];
      return `<button class="v-chip${k === key ? ' active' : ''}" data-key="${k}">
        <span class="v-chip-name">${vv.displayName}</span>
        <span class="v-chip-tag">${vv.classBadge} · ${vv.drivetrain}</span>
      </button>`;
    }).join('');

    // wallet
    e.cash.textContent = fmt(save.data.cash);
    e.coins.textContent = fmt(save.data.coins);

    // car info
    e.cls.textContent = v.classBadge;
    e.rank.textContent = v.rankBadge;
    e.bonus.textContent = v.bonusTag;
    e.name.textContent = v.displayName;
    e.desc.textContent = `${v.description} · ${v.baseHp} HP`;

    // stats (current equipped + delta of candidate)
    const cur = computeStats(v, this.equipped);
    const candidate = computeStats(v, { ...this.equipped, [slot]: brandId });
    const rows = [
      { key: 'downforce', label: 'DOWNFORCE', unit: '', max: 280, val: cur.downforce, delta: candidate.downforce - cur.downforce, fmt: (x) => `${Math.round(x)}` },
      { key: 'grip', label: 'GRIP', unit: '', max: 170, val: cur.grip, delta: candidate.grip - cur.grip, fmt: (x) => `${Math.round(x)}` },
      { key: 'topSpeed', label: 'TOP SPEED', unit: 'KM/H', max: 330, val: cur.topSpeed, delta: candidate.topSpeed - cur.topSpeed, fmt: (x) => `${Math.round(x)}` },
      { key: 'weight', label: 'WEIGHT', unit: 'KG', max: 1800, val: cur.weight, delta: candidate.weight - cur.weight, fmt: (x) => `${Math.round(x)}`, invert: true },
      { key: 'drag', label: 'DRAG', unit: 'CDA', max: 80, val: cur.drag, delta: candidate.drag - cur.drag, fmt: (x) => `${Math.round(x)}`, invert: true }
    ];
    e.stats.innerHTML = rows.map((r) => {
      const w = clamp((r.val / r.max) * 100, 4, 100);
      let d = '';
      if (r.delta !== 0) {
        const good = r.invert ? r.delta < 0 : r.delta > 0;
        d = `<span class="stat-delta ${good ? 'good' : 'bad'}">${r.delta > 0 ? '+' : ''}${r.delta}${r.key === 'topSpeed' ? ' km/h' : r.key === 'weight' ? ' kg' : ''}</span>`;
      }
      return `<div class="stat-row" data-stat="${r.key}">
        <span class="stat-label">${r.label}</span>
        <div class="stat-track"><div class="stat-fill" style="width:${w.toFixed(1)}%"></div></div>
        <span class="stat-val">${r.fmt(r.val)}${r.unit ? `<i>${r.unit}</i>` : ''}</span>${d}
      </div>`;
    }).join('');

    // part panel
    e.slotLabel.textContent = slotInfo.label.toUpperCase();
    e.brandName.textContent = brand.name;
    e.rarity.textContent = brand.rarity;
    e.rarity.style.setProperty('--rar', brand.rarityColor);
    e.partDesc.textContent = partDesc(slot, brand, part);
    e.deltas.innerHTML = this._deltaChips(part.statDeltas);

    // action button
    const owned = save.isOwned(slot, brandId);
    const equippedNow = this.equipped[slot] === brandId;
    e.action.classList.remove('equipped', 'buy', 'equip');
    e.action.disabled = false;
    if (!owned) {
      e.action.classList.add('buy');
      e.action.innerHTML = `UNLOCK PART <span class="price"><i class="coin-ico"></i>${fmt(brand.price)}</span>`;
      if (save.data.coins < brand.price) { e.action.classList.add('cant'); }
    } else if (!equippedNow) {
      e.action.classList.add('equip');
      e.action.innerHTML = `EQUIP PART`;
    } else {
      e.action.classList.add('equipped');
      e.action.innerHTML = `✓ EQUIPPED`;
      e.action.disabled = true;
    }

    // brand strip
    e.brands.innerHTML = BRAND_ORDER.map((bid) => {
      const b = brandById(bid);
      const bOwned = save.isOwned(slot, bid);
      const bEq = this.equipped[slot] === bid;
      const sel = bid === brandId;
      const status = bEq ? '<span class="b-status eq">EQUIPPED</span>' : bOwned ? '<span class="b-status own">OWNED</span>' : `<span class="b-status lock"><i class="coin-ico"></i>${fmt(b.price)}</span>`;
      return `<button class="brand-card${sel ? ' selected' : ''}${bOwned ? '' : ' locked'}" data-brand="${bid}" style="--bc:${b.color};--br:${b.rarityColor}">
        <span class="b-corner">${b.corner}</span>
        <span class="b-logo">${b.short}</span>
        <span class="b-tag">${b.rarity}</span>
        ${status}
      </button>`;
    }).join('');

    // slot rail
    e.slots.innerHTML = SLOT_ORDER.map((sid) => {
      const si = SLOTS.find((x) => x.id === sid);
      const eqBrand = brandById(this.equipped[sid]);
      return `<button class="slot-card${sid === slot ? ' selected' : ''}" data-slot="${sid}" style="--sb:${eqBrand.color}">
        <span class="slot-ico">${ICONS[sid] || ''}</span>
        <span class="slot-name">${si.short}</span>
        <span class="slot-brand">${eqBrand.short}</span>
      </button>`;
    }).join('');
  }

  _deltaChips(d) {
    const items = [
      ['DOWNFORCE', d.downforce, 0, ''],
      ['GRIP', d.grip, 0, ''],
      ['TOP SPEED', d.topSpeed, 0, ' km/h'],
      ['WEIGHT', d.weight, 1, ' kg'],
      ['DRAG', d.drag, 1, '']
    ];
    return items.map(([label, val, invert, unit]) => {
      if (!val) return '';
      const good = invert ? val < 0 : val > 0;
      return `<span class="delta-chip ${good ? 'good' : 'bad'}">${val > 0 ? '+' : ''}${val}${unit} <i>${label}</i></span>`;
    }).join('');
  }

  // ------------------------------------------------------------------ logic
  switchVehicle(key) {
    if (!VEHICLES[key]) return;
    save.data.vehicle = key;
    save.persist();
    this.vehicleKey = key;
    this.vehicle = VEHICLES[key];
    this.equipped = save.equippedFor(key);
    for (const slot of SLOT_ORDER) this.selectedBrand[slot] = this.equipped[slot];
    this._spawnCar();
    this.turnVel = 1.6;
    this._renderUI();
  }

  selectSlot(slot) {
    if (!PARTS[slot] || slot === this.selectedSlot) return;
    // restore any previewed part on the previous slot
    this._restorePreview();
    this.selectedSlot = slot;
    this.selectedBrand[slot] = this.equipped[slot];
    this._preview();
    this._renderUI();
  }

  _restorePreview() {
    for (const slot of SLOT_ORDER) {
      if (this.car && this.car.current[slot] !== this.equipped[slot]) {
        this.car.rebuildPart(slot, this.equipped[slot], true);
      }
    }
    this.previewSlot = null;
  }

  _preview() {
    const slot = this.selectedSlot;
    const brandId = this.selectedBrand[slot];
    if (this.car) this.car.rebuildPart(slot, brandId, true);
    this.previewSlot = slot;
  }

  _actionClick() {
    const slot = this.selectedSlot;
    const brandId = this.selectedBrand[slot];
    const brand = brandById(brandId);
    const owned = save.isOwned(slot, brandId);
    if (!owned) {
      if (save.data.coins < brand.price) {
        this.audio?.deny?.();
        this._notice('NOT ENOUGH COINS', 'error');
        return;
      }
      if (!save.buy(slot, brandId)) {
        this.audio?.deny?.();
        this._notice('PURCHASE FAILED', 'error');
        return;
      }
      save.equip(this.vehicleKey, slot, brandId);
      this.equipped = save.equippedFor(this.vehicleKey);
      this.audio?.buy?.();
      this.audio?.equip?.();
      if (this.car) this.car.rebuildPart(slot, brandId, true);
      this.previewSlot = null;
      this._notice(`${brand.name} UNLOCKED & FITTED`, 'ok');
      this._renderUI();
      return;
    }
    if (this.equipped[slot] === brandId) return;
    const ok = save.equip(this.vehicleKey, slot, brandId);
    if (!ok) { this.audio?.deny?.(); return; }
    this.equipped = save.equippedFor(this.vehicleKey);
    this.audio?.equip?.();
    if (this.car) this.car.rebuildPart(slot, brandId, true);
    this.previewSlot = null;
    this._notice(`${brand.short} ${slot.replace('_', ' ').toUpperCase()} INSTALLED`, 'ok');
    this._renderUI();
  }

  _notice(text, kind = 'ok') {
    const el = this.el?.notice;
    if (!el) return;
    el.textContent = text;
    el.className = `garage-notice show ${kind}`;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => { el.className = 'garage-notice'; }, 1700);
  }

  refresh() {
    this.vehicleKey = save.data.vehicle;
    this.vehicle = VEHICLES[this.vehicleKey] || VEHICLES.suyna;
    this.equipped = save.equippedFor(this.vehicleKey);
    this._renderUI();
  }

  // ------------------------------------------------------------------ screen state
  open(ui = true) {
    this.active = true;
    this.uiOpen = !!ui;
    this.showcaseMode = !ui;
    this.screen?.classList.toggle('hidden', !ui);
    this.screen?.classList.toggle('showcase', !ui);
    this.refresh();
    if (this.car) {
      for (const slot of SLOT_ORDER) {
        if (this.car.current[slot] !== this.equipped[slot]) this.car.rebuildPart(slot, this.equipped[slot], false);
      }
    }
  }

  close() {
    this._restorePreview();
    this.active = false;
    this.uiOpen = false;
    this.showcaseMode = false;
    this.screen?.classList.add('hidden');
    this.dragging = false;
  }

  resize() {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    this.camera.aspect = aspect;
    const portrait = aspect < 0.95;
    this.camera.position.set(portrait ? 0.1 : 0.25, portrait ? 1.9 : 1.5, portrait ? 10.2 : 7.6);
    this.camera.lookAt(0, portrait ? 0.55 : 0.66, 0);
    this.camera.updateProjectionMatrix();
  }

  update(dt) {
    if (!this.active) return;
    const d = Math.min(dt, 0.05);
    this.time += d;
    if (this.uiOpen) {
      if (!this.dragging) {
        this.turnAngle += this.turnVel * d;
        this.turnVel = lerp(this.turnVel, 0, 1 - Math.exp(-2.2 * d));
        this.turnAngle += 0.12 * d * (1 - Math.min(1, Math.abs(this.turnVel) * 3));
      }
    } else {
      // showcase: slow continuous orbit
      this.turnAngle += 0.22 * d;
    }
    this.stage.rotation.y = this.turnAngle;
    if (this.car) {
      this.car.group.position.y = 0.09 + Math.sin(this.time * 1.2) * 0.004;
      this.car.update(d, { speed: 0, steer: 0, night: false, braking: false });
    }
    this.rim.intensity = 105 + Math.sin(this.time * 1.7) * 8;
    this.under.intensity = 4.2 + Math.sin(this.time * 2.3) * 0.8;
    this.ringMat.color.setHex(0xffb020);
    // showroom uses its own studio key shadow, keep the CSM path off and mirror the car in the floor
    csmUniforms.uCsmOn.value = 0;
    if (this.reflection) {
      const pr = this.renderer.baseDpr * this.renderer.dprScale;
      this.reflection.setSize(Math.max(2, this.renderer.width * pr), Math.max(2, this.renderer.height * pr));
      this.reflection.render(this.scene, this.camera, [this.floor]);
      bindReflection(this.floorMat, this.reflection, { strength: 0.62 });
    }
    this.renderer.render(this.scene, this.camera, {
      exposure: 1.06, bloomStrength: 0.52, bloomThreshold: 0.82, bloomRadius: 0.7,
      speedBlur: 0, vignette: 0.34, time: this.time, delta: d
    });
  }

  dispose() {
    if (this.car) { this.stage.remove(this.car.group); this.car.dispose?.(); }
    this.envRT?.dispose?.();
    this.glowTex?.dispose?.();
    this.glowMat?.dispose?.();
    this.wallMat?.dispose?.();
    this.floorMat?.dispose?.();
    this.reflection?.dispose?.();
    for (const m of this.stageMats || []) m.dispose?.();
  }
}
