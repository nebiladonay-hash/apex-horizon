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
    // wait for race phase to become racing / some seconds pass
    const started = Date.now();
    let state = null;
    while (Date.now() - started < 26000) {
      await new Promise((r) => setTimeout(r, 700));
      try {
        state = await page.evaluate(() => {
          const A = window.__APEX__;
          if (!A || !A.race) return { state: A && A.state, race: null };
          const r = A.race;
          const info = A.renderer.renderer.info.render;
          return {
            state: A.state, phase: r.phase, paused: r.paused, t: r.raceTime,
            speed: r.physics.speedKmh, x: r.physics.x, z: r.physics.z,
            calls: info.calls, tris: info.triangles,
            dpr: A.renderer.dprScale, fps: r.fpsAvg,
            diag: (document.querySelector('pre') || {}).textContent || ''
          };
        });
      } catch (err) { state = { err: String(err) }; }
      if (state && state.phase === 'racing' && state.t > 5.5) break;
    }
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
} finally {
  fs.writeFileSync(path.join(outDir, 'smoke-log.txt'), log.join('\n'));
  await browser.close();
}
console.log(`\nTOTAL ERRORS: ${errorCount}`);
