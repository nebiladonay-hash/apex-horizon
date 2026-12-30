import { BRANDS, SLOT_ORDER, DEFAULT_EQUIPPED, PARTS } from '../data/parts.js';
import { VEHICLES } from '../data/vehicles.js';
import { ECONOMY } from '../data/strings.js';

const KEY = 'apex_horizon_save_v1';

function defaultEquipped() {
  return { ...DEFAULT_EQUIPPED };
}

function defaults() {
  return {
    cash: ECONOMY.startCash,
    coins: ECONOMY.startCoins,
    owned: {}, // slot -> [brandIds] (paid parts)
    equipped: {
      suyna: defaultEquipped(),
      vesper: defaultEquipped()
    },
    vehicle: 'suyna',
    settings: {
      sound: true,
      quality: 'auto',
      camera: 'chase',
      hints: true,
      steering: 'wheel'
    },
    best: {}, // biomeId -> { time, rank, score }
    stats: { races: 0, wins: 0, bestDrift: 0, totalKm: 0 }
  };
}

class SaveManager {
  constructor() {
    this.data = defaults();
    this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const base = defaults();
      this.data = {
        ...base,
        ...parsed,
        settings: { ...base.settings, ...(parsed.settings || {}) },
        equipped: {
          suyna: { ...base.equipped.suyna, ...(parsed.equipped?.suyna || {}) },
          vesper: { ...base.equipped.vesper, ...(parsed.equipped?.vesper || {}) }
        },
        owned: parsed.owned || {},
        best: parsed.best || {},
        stats: { ...base.stats, ...(parsed.stats || {}) }
      };
      if (!VEHICLES[this.data.vehicle]) this.data.vehicle = 'suyna';
    } catch (e) {
      this.data = defaults();
    }
  }

  persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch (e) {
      /* storage may be unavailable — game still works in memory */
    }
  }

  reset() {
    this.data = defaults();
    this.persist();
  }

  isOwned(slot, brandId) {
    const brand = BRANDS.find((b) => b.id === brandId);
    if (!brand) return false;
    if (brand.price === 0) return true;
    return (this.data.owned[slot] || []).includes(brandId);
  }

  buy(slot, brandId) {
    const brand = BRANDS.find((b) => b.id === brandId);
    if (!brand || this.isOwned(slot, brandId)) return true;
    if (this.data.coins < brand.price) return false;
    this.data.coins -= brand.price;
    if (!this.data.owned[slot]) this.data.owned[slot] = [];
    this.data.owned[slot].push(brandId);
    this.persist();
    return true;
  }

  getVehicle() {
    return VEHICLES[this.data.vehicle] || VEHICLES.suyna;
  }

  equippedFor(vehicleId) {
    if (!this.data.equipped[vehicleId]) this.data.equipped[vehicleId] = defaultEquipped();
    return this.data.equipped[vehicleId];
  }

  equip(vehicleId, slot, brandId) {
    if (!this.isOwned(slot, brandId)) return false;
    if (!PARTS[slot]?.[brandId]) return false;
    this.equippedFor(vehicleId)[slot] = brandId;
    this.persist();
    return true;
  }

  addCash(n) {
    this.data.cash = Math.max(0, this.data.cash + n);
    this.persist();
  }

  addCoins(n) {
    this.data.coins = Math.max(0, this.data.coins + n);
    this.persist();
  }
}

export const save = new SaveManager();
