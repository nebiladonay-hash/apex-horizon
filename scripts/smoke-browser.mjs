// Headless Chrome smoke test: loads the game, auto-starts a race, captures console
// errors (including WebGL shader compile logs) and screenshots for visual review.
// Usage: node scripts/smoke-browser.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const outDir = process.argv[2] || '/tmp/apex-smoke';
fs.mkdirSync(outDir, { recursive: true });

const BASE = process.env.SMOKE_URL || 'http://127.0.0.1:8080/index.html';
const SCENARIOS = (process.env.SMOKE_SCENARIOS || 'sunset_overpass:rival,coastal_day:rival,metro_night:rival').split(',');

function findChrome() {
  const cands = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const c of cands) if (fs.existsSync(c)) return c;
  try { return execSync('which google-chrome chromium chromium-browser 2>/dev/null').toString().trim().split('\n')[0]; } catch { return null; }
}

const exe = findChrome();
if (!exe) { console.error('no chrome binary found'); process.exit(2); }
console.log('chrome:', exe);

const browser = await puppeteer.launch({
  executablePath: exe,
  headless: true,
  args: [
    '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
    '--enable-webgl', '--window-size=1280,720', '--hide-scrollbars'
  ],
});

const log = [];
const logLine = (s) => { log.push(s); console.log(s); };
let errorCount = 0;

try {
  for (const sc of SCENARIOS) {
    const [biome, mode] = sc.split(':');
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const errors = [];
    page.on('console', (msg) => {
      const t = msg.text();
      if (msg.type() === 'error' || /Shader Error|WebGL|GLSL|ERROR:/i.test(t)) {
        errors.push(t);
        errorCount++;
      }
    });
    page.on('pageerror', (err) => { errors.push('PAGEERROR ' + (err && err.stack || err)); errorCount++; });

    const url = `${BASE}?debug=1&race=${biome}&mode=${mode}&drive=1&clean=1`;
    logLine(`\n=== scenario ${biome}:${mode} -> ${url}`);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    // wait until the race object exists (boot + loading + constructor)
    const started = Date.now();
    while (Date.now() - started < 20000) {
      await new Promise((r) => setTimeout(r, 300));
      const ready = await page.evaluate(() => !!(window.__APEX__ && window.__APEX__.race && window.__APEX__.state === 'race')).catch(() => false);
      if (ready) break;
    }
    // Pump frames deterministically (headless rAF can be throttled): countdown + ~6s of full-throttle driving.
    const state = await page.evaluate(() => {
      const A = window.__APEX__;
      const r = A && A.race;
      if (!r) return { state: A && A.state, race: null };
      try {
        r.input.keys.add('KeyW');
        for (let i = 0; i < 720; i++) {
          r.update(1 / 60);
          if (r.phase === 'racing' && r.raceTime > 6.0) break;
          if (!Number.isFinite(r.physics.x + r.physics.z + r.physics.u)) return { err: 'NaN physics at frame ' + i };
        }
        r.render();
        const info = A.renderer.renderer.info.render;
        return {
          state: A.state, phase: r.phase, paused: r.paused, t: +r.raceTime.toFixed(2),
          speed: +r.physics.speedKmh.toFixed(1), x: +r.physics.x.toFixed(2), z: +r.physics.z.toFixed(1),
          calls: info.calls, tris: info.triangles, dpr: A.renderer.dprScale,
          frame: r.frame, target: A.renderer.renderer.getRenderTarget() ? 'rt' : 'screen'
        };
      } catch (err) { return { err: String(err && err.stack || err) }; }
    });
    await new Promise((r) => setTimeout(r, 250));
    logLine('state: ' + JSON.stringify(state));
    const shot = path.join(outDir, `smoke-${biome}.png`);
    await page.screenshot({ path: shot });
    logLine('screenshot: ' + shot);
    if (errors.length) {
      logLine(`errors (${errors.length}):`);
      for (const e of errors.slice(0, 12)) logLine('----- ' + e.slice(0, 5000));
    } else logLine('no console errors');
    await page.close();
  }

  // ---- title + garage UI pass ----
  {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const errors = [];
    page.on('console', (msg) => {
      const t = msg.text();
      if (msg.type() === 'error' || /Shader Error|WebGL|GLSL|ERROR:/i.test(t)) { errors.push(t); errorCount++; }
    });
    page.on('pageerror', (err) => { errors.push('PAGEERROR ' + (err && err.stack || err)); errorCount++; });
    logLine('\n=== ui pass (title, garage)');
    await page.goto(`${BASE}?debug=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      await new Promise((r) => setTimeout(r, 300));
      const ok = await page.evaluate(() => !!(window.__APEX__ && window.__APEX__.state === 'title' && window.__APEX__.garage)).catch(() => false);
      if (ok) break;
    }
    const uiRender = async (frames) => page.evaluate((n) => {
      const A = window.__APEX__;
      if (!A.garage) return { err: 'no garage' };
      try {
        for (let i = 0; i < n; i++) A.garage.update(1 / 60);
        A.renderer.render(A.garage.scene, A.garage.camera, { exposure: 1.06, bloomStrength: 0.52, bloomThreshold: 0.82, bloomRadius: 0.7, speedBlur: 0, vignette: 0.34, time: A.garage.time, delta: 0.016 });
        return { state: A.state, active: A.garage.active, uiOpen: A.garage.uiOpen, cam: A.garage.camera.position.toArray().map((v) => +v.toFixed(2)) };
      } catch (err) { return { err: String(err && err.stack || err) }; }
    }, frames);
    const tState = await uiRender(40);
    await new Promise((r) => setTimeout(r, 250));
    const shotT = path.join(outDir, 'smoke-title.png');
    await page.screenshot({ path: shotT });
    logLine('title: ' + JSON.stringify(tState));
    logLine('screenshot: ' + shotT);
    await page.evaluate(() => { document.getElementById('btnGarage')?.click(); });
    const t1 = Date.now();
    while (Date.now() - t1 < 8000) {
      await new Promise((r) => setTimeout(r, 300));
      const ok = await page.evaluate(() => window.__APEX__.state === 'garage').catch(() => false);
      if (ok) break;
    }
    await new Promise((r) => setTimeout(r, 400));
    const gState = await uiRender(70);
    await new Promise((r) => setTimeout(r, 250));
    const shotG = path.join(outDir, 'smoke-garage.png');
    await page.screenshot({ path: shotG });
    logLine('garage: ' + JSON.stringify(gState));
    logLine('screenshot: ' + shotG);
    if (errors.length) {
      logLine(`errors (${errors.length}):`);
      for (const e of errors.slice(0, 12)) logLine('----- ' + e.slice(0, 5000));
    } else logLine('no console errors');
    await page.close();
  }
} finally {
  fs.writeFileSync(path.join(outDir, 'smoke-log.txt'), log.join('\n'));
  await browser.close();
}
console.log(`\nTOTAL ERRORS: ${errorCount}`);
