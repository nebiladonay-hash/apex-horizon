// APEX HORIZON — customization slots, fictional tuning brands and part definitions.

export const SLOTS = [
  { id: 'front_body', label: 'Front Body', short: 'FRONT' },
  { id: 'rear_body', label: 'Rear Body', short: 'REAR' },
  { id: 'side_body', label: 'Side Body', short: 'SIDE' },
  { id: 'lights', label: 'Lights', short: 'LIGHTS' },
  { id: 'hood', label: 'Hood', short: 'HOOD' },
  { id: 'splitter', label: 'Splitter', short: 'SPLITTER' }
];

export const SLOT_ORDER = SLOTS.map((s) => s.id);

export const BRANDS = [
  {
    id: 'katanaku',
    name: 'KATANAKU AEROWORKS',
    short: 'KATANAKU',
    logo: 'katana',
    rarity: 'STREET',
    rarityColor: '#F97316',
    color: '#F97316',
    price: 0,
    tag: 'STREET / DRIFT',
    corner: 'S1'
  },
  {
    id: 'vtr',
    name: 'VTR CUSTOMS',
    short: 'VTR',
    logo: 'vtr',
    rarity: 'WIDEBODY',
    rarityColor: '#EF4444',
    color: '#EF4444',
    price: 0,
    tag: 'TRACK WIDE',
    corner: 'W2'
  },
  {
    id: 'alden',
    name: 'ALDEN FIBERWERKS',
    short: 'ALDEN',
    logo: 'alden',
    rarity: 'CARBON',
    rarityColor: '#EAB308',
    color: '#EAB308',
    price: 0,
    tag: 'OEM+ CARBON',
    corner: 'C3'
  },
  {
    id: 'arx',
    name: 'ARX PERFORMANCE',
    short: 'ARX',
    logo: 'arx',
    rarity: 'TIME ATTACK',
    rarityColor: '#8B5CF6',
    color: '#A78BFA',
    price: 0,
    tag: 'EXTREME',
    corner: 'X4'
  },
  {
    id: 'az',
    name: 'AZ SCHREIBER',
    short: 'AZ',
    logo: 'az',
    rarity: 'CARBON',
    rarityColor: '#8B5CF6',
    color: '#EF4444',
    price: 2500,
    tag: 'PREMIUM FORGED',
    corner: 'P5'
  }
];

export const BRAND_ORDER = BRANDS.map((b) => b.id);

// style.material values understood by the part builders:
//   paint | carbon | gloss_black | accent | carbon_gold
export const PARTS = {
  front_body: {
    katanaku: {
      statDeltas: { downforce: 18, drag: 2, weight: -2, grip: 3, topSpeed: 0 },
      style: { aggr: 0.45, vents: 2, material: 'paint', lip: 'carbon', width: 0.01, fangs: false }
    },
    vtr: {
      statDeltas: { downforce: 26, drag: 5, weight: -4, grip: 6, topSpeed: 0 },
      style: { aggr: 0.7, vents: 2, material: 'paint', lip: 'carbon', width: 0.055, fangs: true }
    },
    alden: {
      statDeltas: { downforce: 20, drag: 1, weight: -6, grip: 4, topSpeed: 1 },
      style: { aggr: 0.32, vents: 2, material: 'paint', lip: 'carbon', width: 0.0, fangs: false }
    },
    arx: {
      statDeltas: { downforce: 38, drag: 9, weight: -8, grip: 10, topSpeed: 0 },
      style: { aggr: 0.95, vents: 3, material: 'carbon', lip: 'carbon', width: 0.085, fangs: true }
    },
    az: {
      statDeltas: { downforce: 40, drag: 4, weight: -10, grip: 11, topSpeed: 2 },
      style: { aggr: 0.82, vents: 3, material: 'carbon_gold', lip: 'gold', width: 0.065, fangs: true }
    }
  },
  rear_body: {
    katanaku: {
      statDeltas: { downforce: 22, drag: 4, weight: -4, grip: 4, topSpeed: 1 },
      style: { wing: 'gt', height: 0.27, chord: 0.3, exhaust: 2, exhaustShape: 'round', diffuser: 0.6, material: 'paint' }
    },
    vtr: {
      statDeltas: { downforce: 34, drag: 8, weight: -6, grip: 7, topSpeed: 1 },
      style: { wing: 'gt', height: 0.35, chord: 0.36, exhaust: 4, exhaustShape: 'round', diffuser: 0.85, material: 'paint' }
    },
    alden: {
      statDeltas: { downforce: 24, drag: 2, weight: -7, grip: 4, topSpeed: 1 },
      style: { wing: 'lip', height: 0.07, chord: 0.2, exhaust: 4, exhaustShape: 'round', diffuser: 0.5, material: 'carbon' }
    },
    arx: {
      statDeltas: { downforce: 48, drag: 12, weight: -10, grip: 11, topSpeed: 0 },
      style: { wing: 'swan', height: 0.44, chord: 0.4, exhaust: 2, exhaustShape: 'round', diffuser: 1.0, material: 'carbon' }
    },
    az: {
      statDeltas: { downforce: 50, drag: 6, weight: -12, grip: 12, topSpeed: 2 },
      style: { wing: 'active', height: 0.16, chord: 0.28, exhaust: 4, exhaustShape: 'square', diffuser: 0.9, material: 'carbon_gold' }
    }
  },
  side_body: {
    katanaku: {
      statDeltas: { downforce: 8, drag: 1, weight: -2, grip: 4, topSpeed: 0 },
      style: { flare: 0.025, skirt: 0.075, vents: false, fins: false, material: 'accent' }
    },
    vtr: {
      statDeltas: { downforce: 16, drag: 3, weight: -4, grip: 8, topSpeed: 0 },
      style: { flare: 0.095, skirt: 0.11, vents: true, fins: false, material: 'paint' }
    },
    alden: {
      statDeltas: { downforce: 10, drag: 0, weight: -5, grip: 5, topSpeed: 0 },
      style: { flare: 0.02, skirt: 0.07, vents: false, fins: false, material: 'carbon' }
    },
    arx: {
      statDeltas: { downforce: 22, drag: 5, weight: -7, grip: 12, topSpeed: 0 },
      style: { flare: 0.1, skirt: 0.14, vents: true, fins: true, material: 'carbon' }
    },
    az: {
      statDeltas: { downforce: 24, drag: 2, weight: -9, grip: 13, topSpeed: 1 },
      style: { flare: 0.075, skirt: 0.12, vents: true, fins: true, material: 'carbon_gold' }
    }
  },
  lights: {
    katanaku: {
      statDeltas: { downforce: 0, drag: 0, weight: -3, grip: 0, topSpeed: 0 },
      style: { head: 'sharp', tail: 'oled', tint: '#ffffff', intensity: 1.0 }
    },
    vtr: {
      statDeltas: { downforce: 0, drag: 0, weight: -4, grip: 0, topSpeed: 0 },
      style: { head: 'twin', tail: 'bar', tint: '#eaf4ff', intensity: 1.05 }
    },
    alden: {
      statDeltas: { downforce: 0, drag: -1, weight: -4, grip: 0, topSpeed: 1 },
      style: { head: 'round', tail: 'classic', tint: '#fff4df', intensity: 0.95 }
    },
    arx: {
      statDeltas: { downforce: 0, drag: 0, weight: -5, grip: 1, topSpeed: 0 },
      style: { head: 'smoked', tail: 'oled', tint: '#ffd9a0', intensity: 1.2 }
    },
    az: {
      statDeltas: { downforce: 2, drag: 0, weight: -6, grip: 2, topSpeed: 2 },
      style: { head: 'led', tail: 'oled', tint: '#ffffff', intensity: 1.3 }
    }
  },
  hood: {
    katanaku: {
      statDeltas: { downforce: 6, drag: 0, weight: -3, grip: 1, topSpeed: 0 },
      style: { vents: 2, scoop: 'low', material: 'paint', louvers: false }
    },
    vtr: {
      statDeltas: { downforce: 12, drag: 2, weight: -5, grip: 2, topSpeed: 0 },
      style: { vents: 4, scoop: 'high', material: 'paint', louvers: false }
    },
    alden: {
      statDeltas: { downforce: 14, drag: -1, weight: -7, grip: 2, topSpeed: 1 },
      style: { vents: 2, scoop: 'none', material: 'carbon', louvers: false }
    },
    arx: {
      statDeltas: { downforce: 20, drag: 3, weight: -9, grip: 4, topSpeed: 0 },
      style: { vents: 4, scoop: 'high', material: 'carbon', louvers: true }
    },
    az: {
      statDeltas: { downforce: 24, drag: 0, weight: -10, grip: 5, topSpeed: 2 },
      style: { vents: 4, scoop: 'low', material: 'carbon_gold', louvers: true }
    }
  },
  splitter: {
    katanaku: {
      statDeltas: { downforce: 20, drag: 3, weight: -2, grip: 5, topSpeed: 0 },
      style: { length: 0.12, canards: 0, rods: false, material: 'carbon', endplates: 0.03 }
    },
    vtr: {
      statDeltas: { downforce: 30, drag: 5, weight: -4, grip: 8, topSpeed: 0 },
      style: { length: 0.17, canards: 2, rods: true, material: 'carbon', endplates: 0.05 }
    },
    alden: {
      statDeltas: { downforce: 22, drag: 1, weight: -5, grip: 6, topSpeed: 1 },
      style: { length: 0.09, canards: 0, rods: false, material: 'carbon', endplates: 0.02 }
    },
    arx: {
      statDeltas: { downforce: 42, drag: 9, weight: -7, grip: 13, topSpeed: 0 },
      style: { length: 0.23, canards: 4, rods: true, material: 'carbon', endplates: 0.07 }
    },
    az: {
      statDeltas: { downforce: 44, drag: 4, weight: -8, grip: 14, topSpeed: 2 },
      style: { length: 0.19, canards: 2, rods: true, material: 'carbon_gold', endplates: 0.06 }
    }
  }
};

export const DEFAULT_EQUIPPED = {
  front_body: 'katanaku',
  rear_body: 'katanaku',
  side_body: 'katanaku',
  lights: 'katanaku',
  hood: 'katanaku',
  splitter: 'katanaku'
};

export function brandById(id) {
  return BRANDS.find((b) => b.id === id) || BRANDS[0];
}

export function partFor(slot, brandId) {
  return PARTS[slot][brandId];
}

export function partId(slot, brandId) {
  return `${brandId}_${slot}`;
}

// Aggregate stats from a vehicle base + equipped brand per slot.
export function computeStats(vehicle, equipped) {
  const s = { ...vehicle.baseStats };
  for (const slot of SLOT_ORDER) {
    const brandId = equipped[slot];
    const part = PARTS[slot][brandId];
    if (!part) continue;
    s.downforce += part.statDeltas.downforce;
    s.grip += part.statDeltas.grip;
    s.weight += part.statDeltas.weight;
    s.topSpeed += part.statDeltas.topSpeed;
    s.drag += part.statDeltas.drag;
  }
  return s;
}
