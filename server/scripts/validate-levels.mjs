import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

// This validator is intentionally dependency-free and runs on Node 18+.
// It loads the real config modules in a sandbox (instead of duplicating the
// data here) and then checks the invariants the game actually relies on.

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, '..', '..');

const EXPECTED_LEVEL_COUNT = 24;
// The existing validator required at least 6x6; the upper bounds are sanity
// limits to catch obvious unit/typo mistakes in a portrait mobile grid.
const MIN_GRID_COLS = 6;
const MIN_GRID_ROWS = 6;
const MAX_GRID_COLS = 32;
const MAX_GRID_ROWS = 32;
const MIN_WAYPOINT_COUNT = 2;
// Kept from the previous validator: every level is expected to be a real
// multi-wave level, not a one-wave stub.
const MIN_WAVE_COUNT = 3;

// Must stay in sync with js/entities/obstacle.js (render) and
// js/scenes/battleScene.js (special effects).
const OBSTACLE_TYPES = [
  'mystery_box',
  'bomb_barrel',
  'chest',
  'mushroom',
  'lollipop',
  'cake',
  'ice_barrel',
  'coral',
  'pearl_shell',
  'neonbox',
  'stump',
];
const OBSTACLE_TYPE_SET = new Set(OBSTACLE_TYPES);

const errors = [];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isInteger(value) {
  return typeof value === 'number' && Number.isInteger(value);
}

function hasOwn(target, key) {
  return Object.prototype.hasOwnProperty.call(target, key);
}

function formatValue(value) {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  try {
    return JSON.stringify(value) ?? String(value);
  } catch (error) {
    return String(value);
  }
}

function cellKey(col, row) {
  return `${col},${row}`;
}

function fatalConfigError(message) {
  console.error(`[validate:levels] FAILED: ${message}`);
  process.exit(1);
}

/**
 * Load an ES module from js/config into a vm sandbox.
 * The game's config files use extensionless imports and `export` syntax that
 * Node cannot load directly without a bundler. We strip imports/exports and
 * expose just the named exports this validator needs.
 */
function loadConfigModule(relativePath, exportNames) {
  const filePath = path.join(rootDir, relativePath);
  const source = fs.readFileSync(filePath, 'utf8');
  const transformed = source
    .replace(/^[ \t]*import[\s\S]*?from[ \t]+['"][^'"]+['"];?[ \t]*$/gm, '')
    .replace(/^[ \t]*import[ \t]+['"][^'"]+['"];?[ \t]*$/gm, '')
    .replace(/^[ \t]*export[ \t]+(?=(?:const|let|var|function|class|async[ \t]+function)\b)/gm, '');

  const sandbox = { console };
  vm.createContext(sandbox);
  const script = new vm.Script(
    `${transformed}\n;globalThis.__VALIDATOR_EXPORTS__ = { ${exportNames.join(', ')} };`,
    { filename: filePath },
  );
  script.runInContext(sandbox, { timeout: 5000 });

  const exported = sandbox.__VALIDATOR_EXPORTS__;
  if (!isObject(exported)) {
    throw new Error(`Could not read named exports from ${relativePath}`);
  }
  for (const name of exportNames) {
    if (!hasOwn(exported, name)) {
      throw new Error(`Missing export ${name} in ${relativePath}`);
    }
  }
  return exported;
}

let LEVEL_CONFIGS;
let TOWER_CONFIGS;
let ENEMY_CONFIGS;
let CHAPTER_IDS;
try {
  ({ LEVEL_CONFIGS } = loadConfigModule('js/config/levels.js', ['LEVEL_CONFIGS']));
  ({ TOWER_CONFIGS } = loadConfigModule('js/config/towers.js', ['TOWER_CONFIGS']));
  ({ ENEMY_CONFIGS } = loadConfigModule('js/config/enemies.js', ['ENEMY_CONFIGS']));
  ({ CHAPTER_IDS } = loadConfigModule('js/config/theme.js', ['CHAPTER_IDS']));
} catch (error) {
  fatalConfigError(`could not load configuration sources: ${error && error.message ? error.message : error}`);
}

if (!Array.isArray(LEVEL_CONFIGS)) fatalConfigError('LEVEL_CONFIGS must be an array');
if (!isObject(TOWER_CONFIGS)) fatalConfigError('TOWER_CONFIGS must be an object');
if (!isObject(ENEMY_CONFIGS)) fatalConfigError('ENEMY_CONFIGS must be an object');
if (!Array.isArray(CHAPTER_IDS) || CHAPTER_IDS.length === 0) {
  fatalConfigError('CHAPTER_IDS must be a non-empty array');
}
if (CHAPTER_IDS.some((id) => typeof id !== 'string' || id.length === 0)) {
  fatalConfigError('CHAPTER_IDS must contain non-empty strings');
}
if (new Set(CHAPTER_IDS).size !== CHAPTER_IDS.length) {
  fatalConfigError('CHAPTER_IDS must be unique');
}

const TOWER_IDS = Object.keys(TOWER_CONFIGS);
const ENEMY_IDS = Object.keys(ENEMY_CONFIGS);

function levelLabel(level, index) {
  return isObject(level) && isInteger(level.id) ? level.id : `#${index + 1}`;
}

function validateLevel(level, index) {
  const label = levelLabel(level, index);
  const fail = (field, message) => {
    errors.push(`[level ${label}] ${field}: ${message}`);
  };

  if (!isObject(level)) {
    fail('(entry)', `expected a level object, got ${formatValue(level)}`);
    return null;
  }

  // ---------------- chapter metadata ----------------
  const chapterKnown = typeof level.chapter === 'string' && CHAPTER_IDS.includes(level.chapter);
  if (!chapterKnown) {
    fail('chapter', `expected one of [${CHAPTER_IDS.join(', ')}], got ${formatValue(level.chapter)}`);
  }
  if (!isInteger(level.chapterIndex) || level.chapterIndex < 0 || level.chapterIndex >= CHAPTER_IDS.length) {
    fail('chapterIndex', `expected integer 0..${CHAPTER_IDS.length - 1}, got ${formatValue(level.chapterIndex)}`);
  } else if (chapterKnown) {
    const expected = CHAPTER_IDS.indexOf(level.chapter);
    if (level.chapterIndex !== expected) {
      fail('chapterIndex', `chapter ${formatValue(level.chapter)} maps to chapterIndex ${expected}, got ${level.chapterIndex}`);
    }
  }
  if (!isInteger(level.levelInChapter) || level.levelInChapter < 1) {
    fail('levelInChapter', `expected positive integer, got ${formatValue(level.levelInChapter)}`);
  }

  // ---------------- grid ----------------
  const cols = level.cols;
  const rows = level.rows;
  const colsValid = isInteger(cols) && cols >= MIN_GRID_COLS && cols <= MAX_GRID_COLS;
  const rowsValid = isInteger(rows) && rows >= MIN_GRID_ROWS && rows <= MAX_GRID_ROWS;
  if (!colsValid) {
    fail('cols', `expected integer ${MIN_GRID_COLS}..${MAX_GRID_COLS}, got ${formatValue(cols)}`);
  }
  if (!rowsValid) {
    fail('rows', `expected integer ${MIN_GRID_ROWS}..${MAX_GRID_ROWS}, got ${formatValue(rows)}`);
  }
  const gridValid = colsValid && rowsValid;
  const inBounds = (col, row) => (
    gridValid
    && isInteger(col)
    && isInteger(row)
    && col >= 0
    && col < cols
    && row >= 0
    && row < rows
  );

  // ---------------- waypoints (corner points of the route) ----------------
  const waypoints = level.waypoints;
  let waypointList = null;
  if (!Array.isArray(waypoints)) {
    fail('waypoints', `expected an array of [col, row] points, got ${formatValue(waypoints)}`);
  } else {
    waypointList = waypoints;
    if (waypointList.length < MIN_WAYPOINT_COUNT) {
      fail('waypoints', `expected at least ${MIN_WAYPOINT_COUNT} points, got ${waypointList.length}`);
    }
  }

  // Each entry is { col, row, inBounds } or null when it is not a coordinate pair.
  const waypointPoints = [];
  if (waypointList) {
    for (let i = 0; i < waypointList.length; i++) {
      const point = waypointList[i];
      if (!Array.isArray(point) || point.length !== 2) {
        fail(`waypoints[${i}]`, `expected [col, row] pair, got ${formatValue(point)}`);
        waypointPoints.push(null);
        continue;
      }
      const col = point[0];
      const row = point[1];
      const colIsInt = isInteger(col);
      const rowIsInt = isInteger(row);
      if (!colIsInt) fail(`waypoints[${i}][0]`, `expected integer col, got ${formatValue(col)}`);
      if (!rowIsInt) fail(`waypoints[${i}][1]`, `expected integer row, got ${formatValue(row)}`);
      if (colIsInt && gridValid && (col < 0 || col >= cols)) {
        fail(`waypoints[${i}][0]`, `col ${col} is outside 0..${cols - 1}`);
      }
      if (rowIsInt && gridValid && (row < 0 || row >= rows)) {
        fail(`waypoints[${i}][1]`, `row ${row} is outside 0..${rows - 1}`);
      }
      waypointPoints.push(
        colIsInt && rowIsInt
          ? { col, row, inBounds: inBounds(col, row) }
          : null,
      );
    }
  }

  // ---------------- portals ----------------
  // Fields come from js/entities/enemy.js and js/systems/mapRenderer.js:
  // { fromIndex, toIndex }. A portal warps from waypoint[fromIndex] to
  // waypoint[toIndex]; the segment fromIndex -> fromIndex + 1 is not walked.
  const portals = level.portals;
  const portalFromIndices = new Set();
  let portalCount = 0;
  if (portals !== undefined) {
    if (!Array.isArray(portals)) {
      fail('portals', `expected an array of {fromIndex, toIndex}, got ${formatValue(portals)}`);
    } else {
      portalCount = portals.length;
      for (let i = 0; i < portals.length; i++) {
        const portal = portals[i];
        const field = `portals[${i}]`;
        if (!isObject(portal)) {
          fail(field, `expected object {fromIndex, toIndex}, got ${formatValue(portal)}`);
          continue;
        }
        const fromIndex = portal.fromIndex;
        const toIndex = portal.toIndex;
        const fromIsInt = isInteger(fromIndex);
        const toIsInt = isInteger(toIndex);

        if (!fromIsInt) fail(`${field}.fromIndex`, `expected integer waypoint index, got ${formatValue(fromIndex)}`);
        if (!toIsInt) fail(`${field}.toIndex`, `expected integer waypoint index, got ${formatValue(toIndex)}`);

        if (fromIsInt) {
          if (waypointList && (fromIndex < 0 || fromIndex > waypointList.length - 2)) {
            fail(`${field}.fromIndex`, `expected 0..${waypointList.length - 2} (cannot teleport from the last/carrot point), got ${fromIndex}`);
          }
          if (portalFromIndices.has(fromIndex)) {
            fail(`${field}.fromIndex`, `duplicate portal entry fromIndex ${fromIndex}`);
          } else {
            portalFromIndices.add(fromIndex);
          }
        }
        if (toIsInt && waypointList && (toIndex < 0 || toIndex > waypointList.length - 1)) {
          fail(`${field}.toIndex`, `expected 0..${waypointList.length - 1}, got ${toIndex}`);
        }
        if (fromIsInt && toIsInt && toIndex <= fromIndex) {
          fail(`${field}.toIndex`, `expected > fromIndex ${fromIndex} (forward only), got ${toIndex}`);
        }
      }
    }
  }

  // ---------------- path continuity ----------------
  // Waypoints are corner points. Between corners the route may span several
  // cells, but every non-portal segment must be axis-aligned (horizontal or
  // vertical). Portal segments are exceptions: they are instant warps.
  if (waypointList) {
    for (let i = 0; i < waypointList.length - 1; i++) {
      if (portalFromIndices.has(i)) continue;
      const a = waypointPoints[i];
      const b = waypointPoints[i + 1];
      if (!a || !b) continue; // malformed points were already reported
      const dc = b.col - a.col;
      const dr = b.row - a.row;
      const field = `waypoints[${i}]->waypoints[${i + 1}]`;
      if (dc === 0 && dr === 0) {
        fail(field, `consecutive waypoints share cell (${a.col},${a.row})`);
      } else if (dc !== 0 && dr !== 0) {
        fail(field, `segment must be horizontal or vertical (orthogonal), got (${a.col},${a.row}) -> (${b.col},${b.row}); add a portal if this is meant to teleport`);
      }
    }
  }

  // Reproduce MapRenderer's pathCells so occupancy checks cover every cell the
  // rendered route crosses. All waypoints themselves are always path cells.
  const pathCells = new Set();
  for (const point of waypointPoints) {
    if (point && point.inBounds) pathCells.add(cellKey(point.col, point.row));
  }
  if (waypointList) {
    for (let i = 0; i < waypointList.length - 1; i++) {
      const a = waypointPoints[i];
      const b = waypointPoints[i + 1];
      if (!a || !b || !a.inBounds || !b.inBounds) continue;
      pathCells.add(cellKey(a.col, a.row));
      pathCells.add(cellKey(b.col, b.row));
      if (portalFromIndices.has(i)) continue;
      // Only orthogonal segments are traced. A diagonal segment is already an
      // error (above) and must not be walked: stepping both axes at once can
      // never converge and would hang the validator.
      if (a.col === b.col) {
        const step = Math.sign(b.row - a.row);
        let row = a.row;
        while (row !== b.row) {
          row += step;
          pathCells.add(cellKey(a.col, row));
        }
      } else if (a.row === b.row) {
        const step = Math.sign(b.col - a.col);
        let col = a.col;
        while (col !== b.col) {
          col += step;
          pathCells.add(cellKey(col, a.row));
        }
      }
    }
  }

  // ---------------- wifi tiles (tower slots) ----------------
  // level.wifiTiles is [[col, row], ...]; a tower built there gets +35% fire
  // rate. It must therefore be a real in-bounds buildable cell.
  const wifiTiles = level.wifiTiles;
  const wifiCells = new Map();
  let wifiCount = 0;
  if (wifiTiles !== undefined) {
    if (!Array.isArray(wifiTiles)) {
      fail('wifiTiles', `expected an array of [col, row] points, got ${formatValue(wifiTiles)}`);
    } else {
      wifiCount = wifiTiles.length;
      for (let i = 0; i < wifiTiles.length; i++) {
        const tile = wifiTiles[i];
        const field = `wifiTiles[${i}]`;
        if (!Array.isArray(tile) || tile.length !== 2) {
          fail(field, `expected [col, row] pair, got ${formatValue(tile)}`);
          continue;
        }
        const col = tile[0];
        const row = tile[1];
        if (!isInteger(col)) fail(`${field}[0]`, `expected integer col, got ${formatValue(col)}`);
        if (!isInteger(row)) fail(`${field}[1]`, `expected integer row, got ${formatValue(row)}`);
        if (!inBounds(col, row)) {
          if (isInteger(col) && gridValid && (col < 0 || col >= cols)) {
            fail(`${field}[0]`, `col ${col} is outside 0..${cols - 1}`);
          }
          if (isInteger(row) && gridValid && (row < 0 || row >= rows)) {
            fail(`${field}[1]`, `row ${row} is outside 0..${rows - 1}`);
          }
          continue;
        }
        const key = cellKey(col, row);
        if (wifiCells.has(key)) {
          fail(field, `duplicate wifi tile cell (${col},${row}); already wifiTiles[${wifiCells.get(key)}]`);
        } else {
          wifiCells.set(key, i);
        }
        if (pathCells.has(key)) {
          fail(field, `cell (${col},${row}) is on the path (including spawn/carrot cells) and cannot be a wifi tower slot`);
        }
      }
    }
  }

  // ---------------- obstacles ----------------
  const obstacles = level.obstacles;
  const obstacleCells = new Map();
  let obstacleCount = 0;
  if (!Array.isArray(obstacles)) {
    fail('obstacles', `expected an array of obstacle objects, got ${formatValue(obstacles)}`);
  } else {
    obstacleCount = obstacles.length;
    for (let i = 0; i < obstacles.length; i++) {
      const obstacle = obstacles[i];
      const field = `obstacles[${i}]`;
      if (!isObject(obstacle)) {
        fail(field, `expected object {col, row, type, hp, reward}, got ${formatValue(obstacle)}`);
        continue;
      }

      const col = obstacle.col;
      const row = obstacle.row;
      if (!isInteger(col)) fail(`${field}.col`, `expected integer col, got ${formatValue(col)}`);
      if (!isInteger(row)) fail(`${field}.row`, `expected integer row, got ${formatValue(row)}`);
      if (isInteger(col) && gridValid && (col < 0 || col >= cols)) {
        fail(`${field}.col`, `col ${col} is outside 0..${cols - 1}`);
      }
      if (isInteger(row) && gridValid && (row < 0 || row >= rows)) {
        fail(`${field}.row`, `row ${row} is outside 0..${rows - 1}`);
      }

      if (inBounds(col, row)) {
        const key = cellKey(col, row);
        if (obstacleCells.has(key)) {
          fail(`${field}.col/row`, `cell (${col},${row}) is already occupied by obstacles[${obstacleCells.get(key)}]`);
        } else {
          obstacleCells.set(key, i);
        }
        if (pathCells.has(key)) {
          fail(`${field}.col/row`, `cell (${col},${row}) is on the path (including spawn/carrot cells) and cannot hold an obstacle`);
        }
        if (wifiCells.has(key)) {
          fail(`${field}.col/row`, `cell (${col},${row}) is also wifiTiles[${wifiCells.get(key)}]; obstacles cannot occupy wifi tower slots`);
        }
      }

      if (typeof obstacle.type !== 'string' || !OBSTACLE_TYPE_SET.has(obstacle.type)) {
        fail(`${field}.type`, `unknown obstacle type ${formatValue(obstacle.type)}; expected one of [${OBSTACLE_TYPES.join(', ')}]`);
      }
      if (!isInteger(obstacle.hp) || obstacle.hp <= 0) {
        fail(`${field}.hp`, `expected positive integer, got ${formatValue(obstacle.hp)}`);
      }
      if (!isInteger(obstacle.reward) || obstacle.reward < 0) {
        fail(`${field}.reward`, `expected non-negative integer, got ${formatValue(obstacle.reward)}`);
      }
    }
  }

  // At least one cell must remain where a tower can be built. This mirrors the
  // placement check in js/scenes/battleScene.js:
  // !isPathCell && !getTowerAt && !getObstacleAt (wifi tiles are buildable).
  let buildableCells = 0;
  if (gridValid) {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const key = cellKey(col, row);
        if (!pathCells.has(key) && !obstacleCells.has(key)) buildableCells++;
      }
    }
    if (buildableCells === 0) {
      fail('buildableCells', `no buildable cell (non-path, non-obstacle) remains in the ${cols}x${rows} grid`);
    }
  }

  // ---------------- waves ----------------
  const waves = level.waves;
  const enemiesPerWave = [];
  let waveCount = 0;
  if (!Array.isArray(waves)) {
    fail('waves', `expected a non-empty array of waves, got ${formatValue(waves)}`);
  } else {
    waveCount = waves.length;
    if (waves.length < MIN_WAVE_COUNT) {
      fail('waves', `expected at least ${MIN_WAVE_COUNT} waves (non-empty), got ${waves.length}`);
    }
    for (let waveIndex = 0; waveIndex < waves.length; waveIndex++) {
      const groups = waves[waveIndex];
      const field = `waves[${waveIndex}]`;
      if (!Array.isArray(groups)) {
        fail(field, `expected a non-empty array of enemy groups, got ${formatValue(groups)}`);
        enemiesPerWave.push(null);
        continue;
      }
      if (groups.length === 0) {
        fail(field, 'wave has no enemy groups (must be non-empty)');
        enemiesPerWave.push(null);
        continue;
      }

      let waveEnemies = 0;
      let countsValid = true;
      for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
        const group = groups[groupIndex];
        const groupField = `waves[${waveIndex}][${groupIndex}]`;
        if (!isObject(group)) {
          fail(groupField, `expected object {type, count, interval}, got ${formatValue(group)}`);
          countsValid = false;
          continue;
        }
        if (typeof group.type !== 'string' || !hasOwn(ENEMY_CONFIGS, group.type)) {
          fail(`${groupField}.type`, `unknown enemy type ${formatValue(group.type)}; expected one of [${ENEMY_IDS.join(', ')}]`);
        }
        if (!isInteger(group.count) || group.count <= 0) {
          fail(`${groupField}.count`, `expected positive integer, got ${formatValue(group.count)}`);
          countsValid = false;
        } else {
          waveEnemies += group.count;
        }
        if (!(typeof group.interval === 'number' && Number.isFinite(group.interval) && group.interval > 0)) {
          fail(`${groupField}.interval`, `expected positive finite number, got ${formatValue(group.interval)}`);
        }
      }
      enemiesPerWave.push(countsValid ? waveEnemies : null);
    }
  }

  const waveEnemyTotals = enemiesPerWave.filter((value) => typeof value === 'number');
  const minEnemiesPerWave = waveEnemyTotals.length ? Math.min(...waveEnemyTotals) : null;
  const maxEnemiesPerWave = waveEnemyTotals.length ? Math.max(...waveEnemyTotals) : null;
  const totalEnemies = waveEnemyTotals.reduce((sum, value) => sum + value, 0);

  // ---------------- allowed towers ----------------
  const allowedTowers = level.allowedTowers;
  if (allowedTowers !== undefined) {
    if (!Array.isArray(allowedTowers)) {
      fail('allowedTowers', `expected an array of tower ids, got ${formatValue(allowedTowers)}`);
    } else {
      if (allowedTowers.length === 0) {
        fail('allowedTowers', 'expected at least one tower id, got an empty array');
      }
      const seenTowers = new Map();
      for (let i = 0; i < allowedTowers.length; i++) {
        const towerId = allowedTowers[i];
        if (typeof towerId !== 'string' || !hasOwn(TOWER_CONFIGS, towerId)) {
          fail(`allowedTowers[${i}]`, `unknown tower ${formatValue(towerId)}; expected one of [${TOWER_IDS.join(', ')}]`);
          continue;
        }
        if (seenTowers.has(towerId)) {
          fail(`allowedTowers[${i}]`, `duplicate tower ${formatValue(towerId)}; already allowedTowers[${seenTowers.get(towerId)}]`);
        } else {
          seenTowers.set(towerId, i);
        }
      }
    }
  }

  // ---------------- relic waves ----------------
  // js/scenes/battleScene.js triggers a relic after a cleared wave when the
  // 1-based cleared-wave count is in level.relicWaves. Therefore valid values
  // are 1..waves.length (inclusive), and duplicates would be meaningless.
  const relicWaves = level.relicWaves;
  if (relicWaves !== undefined) {
    if (!Array.isArray(relicWaves)) {
      fail('relicWaves', `expected an array of wave numbers, got ${formatValue(relicWaves)}`);
    } else {
      const waveCountKnown = Array.isArray(waves);
      const range = waveCountKnown ? `1..${waves.length}` : '1..waves.length';
      const seenRelicWaves = new Map();
      for (let i = 0; i < relicWaves.length; i++) {
        const relicWave = relicWaves[i];
        if (!isInteger(relicWave)) {
          fail(`relicWaves[${i}]`, `expected integer wave number, got ${formatValue(relicWave)}`);
          continue;
        }
        if (relicWave < 1 || (waveCountKnown && relicWave > waves.length)) {
          fail(`relicWaves[${i}]`, `wave ${relicWave} is outside ${range}`);
        }
        if (seenRelicWaves.has(relicWave)) {
          fail(`relicWaves[${i}]`, `duplicate relic wave ${relicWave}; already relicWaves[${seenRelicWaves.get(relicWave)}]`);
        } else {
          seenRelicWaves.set(relicWave, i);
        }
      }
    }
  }

  // ---------------- economy ----------------
  if (!isInteger(level.startGold) || level.startGold <= 0) {
    fail('startGold', `expected positive integer, got ${formatValue(level.startGold)}`);
  }
  if (!isInteger(level.carrotHp) || level.carrotHp <= 0) {
    fail('carrotHp', `expected positive integer, got ${formatValue(level.carrotHp)}`);
  }

  return {
    id: level.id,
    chapter: level.chapter,
    cols,
    rows,
    waveCount,
    minEnemiesPerWave,
    maxEnemiesPerWave,
    totalEnemies,
    obstacleCount,
    wifiCount,
    portalCount,
    buildableCells,
  };
}

// ---------------------------------------------------------------------------
// Global checks and per-level orchestration
// ---------------------------------------------------------------------------

const chapterGroups = new Map(CHAPTER_IDS.map((chapter) => [chapter, []]));
const seenIds = new Map();
const stats = [];

if (LEVEL_CONFIGS.length !== EXPECTED_LEVEL_COUNT) {
  errors.push(`[levels] LEVEL_CONFIGS.length: expected ${EXPECTED_LEVEL_COUNT} levels, got ${LEVEL_CONFIGS.length}`);
}

for (let index = 0; index < LEVEL_CONFIGS.length; index++) {
  const level = LEVEL_CONFIGS[index];
  const label = levelLabel(level, index);

  if (isObject(level)) {
    // ids must be unique and form exactly 1..N in array order.
    if (!isInteger(level.id)) {
      errors.push(`[level ${label}] id: expected integer ${index + 1}, got ${formatValue(level.id)}`);
    } else {
      if (level.id !== index + 1) {
        errors.push(`[level ${label}] id: expected ${index + 1} at array index ${index}, got ${level.id}`);
      }
      if (seenIds.has(level.id)) {
        errors.push(`[level ${label}] id: duplicate id ${level.id}; first seen at array index ${seenIds.get(level.id)}, repeated at ${index}`);
      } else {
        seenIds.set(level.id, index);
      }
    }

    if (
      typeof level.chapter === 'string'
      && chapterGroups.has(level.chapter)
      && isInteger(level.levelInChapter)
    ) {
      chapterGroups.get(level.chapter).push({ label, levelInChapter: level.levelInChapter });
    }
  }

  const stat = validateLevel(level, index);
  if (stat) stats.push(stat);
}

// levelInChapter must run 1..count within each chapter, ordered by level id.
for (const [chapter, entries] of chapterGroups) {
  if (entries.length === 0) {
    errors.push(`[levels] chapters.${chapter}: chapter has no levels`);
    continue;
  }
  const seenNumbers = new Map();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const expected = i + 1;
    if (entry.levelInChapter !== expected) {
      errors.push(`[level ${entry.label}] levelInChapter: expected ${expected} in chapter ${chapter}, got ${entry.levelInChapter}`);
    }
    if (seenNumbers.has(entry.levelInChapter)) {
      errors.push(`[level ${entry.label}] levelInChapter: duplicate ${entry.levelInChapter} in chapter ${chapter}; first used by level ${seenNumbers.get(entry.levelInChapter)}`);
    } else {
      seenNumbers.set(entry.levelInChapter, entry.label);
    }
  }
}

if (errors.length > 0) {
  console.error(`[validate:levels] FAILED: ${errors.length} configuration error(s):`);
  for (const error of errors) {
    console.error(`  - ${error}`);
  }
  process.exitCode = 1;
} else {
  const totals = stats.reduce((accumulator, stat) => ({
    waves: accumulator.waves + stat.waveCount,
    enemies: accumulator.enemies + stat.totalEnemies,
    obstacles: accumulator.obstacles + stat.obstacleCount,
    wifi: accumulator.wifi + stat.wifiCount,
    portals: accumulator.portals + stat.portalCount,
    buildable: accumulator.buildable + stat.buildableCells,
  }), { waves: 0, enemies: 0, obstacles: 0, wifi: 0, portals: 0, buildable: 0 });

  // Per-level summary for CI logs. Enemy numbers are configured spawn counts
  // (sum of group.count), not runtime counts after pudding splitting.
  const headers = ['id', 'chapter', 'grid', 'waves', 'enemies/wave', 'spawns', 'obstacles', 'wifi', 'portals', 'buildable'];
  const tableRows = stats.map((stat) => [
    String(stat.id),
    String(stat.chapter),
    `${stat.cols}x${stat.rows}`,
    String(stat.waveCount),
    stat.minEnemiesPerWave === null
      ? '-'
      : `${stat.minEnemiesPerWave}-${stat.maxEnemiesPerWave}`,
    String(stat.totalEnemies),
    String(stat.obstacleCount),
    String(stat.wifiCount),
    String(stat.portalCount),
    String(stat.buildableCells),
  ]);

  const widths = headers.map((header, column) => Math.max(
    header.length,
    ...tableRows.map((row) => row[column].length),
  ));
  const formatRow = (cells) => cells
    .map((cell, column) => cell.padEnd(widths[column]))
    .join('  ')
    .trimEnd();

  console.log('[validate:levels] Level configuration summary (configured spawn counts; pudding split children not included):');
  console.log(formatRow(headers));
  console.log(formatRow(widths.map((width) => '-'.repeat(width))));
  for (const row of tableRows) console.log(formatRow(row));
  console.log(
    `[validate:levels] Totals: levels=${stats.length} chapters=${CHAPTER_IDS.length} waves=${totals.waves} `
    + `enemySpawns=${totals.enemies} obstacles=${totals.obstacles} wifiTiles=${totals.wifi} `
    + `portals=${totals.portals} buildableCells=${totals.buildable}`,
  );
  console.log(`[validate:levels] OK: verified all ${stats.length} levels cleanly.`);
}
