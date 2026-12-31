import * as THREE from 'three';
import { makeCanvas, Rng, clamp, clamp01, lerp, smoothstep, TAU, hexToRgb } from '../core/utils.js';
import { SPONSORS } from '../data/strings.js';

function canvasTex(canvas, opts = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = opts.linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.wrapS = opts.wrapS ?? THREE.RepeatWrapping;
  t.wrapT = opts.wrapT ?? THREE.RepeatWrapping;
  if (opts.repeat) t.repeat.set(opts.repeat[0], opts.repeat[1]);
  t.anisotropy = opts.anisotropy ?? 4;
  t.needsUpdate = true;
  return t;
}

function shade(hex, amt) {
  const [r, g, b] = hexToRgb(hex);
  const f = (v) => {
    const x = amt >= 0 ? v + (255 - v) * amt : v * (1 + amt);
    return Math.round(clamp(x, 0, 255));
  };
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}
export { shade };

// ---------- value noise helpers ----------
function hash2(x, y, seed) {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (seed | 0) * 362437;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return ((h >>> 0) % 100000) / 100000;
}
function vnoise(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}
function fbm(x, y, oct = 4, seed = 1) {
  let amp = 0.5;
  let f = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(x * f, y * f, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    f *= 2.02;
  }
  return sum / norm;
}

// ---------- ROAD ----------
const roadCache = new Map();

export function createRoadTextures(biome) {
  if (roadCache.has(biome.id)) return roadCache.get(biome.id);
  const W = 512;
  const H = 1024;
  const TILE_M = 18;
  const lanes = biome.lanes;
  const laneW = biome.laneWidth;
  const shoulder = biome.shoulder;
  const totalW = lanes * laneW + 2 * shoulder;
  const mX = (m) => (m / totalW) * W;
  const mY = (m) => (m / TILE_M) * H;
  const rng = new Rng(9001 + lanes * 13 + (biome.snow ? 71 : 0) + (biome.wet ? 173 : 0));
  const road = biome.road;
  const { canvas, ctx } = makeCanvas(W, H);
  const rough = makeCanvas(W, H);
  const rctx = rough.ctx;

  const baseRough = Math.round(clamp01(road.rough) * 255);

  if (biome.snow) {
    // packed snow / slush base
    ctx.fillStyle = '#bcc6cd';
    ctx.fillRect(0, 0, W, H);
    rctx.fillStyle = `rgb(${Math.round(0.7 * 255)},${Math.round(0.7 * 255)},${Math.round(0.7 * 255)})`;
    rctx.fillRect(0, 0, W, H);
    // mottled snow
    for (let i = 0; i < 420; i++) {
      const x = rng.range(0, W);
      const y = rng.range(0, H);
      const rx = rng.range(18, 90);
      const ry = rng.range(14, 70);
      const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
      const bright = rng.chance(0.55);
      g.addColorStop(0, bright ? 'rgba(255,255,255,0.22)' : 'rgba(120,135,150,0.18)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, ry / rx);
      ctx.translate(-x, -y);
      ctx.fillRect(x - rx, y - rx, rx * 2, rx * 2);
      ctx.restore();
    }
    // shoulders — deep fluffy snow
    ctx.fillStyle = 'rgba(240,245,248,0.75)';
    ctx.fillRect(0, 0, mX(shoulder - 0.15), H);
    ctx.fillRect(W - mX(shoulder - 0.15), 0, mX(shoulder - 0.15), H);
    // faint lane markings
    ctx.fillStyle = 'rgba(255,255,255,0.30)';
    for (let i = 1; i < lanes; i++) {
      const x = mX(shoulder + i * laneW);
      for (const y0 of [0, 9]) ctx.fillRect(x - mX(0.07), mY(y0), mX(0.14), mY(3));
    }
    // dark wet tire tracks (two per lane)
    for (let l = 0; l < lanes; l++) {
      const center = shoulder + (l + 0.5) * laneW;
      for (const side of [-0.82, 0.82]) {
        const xc = mX(center + side);
        const w = mX(0.72);
        const passes = [
          { w: w * 1.9, a: 0.14, col: '#4a545e' },
          { w: w * 1.35, a: 0.3, col: '#333b44' },
          { w: w * 0.95, a: 0.72, col: '#2b323a' },
          { w: w * 0.5, a: 0.35, col: '#1c2128' }
        ];
        for (const p of passes) {
          const grad = ctx.createLinearGradient(xc - p.w / 2, 0, xc + p.w / 2, 0);
          const [r, g, b] = hexToRgb(p.col);
          grad.addColorStop(0, `rgba(${r},${g},${b},0)`);
          grad.addColorStop(0.25, `rgba(${r},${g},${b},${p.a})`);
          grad.addColorStop(0.5, `rgba(${r},${g},${b},${p.a * 1.15})`);
          grad.addColorStop(0.75, `rgba(${r},${g},${b},${p.a})`);
          grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
          ctx.fillStyle = grad;
          ctx.fillRect(xc - p.w / 2, 0, p.w, H);
        }
        // wet sheen line inside track
        ctx.fillStyle = 'rgba(180,205,225,0.07)';
        ctx.fillRect(xc - w * 0.16, 0, w * 0.14, H);
        // roughness: tracks are smoother / wetter
        const rg = rctx.createLinearGradient(xc - w, 0, xc + w, 0);
        rg.addColorStop(0, 'rgba(90,90,90,0)');
        rg.addColorStop(0.5, 'rgba(88,88,88,0.85)');
        rg.addColorStop(1, 'rgba(90,90,90,0)');
        rctx.fillStyle = rg;
        rctx.fillRect(xc - w, 0, w * 2, H);
        // slush clumps along track edges
        for (let k = 0; k < 18; k++) {
          const yy = rng.range(0, H);
          const xx = xc + (rng.chance(0.5) ? -1 : 1) * rng.range(w * 0.45, w * 0.8);
          ctx.fillStyle = `rgba(238,243,247,${rng.range(0.18, 0.5)})`;
          ctx.beginPath();
          ctx.ellipse(xx, yy, rng.range(3, 9), rng.range(5, 16), 0, 0, TAU);
          ctx.fill();
        }
      }
    }
    // snow grain
    for (let i = 0; i < 5000; i++) {
      ctx.fillStyle = rng.chance(0.5) ? 'rgba(255,255,255,0.16)' : 'rgba(90,105,120,0.12)';
      ctx.fillRect(rng.range(0, W), rng.range(0, H), rng.range(1, 2.4), rng.range(1, 2.4));
    }
  } else {
    // dry / wet asphalt
    ctx.fillStyle = road.base;
    ctx.fillRect(0, 0, W, H);
    rctx.fillStyle = `rgb(${baseRough},${baseRough},${baseRough})`;
    rctx.fillRect(0, 0, W, H);

    // aggregate speckle
    const speckCount = biome.wet ? 9000 : 16000;
    for (let i = 0; i < speckCount; i++) {
      const bright = rng.chance(0.5);
      const a = biome.wet ? rng.range(0.02, 0.06) : rng.range(0.03, 0.1);
      ctx.fillStyle = bright ? `rgba(255,250,240,${a})` : `rgba(0,0,0,${a * 1.4})`;
      const s = rng.range(0.8, 2.4);
      ctx.fillRect(rng.range(0, W), rng.range(0, H), s, s);
    }
    // long wear streaks
    for (let i = 0; i < 70; i++) {
      const x = rng.range(0, W);
      const w = rng.range(1, 9);
      ctx.fillStyle = rng.chance(0.5) ? `rgba(255,255,255,${rng.range(0.015, 0.035)})` : `rgba(0,0,0,${rng.range(0.02, 0.06)})`;
      ctx.fillRect(x, 0, w, H);
    }
    // cracks
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 5; i++) {
      let x = rng.range(0, W);
      let y = rng.range(0, H);
      ctx.beginPath();
      ctx.moveTo(x, y);
      const steps = rng.int(4, 9);
      for (let k = 0; k < steps; k++) {
        x += rng.range(-22, 22);
        y += rng.range(8, 42);
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // asphalt joints (concrete slabs) every 6m
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    for (let yy = 0; yy < TILE_M; yy += 6) ctx.fillRect(0, mY(yy), W, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    for (let yy = 0; yy < TILE_M; yy += 6) ctx.fillRect(0, mY(yy) + 2, W, 1);

    // shoulders
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillRect(0, 0, mX(shoulder), H);
    ctx.fillRect(W - mX(shoulder), 0, mX(shoulder), H);

    // polished wheel-wear bands + roughness
    for (let l = 0; l < lanes; l++) {
      const center = shoulder + (l + 0.5) * laneW;
      for (const side of [-0.8, 0.8]) {
        const xc = mX(center + side);
        const w = mX(1.7);
        const g = ctx.createLinearGradient(xc - w / 2, 0, xc + w / 2, 0);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(0.5, biome.wet ? 'rgba(155,180,210,0.07)' : 'rgba(15,12,10,0.17)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(xc - w / 2, 0, w, H);
        const smoother = Math.round(baseRough * 0.68);
        const rg = rctx.createLinearGradient(xc - w / 2, 0, xc + w / 2, 0);
        rg.addColorStop(0, `rgba(${smoother},${smoother},${smoother},0)`);
        rg.addColorStop(0.5, `rgba(${smoother},${smoother},${smoother},0.8)`);
        rg.addColorStop(1, `rgba(${smoother},${smoother},${smoother},0)`);
        rctx.fillStyle = rg;
        rctx.fillRect(xc - w / 2, 0, w, H);
      }
    }

    // lane markings
    const lineCol = road.line;
    const drawLine = (x, y, w, h, alpha, dashFrom = 0) => {
      ctx.fillStyle = lineCol;
      ctx.globalAlpha = alpha;
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 1;
    };
    const lw = mX(0.15);
    for (let i = 1; i < lanes; i++) {
      const x = mX(shoulder + i * laneW) - lw / 2;
      for (const y0 of [0, 9]) drawLine(x, mY(y0), lw, mY(3), biome.wet ? 0.86 : 0.94);
    }
    drawLine(mX(shoulder + 0.12) - lw / 2, 0, lw, H, biome.wet ? 0.82 : 0.9);
    drawLine(mX(totalW - shoulder - 0.12) - lw / 2, 0, lw, H, biome.wet ? 0.82 : 0.9);

    // wear chips over markings
    for (let i = 0; i < 1400; i++) {
      ctx.fillStyle = road.base;
      ctx.globalAlpha = rng.range(0.15, 0.5);
      ctx.fillRect(rng.range(0, W), rng.range(0, H), rng.range(1, 3), rng.range(1, 4));
    }
    ctx.globalAlpha = 1;

    if (biome.wet) {
      // puddles: smooth glossy blobs on roughness map + subtle sheen on color
      for (let i = 0; i < 26; i++) {
        const x = rng.range(0, W);
        const y = rng.range(0, H);
        const rx = rng.range(30, 130);
        const ry = rng.range(50, 180);
        const g = rctx.createRadialGradient(x, y, 0, x, y, rx);
        g.addColorStop(0, 'rgba(18,18,18,0.95)');
        g.addColorStop(0.55, 'rgba(30,30,30,0.7)');
        g.addColorStop(1, 'rgba(40,40,40,0)');
        rctx.save();
        rctx.translate(x, y);
        rctx.scale(1, ry / rx);
        rctx.translate(-x, -y);
        rctx.fillStyle = g;
        rctx.fillRect(x - rx, y - rx, rx * 2, rx * 2);
        rctx.restore();

        ctx.save();
        ctx.translate(x, y);
        ctx.scale(1, ry / rx);
        ctx.translate(-x, -y);
        const cg = ctx.createRadialGradient(x, y, 0, x, y, rx);
        cg.addColorStop(0, 'rgba(70,92,128,0.16)');
        cg.addColorStop(0.7, 'rgba(40,55,85,0.06)');
        cg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = cg;
        ctx.fillRect(x - rx, y - rx, rx * 2, rx * 2);
        ctx.restore();
      }
    }
    // roughness grain
    for (let i = 0; i < 5000; i++) {
      const v = rng.range(-22, 22) + baseRough;
      rctx.fillStyle = `rgba(${clamp(v, 0, 255) | 0},${clamp(v, 0, 255) | 0},${clamp(v, 0, 255) | 0},0.25)`;
      rctx.fillRect(rng.range(0, W), rng.range(0, H), rng.range(1, 3), rng.range(1, 3));
    }
  }

  const map = canvasTex(canvas, { wrapS: THREE.ClampToEdgeWrapping, anisotropy: 8 });
  const roughnessMap = canvasTex(rough.canvas, { linear: true, wrapS: THREE.ClampToEdgeWrapping, anisotropy: 4 });
  const out = { map, roughnessMap, totalWidth: totalW, tileMeters: TILE_M };
  roadCache.set(biome.id, out);
  return out;
}

// ---------- Generic textures ----------
const cache = new Map();
function cached(key, fn) {
  if (!cache.has(key)) cache.set(key, fn());
  return cache.get(key);
}

export function concreteTexture(base = '#8f8c86', seed = 1) {
  return cached(`concrete_${base}_${seed}`, () => {
    const { canvas, ctx } = makeCanvas(256, 256);
    const rng = new Rng(seed * 977 + 5);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 160; i++) {
      const x = rng.range(0, 256);
      const y = rng.range(0, 256);
      const r = rng.range(10, 60);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const dark = rng.chance(0.6);
      g.addColorStop(0, dark ? 'rgba(0,0,0,0.09)' : 'rgba(255,255,255,0.08)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 2200; i++) {
      ctx.fillStyle = rng.chance(0.5) ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(rng.range(0, 256), rng.range(0, 256), 1.6, 1.6);
    }
    // panel seams
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, 0, 256, 2);
    ctx.fillRect(0, 126, 256, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(0, 2, 256, 1);
    ctx.fillRect(0, 128, 256, 1);
    // drip stains
    for (let i = 0; i < 10; i++) {
      const x = rng.range(0, 256);
      const g = ctx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, 'rgba(0,0,0,0.16)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, rng.range(2, 7), rng.range(60, 200));
    }
    return canvasTex(canvas, { anisotropy: 4 });
  });
}

export function ribbedTexture(base = '#8e959e') {
  return cached(`ribbed_${base}`, () => {
    const { canvas, ctx } = makeCanvas(256, 256);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 256, 256);
    for (let x = 0; x < 256; x += 16) {
      const g = ctx.createLinearGradient(x, 0, x + 16, 0);
      g.addColorStop(0, 'rgba(0,0,0,0.32)');
      g.addColorStop(0.35, 'rgba(255,255,255,0.12)');
      g.addColorStop(0.65, 'rgba(0,0,0,0.06)');
      g.addColorStop(1, 'rgba(0,0,0,0.28)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, 16, 256);
    }
    // horizontal joints
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    for (let y = 0; y < 256; y += 128) ctx.fillRect(0, y, 256, 3);
    const rng = new Rng(77);
    for (let i = 0; i < 30; i++) {
      const x = rng.range(0, 256);
      const g = ctx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, 'rgba(0,0,0,0.12)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, rng.range(2, 8), rng.range(40, 150));
    }
    return canvasTex(canvas, { anisotropy: 4 });
  });
}

// Facade tile (256x256): 2 bays x 1 floor, tileable. Calm architectural rhythm:
// stone/metal piers + spandrels, large recessed glass panes, mullions, blinds.
export function facadeTexture({ night = false, base = '#70747c', seed = 1, lit = 0.45, warm = 0.62, glass = '#7d98b6' } = {}) {
  const key = `facade_${night}_${base}_${seed}_${lit}_${warm}_${glass}`;
  return cached(key, () => {
    const S = 256;
    const { canvas, ctx } = makeCanvas(S, S);
    const { canvas: emCanvas, ctx: ectx } = makeCanvas(S, S);
    const rng = new Rng(seed * 131 + 7);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, S, S);
    ectx.fillStyle = '#000';
    ectx.fillRect(0, 0, S, S);

    // wall grain: subtle horizontal weathering streaks + speckle
    for (let i = 0; i < 620; i++) {
      ctx.fillStyle = rng.chance(0.5) ? 'rgba(255,255,255,0.022)' : 'rgba(0,0,0,0.045)';
      ctx.fillRect(rng.range(0, S), rng.range(0, S), rng.range(2, 14), rng.range(1, 2));
    }
    const bays = 2;
    const bw = S / bays;

    // piers: vertical shading edges at bay borders (also tile seam at x=0)
    for (let c = 0; c < bays; c++) {
      const x = c * bw;
      const g = ctx.createLinearGradient(x, 0, x + 16, 0);
      g.addColorStop(0, 'rgba(0,0,0,0.26)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.06)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, 16, S);
      const xr = x + bw;
      const g2 = ctx.createLinearGradient(xr - 12, 0, xr, 0);
      g2.addColorStop(0, 'rgba(0,0,0,0)');
      g2.addColorStop(0.55, 'rgba(255,255,255,0.05)');
      g2.addColorStop(1, 'rgba(0,0,0,0.24)');
      ctx.fillStyle = g2;
      ctx.fillRect(xr - 12, 0, 12, S);
    }

    // floor spandrel bands (top + bottom of the tile)
    {
      const g = ctx.createLinearGradient(0, 0, 0, S);
      g.addColorStop(0, 'rgba(0,0,0,0.30)');
      g.addColorStop(0.10, 'rgba(0,0,0,0.06)');
      g.addColorStop(0.16, 'rgba(0,0,0,0)');
      g.addColorStop(0.82, 'rgba(0,0,0,0)');
      g.addColorStop(0.90, 'rgba(0,0,0,0.14)');
      g.addColorStop(1, 'rgba(0,0,0,0.34)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, S, S);
    }

    const glassDark = shade(glass, -0.52);
    const glassMid = shade(glass, -0.18);
    const glassLight = shade(glass, 0.2);

    const wx0 = 20;
    const ww = bw - 40;
    const wy = 44;
    const wh = S - 88;

    for (let c = 0; c < bays; c++) {
      const wx = c * bw + wx0;
      // deep recess shadow
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(wx - 5, wy - 5, ww + 10, wh + 10);
      // sill highlight
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(wx - 5, wy + wh + 5, ww + 10, 3);

      if (night) {
        // dark unlit glass with cool sky ambient sheen
        const dg = ctx.createLinearGradient(wx, wy, wx, wy + wh);
        dg.addColorStop(0, '#16243a');
        dg.addColorStop(0.45, '#0a111c');
        dg.addColorStop(1, '#05080e');
        ctx.fillStyle = dg;
        ctx.fillRect(wx, wy, ww, wh);

        const isLit = rng.chance(lit * 0.46);
        if (isLit) {
          const isWarm = rng.chance(warm);
          const l = rng.range(0.32, 0.78);
          const col = isWarm
            ? `rgb(${Math.round(255 * l)},${Math.round(206 * l)},${Math.round(146 * l)})`
            : `rgb(${Math.round(188 * l)},${Math.round(210 * l)},${Math.round(248 * l)})`;
          // wall map gets a dimmer version (emissive adds the rest)
          ctx.fillStyle = `rgba(${isWarm ? '255,206,146' : '188,210,248'},${(0.38 * l).toFixed(3)})`;
          ctx.fillRect(wx, wy, ww, wh);
          // emissive: brighter at ceiling, falloff lower
          const eg = ectx.createLinearGradient(wx, wy, wx, wy + wh);
          eg.addColorStop(0, col);
          eg.addColorStop(0.55, col);
          eg.addColorStop(1, `rgba(${isWarm ? '150,108,64' : '96,116,150'},${(0.55 * l).toFixed(3)})`);
          ectx.fillStyle = eg;
          ectx.fillRect(wx, wy, ww, wh);
          // blinds pulled partway on some
          if (rng.chance(0.42)) {
            const bh = wh * rng.range(0.25, 0.65);
            ctx.fillStyle = 'rgba(8,10,14,0.72)';
            ctx.fillRect(wx, wy, ww, bh);
            ectx.fillStyle = 'rgba(12,14,20,0.78)';
            ectx.fillRect(wx, wy, ww, bh);
            // blind slats
            ctx.fillStyle = 'rgba(255,255,255,0.06)';
            for (let yy = wy + 6; yy < wy + bh; yy += 8) ctx.fillRect(wx, yy, ww, 1);
          }
        } else {
          // faint interior reflections
          ctx.fillStyle = 'rgba(80,112,168,0.10)';
          ctx.fillRect(wx, wy, ww, wh * 0.3);
        }
      } else {
        // daytime glass: sky reflection gradient + slight per-pane variation
        const v = rng.range(-0.15, 0.16);
        const g = ctx.createLinearGradient(wx, wy, wx + ww * 0.3, wy + wh);
        g.addColorStop(0, v > 0 ? glassLight : glassMid);
        g.addColorStop(0.45, glassMid);
        g.addColorStop(1, glassDark);
        ctx.fillStyle = g;
        ctx.fillRect(wx, wy, ww, wh);
        // reflected sky sliver along the top
        const sg = ctx.createLinearGradient(wx, wy, wx, wy + wh * 0.5);
        sg.addColorStop(0, `rgba(255,255,255,${(0.16 + v * 0.4).toFixed(3)})`);
        sg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = sg;
        ctx.fillRect(wx, wy, ww, wh * 0.5);
        // interior depth / blinds on some
        if (rng.chance(0.34)) {
          const bh = wh * rng.range(0.2, 0.6);
          ctx.fillStyle = `rgba(210,206,196,${rng.range(0.35, 0.6).toFixed(2)})`;
          ctx.fillRect(wx, wy, ww, bh);
          ctx.fillStyle = 'rgba(0,0,0,0.14)';
          for (let yy = wy + 5; yy < wy + bh; yy += 7) ctx.fillRect(wx, yy, ww, 1);
        } else if (rng.chance(0.4)) {
          // dark room interior
          ctx.fillStyle = 'rgba(14,18,24,0.34)';
          ctx.fillRect(wx, wy + wh * 0.35, ww, wh * 0.65);
        }
      }

      // mullions: one vertical centre + a transom bar near the top
      ctx.fillStyle = 'rgba(10,12,16,0.72)';
      ctx.fillRect(wx + ww / 2 - 1.5, wy, 3, wh);
      ctx.fillRect(wx, wy + wh * 0.30, ww, 3);
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(wx + ww / 2 - 1.5, wy, 1, wh);
      if (night) {
        ectx.fillStyle = 'rgba(6,8,12,0.85)';
        ectx.fillRect(wx + ww / 2 - 1.5, wy, 3, wh);
        ectx.fillRect(wx, wy + wh * 0.30, ww, 3);
      }
    }

    // subtle grime along the sill area + top drip line
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(0, S - 18, S, 18);

    const map = canvasTex(canvas, { anisotropy: 4 });
    const emissive = canvasTex(emCanvas, { anisotropy: 4 });
    return { map, emissive };
  });
}

export function billboardTexture(index = 0) {
  return cached(`billboard_${index}`, () => {
    const sp = SPONSORS[index % SPONSORS.length];
    const { canvas, ctx } = makeCanvas(512, 224);
    ctx.fillStyle = sp.bg;
    ctx.fillRect(0, 0, 512, 224);
    // angular accent
    ctx.fillStyle = sp.accent;
    ctx.beginPath();
    ctx.moveTo(360, 0);
    ctx.lineTo(512, 0);
    ctx.lineTo(512, 224);
    ctx.lineTo(440, 224);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath();
    ctx.moveTo(392, 0);
    ctx.lineTo(440, 0);
    ctx.lineTo(492, 224);
    ctx.lineTo(444, 224);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = sp.fg;
    let fs = 112;
    ctx.font = `900 italic ${fs}px "Barlow Condensed", "Inter", sans-serif`;
    while (ctx.measureText(sp.name).width > 330 && fs > 30) {
      fs -= 6;
      ctx.font = `900 italic ${fs}px "Barlow Condensed", "Inter", sans-serif`;
    }
    ctx.textBaseline = 'middle';
    ctx.fillText(sp.name, 30, 104);
    ctx.font = '700 22px "Rajdhani", "Inter", sans-serif';
    ctx.fillStyle = sp.accent;
    ctx.fillText('OFFICIAL PARTNER', 34, 178);
    ctx.fillStyle = sp.fg;
    ctx.font = '600 16px "Inter", sans-serif';
    ctx.fillText('APEX HORIZON RACING SERIES', 34, 204);
    // decorative stripes
    ctx.strokeStyle = sp.accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(34, 34);
    ctx.lineTo(120, 34);
    ctx.stroke();
    // frame
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 8;
    ctx.strokeRect(0, 0, 512, 224);
    return canvasTex(canvas, { anisotropy: 4 });
  });
}

export function plateTexture(text = '47-35') {
  return cached(`plate_${text}`, () => {
    const { canvas, ctx } = makeCanvas(256, 64);
    ctx.fillStyle = '#f4f2ea';
    ctx.fillRect(0, 0, 256, 64);
    const g = ctx.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, 'rgba(255,255,255,0.85)');
    g.addColorStop(1, 'rgba(190,185,170,0.5)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 64);
    // left band
    ctx.fillStyle = '#1846b8';
    ctx.fillRect(0, 0, 22, 64);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 13px "Inter", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('A', 11, 26);
    ctx.fillText('H', 11, 46);
    // text
    ctx.fillStyle = '#15171c';
    let fs = 48;
    ctx.font = `700 ${fs}px "Barlow Condensed", "Inter", sans-serif`;
    while (ctx.measureText(text).width > 208 && fs > 18) {
      fs -= 2;
      ctx.font = `700 ${fs}px "Barlow Condensed", "Inter", sans-serif`;
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 138, 35);
    ctx.strokeStyle = '#1a1c22';
    ctx.lineWidth = 5;
    ctx.strokeRect(2, 2, 252, 60);
    ctx.fillStyle = '#c81e2b';
    ctx.beginPath();
    ctx.arc(24, 54, 3, 0, TAU);
    ctx.fill();
    return canvasTex(canvas, { anisotropy: 4 });
  });
}

export function puffsTexture() {
  return cached('puffs', () => {
    const { canvas, ctx } = makeCanvas(128, 128);
    const rng = new Rng(4242);
    for (let i = 0; i < 16; i++) {
      const x = 64 + rng.range(-24, 24);
      const y = 64 + rng.range(-24, 24);
      const r = rng.range(18, 42);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.42)');
      g.addColorStop(0.55, 'rgba(255,255,255,0.18)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // circular mask falloff
    const img = ctx.getImageData(0, 0, 128, 128);
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        const d = Math.hypot(x - 63.5, y - 63.5) / 63.5;
        const m = smoothstep(1.0, 0.62, d);
        const idx = (y * 128 + x) * 4 + 3;
        img.data[idx] = Math.min(255, img.data[idx] * 1.5 * m);
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvasTex(canvas, { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping });
  });
}

export function glowTexture() {
  return cached('glow', () => {
    const { canvas, ctx } = makeCanvas(128, 128);
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.16, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.4, 'rgba(255,255,255,0.32)');
    g.addColorStop(0.7, 'rgba(255,255,255,0.08)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return canvasTex(canvas, { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping });
  });
}

export function shadowBlobTexture() {
  return cached('blob', () => {
    const { canvas, ctx } = makeCanvas(128, 128);
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, 'rgba(0,0,0,0.62)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.4)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return canvasTex(canvas, { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, linear: true });
  });
}

// soft vertical streak for wet-road light reflections (white, tint via material color)
export function streakTexture() {
  return cached('streak', () => {
    const W = 64;
    const H = 256;
    const { canvas, ctx } = makeCanvas(W, H);
    const img = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) {
      const v = y / (H - 1);
      const along = Math.pow(1 - v, 2.2) * smoothstep(0, 0.12, v + 0.05);
      for (let x = 0; x < W; x++) {
        const u = (x / (W - 1)) * 2 - 1;
        const across = Math.exp(-u * u * 7);
        const a = clamp01(along * across);
        const i = (y * W + x) * 4;
        img.data[i] = 255;
        img.data[i + 1] = 255;
        img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(a * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvasTex(canvas, { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping });
  });
}

// far city silhouette with lights (transparent)
export function skylineTexture({ seed = 1, lit = 0.6, color = '#0a0f18', warm = 0.7 } = {}) {
  return cached(`skyline_${seed}_${lit}_${color}_${warm}`, () => {
    const W = 1024;
    const H = 256;
    const { canvas, ctx } = makeCanvas(W, H);
    const rng = new Rng(seed * 733 + 11);
    let x = 0;
    while (x < W) {
      const bw = rng.range(18, 64);
      const bh = rng.range(40, 200) * (rng.chance(0.18) ? 1.25 : 0.72);
      const top = H - Math.min(H - 8, bh);
      ctx.fillStyle = shade(color, rng.range(-0.15, 0.15));
      ctx.fillRect(x, top, bw - 2, H - top);
      // roof lights / windows
      const cols = Math.max(1, Math.floor((bw - 8) / 6));
      const rows = Math.max(1, Math.floor((H - top - 8) / 8));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (rng.chance(lit * (r > rows * 0.25 ? 1 : 0.35))) {
            ctx.fillStyle = rng.chance(warm)
              ? `rgba(255,${rng.int(180, 215)},${rng.int(90, 150)},${rng.range(0.5, 1)})`
              : `rgba(${rng.int(170, 210)},${rng.int(205, 230)},255,${rng.range(0.4, 0.9)})`;
            ctx.fillRect(x + 4 + c * 6, top + 6 + r * 8, 3, 3);
          }
        }
      }
      if (rng.chance(0.25)) {
        ctx.fillStyle = 'rgba(255,70,60,0.9)';
        ctx.fillRect(x + bw / 2, top - 3, 2, 2);
      }
      x += bw + rng.range(0, 5);
    }
    return canvasTex(canvas, { wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, anisotropy: 2 });
  });
}

// ---------- SKY (equirect) ----------
function dirToCanvas(dir, W, H) {
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const dx = dir[0] / len;
  const dy = dir[1] / len;
  const dz = dir[2] / len;
  const theta = Math.acos(clamp(dy, -1, 1));
  const phi = Math.atan2(dz, -dx);
  let u = phi / TAU;
  u = ((u % 1) + 1) % 1;
  return { x: u * W, y: (theta / Math.PI) * H };
}

const skyCache = new Map();

export function createSky(biome) {
  if (skyCache.has(biome.id)) return skyCache.get(biome.id);
  const W = 1024;
  const H = 512;
  const { canvas, ctx } = makeCanvas(W, H);
  const horizonY = H * 0.5;

  // base gradient
  const g = ctx.createLinearGradient(0, 0, 0, horizonY);
  g.addColorStop(0, biome.skyTop);
  g.addColorStop(0.42, biome.skyMid);
  g.addColorStop(0.86, biome.skyMid);
  g.addColorStop(1, biome.skyHorizon);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, horizonY);
  const g2 = ctx.createLinearGradient(0, horizonY, 0, H);
  g2.addColorStop(0, biome.skyHorizon);
  g2.addColorStop(0.35, shade(biome.skyHorizon, -0.22));
  g2.addColorStop(1, biome.night ? '#02040a' : shade(biome.fogColor, -0.42));
  ctx.fillStyle = g2;
  ctx.fillRect(0, horizonY, W, H - horizonY);

  // stars at night
  if (biome.night) {
    const rng = new Rng(303);
    for (let i = 0; i < 340; i++) {
      const x = rng.range(0, W);
      const y = Math.pow(rng.next(), 1.5) * horizonY * 0.85;
      const a = rng.range(0.15, 0.85);
      const s = rng.range(0.6, 1.6);
      ctx.fillStyle = `rgba(220,230,255,${a})`;
      ctx.fillRect(x, y, s, s);
    }
  }

  // clouds (cylindrical seamless noise, computed at low-res then upscaled)
  if (biome.weather !== 'clear' || biome.sunGlow > 0.5 || biome.id === 'coastal_day') {
    const cl = 256;
    const ch = 128;
    const small = makeCanvas(cl, ch);
    const img = small.ctx.createImageData(cl, ch);
    const isSnow = biome.weather === 'snow';
    const isNight = biome.night;
    const darkC = isNight ? '#18233a' : isSnow ? '#8f9dac' : biome.id === 'sunset_overpass' ? '#75607a' : '#b9c9dc';
    const lightC = isNight ? '#2a3a58' : isSnow ? '#f5f8fb' : biome.id === 'sunset_overpass' ? '#ffbf7d' : '#ffffff';
    const darkRgb = hexToRgb(darkC);
    const lightRgb = hexToRgb(lightC);
    const threshold = isSnow ? 0.34 : biome.id === 'sunset_overpass' ? 0.5 : 0.56;
    const strength = isSnow ? 0.95 : biome.id === 'sunset_overpass' ? 0.85 : 0.62;
    for (let y = 0; y < ch; y++) {
      const v = y / ch;
      const band = smoothstep(0.015, 0.14, v) * (1 - smoothstep(0.36, 0.5, v));
      for (let x = 0; x < cl; x++) {
        const u = x / cl;
        const nx = Math.cos(u * TAU) * 2.1 + 5;
        const nz = Math.sin(u * TAU) * 2.1 + 5;
        const n = fbm(nx * 1.15 + 3, nz * 1.15 + v * 5.0, 5, 17);
        let a = smoothstep(threshold, threshold + 0.26, n) * band * strength;
        if (isSnow) a = Math.max(a, band * 0.55 * smoothstep(0.25, 0.7, fbm(nx * 0.6, nz * 0.6 + v * 2, 3, 5)));
        const mix = clamp01((n - threshold) / 0.35);
        const i = (y * cl + x) * 4;
        img.data[i] = lerp(darkRgb[0], lightRgb[0], mix);
        img.data[i + 1] = lerp(darkRgb[1], lightRgb[1], mix);
        img.data[i + 2] = lerp(darkRgb[2], lightRgb[2], mix);
        img.data[i + 3] = Math.round(clamp01(a) * 255);
      }
    }
    small.ctx.putImageData(img, 0, 0);
    try {
      ctx.filter = 'blur(2.5px)';
    } catch (e) {}
    ctx.drawImage(small.canvas, 0, 0, W, horizonY);
    ctx.drawImage(small.canvas, 0, H - (H * 0.12), W, H * 0.12, 0, horizonY - H * 0.06, W, H * 0.12);
    try {
      ctx.filter = 'none';
    } catch (e) {}
  }

  // sun / moon glow
  const sun = dirToCanvas(biome.sunPos, W, H);
  // duplicate near seam if needed
  for (const dx of [0, -W, W]) {
    const sx = sun.x + dx;
    if (sx < -260 || sx > W + 260) continue;
    const glowR = biome.night ? 90 : biome.id === 'sunset_overpass' ? 300 : 200;
    const gr = ctx.createRadialGradient(sx, sun.y, 0, sx, sun.y, glowR);
    const [r, gg, b] = hexToRgb(biome.sunColor);
    const gi = biome.night ? 0.45 : 0.95;
    gr.addColorStop(0, `rgba(${r},${gg},${b},${0.95 * biome.sunGlow * gi})`);
    gr.addColorStop(0.12, `rgba(${r},${gg},${b},${0.55 * biome.sunGlow * gi})`);
    gr.addColorStop(0.45, `rgba(${r},${gg},${b},${0.16 * biome.sunGlow * gi})`);
    gr.addColorStop(1, `rgba(${r},${gg},${b},0)`);
    ctx.fillStyle = gr;
    ctx.fillRect(sx - glowR, sun.y - glowR, glowR * 2, glowR * 2);
    // core disc
    const dr = biome.night ? 12 : biome.id === 'sunset_overpass' ? 30 : 24;
    const dg = ctx.createRadialGradient(sx, sun.y, 0, sx, sun.y, dr * 2);
    dg.addColorStop(0, biome.night ? 'rgba(240,246,255,1)' : 'rgba(255,252,240,1)');
    dg.addColorStop(0.45, biome.night ? 'rgba(210,225,255,0.7)' : `rgba(${r},${gg},${b},0.95)`);
    dg.addColorStop(1, `rgba(${r},${gg},${b},0)`);
    ctx.fillStyle = dg;
    ctx.fillRect(sx - dr * 2, sun.y - dr * 2, dr * 4, dr * 4);
    if (biome.id === 'sunset_overpass') {
      // warm horizon haze band
      const hg = ctx.createRadialGradient(sx, sun.y, 0, sx, sun.y, 420);
      hg.addColorStop(0, 'rgba(255,170,90,0.42)');
      hg.addColorStop(0.4, 'rgba(255,150,100,0.16)');
      hg.addColorStop(1, 'rgba(255,150,100,0)');
      ctx.save();
      ctx.translate(sx, sun.y);
      ctx.scale(1, 0.35);
      ctx.translate(-sx, -sun.y);
      ctx.fillStyle = hg;
      ctx.fillRect(sx - 460, sun.y - 460, 920, 920);
      ctx.restore();
    }
  }

  const texture = canvasTex(canvas, { wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, anisotropy: 2 });
  texture.wrapT = THREE.ClampToEdgeWrapping;
  const out = { texture, canvas };
  skyCache.set(biome.id, out);
  return out;
}

// Equirect environment canvas for PMREM reflections
export function createEnvCanvas(biome, canvas) {
  const { canvas: c, ctx } = makeCanvas(512, 256);
  if (canvas) {
    ctx.drawImage(canvas, 0, 0, 512, 256);
  } else {
    ctx.fillStyle = biome.skyTop;
    ctx.fillRect(0, 0, 512, 256);
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, biome.skyTop);
    g.addColorStop(1, biome.skyHorizon);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = biome.fogColor;
    ctx.fillRect(0, 128, 512, 128);
  }
  if (biome.night) {
    // city light glow strips near horizon for specular interest
    const rng = new Rng(88);
    for (let i = 0; i < 34; i++) {
      const x = rng.range(0, 512);
      const y = 124 + rng.range(-5, 8);
      const r = rng.range(10, 34);
      const warm = rng.chance(0.65);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, warm ? 'rgba(255,180,90,0.75)' : 'rgba(170,205,255,0.6)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  } else {
    // ground hemisphere tint
    const g = ctx.createLinearGradient(0, 128, 0, 256);
    g.addColorStop(0, shade(biome.fogColor, -0.25));
    g.addColorStop(1, shade(biome.fogColor, -0.6));
    ctx.fillStyle = g;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(0, 128, 512, 128);
    ctx.globalAlpha = 1;
  }
  return c;
}

// studio environment for the garage (bright skylight strips)
export function createStudioEnvCanvas() {
  const { canvas, ctx } = makeCanvas(512, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#5d5f66');
  g.addColorStop(0.48, '#9a9792');
  g.addColorStop(0.5, '#8b8780');
  g.addColorStop(1, '#4a4640');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  // skylight strips overhead
  const drawPanel = (x, y, w, h, a) => {
    const rg = ctx.createRadialGradient(x + w / 2, y + h / 2, 0, x + w / 2, y + h / 2, Math.max(w, h) * 0.75);
    rg.addColorStop(0, `rgba(255,252,244,${a})`);
    rg.addColorStop(0.5, `rgba(255,248,235,${a * 0.55})`);
    rg.addColorStop(1, 'rgba(255,248,235,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(x - w, y - h, w * 3, h * 3);
    ctx.fillStyle = `rgba(255,253,248,${a})`;
    ctx.fillRect(x, y, w, h);
  };
  drawPanel(60, 14, 120, 26, 1.0);
  drawPanel(250, 8, 150, 30, 1.0);
  drawPanel(430, 20, 70, 22, 0.9);
  drawPanel(140, 190, 220, 16, 0.35);
  return canvas;
}

// simple floor concrete with polish marks
export function garageFloorTexture() {
  return cached('garagefloor', () => {
    const { canvas, ctx } = makeCanvas(512, 512);
    const rng = new Rng(21);
    ctx.fillStyle = '#77746e';
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 160; i++) {
      const x = rng.range(0, 512);
      const y = rng.range(0, 512);
      const r = rng.range(20, 110);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const dark = rng.chance(0.55);
      g.addColorStop(0, dark ? 'rgba(20,18,16,0.12)' : 'rgba(255,250,240,0.08)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 6000; i++) {
      ctx.fillStyle = rng.chance(0.5) ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
      ctx.fillRect(rng.range(0, 512), rng.range(0, 512), rng.range(1, 3), rng.range(1, 3));
    }
    // expansion joints
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.fillRect(0, 255, 512, 4);
    ctx.fillRect(255, 0, 4, 512);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(0, 259, 512, 2);
    ctx.fillRect(259, 0, 2, 512);
    return canvasTex(canvas, { anisotropy: 8 });
  });
}

// Soft layered fog banks for the world's volumetric haze planes
export function hazeTexture() {
  return cached('haze', () => {
    const W = 512, H = 128;
    const { canvas, ctx } = makeCanvas(W, H);
    const rng = new Rng(8181);
    for (let i = 0; i < 30; i++) {
      const x = rng.range(0, W);
      const y = rng.range(H * 0.4, H * 0.92);
      const rx = rng.range(60, 170);
      const ry = rng.range(9, 30);
      const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
      g.addColorStop(0, 'rgba(255,255,255,0.28)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.1)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, ry / rx);
      ctx.translate(-x, -y);
      ctx.fillStyle = g;
      ctx.fillRect(x - rx, y - rx, rx * 2, rx * 2);
      ctx.restore();
    }
    const img = ctx.getImageData(0, 0, W, H);
    for (let y = 0; y < H; y++) {
      const fy = smoothstep(0, H * 0.34, y) * smoothstep(H, H * 0.7, y);
      for (let x = 0; x < W; x++) {
        const fx = smoothstep(0, W * 0.14, x) * smoothstep(W, W * 0.86, x);
        const idx = (y * W + x) * 4 + 3;
        img.data[idx] = img.data[idx] * fy * fx;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvasTex(canvas, { wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping });
  });
}
