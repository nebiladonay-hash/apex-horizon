// APEX HORIZON — static sanity checks (syntax, shell references, offline precache)
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const fail = (msg) => { failed++; console.error('FAIL  ' + msg); };
const ok = (msg) => console.log('ok    ' + msg);

const walk = (dir, out = []) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
};

const jsFiles = [
  ...walk(join(root, 'src')),
  ...walk(join(root, 'scripts')).filter((f) => !f.endsWith('check.mjs')),
  join(root, 'server.js'),
  join(root, 'sw.js')
].filter((f) => f.endsWith('.js') || f.endsWith('.mjs'));

for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    fail(`syntax: ${relative(root, file)}\n${err.stderr?.toString() || err.message}`);
  }
}
if (!failed) ok(`${jsFiles.length} JS files pass syntax check`);

const index = readFileSync(join(root, 'index.html'), 'utf8');
const refs = [...index.matchAll(/(?:src|href)="(\.\/[^"#?]+|css\/[^"#?]+|src\/[^"#?]+|manifest\.webmanifest)"/g)].map((m) => m[1]);
for (const ref of new Set(refs)) {
  if (!existsSync(join(root, ref))) fail(`index.html references missing ${ref}`);
}
const imports = new Set();
for (const file of jsFiles) {
  if (file.endsWith('check.mjs')) continue;
  const code = readFileSync(file, 'utf8');
  for (const m of code.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const target = join(dirname(file), m[1]);
    if (!existsSync(target)) fail(`${relative(root, file)} imports missing ${m[1]}`);
    imports.add(relative(root, target));
  }
}
ok('module imports resolve');

const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const coreBlock = sw.match(/const CORE = \[([\s\S]*?)\];/);
if (!coreBlock) fail('sw.js CORE list not found');
else {
  const entries = [...coreBlock[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((e) => e !== './');
  for (const e of entries) {
    if (!existsSync(join(root, e))) fail(`sw.js precache missing file ${e}`);
  }
  for (const imp of imports) {
    if (imp.startsWith('vendor/')) continue;
    if (!entries.includes('./' + imp)) fail(`sw.js precache missing module ${imp}`);
  }
  ok(`${entries.length} precached offline assets exist`);
}

const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
for (const icon of manifest.icons || []) {
  if (!existsSync(join(root, icon.src.replace(/^\.\//, '')))) fail(`manifest icon missing ${icon.src}`);
}
ok('manifest icons exist');

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nAll checks passed.');
