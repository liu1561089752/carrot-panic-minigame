import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const rootDir = path.resolve(import.meta.dirname, '..', '..');
const levelsPath = path.join(rootDir, 'js', 'config', 'levels.js');
const raw = fs.readFileSync(levelsPath, 'utf8');

const transformed = raw
  .replace(/import\s+\{[^}]+\}\s+from\s+['"][^'"]+['"];?/g, '')
  .replace(/export\s+const\s+LEVEL_CONFIGS\s*=/, 'const LEVEL_CONFIGS =')
  .replace(/export\s+function\s+/g, 'function ');

const ctx = { console };
vm.createContext(ctx);
vm.runInContext(`${transformed}\nthis.__LEVEL_CONFIGS__ = LEVEL_CONFIGS;`, ctx);

const levels = ctx.__LEVEL_CONFIGS__;
assert.equal(levels.length, 24, `Expected 24 levels, got ${levels.length}`);

for (let i = 0; i < levels.length; i++) {
  const lv = levels[i];
  assert.equal(lv.id, i + 1, `Level index ${i} should have id ${i + 1}`);
  assert.ok(lv.cols >= 6 && lv.rows >= 6, `Level ${lv.id} grid invalid`);
  assert.ok(Array.isArray(lv.waypoints) && lv.waypoints.length >= 2, `Level ${lv.id} waypoints invalid`);
  assert.ok(Array.isArray(lv.waves) && lv.waves.length >= 3, `Level ${lv.id} waves invalid`);
  if (Array.isArray(lv.relicWaves)) {
    for (const rw of lv.relicWaves) {
      assert.ok(rw >= 1 && rw < lv.waves.length, `Level ${lv.id} relicWave ${rw} out of bounds`);
    }
  }
}

console.log(`[validate:levels] OK: verified all ${levels.length} levels cleanly.`);
