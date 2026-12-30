// APEX HORIZON — named rival racers (original fictional characters)

export const RIVALS = [
  {
    id: 'oversteer',
    name: 'OversteerX',
    iconColor: '#3B82F6',
    carColor: '#D4E137',
    carKind: 'coupe',
    targetSpeedKmh: 172,
    rubberMin: 0.88,
    rubberMax: 1.12,
    aggression: 0.8,
    lane: 1,
    plate: 'OVR 01',
    wing: 'gt'
  },
  {
    id: 'vivid',
    name: 'VividSpeed',
    iconColor: '#EF4444',
    carColor: '#C81E2B',
    carKind: 'coupe',
    targetSpeedKmh: 178,
    rubberMin: 0.88,
    rubberMax: 1.12,
    aggression: 0.65,
    lane: 2,
    plate: 'VVD 77',
    wing: 'lip'
  },
  {
    id: 'nitro',
    name: 'NitroNova',
    iconColor: '#EF4444',
    carColor: '#B7E22E',
    carKind: 'coupe',
    targetSpeedKmh: 168,
    rubberMin: 0.88,
    rubberMax: 1.12,
    aggression: 0.9,
    lane: 0,
    plate: 'NTR 09',
    wing: 'swan'
  },
  {
    id: 'frost',
    name: 'Frostbyte',
    iconColor: '#3B82F6',
    carColor: '#232831',
    carKind: 'sedan',
    targetSpeedKmh: 184,
    rubberMin: 0.88,
    rubberMax: 1.12,
    aggression: 0.55,
    lane: 3,
    plate: 'FRB 64',
    wing: 'active'
  },
  {
    id: 'aero',
    name: 'AeroVeloX',
    iconColor: '#38BDF8',
    carColor: '#2E63D8',
    carKind: 'coupe',
    targetSpeedKmh: 174,
    rubberMin: 0.88,
    rubberMax: 1.12,
    aggression: 0.75,
    lane: 2,
    plate: 'AVX 21',
    wing: 'gt'
  }
];

export const RACE_MODES = {
  rival: {
    id: 'rival',
    name: 'RIVAL RACE',
    tag: '5 RIVALS · SPRINT',
    desc: 'Grid start against five named street kings. Overtake them all before the finish line.'
  },
  rush: {
    id: 'rush',
    name: 'HIGHWAY RUSH',
    tag: 'ENDLESS · DRIFT SCORE',
    desc: 'Thread live traffic, chain long drifts and bank the highest style score you can.'
  }
};
