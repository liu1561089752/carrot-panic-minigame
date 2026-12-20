import { SCREEN_WIDTH, SCREEN_HEIGHT, HUD_TOP, SAFE_BOTTOM } from '../render';
import { PALETTE, CHAPTER_THEMES, FONT_FAMILY } from '../config/theme';
import { LEVEL_CONFIGS } from '../config/levels';
import { TOWER_CONFIGS, TOWER_LIST } from '../config/towers';
import { ENEMY_CONFIGS } from '../config/enemies';
import { RELIC_POOL } from '../config/relics';
import {
  roundRectPath,
  drawCartoonCard,
  drawJellyButton,
  drawResourcePill,
  drawCoinIcon,
  drawHeartIcon,
  drawOutlinedText,
  drawRibbonHeader,
  drawStarIcon,
  drawMiniCarrotIcon,
  pointInRect,
} from '../ui/kit';
import {
  drawPauseIcon,
  drawSnowflakeIcon,
  drawBombIcon,
  drawBoltIcon,
  drawRelicIcon,
  drawPlayIcon,
  drawRefreshIcon,
  drawHomeIcon,
  drawTvAdIcon,
  drawCrownIcon,
} from '../ui/icons';
import MapRenderer from '../systems/mapRenderer';
import ParticleSystem from '../systems/particleSystem';
import Carrot, { drawCarrotCharacter, getSkinConfig } from '../entities/carrot';
import Obstacle from '../entities/obstacle';
import Enemy from '../entities/enemy';
import Tower, { drawTowerSprite } from '../entities/tower';
import { Projectile, VisualArc } from '../entities/projectile';
import { formatNetworkError } from '../core/network';

export default class BattleScene {
  constructor(levelId, databus, network, adManager, audio, onExitHome, onNextLevel, opts) {
    this.databus = databus;
    this.network = network;
    this.adManager = adManager;
    this.audio = audio;
    this.onExitHome = onExitHome;
    this.onNextLevel = onNextLevel;
    this.isEndless = Boolean(opts && opts.endless);

    const baseId = this.isEndless ? LEVEL_CONFIGS.length : levelId;
    this.level = LEVEL_CONFIGS[0];
    for (let i = 0; i < LEVEL_CONFIGS.length; i++) {
      if (LEVEL_CONFIGS[i].id === baseId) {
        this.level = LEVEL_CONFIGS[i];
        break;
      }
    }
    this.theme = CHAPTER_THEMES[this.level.chapter] || CHAPTER_THEMES.meadow;

    this.topBarY = HUD_TOP;
    this.topBarH = 38;
    this.actionBarY = this.topBarY + this.topBarH + 8;
    this.actionBarH = 34;
    this.dockH = 74;
    this.dockY = SCREEN_HEIGHT - SAFE_BOTTOM - this.dockH - 6;

    const availW = SCREEN_WIDTH - 20;
    const availH = this.dockY - (this.actionBarY + this.actionBarH + 10);
    this.cellSize = Math.floor(Math.min(availW / this.level.cols, availH / this.level.rows));
    const boardW = this.cellSize * this.level.cols;
    const boardH = this.cellSize * this.level.rows;
    this.boardRect = {
      x: Math.round((SCREEN_WIDTH - boardW) / 2),
      y: Math.round(this.actionBarY + this.actionBarH + 6 + (availH - boardH) / 2),
      w: boardW,
      h: boardH,
    };

    this.mapRenderer = new MapRenderer(this.level, this.boardRect, this.cellSize);
    this.particles = new ParticleSystem();

    const activeSkinId = this.databus.getActiveBattleSkinId ? this.databus.getActiveBattleSkinId() : this.databus.save.equippedSkin;
    const skin = getSkinConfig(activeSkinId);
    this.databus.trialSkinId = null;
    this.skin = skin;

    const endlessBuff = (this.isEndless && this.network && this.network.weeklyBuff) ? this.network.weeklyBuff : null;
    this.gold = (this.isEndless ? 720 : this.level.startGold) + (skin.bonusGold || 0) + (endlessBuff && endlessBuff.bonusGold ? endlessBuff.bonusGold : 0);
    this.speedMult = 1;
    this.paused = false;
    this.time = 0;
    this.shakeTimer = 0;

    this.mods = {
      damageMult: 1,
      fireRateMult: endlessBuff && endlessBuff.fireRateMult ? endlessBuff.fireRateMult : 1,
      rangeMult: 1 + (skin.rangeBonus || 0),
      obstacleDmgMult: 1,
      obstacleBonusGold: 0,
      slowVulnBonus: 0,
      extraChains: 0,
      auraRangeBonus: 0,
      doubleCoinChance: 0,
      critChance: 0,
      heavyTowerBonus: 0,
      costDiscount: 1,
      skillCooldownMult: 1,
      rageActive: false,
      towerTech: this.databus.save.towerTech,
    };
    this.pickedRelics = [];
    this.relicStacks = {};

    const endWp = this.level.waypoints[this.level.waypoints.length - 1];
    this.carrot = new Carrot(endWp[0], endWp[1], this.level.carrotHp, skin.id);

    this.obstacles = [];
    for (let i = 0; i < this.level.obstacles.length; i++) {
      const obs = new Obstacle(this.level.obstacles[i]);
      const p = this.gridToPx(obs.col, obs.row);
      obs.px = p.x;
      obs.py = p.y;
      this.obstacles.push(obs);
    }

    if (this.databus.pendingStartSupply) {
      this.databus.pendingStartSupply = false;
      this.gold += 100;
      const startPool = RELIC_POOL.filter((r) => r.id !== 'cold_wave');
      const bonusRelic = startPool[Math.floor(Math.random() * startPool.length)] || RELIC_POOL[0];
      if (bonusRelic) {
        this.pickedRelics.push(bonusRelic);
        this.relicStacks[bonusRelic.id] = (this.relicStacks[bonusRelic.id] || 0) + 1;
        bonusRelic.apply(this.mods, this);
        this.particles.showBanner(`开局补给: +100G & ${bonusRelic.title}!`, 2.0);
      }
    } else if (endlessBuff) {
      this.particles.showBanner(endlessBuff.title, 2.0);
    }

    this.towers = [];
    this.enemies = [];
    this.projectiles = [];
    this.arcs = [];
    this.focusTarget = null;

    this.waveIndex = 0;
    this.lastClearedWave = 0;
    this.waveCooldown = 3.0;
    this.spawnGroups = [];
    this.waveState = 'intermission'; // intermission | spawning | combat | completed
    this.waveRunning = false;
    this.allWavesDone = false;
    this.endlessSubmitted = false;

    this.boundTowerAttack = this.handleTowerAttack.bind(this);
    this.boundProjHit = this.handleProjectileHit.bind(this);
    this.boundSplashBoom = this.handleSplashBoom.bind(this);
    this.enemyCallbacks = {
      onEnemyKilled: (dead) => this.onEnemyDead(dead),
      onPortalWarp: (warped) => {
        const p = this.gridToPx(warped.col, warped.row);
        warped.x = p.x;
        warped.y = p.y;
        this.particles.burst(p.x, p.y, '#A78BFA', 8);
        this.particles.spawnFloatingText(p.x, p.y - 18, '虫洞瞬移!', '#C4B5FD', 12);
      },
    };

    this.freezeCd = 0;
    this.nukeCd = 0;
    this.rageCharge = 35;
    this.rageTimer = 0;

    this.selectedEmptyCell = null;
    this.selectedTower = null;
    this.relicChoices = null;
    this.skillRescueSkill = null; // 'freeze' | 'nuke' when short on gold
    this.resultState = null; // 'win' | 'lose'
    this.adUsedThisRun = false;
    this.airdropUsed = false;
    this.doubleClaimed = false;
    this.allObstaclesBonusGiven = false;
    this.endlessCoinsAwarded = 0;
    this.endlessRunToken = '';
    this.endlessRunExpiresAt = 0;
    this.runObstaclesCleared = 0;
    this.runMysteryBoxesCleared = 0;
    this.rewardSummary = null;
    this.uiHitboxes = {};

    // 联机关卡会话（开局向服务端申请 levelToken；离线/失败不影响单机开打）
    this.levelToken = '';
    this.levelSessionExpiresAt = 0;
    this.levelStartError = '';
    this.levelStartPromise = Promise.resolve(null);
    this.levelCompleteRequestId = '';
    this.levelCompletePromise = null;
    this.completionState = 'idle'; // idle | pending | confirmed | local | failed
    this.completionMessage = '';
    this.completionRetryable = false;
    this.winToken = '';
    this.doublePending = false;
    this.doubleClaimed = false;
    this.doubleAwardedCoins = 0;
    this.doubleMessage = '';

    // 无尽联机：run token 就绪前不阻塞战斗，但波次上报/结算都会等待它
    this.endlessStartState = 'none'; // none | pending | ready | failed
    this.endlessStartError = '';
    this.endlessStartPromise = Promise.resolve(null);
    this.endlessReportQueue = Promise.resolve();
    this.endlessConfirmedWave = 0;
    this.endlessReportError = '';
    this.endlessFinalizeState = null; // null | pending | confirmed | failed | offline
    this.endlessFinalizeMessage = '';
    this.failureReported = false;
    this.endlessFinalizePromise = null;

    if (!this.isEndless) {
      if (this.network && typeof this.network.startLevel === 'function') {
        this.levelStartPromise = Promise.resolve()
          .then(() => this.network.startLevel(this.databus, this.level.id))
          .then((res) => {
            if (res && res.ok && res.levelToken) {
              this.levelToken = res.levelToken;
              this.levelSessionExpiresAt = Number(res.expiresAt) || 0;
              this.levelStartError = '';
            } else {
              this.levelToken = '';
              this.levelSessionExpiresAt = 0;
              this.levelStartError = formatNetworkError(res, '联机开局失败');
            }
            return res;
          })
          .catch(() => {
            this.levelToken = '';
            this.levelStartError = '联机开局异常';
            return null;
          });
      } else {
        this.levelStartError = '当前版本不支持联机关卡';
      }
    } else {
      this.endlessStartState = 'pending';
      this.endlessStartPromise = Promise.resolve()
        .then(() => {
          if (!this.network || typeof this.network.startEndlessRun !== 'function') {
            return { ok: false, code: 'UNSUPPORTED', error: '当前版本不支持联机无尽' };
          }
          return this.network.startEndlessRun(this.databus);
        })
        .then((res) => {
          if (res && res.ok && res.runToken) {
            this.endlessRunToken = res.runToken;
            this.endlessRunExpiresAt = Number(res.expiresAt) || 0;
            this.endlessStartState = 'ready';
            this.endlessStartError = '';
            this.particles.showBanner('联机无尽已就绪，冲榜！', 1.4);
          } else {
            this.endlessRunToken = '';
            this.endlessStartState = 'failed';
            this.endlessStartError = formatNetworkError(res, '未登录或离线，本局无尽不计入联机榜');
            this.particles.showBanner('未连接联机榜：本局仅单机记录', 2.2);
          }
          return res || null;
        })
        .catch(() => {
          this.endlessRunToken = '';
          this.endlessStartState = 'failed';
          this.endlessStartError = '联机初始化异常，本局无尽不计入联机榜';
          return null;
        });
    }
    this.particles.showBanner(this.isEndless ? '摸鱼周赛 · 无尽冲榜' : `${this.level.name}`, 1.8);
  }

  gridToPx(col, row) {
    return {
      x: this.boardRect.x + col * this.cellSize + this.cellSize / 2,
      y: this.boardRect.y + row * this.cellSize + this.cellSize / 2,
    };
  }

  isWifiTile(col, row) {
    const wifi = this.level.wifiTiles || [];
    for (let i = 0; i < wifi.length; i++) {
      if (wifi[i][0] === col && wifi[i][1] === row) return true;
    }
    return false;
  }

  getTowerAt(col, row) {
    for (let i = 0; i < this.towers.length; i++) {
      if (this.towers[i].col === col && this.towers[i].row === row) return this.towers[i];
    }
    return null;
  }

  getObstacleAt(col, row) {
    for (let i = 0; i < this.obstacles.length; i++) {
      if (this.obstacles[i].alive && this.obstacles[i].col === col && this.obstacles[i].row === row) {
        return this.obstacles[i];
      }
    }
    return null;
  }

  getTowerCost(typeId) {
    const base = TOWER_CONFIGS[typeId].levels[0].cost;
    return Math.round(base * this.mods.costDiscount);
  }

  coinTargetPos() {
    return { x: SCREEN_WIDTH * 0.65, y: this.topBarY + this.topBarH / 2 };
  }

  update(dtRaw) {
    if (
      this.resultState ||
      this.paused ||
      this.relicChoices ||
      this.skillRescueSkill ||
      (this.adManager && (this.adManager.isShowingAd ||
        (this.adManager.isAnyAdShowing && this.adManager.isAnyAdShowing()) ||
        this.adManager.interstitialState === 'showing'))
    ) {
      this.carrot.update(dtRaw * 0.5);
      return;
    }

    const dt = dtRaw * this.speedMult;
    this.time += dt;
    if (this.shakeTimer > 0) this.shakeTimer = Math.max(0, this.shakeTimer - dtRaw);

    if (this.freezeCd > 0) this.freezeCd = Math.max(0, this.freezeCd - dt);
    if (this.nukeCd > 0) this.nukeCd = Math.max(0, this.nukeCd - dt);
    if (this.rageTimer > 0) {
      this.rageTimer = Math.max(0, this.rageTimer - dt);
      this.mods.rageActive = this.rageTimer > 0;
    }

    this.updateWaves(dt);

    for (let i = 0; i < this.obstacles.length; i++) {
      this.obstacles[i].update(dt);
    }

    for (let i = 0; i < this.towers.length; i++) {
      this.towers[i].update(dt, this.enemies, this.obstacles, this.focusTarget, this.mods, this.boundTowerAttack);
    }

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.update(dt, this.enemies, this.obstacles, this.cellSize, this.boundProjHit, this.boundSplashBoom);
      if (!p.alive) this.projectiles.splice(i, 1);
    }

    for (let i = this.arcs.length - 1; i >= 0; i--) {
      this.arcs[i].update(dt);
      if (this.arcs[i].life <= 0) this.arcs.splice(i, 1);
    }

    let dangerNearCarrot = false;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      e.update(dt, this.enemies, this.enemyCallbacks);
      const px = this.gridToPx(e.col, e.row);
      e.x = px.x;
      e.y = px.y;

      if (e.alive && Math.hypot(e.col - this.carrot.col, e.row - this.carrot.row) < 2.2) {
        dangerNearCarrot = true;
      }

      if (e.reachedEnd) {
        const took = this.carrot.takeDamage(e.damage);
        if (took) {
          this.shakeTimer = 0.25;
          this.audio.play('ouch', 150);
          this.particles.burst(this.carrotPx().x, this.carrotPx().y, '#FB7185', 10);
        }
        this.enemies.splice(i, 1);
        if (this.carrot.hp <= 0) {
          this.triggerLose();
          return;
        }
      } else if (!e.alive) {
        this.enemies.splice(i, 1);
      }
    }

    this.carrot.update(dt);
    if (dangerNearCarrot && this.carrot.quipTimer <= 0 && Math.random() < 0.02) {
      this.carrot.say('快拦住它!');
    }

    this.particles.update(dt);

    if (!this.isEndless && this.allWavesDone && this.enemies.length === 0 && !this.resultState) {
      this.triggerWin();
    }
  }

  carrotPx() {
    return this.gridToPx(this.carrot.col, this.carrot.row);
  }

  buildEndlessWave(waveNum) {
    const groups = [];
    const baseCount = 6 + Math.min(12, Math.floor(waveNum * 0.9));
    const types = ['slime', 'bunny', 'bucket', 'pudding', 'balloon', 'healer', 'crab'];
    const t1 = types[waveNum % types.length];
    const t2 = types[(waveNum + 2) % types.length];
    groups.push({ type: t1, count: Math.ceil(baseCount * 0.6), interval: Math.max(0.42, 0.9 - waveNum * 0.025) });
    groups.push({ type: t2, count: Math.ceil(baseCount * 0.4), interval: Math.max(0.48, 0.95 - waveNum * 0.02) });
    if (waveNum % 4 === 0) {
      const bosses = ['boss_hotpot', 'boss_deadline', 'boss_cyber', 'boss_octopus'];
      groups.unshift({ type: bosses[(waveNum / 4 - 1) % bosses.length], count: 1, interval: 1.5 });
    }
    return groups;
  }

  updateWaves(dt) {
    if (!this.isEndless && this.allWavesDone) {
      this.waveState = 'completed';
      this.waveRunning = false;
      return;
    }

    if (this.waveState === 'intermission') {
      if (this.enemies.length === 0) {
        this.waveCooldown -= dt;
        if (this.waveCooldown <= 0) {
          this.startNextWave();
        }
      }
      return;
    }

    if (this.waveState === 'spawning') {
      let anyRemaining = false;
      for (let i = 0; i < this.spawnGroups.length; i++) {
        const g = this.spawnGroups[i];
        if (g.remaining <= 0) continue;
        anyRemaining = true;
        g.timer -= dt;
        if (g.timer <= 0) {
          g.timer = g.interval;
          g.remaining -= 1;
          this.spawnEnemy(g.type);
        }
      }
      if (!anyRemaining) {
        this.waveState = 'combat';
      }
    }

    if (this.waveState === 'combat' && this.enemies.length === 0) {
      this.waveRunning = false;
      this.lastClearedWave = this.waveIndex;

      if (this.isEndless) {
        // 清波即上报服务端进度（串行排队；425 过快由 NetworkClient 按 retryAfterMs 重试一次）
        this.queueEndlessProgress(this.waveIndex);
      }

      if (!this.isEndless && this.waveIndex >= this.level.waves.length) {
        this.allWavesDone = true;
        this.waveState = 'completed';
        return;
      }

      this.waveState = 'intermission';
      if (this.skin.waveGold > 0) {
        this.gold += this.skin.waveGold;
        const cp = this.carrotPx();
        this.particles.spawnFloatingText(cp.x, cp.y - 34, `+${this.skin.waveGold}财神金`, PALETTE.YELLOW, 12);
      }
      const relicWaves = this.level.relicWaves || [];
      const triggerRelic = this.isEndless ? (this.waveIndex % 2 === 0) : (relicWaves.indexOf(this.waveIndex) >= 0);
      if (triggerRelic) {
        this.openRelicChoice();
      } else {
        this.waveCooldown = 2.2;
      }
    }
  }

  /**
   * 无尽波次进度上报：等待 run token 后就绪，按清除顺序串行提交。
   * 服务端只认 lastWave + 1，因此一旦某波未确认，后续不再盲目跳波上报，
   * 结算时只提交服务端已确认的波次。
   */
  queueEndlessProgress(wave) {
    this.endlessReportQueue = this.endlessReportQueue.then(() => this.endlessStartPromise).then(() => {
      if (!this.endlessRunToken) {
        if (!this.endlessReportError) {
          this.endlessReportError = this.endlessStartError || '未连接联机榜，本局无尽不计入联机榜';
        }
        return null;
      }
      if (this.endlessReportError) return null;
      if (!this.network || typeof this.network.reportEndlessWave !== 'function') {
        this.endlessReportError = '当前版本不支持波次进度上报';
        return null;
      }
      const requestId = this.makeRequestIdSafe('wave');
      return this.network.reportEndlessWave(this.databus, this.endlessRunToken, wave, requestId).then((res) => {
        if (res && res.ok) {
          this.endlessConfirmedWave = Math.max(this.endlessConfirmedWave, wave);
        } else {
          this.endlessReportError = formatNetworkError(res, `第 ${wave} 波进度上报失败`);
        }
        return res;
      });
    }).catch(() => {
      if (!this.endlessReportError) this.endlessReportError = '波次进度上报异常';
    });
    return this.endlessReportQueue;
  }

  makeRequestIdSafe(prefix) {
    if (this.network && typeof this.network.makeRequestId === 'function') {
      return this.network.makeRequestId(prefix);
    }
    return `${prefix || 'req'}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  startNextWave() {
    let waveDef;
    if (this.isEndless) {
      this.waveIndex += 1;
      waveDef = this.buildEndlessWave(this.waveIndex);
    } else {
      if (this.waveIndex >= this.level.waves.length) {
        this.allWavesDone = true;
        this.waveState = 'completed';
        this.waveRunning = false;
        return;
      }
      waveDef = this.level.waves[this.waveIndex];
      this.waveIndex += 1;
    }

    this.waveState = 'spawning';
    this.waveRunning = true;
    this.spawnGroups = [];
    let hasBoss = false;
    for (let i = 0; i < waveDef.length; i++) {
      if (waveDef[i].type.indexOf('boss_') === 0) hasBoss = true;
      this.spawnGroups.push({
        type: waveDef[i].type,
        remaining: waveDef[i].count,
        interval: waveDef[i].interval,
        timer: i * 0.45,
      });
    }
    const label = this.isEndless ? `无尽第 ${this.waveIndex} 波` : `第 ${this.waveIndex} / ${this.level.waves.length} 波`;
    this.particles.showBanner(hasBoss ? '魔王BOSS来袭！' : label, 1.5);
  }

  callWaveEarly() {
    if (this.waveRunning || this.relicChoices || this.enemies.length > 0 || (!this.isEndless && this.allWavesDone)) return;
    this.gold += 15;
    this.audio.play('coin', 50);
    const ct = this.coinTargetPos();
    this.particles.spawnFlyingCoins(SCREEN_WIDTH / 2, this.boardRect.y + 30, ct.x, ct.y, 3);
    this.particles.spawnFloatingText(SCREEN_WIDTH / 2, this.boardRect.y + 42, '+15 抢跑金', PALETTE.YELLOW, 12);
    this.waveCooldown = 0;
    this.startNextWave();
  }

  spawnEnemy(typeId) {
    const hpScale = 1 + (this.waveIndex - 1) * (this.isEndless ? 0.22 : 0.14);
    const e = new Enemy(typeId, this.level.waypoints, this.level.portals, hpScale);
    const p = this.gridToPx(e.col, e.row);
    e.x = p.x;
    e.y = p.y;
    this.enemies.push(e);
  }

  handleTowerAttack(tower, target, targetType, stats) {
    const tp = this.gridToPx(tower.col, tower.row);
    const tx = target.x !== undefined ? target.x : target.px;
    const ty = target.y !== undefined ? target.y : target.py;
    const dx = tx - tp.x;
    const dy = ty - tp.y;
    const dist = Math.hypot(dx, dy) || 1;

    if (tower.type === 'sun') {
      this.audio.play('pop', 110);
      this.arcs.push(new VisualArc('aura', [tp], stats.range * this.cellSize, '#FDE047', 0.24));
      for (let i = this.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies[i];
        if (!e.alive) continue;
        if (Math.hypot(e.col - tower.col, e.row - tower.row) <= stats.range) {
          this.applyDamageToEntity(e, stats.damage, 1, stats);
          if (e.alive && stats.burn > 0) e.applyBurn(stats.burn, 2.5);
        }
      }
      for (let i = this.obstacles.length - 1; i >= 0; i--) {
        const obs = this.obstacles[i];
        if (!obs.alive) continue;
        if (Math.hypot(obs.col - tower.col, obs.row - tower.row) <= stats.range) {
          this.applyDamageToEntity(obs, stats.damage, 1, stats);
        }
      }
      return;
    }

    if (tower.type === 'tesla') {
      this.audio.play('pop', 90);
      const pts = [{ x: tp.x, y: tp.y }];
      const hitSet = new Set();
      let cur = target;
      for (let hop = 0; hop < stats.chains; hop++) {
        if (!cur || !cur.alive) break;
        hitSet.add(cur);
        const cx = cur.x !== undefined ? cur.x : cur.px;
        const cy = cur.y !== undefined ? cur.y : cur.py;
        pts.push({ x: cx, y: cy });
        const hopDmg = Math.round(stats.damage * Math.pow(0.84, hop));
        this.applyDamageToEntity(cur, hopDmg, stats.armorPierce, stats);

        let next = null;
        let bestD = 2.1;
        for (let i = 0; i < this.enemies.length; i++) {
          const cand = this.enemies[i];
          if (!cand.alive || hitSet.has(cand)) continue;
          const d = Math.hypot(cand.col - (cur.col || 0), cand.row - (cur.row || 0));
          if (d < bestD) {
            bestD = d;
            next = cand;
          }
        }
        cur = next;
      }
      this.arcs.push(new VisualArc('lightning', pts, 0, '#A78BFA', 0.2));
      return;
    }

    this.audio.play('pop', 85);
    const kind = tower.cfg.attackType;
    this.projectiles.push(new Projectile({
      kind,
      x: tp.x,
      y: tp.y,
      vx: (dx / dist) * stats.speed,
      vy: (dy / dist) * stats.speed,
      speed: stats.speed,
      target,
      damage: stats.damage,
      stats,
      color: tower.cfg.color,
      maxDist: stats.range * this.cellSize * 1.15,
      boomerang: stats.boomerang,
    }));
  }

  handleProjectileHit(entity, baseDmg, proj) {
    this.applyDamageToEntity(entity, baseDmg, 1, proj.stats);
  }

  handleSplashBoom(bx, by, radiusPx, baseDmg, proj) {
    const isIce = proj.kind === 'ice';
    this.particles.burst(bx, by, isIce ? '#7DD3FC' : '#FB923C', isIce ? 7 : 10);
    if (!isIce) this.audio.play('boom', 140);

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      if (Math.hypot(e.x - bx, e.y - by) <= radiusPx) {
        this.applyDamageToEntity(e, baseDmg, 1, proj.stats);
        if (e.alive && isIce) {
          e.applySlow(proj.stats.slow || 0.4, proj.stats.slowDur || 2.5);
          if (proj.stats.freezeChance && Math.random() < proj.stats.freezeChance) {
            e.applyFreeze(1.1);
            this.particles.spawnFloatingText(e.x, e.y - 16, '冻住!', '#BAE6FD', 11);
          }
        }
      }
    }
    if (!isIce) {
      for (let i = this.obstacles.length - 1; i >= 0; i--) {
        const obs = this.obstacles[i];
        if (!obs.alive) continue;
        if (Math.hypot(obs.px - bx, obs.py - by) <= radiusPx * 0.85) {
          this.applyDamageToEntity(obs, Math.round(baseDmg * 0.65), 1, proj.stats);
        }
      }
    }
  }

  applyDamageToEntity(entity, baseDmg, armorPierce, stats) {
    if (!entity || !entity.alive) return;
    const isCrit = Math.random() < this.mods.critChance;
    let dmg = isCrit ? Math.round(baseDmg * 2.0) : baseDmg;

    if (entity.waypoints) {
      const dealt = entity.takeDamage(dmg, armorPierce, this.mods.slowVulnBonus);
      if (isCrit) {
        this.particles.spawnFloatingText(entity.x, entity.y - 16, `暴击 ${dealt}!`, '#FDE047', 14);
      }
      if (!entity.alive) {
        this.onEnemyDead(entity);
      }
    } else {
      dmg = Math.round(dmg * this.mods.obstacleDmgMult);
      const broke = entity.takeDamage(dmg);
      if (broke) {
        this.onObstacleDestroyed(entity);
      }
    }
  }

  onEnemyDead(enemy) {
    if (this.focusTarget === enemy) this.focusTarget = null;
    this.particles.burst(enemy.x, enemy.y, enemy.cfg.color, enemy.isBoss ? 22 : 9);

    if (enemy.cfg.splitTo && enemy.cfg.splitCount) {
      for (let s = 0; s < enemy.cfg.splitCount; s++) {
        const child = new Enemy(enemy.cfg.splitTo, this.level.waypoints, this.level.portals, enemy.hpScale || 1);
        child.wpIndex = enemy.wpIndex;
        child.col = enemy.col + (Math.random() - 0.5) * 0.25;
        child.row = enemy.row + (Math.random() - 0.5) * 0.25;
        child.progress = enemy.progress;
        const px = this.gridToPx(child.col, child.row);
        child.x = px.x;
        child.y = px.y;
        this.enemies.push(child);
      }
      this.particles.spawnFloatingText(enemy.x, enemy.y - 18, '一拆变俩!', '#FDE047', 12);
    }

    const dbl = Math.random() < this.mods.doubleCoinChance ? 2 : 1;
    const gain = enemy.reward * dbl;
    this.gold += gain;
    this.audio.play('coin', 90);
    const ct = this.coinTargetPos();
    this.particles.spawnFlyingCoins(enemy.x, enemy.y, ct.x, ct.y, enemy.isBoss ? 8 : 3);
    this.particles.spawnFloatingText(enemy.x, enemy.y - 12, dbl > 1 ? `+${gain} 暴富!` : `+${gain}`, PALETTE.YELLOW, 12);

    if (this.rageTimer <= 0) {
      this.rageCharge = Math.min(100, this.rageCharge + (enemy.isBoss ? 40 : 6));
    }
  }

  onObstacleDestroyed(obs) {
    if (this.focusTarget === obs) this.focusTarget = null;
    this.runObstaclesCleared += 1;
    if (obs.type === 'mystery_box') {
      this.runMysteryBoxesCleared += 1;
    }
    if (this.databus.recordObstacleCleared) {
      this.databus.recordObstacleCleared(obs.type === 'mystery_box');
    }
    const gain = obs.reward + this.mods.obstacleBonusGold;
    this.gold += gain;
    this.audio.play('coin', 60);
    const ct = this.coinTargetPos();
    this.particles.burst(obs.px, obs.py, '#FDE047', 12);
    this.particles.spawnFlyingCoins(obs.px, obs.py, ct.x, ct.y, 4);
    this.particles.spawnFloatingText(obs.px, obs.py - 12, `+${gain}`, PALETTE.YELLOW, 13);

    if (obs.type === 'bomb_barrel') {
      this.audio.play('boom', 60);
      this.shakeTimer = 0.25;
      this.particles.burst(obs.px, obs.py, '#EF4444', 22);
      this.particles.spawnFloatingText(obs.px, obs.py - 28, '煤气罐大爆炸!', '#FB7185', 15);
      const boomR = this.cellSize * 2.1;
      for (let i = this.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies[i];
        if (e.alive && Math.hypot(e.x - obs.px, e.y - obs.py) <= boomR) {
          this.applyDamageToEntity(e, 260, 1.5, {});
        }
      }
      for (let i = this.obstacles.length - 1; i >= 0; i--) {
        const o2 = this.obstacles[i];
        if (o2.alive && o2 !== obs && Math.hypot(o2.px - obs.px, o2.py - obs.py) <= boomR) {
          this.applyDamageToEntity(o2, 160, 1, {});
        }
      }
    } else if (obs.type === 'ice_barrel') {
      this.audio.play('freeze', 60);
      this.particles.burst(obs.px, obs.py, '#38BDF8', 20);
      this.particles.spawnFloatingText(obs.px, obs.py - 28, '冰冻罐暴雪!', '#7DD3FC', 15);
      const freezeR = this.cellSize * 2.4;
      for (let i = this.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies[i];
        if (e.alive && Math.hypot(e.x - obs.px, e.y - obs.py) <= freezeR) {
          e.applyFreeze(3.6);
          this.applyDamageToEntity(e, 95, 1.2, {});
        }
      }
    } else if (obs.type === 'mystery_box') {
      this.triggerMysteryBox(obs);
    }

    let remain = 0;
    for (let i = 0; i < this.obstacles.length; i++) {
      if (this.obstacles[i].alive) remain++;
    }
    if (remain === 0 && !this.allObstaclesBonusGiven) {
      this.allObstaclesBonusGiven = true;
      this.particles.showBanner('道具全清！额外 +120 金币！', 2.0);
      this.gold += 120;
      this.audio.play('victory', 100);
    }
  }

  triggerMysteryBox(obs) {
    const roll = Math.random();
    if (roll < 0.45) {
      const pool = this.level.allowedTowers || TOWER_LIST;
      const tId = pool[Math.floor(Math.random() * pool.length)];
      const t = new Tower(tId, obs.col, obs.row, this.isWifiTile(obs.col, obs.row));
      t.level = 2;
      this.towers.push(t);
      this.audio.play('upgrade', 50);
      this.particles.spawnFloatingText(obs.px, obs.py - 28, `盲盒爆神塔: ${t.cfg.shortName}Lv2!`, '#F472B6', 14);
    } else if (roll < 0.75) {
      this.gold += 140;
      const ct = this.coinTargetPos();
      this.particles.spawnFlyingCoins(obs.px, obs.py, ct.x, ct.y, 8);
      this.particles.spawnFloatingText(obs.px, obs.py - 28, '盲盒暴富 +140G!', '#FDE047', 14);
    } else {
      this.triggerFreezeAll(3.5, true);
      this.particles.spawnFloatingText(obs.px, obs.py - 28, '盲盒开冰箱: 全屏冻住!', '#7DD3FC', 14);
    }
  }

  triggerAirdropTower() {
    if (this.airdropUsed) return;
    // Find best empty tile (prefer WiFi tile, else any non-path non-obstacle tile)
    let targetCell = null;
    const wifi = this.level.wifiTiles || [];
    for (let i = 0; i < wifi.length; i++) {
      const c = wifi[i][0];
      const r = wifi[i][1];
      if (!this.getTowerAt(c, r) && !this.getObstacleAt(c, r)) {
        targetCell = { col: c, row: r };
        break;
      }
    }
    if (!targetCell) {
      for (let r = 1; r < this.level.rows - 1 && !targetCell; r++) {
        for (let c = 1; c < this.level.cols - 1 && !targetCell; c++) {
          if (!this.mapRenderer.isPathCell(c, r) && !this.getTowerAt(c, r) && !this.getObstacleAt(c, r)) {
            targetCell = { col: c, row: r };
          }
        }
      }
    }
    this.airdropUsed = true;
    this.gold += 80;
    if (targetCell) {
      const pool = this.level.allowedTowers || TOWER_LIST;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      const t = new Tower(pick, targetCell.col, targetCell.row, this.isWifiTile(targetCell.col, targetCell.row));
      t.level = 3;
      this.towers.push(t);
      const p = this.gridToPx(t.col, t.row);
      this.particles.burst(p.x, p.y, PALETTE.YELLOW, 18);
      this.particles.showBanner(`空降3级神塔: ${t.cfg.shortName} +80金币!`, 1.8);
    }
    this.audio.play('victory', 80);
  }

  openRelicChoice() {
    if (this.adManager && typeof this.adManager.kickRewardedLoad === 'function') {
      this.adManager.kickRewardedLoad();
    }
    const eligible = RELIC_POOL.filter((r) => {
      const stacks = this.relicStacks[r.id] || 0;
      if (r.maxStacks && stacks >= r.maxStacks) return false;
      return true;
    });
    const pool = (eligible.length >= 3 ? eligible : RELIC_POOL).slice();
    // Fisher-Yates unbiased shuffle
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    this.relicChoices = pool.slice(0, 3);
    this.selectedEmptyCell = null;
    this.selectedTower = null;
  }

  pickRelic(relic) {
    this.pickedRelics.push(relic);
    this.relicStacks[relic.id] = (this.relicStacks[relic.id] || 0) + 1;
    relic.apply(this.mods, this);
    this.relicChoices = null;
    this.waveCooldown = 1.2;
    this.audio.play('upgrade', 50);
    this.particles.showBanner(`获得秘宝: ${relic.title}`, 1.4);
  }

  triggerFreezeAll(duration, free) {
    if (!free) {
      if (this.freezeCd > 0) return;
      if (this.gold < 70) {
        if (this.canOfferRewardedAd()) {
          this.skillRescueSkill = 'freeze';
        } else {
          this.particles.showBanner('金币不足 70，消灭怪物赚金币吧！', 1.1);
        }
        return;
      }
      this.gold -= 70;
      this.freezeCd = 16 * this.mods.skillCooldownMult;
    }
    this.audio.play('freeze', 60);
    this.particles.triggerFreezeOverlay(duration || 4.0);
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].alive) {
        this.enemies[i].applyFreeze(duration || 4.0);
      }
    }
    this.carrot.say('冰镇一下冷静冷静!');
  }

  triggerNukeAll() {
    if (this.nukeCd > 0) return;
    if (this.gold < 110) {
      if (this.canOfferRewardedAd()) {
        this.skillRescueSkill = 'nuke';
      } else {
        this.particles.showBanner('金币不足 110，继续攒钱放核弹！', 1.1);
      }
      return;
    }
    this.gold -= 110;
    this.executeNuke();
  }

  executeNuke() {
    this.nukeCd = 20 * this.mods.skillCooldownMult;
    this.audio.play('boom', 60);
    this.shakeTimer = 0.35;
    this.particles.triggerNukeFlash();
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.alive) {
        this.applyDamageToEntity(e, e.isBoss ? 360 : 280, 2.0, {});
      }
    }
    this.carrot.say('吃我一记大萝卜核弹!');
  }

  triggerRage() {
    if (this.rageCharge < 100 || this.rageTimer > 0) return;
    this.rageCharge = 0;
    this.rageTimer = 7.0;
    this.mods.rageActive = true;
    this.audio.play('upgrade', 60);
    this.particles.showBanner('萝卜狂暴！全塔攻速狂飙！', 1.6);
    this.carrot.say('冲鸭！火力全开！');
  }

  triggerWin() {
    if (this.adManager && typeof this.adManager.kickRewardedLoad === 'function') {
      this.adManager.kickRewardedLoad();
    }
    this.relicChoices = null;
    this.skillRescueSkill = null;
    this.paused = false;
    this.resultState = 'win';
    this.audio.play('victory', 100);
    let obsLeft = 0;
    for (let i = 0; i < this.obstacles.length; i++) {
      if (this.obstacles[i].alive) obsLeft++;
    }
    const goldenCarrot = this.carrot.hp >= this.carrot.maxHp;
    const allClear = obsLeft === 0;
    const stars = goldenCarrot ? 3 : (this.carrot.hp >= 5 ? 2 : 1);
    this.winToken = '';
    this.doubleClaimed = false;
    this.doublePending = false;
    this.doubleAwardedCoins = 0;
    this.doubleMessage = '';
    // 先挂起结算展示：在线必须等服务端 complete 确认后才展示/入账奖励，离线才走本地钱包
    this.rewardSummary = {
      stars,
      goldenCarrot,
      allClear,
      rewardCoins: 0,
      alreadyCleared: false,
      firstClear: false,
      pending: true,
      source: 'pending',
    };
    this.completionState = 'pending';
    this.completionMessage = '正在向服务器确认结算...';
    this.completionRetryable = false;
    this.levelCompleteRequestId = this.makeRequestIdSafe('lvl');
    this.levelCompletePromise = this.submitLevelResult({ retry: false });
  }

  /** 等待开局 levelToken，但给结算展示设上限：网络一直卡住时按离线单机结算，避免模态框长期停在“确认中” */
  waitForLevelStart() {
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        resolve(false);
      }, 12000);
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(true);
      };
      Promise.resolve(this.levelStartPromise).then(finish, finish);
    });
  }

  /**
   * 关卡结算：
   * - 有 levelToken 且在线会话可用 -> POST /api/level/complete（同 requestId 可重试），只在 ok 后应用服务端结果；
   * - 从未拿到 levelToken（离线/未登录/开局失败）-> 单机钱包结算；
   * - 已发出但失败/被拒绝 -> 不发奖，展示原因；瞬时失败可重试上报（复用同一 requestId）。
   */
  submitLevelResult(opts) {
    const retry = Boolean(opts && opts.retry);
    const summary = this.rewardSummary;
    const levelId = this.level.id;
    this.completionState = 'pending';
    this.completionMessage = retry ? '正在重新提交结算...' : '正在向服务器确认结算...';
    const relogin = retry && this.network && typeof this.network.ensureSession === 'function'
      ? Promise.resolve(this.network.ensureSession(this.databus)).catch(() => false)
      : Promise.resolve(true);
    return relogin.then(() => this.waitForLevelStart()).then(() => {
      if (this.winToken) return null;
      const canSubmit = Boolean(
        this.levelToken &&
        this.network &&
        typeof this.network.completeLevel === 'function' &&
        typeof this.network.hasSession === 'function' &&
        this.network.hasSession()
      );

      if (canSubmit) {
        // 先用原始 requestId/levelToken 落一条待确认结算；网络中断或 App 被杀后可幂等重放，避免移动端弱网丢奖励/重复发奖。
        if (typeof this.databus.addPendingSettlement === 'function') {
          this.databus.addPendingSettlement({
            type: 'level',
            id: this.levelCompleteRequestId,
            levelId,
            levelToken: this.levelToken,
            stars: summary.stars,
            goldenCarrot: summary.goldenCarrot,
            allClear: summary.allClear,
            obstaclesCleared: this.runObstaclesCleared,
            mysteryBoxesCleared: this.runMysteryBoxesCleared,
            createdAt: Date.now(),
            expiresAt: this.levelSessionExpiresAt || 0,
          });
        }
        return this.network.completeLevel(this.databus, {
          levelToken: this.levelToken,
          levelId,
          stars: summary.stars,
          goldenCarrot: summary.goldenCarrot,
          allClear: summary.allClear,
          obstaclesCleared: this.runObstaclesCleared,
          mysteryBoxesCleared: this.runMysteryBoxesCleared,
          requestId: this.levelCompleteRequestId,
        }).then((res) => {
          if (res && res.ok) {
            this.applyServerLevelResult(res);
          } else {
            this.applyLevelFailure(res);
          }
          return res;
        });
      }

      if (retry) {
        // 重试时无法连接：保持失败态并允许稍后重试，绝不改走离线钱包（避免服务端已入账时重复发币）
        this.completionState = 'failed';
        this.completionRetryable = true;
        this.completionMessage = '暂时无法连接服务器，可稍后重试上报';
        return null;
      }

      this.applyOfflineLevelResult();
      return null;
    }).catch(() => {
      if (this.completionState === 'pending') {
        this.completionState = 'failed';
        this.completionRetryable = true;
        this.rewardSummary.pending = false;
        this.completionMessage = '结算请求异常，奖励尚未确认，请稍后重试上报';
      }
    });
  }

  applyServerLevelResult(res) {
    const summary = this.rewardSummary;
    const firstClear = res.firstClear === true;
    const rewardCoins = (typeof res.rewardCoins === 'number' && Number.isFinite(res.rewardCoins))
      ? Math.max(0, Math.floor(res.rewardCoins))
      : 0;
    summary.rewardCoins = rewardCoins;
    summary.firstClear = firstClear;
    summary.alreadyCleared = !firstClear;
    summary.pending = false;
    summary.source = 'server';
    if (typeof res.stars === 'number' && Number.isFinite(res.stars)) {
      summary.stars = Math.max(summary.stars, Math.min(3, Math.floor(res.stars)));
    }
    if (typeof res.goldenCarrot === 'boolean' && res.goldenCarrot) summary.goldenCarrot = true;
    if (typeof res.allClear === 'boolean' && res.allClear) summary.allClear = true;
    this.winToken = (typeof res.winToken === 'string' && res.winToken) ? res.winToken : '';
    this.completionState = 'confirmed';
    this.completionRetryable = false;
    this.completionMessage = firstClear
      ? '服务端已确认，奖励已到账'
      : '重打关卡：服务端不发放金币奖励';
    // 只记录关卡进度/统计，不发任何本地金币；余额以服务端 profile 为权威
    if (res.user) this.databus.applyServerProfile(res.user);
    this.databus.recordLevelWin(this.level.id, summary.stars, summary.goldenCarrot, summary.allClear, 0, { source: 'server' });
    if (typeof this.databus.removePendingSettlement === 'function') {
      this.databus.removePendingSettlement(this.levelCompleteRequestId);
    }
  }

  applyLevelFailure(res) {
    const summary = this.rewardSummary;
    summary.rewardCoins = 0;
    summary.firstClear = false;
    summary.pending = false;
    summary.source = 'server-rejected';
    this.winToken = '';
    this.completionState = 'failed';
    const status = res && res.statusCode ? res.statusCode : 0;
    const retryable = Boolean(
      !res || res.timeout || res.offline ||
      (status >= 500 && status < 600) ||
      status === 401 ||
      res.code === 'UNAUTHORIZED' ||
      res.code === 'AUTH_EXPIRED' ||
      res.code === 'SESSION_NOT_READY'
    );
    this.completionRetryable = retryable;
    const msg = formatNetworkError(res, '联机结算失败');
    let suffix = ',奖励未发放';
    if (retryable) {
      suffix = '，可重试上报';
    } else if (msg.indexOf('未发放') >= 0 || msg.indexOf('未计入') >= 0 || msg.indexOf('无法') >= 0 || msg.indexOf('未上榜') >= 0) {
      suffix = '';
    }
    this.completionMessage = `${msg}${suffix}`;
    // 未获服务端确认：只记录本地关卡进度，不发金币
    this.databus.recordLevelWin(this.level.id, summary.stars, summary.goldenCarrot, summary.allClear, 0, { source: 'server-failed' });
    // 瞬时失败保留待同步队列；永久拒绝（凭证失效/数据不合法）丢弃，避免无限重试。
    if (!retryable && typeof this.databus.removePendingSettlement === 'function') {
      this.databus.removePendingSettlement(this.levelCompleteRequestId);
    }
  }

  applyOfflineLevelResult() {
    const summary = this.rewardSummary;
    const stars = summary.stars;
    const goldenCarrot = summary.goldenCarrot;
    const allClear = summary.allClear;
    const prevStat = this.databus.save.levelStats[String(this.level.id)];
    const alreadyCleared = Boolean(prevStat && prevStat.cleared);
    const baseCoins = 120 + stars * 40 + (allClear ? 60 : 0);
    const rewardCoins = alreadyCleared ? Math.round(baseCoins * 0.5) : baseCoins;
    summary.rewardCoins = rewardCoins;
    summary.alreadyCleared = alreadyCleared;
    summary.firstClear = !alreadyCleared;
    summary.pending = false;
    summary.source = 'offline';
    this.winToken = '';
    this.completionState = 'local';
    this.completionRetryable = false;
    this.completionMessage = this.levelStartError
      ? '联机未就绪，奖励存入离线钱包'
      : '离线单机：奖励存入离线钱包，不计入联机';
    // 离线/单机：奖励进入 offlineCoins 本地钱包，不上传服务器
    this.databus.recordLevelWin(this.level.id, stars, goldenCarrot, allClear, rewardCoins, { source: 'offline' });
  }

  finalizeEndlessRun() {
    if (!this.isEndless) return Promise.resolve(null);
    if (this.endlessSubmitted) return this.endlessFinalizePromise || Promise.resolve(null);
    this.endlessSubmitted = true;
    const clearedWaves = this.lastClearedWave;
    const finishRequestId = this.makeRequestIdSafe('end');
    // 本地最佳记录（服务端 profile 回来后以服务端周榜数据为准合并）
    this.databus.recordEndlessWave(clearedWaves);
    this.rewardSummary = {
      endlessWaves: clearedWaves,
      rewardCoins: 0,
      pending: true,
      source: 'pending',
      serverConfirmed: false,
    };
    this.endlessFinalizeState = 'pending';
    this.endlessFinalizeMessage = '正在提交无尽战绩...';

    const runFinish = () => this.endlessReportQueue
      .then(() => this.endlessStartPromise)
      .then(() => {
        const canSubmit = Boolean(
          this.endlessRunToken &&
          this.network &&
          typeof this.network.finishEndlessRun === 'function' &&
          typeof this.network.hasSession === 'function' &&
          this.network.hasSession()
        );
        if (!canSubmit) {
          // 无联机凭证（离线/未登录/开局失败）：单机钱包结算，不上榜
          return this.applyOfflineEndlessResult(clearedWaves);
        }
        const submitWaves = this.endlessReportError ? Math.min(this.endlessConfirmedWave, clearedWaves) : clearedWaves;
        const attemptFinish = (waveCount, retried) => {
          const requestWaves = Math.max(0, Math.floor(Number(waveCount) || 0));
          if (typeof this.databus.addPendingSettlement === 'function') {
            this.databus.addPendingSettlement({
              type: 'endless',
              id: finishRequestId,
              runToken: this.endlessRunToken,
              waves: requestWaves,
              obstaclesCleared: this.runObstaclesCleared,
              mysteryBoxesCleared: this.runMysteryBoxesCleared,
              createdAt: Date.now(),
              expiresAt: this.endlessRunExpiresAt || 0,
            });
          }
          return this.network.finishEndlessRun(this.databus, requestWaves, this.endlessRunToken, {
            obstaclesCleared: this.runObstaclesCleared,
            mysteryBoxesCleared: this.runMysteryBoxesCleared,
          }, finishRequestId).then((res) => {
            // One progress response may have been lost after the server already
            // advanced. The server tells us its lastWave; align once and retry
            // with the same requestId instead of losing the whole run.
            if (res && !res.ok && res.code === 'ENDLESS_WAVES_MISMATCH' && !retried) {
              const serverWave = Math.floor(Number(res.serverWave));
              if (Number.isFinite(serverWave) && serverWave > requestWaves && serverWave <= clearedWaves) {
                return attemptFinish(serverWave, true);
              }
            }
            return { res, waveCount: requestWaves };
          });
        };
        return attemptFinish(submitWaves, false).then(({ res, waveCount }) => {
          if (res && res.ok) {
            const coins = this.extractEndlessReward(res);
            const deferred = Math.max(0, Math.floor(Number(res.deferredCoins) || 0));
            this.endlessConfirmedWave = Math.max(this.endlessConfirmedWave, waveCount);
            this.rewardSummary = {
              endlessWaves: clearedWaves,
              confirmedWaves: waveCount,
              rewardCoins: coins,
              deferredCoins: deferred,
              pending: false,
              source: 'server',
              serverConfirmed: true,
            };
            this.endlessFinalizeState = 'confirmed';
            this.endlessFinalizeMessage = deferred > 0
              ? `本局已计入联机榜，${deferred} 金币将按日补发`
              : '本局已计入联机榜并由服务端结算';
            if (typeof this.databus.removePendingSettlement === 'function') {
              this.databus.removePendingSettlement(finishRequestId);
            }
            return res;
          }
          // 联机结算未被服务端确认：不本地补币（服务端可能已入账），明确提示未上榜/未到账
          this.rewardSummary = {
            endlessWaves: clearedWaves,
            confirmedWaves: waveCount,
            rewardCoins: 0,
            pending: false,
            source: 'server-failed',
            serverConfirmed: false,
          };
          this.endlessFinalizeState = 'failed';
          this.endlessFinalizeMessage = formatNetworkError(res, '联机结算失败，本局未计入联机榜');
          // 永久拒绝不保留队列；瞬时失败保留给下次登录幂等重放。
          const retryable = !res || res.timeout || res.offline || res.pendingAuth ||
            (res.statusCode >= 500 && res.statusCode < 600) ||
            res.statusCode === 401 ||
            res.code === 'UNAUTHORIZED' ||
            res.code === 'AUTH_EXPIRED' || res.code === 'SESSION_NOT_READY';
          if (!retryable && typeof this.databus.removePendingSettlement === 'function') {
            this.databus.removePendingSettlement(finishRequestId);
          }
          return res;
        });
      })
      .catch(() => {
        this.rewardSummary = {
          endlessWaves: clearedWaves,
          rewardCoins: 0,
          pending: false,
          source: 'server-failed',
          serverConfirmed: false,
        };
        this.endlessFinalizeState = 'failed';
        this.endlessFinalizeMessage = '联机结算异常，本局未计入联机榜';
        return null;
      });

    this.endlessFinalizePromise = runFinish();
    return this.endlessFinalizePromise;
  }

  extractEndlessReward(res) {
    if (!res || typeof res !== 'object') return 0;
    if (typeof res.rewardCoins === 'number' && Number.isFinite(res.rewardCoins)) {
      return Math.max(0, Math.floor(res.rewardCoins));
    }
    if (typeof res.coinsAwarded === 'number' && Number.isFinite(res.coinsAwarded)) {
      return Math.max(0, Math.floor(res.coinsAwarded));
    }
    if (res.reward && typeof res.reward.coins === 'number' && Number.isFinite(res.reward.coins)) {
      return Math.max(0, Math.floor(res.reward.coins));
    }
    return 0;
  }

  applyOfflineEndlessResult(clearedWaves) {
    const totalEarned = Math.max(0, Math.floor(clearedWaves)) * 25;
    if (totalEarned > 0) this.databus.addOfflineCoins(totalEarned, 'offline_endless');
    this.rewardSummary = {
      endlessWaves: clearedWaves,
      rewardCoins: totalEarned,
      pending: false,
      source: 'offline',
      serverConfirmed: false,
    };
    this.endlessFinalizeState = 'offline';
    this.endlessFinalizeMessage = this.endlessStartError
      ? `${this.endlessStartError}；本局未计入联机榜，奖励存入离线钱包`
      : '离线单机模式：本局未计入联机榜，奖励存入离线钱包';
    return null;
  }

  /** 关卡失败只做统计；仅在玩家离开失败结算页时上报一次，复活后继续通关不误报。 */
  reportLevelFailureOnce() {
    if (this.isEndless || this.failureReported || !this.levelToken) return;
    if (!this.network || typeof this.network.reportLevelFailure !== 'function' || !this.network.hasSession()) return;
    this.failureReported = true;
    Promise.resolve(this.network.reportLevelFailure(
      this.databus,
      this.levelToken,
      this.makeRequestIdSafe('lvlf')
    )).catch(() => {});
  }

  triggerLose() {
    if (this.adManager && typeof this.adManager.kickRewardedLoad === 'function') {
      this.adManager.kickRewardedLoad();
    }
    this.resultState = 'lose';
    this.audio.play('ouch', 100);
    if (this.isEndless) {
      const clearedWaves = this.lastClearedWave;
      this.rewardSummary = {
        endlessWaves: clearedWaves,
        rewardCoins: 0,
        pending: true,
        source: 'pending',
        serverConfirmed: false,
      };
      const canRevive = !this.adUsedThisRun && this.canOfferRewardedAd();
      if (!canRevive) {
        this.finalizeEndlessRun();
      } else {
        this.endlessFinalizeState = 'deferred';
        this.endlessFinalizeMessage = `已清 ${clearedWaves} 波：复活可继续冲榜，离开则按当前波次结算`;
      }
    }
  }

  cleanup() {
    if (this.particles && this.particles.clear) {
      this.particles.clear();
    }
  }

  render(ctx) {
    this.uiHitboxes = {};

    const bgGrad = ctx.createLinearGradient(0, 0, 0, SCREEN_HEIGHT);
    bgGrad.addColorStop(0, this.theme.bgTop);
    bgGrad.addColorStop(1, this.theme.bgBottom);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    ctx.save();
    if (this.shakeTimer > 0) {
      ctx.translate((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
    }

    this.mapRenderer.render(ctx, this.time);

    if (this.selectedEmptyCell) {
      const p = this.gridToPx(this.selectedEmptyCell.col, this.selectedEmptyCell.row);
      ctx.save();
      roundRectPath(
        ctx,
        p.x - this.cellSize * 0.45,
        p.y - this.cellSize * 0.45,
        this.cellSize * 0.9,
        this.cellSize * 0.9,
        10
      );
      ctx.fillStyle = 'rgba(253, 224, 71, 0.45)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = PALETTE.ORANGE;
      ctx.stroke();
      ctx.restore();
    }

    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      obs.render(ctx, obs.px, obs.py, this.cellSize, this.focusTarget === obs);
    }

    for (let i = 0; i < this.towers.length; i++) {
      const t = this.towers[i];
      const tp = this.gridToPx(t.col, t.row);
      t.render(ctx, tp.x, tp.y, this.cellSize, this.selectedTower === t, this.mods);
    }

    const cp = this.carrotPx();
    let isDanger = false;
    for (let i = 0; i < this.enemies.length; i++) {
      if (Math.hypot(this.enemies[i].col - this.carrot.col, this.enemies[i].row - this.carrot.row) < 2.2) {
        isDanger = true;
        break;
      }
    }
    this.carrot.render(ctx, cp.x, cp.y, this.cellSize, isDanger, this.rageTimer);

    for (let i = 0; i < this.enemies.length; i++) {
      this.enemies[i].render(ctx, this.cellSize, this.focusTarget === this.enemies[i]);
    }

    for (let i = 0; i < this.arcs.length; i++) this.arcs[i].render(ctx);
    for (let i = 0; i < this.projectiles.length; i++) this.projectiles[i].render(ctx);

    this.particles.render(ctx, SCREEN_WIDTH, SCREEN_HEIGHT);

    // Boss HP Banner at top of battlefield
    this.renderBossBar(ctx);

    // Early Wave +15 Gold Pill & Wave-1 Optional Airdrop Pill
    this.renderFloatingActionPills(ctx);

    this.renderSelectionOverlay(ctx);

    ctx.restore();

    this.renderTopHud(ctx);
    this.renderBottomDock(ctx);

    if (this.relicChoices) this.renderRelicModal(ctx);
    else if (this.skillRescueSkill) this.renderSkillRescueModal(ctx);
    else if (this.paused) this.renderPauseModal(ctx);
    else if (this.resultState) this.renderResultModal(ctx);
  }

  renderBossBar(ctx) {
    let boss = null;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].alive && this.enemies[i].isBoss) {
        boss = this.enemies[i];
        break;
      }
    }
    if (!boss) return;

    ctx.save();
    const bw = Math.min(250, SCREEN_WIDTH - 36);
    const bx = SCREEN_WIDTH / 2 - bw / 2;
    const by = this.actionBarY;
    drawCartoonCard(ctx, bx, by, bw, 34, {
      radius: 17,
      fill: PALETTE.CARD_CREAM,
      lip: 3,
      borderWidth: 2.5,
      gloss: false,
    });
    drawCrownIcon(ctx, bx + 18, by + 17, 9);
    const barX = bx + 34;
    const barW = bw - 46;
    const ratio = Math.max(0, boss.hp / boss.maxHp);
    roundRectPath(ctx, barX, by + 19, barW, 8, 4);
    ctx.fillStyle = PALETTE.INK;
    ctx.fill();
    roundRectPath(ctx, barX + 1, by + 20, Math.max(0, (barW - 2) * ratio), 6, 3);
    ctx.fillStyle = '#EF4444';
    ctx.fill();

    ctx.font = `800 10px ${FONT_FAMILY}`;
    ctx.fillStyle = PALETTE.INK;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${boss.cfg.name} (${Math.ceil(boss.hp)}/${Math.ceil(boss.maxHp)})`, barX, by + 10);
    ctx.restore();
  }

  getNextWavePreviewText(compact) {
    let groups = null;
    if (this.isEndless) {
      groups = this.buildEndlessWave(this.waveIndex + 1);
    } else if (this.waveIndex < this.level.waves.length) {
      groups = this.level.waves[this.waveIndex];
    }
    if (!groups || groups.length === 0) return '';
    const seen = {};
    const names = [];
    for (let i = 0; i < groups.length; i++) {
      const t = groups[i].type;
      if (seen[t] || !ENEMY_CONFIGS[t]) continue;
      seen[t] = true;
      const full = ENEMY_CONFIGS[t].name;
      names.push(compact ? (full.length > 3 ? full.slice(-3) : full) : full);
    }
    return names.slice(0, 2).join(compact ? '/' : '·');
  }

  renderFloatingActionPills(ctx) {
    const hasAd = this.canOfferRewardedAd();
    const showAirdrop = hasAd && !this.airdropUsed && this.waveIndex <= 1;
    const showEarly = !this.waveRunning && this.enemies.length === 0 && (this.isEndless || !this.allWavesDone);

    // Optional Wave 1 Airdrop 3-tier tower IAA pill in action strip
    if (showAirdrop) {
      const aw = 116;
      const ah = 34;
      const ax = 12;
      const ay = this.actionBarY;
      const rect = { x: ax, y: ay, w: aw, h: ah };
      this.uiHitboxes.airdropBtn = rect;
      drawJellyButton(ctx, rect.x, rect.y, rect.w, rect.h, {
        fill: PALETTE.YELLOW,
        icon: drawTvAdIcon,
        label: this.rewardedActionLabel('看视频空降3级塔'),
        textColor: PALETTE.INK,
        textStrokeWidth: 0,
        fontSize: 11,
        lip: 3,
      });
    }

    // Early wave button + Next-Wave Enemy Preview pill in action strip above board
    if (showEarly) {
      const ew = showAirdrop ? 114 : 132;
      const eh = 34;
      const ex = SCREEN_WIDTH - ew - 12;
      const ey = this.actionBarY;
      const rect = { x: ex, y: ey, w: ew, h: eh };
      this.uiHitboxes.earlyWave = rect;
      drawJellyButton(ctx, rect.x, rect.y, rect.w, rect.h, {
        fill: PALETTE.MINT_LIGHT,
        icon: (c, cx, cy, r) => drawPlayIcon(c, cx, cy, r * 0.85, PALETTE.INK, 'none'),
        label: showAirdrop ? '提前开波' : '提前开波 +15',
        textColor: PALETTE.INK,
        textStrokeWidth: 0,
        fontSize: 11,
        lip: 3,
      });

      const leftStart = showAirdrop ? 132 : 12;
      const previewW = ex - leftStart - 6;
      const previewNames = this.getNextWavePreviewText(previewW < 155);
      if (previewNames && previewW >= 86) {
        drawCartoonCard(ctx, leftStart, ey + 2, previewW, 30, {
          radius: 15,
          fill: PALETTE.CARD_CREAM,
          lip: 2,
          borderWidth: 2,
          gloss: false,
        });
        ctx.save();
        ctx.font = `800 ${previewW < 155 ? 10 : 11}px ${FONT_FAMILY}`;
        ctx.fillStyle = PALETTE.INK;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`下波: ${previewNames}`, leftStart + previewW / 2, ey + 16);
        ctx.restore();
      }
    }

    // Gentle non-blocking Level 1-1 onboarding hint pill until first build/selection
    if (!this.isEndless && this.level.id === 1 && this.towers.length === 0 && !this.selectedEmptyCell && !this.selectedTower && !this.relicChoices && !this.paused && !this.resultState) {
      const hw = Math.min(256, SCREEN_WIDTH - 36);
      const hx = (SCREEN_WIDTH - hw) / 2;
      const hy = this.dockY - 28;
      ctx.save();
      drawCartoonCard(ctx, hx, hy, hw, 24, {
        radius: 12,
        fill: 'rgba(255, 253, 247, 0.94)',
        lip: 2,
        borderWidth: 2,
        gloss: false,
      });
      ctx.font = `800 11px ${FONT_FAMILY}`;
      ctx.fillStyle = PALETTE.INK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('点击草地建塔 · 点击盲盒可集火', SCREEN_WIDTH / 2, hy + 11);
      ctx.restore();
    }
  }

  renderTopHud(ctx) {
    const y = this.topBarY;
    const h = 36;

    const pauseRect = { x: 10, y, w: 38, h };
    this.uiHitboxes.pause = pauseRect;
    drawJellyButton(ctx, pauseRect.x, pauseRect.y, pauseRect.w, pauseRect.h, {
      fill: PALETTE.WHITE,
      icon: drawPauseIcon,
      lip: 3,
      radius: 18,
    });

    const waveX = 54;
    const waveW = Math.min(100, SCREEN_WIDTH * 0.26);
    ctx.save();
    roundRectPath(ctx, waveX, y + 3, waveW, h, h / 2);
    ctx.fillStyle = PALETTE.INK;
    ctx.fill();
    roundRectPath(ctx, waveX, y, waveW, h, h / 2);
    ctx.fillStyle = PALETTE.YELLOW;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
    ctx.font = `800 13px ${FONT_FAMILY}`;
    ctx.fillStyle = PALETTE.INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const waveLabel = this.isEndless
      ? `无尽 ${Math.max(1, this.waveIndex)} 波`
      : `第 ${Math.max(1, this.waveIndex)}/${this.level.waves.length} 波`;
    ctx.fillText(waveLabel, waveX + waveW / 2, y + h / 2 + 1);
    ctx.restore();

    const spdRect = { x: waveX + waveW + 6, y, w: 46, h };
    this.uiHitboxes.speed = spdRect;
    drawJellyButton(ctx, spdRect.x, spdRect.y, spdRect.w, spdRect.h, {
      fill: this.speedMult > 1 ? PALETTE.SKY : PALETTE.WHITE,
      label: `${this.speedMult}x`,
      textColor: this.speedMult > 1 ? PALETTE.WHITE : PALETTE.INK,
      textStrokeWidth: this.speedMult > 1 ? 2.5 : 0,
      fontSize: 14,
      lip: 3,
    });

    const coinX = spdRect.x + spdRect.w + 6;
    const hpW = 68;
    const hpX = SCREEN_WIDTH - 10 - hpW;
    const coinW = Math.max(72, hpX - coinX - 6);
    drawResourcePill(ctx, coinX, y, coinW, h, PALETTE.MINT_LIGHT, drawCoinIcon, `${this.gold}`);
    drawResourcePill(ctx, hpX, y, hpW, h, PALETTE.PEACH, drawHeartIcon, `${this.carrot.hp}`);
  }

  renderBottomDock(ctx) {
    const y = this.dockY;
    const h = this.dockH;
    const x = 10;
    const w = SCREEN_WIDTH - 20;

    drawCartoonCard(ctx, x, y, w, h, {
      radius: 22,
      fill: PALETTE.CARD_CREAM,
      lip: 5,
      borderWidth: 3,
    });

    const pad = 10;
    const btnH = h - 18;
    const btnW = Math.floor((w - pad * 4) * 0.31);

    const fRect = { x: x + pad, y: y + 7, w: btnW, h: btnH };
    this.uiHitboxes.skillFreeze = fRect;
    const hasAd = this.canOfferRewardedAd();
    const fReady = this.freezeCd <= 0 && this.gold >= 70;
    const fCanFreeAd = hasAd && this.freezeCd <= 0 && this.gold < 70;
    drawJellyButton(ctx, fRect.x, fRect.y, fRect.w, fRect.h, {
      fill: this.freezeCd > 0 ? '#CBD5E1' : '#7DD3FC',
      icon: fCanFreeAd ? drawTvAdIcon : drawSnowflakeIcon,
      label: this.freezeCd > 0 ? `${Math.ceil(this.freezeCd)}s` : (fCanFreeAd ? '急冻·广告' : '急冻 70'),
      fontSize: 11,
      textColor: (this.freezeCd > 0 || (!fReady && !fCanFreeAd)) ? '#64748B' : PALETTE.INK,
      textStrokeWidth: 0,
      disabled: !fReady && !fCanFreeAd,
      lip: 4,
      radius: 16,
    });

    const nRect = { x: fRect.x + btnW + pad, y: y + 7, w: btnW, h: btnH };
    this.uiHitboxes.skillNuke = nRect;
    const nReady = this.nukeCd <= 0 && this.gold >= 110;
    const nCanFreeAd = hasAd && this.nukeCd <= 0 && this.gold < 110;
    drawJellyButton(ctx, nRect.x, nRect.y, nRect.w, nRect.h, {
      fill: this.nukeCd > 0 ? '#CBD5E1' : PALETTE.ORANGE_LIGHT,
      icon: nCanFreeAd ? drawTvAdIcon : drawBombIcon,
      label: this.nukeCd > 0 ? `${Math.ceil(this.nukeCd)}s` : (nCanFreeAd ? '核弹·广告' : '核弹 110'),
      fontSize: 11,
      textColor: (this.nukeCd > 0 || (!nReady && !nCanFreeAd)) ? '#64748B' : PALETTE.WHITE,
      textStrokeWidth: (this.nukeCd > 0 || (!nReady && !nCanFreeAd)) ? 0 : 2.5,
      disabled: !nReady && !nCanFreeAd,
      lip: 4,
      radius: 16,
    });

    const rX = nRect.x + btnW + pad;
    const rW = x + w - pad - rX;
    const rRect = { x: rX, y: y + 7, w: rW, h: btnH };
    this.uiHitboxes.skillRage = rRect;
    const rageFull = this.rageCharge >= 100 || this.rageTimer > 0;
    drawCartoonCard(ctx, rRect.x, rRect.y, rRect.w, rRect.h, {
      radius: 16,
      fill: this.rageTimer > 0 ? PALETTE.ORANGE : (rageFull ? PALETTE.YELLOW : '#F1F5F9'),
      lip: 4,
      borderWidth: 2.5,
    });
    if (this.rageTimer <= 0) {
      const fillW = Math.max(0, (rRect.w - 8) * (this.rageCharge / 100));
      if (fillW > 4) {
        roundRectPath(ctx, rRect.x + 4, rRect.y + 4, fillW, rRect.h - 8, 12);
        ctx.fillStyle = rageFull ? PALETTE.YELLOW : '#FDBA74';
        ctx.fill();
      }
    }
    drawBoltIcon(ctx, rRect.x + 17, rRect.y + rRect.h / 2, 8.5, this.rageTimer > 0 ? PALETTE.WHITE : PALETTE.YELLOW);
    drawOutlinedText(
      ctx,
      this.rageTimer > 0 ? `狂暴 ${this.rageTimer.toFixed(1)}s` : (rageFull ? '点击狂暴!' : `怒气 ${Math.floor(this.rageCharge)}%`),
      rRect.x + rRect.w * 0.57,
      rRect.y + rRect.h / 2,
      {
        size: 12,
        fill: this.rageTimer > 0 ? PALETTE.WHITE : PALETTE.INK,
        stroke: this.rageTimer > 0 ? PALETTE.INK : PALETTE.WHITE,
        lineWidth: 2.5,
      }
    );
  }

  renderSelectionOverlay(ctx) {
    this.uiHitboxes.buildOptions = [];
    this.uiHitboxes.upgradeBtn = null;
    this.uiHitboxes.sellBtn = null;

    if (this.selectedEmptyCell) {
      ctx.save();
      const allowed = this.level.allowedTowers || TOWER_LIST;
      const p = this.gridToPx(this.selectedEmptyCell.col, this.selectedEmptyCell.row);
      const itemW = 54;
      const itemH = 66;
      const gap = 6;
      const totalW = allowed.length * itemW + (allowed.length - 1) * gap + 16;
      const bx = Math.min(Math.max(10, p.x - totalW / 2), SCREEN_WIDTH - totalW - 10);
      const placeBelow = p.y - itemH - 34 < this.boardRect.y;
      const by = placeBelow ? p.y + this.cellSize * 0.55 : p.y - this.cellSize * 0.55 - itemH - 12;

      drawCartoonCard(ctx, bx, by, totalW, itemH + 12, {
        radius: 18,
        fill: PALETTE.CARD_CREAM,
        lip: 5,
        borderWidth: 3,
      });

      for (let i = 0; i < allowed.length; i++) {
        const tId = allowed[i];
        const cfg = TOWER_CONFIGS[tId];
        const cost = this.getTowerCost(tId);
        const canAfford = this.gold >= cost;
        const ix = bx + 8 + i * (itemW + gap);
        const iy = by + 6;
        const rect = { x: ix, y: iy, w: itemW, h: itemH, towerId: tId };
        this.uiHitboxes.buildOptions.push(rect);

        drawCartoonCard(ctx, ix, iy, itemW, itemH, {
          radius: 13,
          fill: canAfford ? '#FFFFFF' : '#E2E8F0',
          lip: 3,
          borderWidth: 2,
          gloss: false,
        });
        drawTowerSprite(ctx, tId, 1, ix + itemW / 2, iy + 24, 42, { hideStars: true });
        ctx.font = `800 10px ${FONT_FAMILY}`;
        ctx.fillStyle = PALETTE.INK;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(cfg.shortName, ix + itemW / 2, iy + 46);

        drawCoinIcon(ctx, ix + 15, iy + 58, 5.5);
        ctx.font = `800 11px ${FONT_FAMILY}`;
        ctx.fillStyle = canAfford ? '#059669' : '#DC2626';
        ctx.textAlign = 'left';
        ctx.fillText(`${cost}`, ix + 24, iy + 58.5);
      }
      ctx.restore();
      return;
    }

    if (this.selectedTower) {
      ctx.save();
      const t = this.selectedTower;
      const p = this.gridToPx(t.col, t.row);
      const panelW = 208;
      const panelH = 88;
      const px = Math.min(Math.max(10, p.x - panelW / 2), SCREEN_WIDTH - panelW - 10);
      const placeBelow = p.y - panelH - 36 < this.boardRect.y;
      const py = placeBelow ? p.y + this.cellSize * 0.55 : p.y - this.cellSize * 0.55 - panelH - 8;

      drawCartoonCard(ctx, px, py, panelW, panelH, {
        radius: 18,
        fill: PALETTE.CARD_CREAM,
        lip: 5,
        borderWidth: 3,
      });

      // Transparent stats tooltip row (reflects permanent tech + relics + WiFi)
      const curStats = t.getStats(this.mods);
      let nextDamage = null;
      if (t.canUpgrade()) {
        t.level += 1;
        nextDamage = t.getStats(this.mods).damage;
        t.level -= 1;
      }
      const techLv = this.databus.getTowerTechLevel(t.type);
      const techTag = techLv > 1 ? ` 科${techLv}` : '';
      const tipText = nextDamage !== null
        ? `${t.cfg.shortName} Lv.${t.level}${techTag} · 攻 ${curStats.damage}→${nextDamage}`
        : `${t.cfg.shortName} 满级${techTag} · 攻 ${curStats.damage}${t.wifiBoost ? ' (WiFi)' : ''}`;
      ctx.font = `800 11px ${FONT_FAMILY}`;
      ctx.fillStyle = PALETTE.INK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tipText, px + panelW / 2, py + 15);

      const canUp = t.canUpgrade();
      const upCost = t.getUpgradeCost(this.mods.costDiscount);
      const upRect = { x: px + 8, y: py + 29, w: 104, h: 46 };
      this.uiHitboxes.upgradeBtn = upRect;
      drawJellyButton(ctx, upRect.x, upRect.y, upRect.w, upRect.h, {
        fill: !canUp ? '#CBD5E1' : (this.gold >= upCost ? PALETTE.MINT : '#FCA5A5'),
        label: canUp ? `升级 ${upCost}` : '已满级',
        fontSize: 12,
        textColor: PALETTE.INK,
        textStrokeWidth: 0,
        lip: 3,
        radius: 14,
      });

      const sellVal = t.getSellValue();
      const sellRect = { x: px + 118, y: py + 29, w: 82, h: 46 };
      this.uiHitboxes.sellBtn = sellRect;
      drawJellyButton(ctx, sellRect.x, sellRect.y, sellRect.w, sellRect.h, {
        fill: PALETTE.PEACH,
        label: `拆 +${sellVal}`,
        fontSize: 12,
        textColor: PALETTE.INK,
        textStrokeWidth: 0,
        lip: 3,
        radius: 14,
      });
      ctx.restore();
    }
  }

  renderSkillRescueModal(ctx) {
    ctx.save();
    ctx.fillStyle = 'rgba(63, 46, 38, 0.62)';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    const mw = 290;
    const mh = 220;
    const mx = (SCREEN_WIDTH - mw) / 2;
    const my = (SCREEN_HEIGHT - mh) / 2;
    drawCartoonCard(ctx, mx, my, mw, mh, { radius: 26, fill: PALETTE.CARD_CREAM, lip: 7, borderWidth: 3.5 });
    const isFreeze = this.skillRescueSkill === 'freeze';
    drawRibbonHeader(ctx, SCREEN_WIDTH / 2, my + 4, 195, 42, isFreeze ? '急冻补给救援' : '核弹补给救援', PALETTE.SKY_LIGHT);

    ctx.font = `700 13px ${FONT_FAMILY}`;
    ctx.fillStyle = PALETTE.INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('当前金币不够啦，看段小视频', SCREEN_WIDTH / 2, my + 78);
    ctx.fillText(isFreeze ? '可免费释放一次全屏急冻！' : '可免费轰炸一次全屏核弹！', SCREEN_WIDTH / 2, my + 100);

    const okBtn = { x: mx + 22, y: my + 130, w: mw - 44, h: 44 };
    const cancelBtn = { x: SCREEN_WIDTH / 2 - 55, y: my + mh - 38, w: 110, h: 30 };
    this.uiHitboxes.rescueConfirm = okBtn;
    this.uiHitboxes.rescueCancel = cancelBtn;

    drawJellyButton(ctx, okBtn.x, okBtn.y, okBtn.w, okBtn.h, {
      fill: PALETTE.MINT,
      icon: drawTvAdIcon,
      label: this.rewardedActionLabel('看视频免费释放一次'),
      fontSize: 15,
      lip: 4,
    });
    drawJellyButton(ctx, cancelBtn.x, cancelBtn.y, cancelBtn.w, cancelBtn.h, {
      fill: PALETTE.WHITE,
      label: '暂不需要',
      textColor: PALETTE.INK,
      textStrokeWidth: 0,
      fontSize: 12,
      lip: 2,
    });
    ctx.restore();
  }

  renderRelicModal(ctx) {
    ctx.save();
    ctx.fillStyle = 'rgba(63, 46, 38, 0.65)';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    const hasAd = this.canOfferRewardedAd();
    const mw = Math.min(354, SCREEN_WIDTH - 24);
    const mh = hasAd ? 360 : 302;
    const mx = (SCREEN_WIDTH - mw) / 2;
    const my = (SCREEN_HEIGHT - mh) / 2;

    drawCartoonCard(ctx, mx, my, mw, mh, {
      radius: 26,
      fill: PALETTE.CARD_CREAM,
      lip: 7,
      borderWidth: 3.5,
    });
    drawRibbonHeader(ctx, SCREEN_WIDTH / 2, my + 4, mw * 0.82, 42, '波间脑洞秘宝三选一', PALETTE.YELLOW);

    this.uiHitboxes.relicCards = [];
    const cw = (mw - 36) / 3;
    const ch = 225;
    const cy = my + 58;
    for (let i = 0; i < this.relicChoices.length; i++) {
      const r = this.relicChoices[i];
      const cx = mx + 12 + i * (cw + 6);
      const rect = { x: cx, y: cy, w: cw, h: ch, relic: r };
      this.uiHitboxes.relicCards.push(rect);

      drawCartoonCard(ctx, cx, cy, cw, ch, {
        radius: 18,
        fill: r.color,
        lip: 4,
        borderWidth: 2.8,
      });

      drawRelicIcon(ctx, r.iconId, cx + cw / 2, cy + 44, 18);

      drawOutlinedText(ctx, r.title, cx + cw / 2, cy + 88, {
        size: 13,
        fill: PALETTE.INK,
        stroke: PALETTE.WHITE,
        lineWidth: 2.5,
      });

      ctx.font = `700 10.5px ${FONT_FAMILY}`;
      ctx.fillStyle = PALETTE.INK_SOFT;
      this.drawWrappedText(ctx, r.desc, cx + cw / 2, cy + 118, cw - 10, 16);

      drawJellyButton(ctx, cx + 8, cy + ch - 42, cw - 16, 32, {
        fill: r.accent,
        label: '选择',
        fontSize: 13,
        lip: 3,
      });
    }

    if (hasAd) {
      const btnGap = 10;
      const btnW = (mw - 28 - btnGap) / 2;
      const rerollRect = { x: mx + 14, y: my + mh - 52, w: btnW, h: 36 };
      const allRect = { x: mx + 14 + btnW + btnGap, y: my + mh - 52, w: btnW, h: 36 };
      this.uiHitboxes.relicReroll = rerollRect;
      this.uiHitboxes.relicAllBtn = allRect;
      drawJellyButton(ctx, rerollRect.x, rerollRect.y, rerollRect.w, rerollRect.h, {
        fill: PALETTE.WHITE,
        icon: drawTvAdIcon,
        label: this.rewardedActionLabel('看视频换一批'),
        fontSize: 13,
        textColor: PALETTE.INK,
        textStrokeWidth: 0,
        lip: 3,
      });
      drawJellyButton(ctx, allRect.x, allRect.y, allRect.w, allRect.h, {
        fill: PALETTE.YELLOW,
        icon: drawTvAdIcon,
        label: this.rewardedActionLabel('看视频全都要!'),
        fontSize: 13,
        textColor: PALETTE.INK,
        textStrokeWidth: 0,
        lip: 3,
      });
    } else {
      this.uiHitboxes.relicReroll = null;
      this.uiHitboxes.relicAllBtn = null;
    }
    ctx.restore();
  }

  renderPauseModal(ctx) {
    ctx.save();
    ctx.fillStyle = 'rgba(63, 46, 38, 0.6)';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    const mw = 290;
    const mh = 276;
    const mx = (SCREEN_WIDTH - mw) / 2;
    const my = (SCREEN_HEIGHT - mh) / 2;
    drawCartoonCard(ctx, mx, my, mw, mh, { radius: 26, fill: PALETTE.CARD_CREAM, lip: 7, borderWidth: 3.5 });
    drawRibbonHeader(ctx, SCREEN_WIDTH / 2, my + 4, 210, 42, '暂停中', PALETTE.YELLOW);

    ctx.font = `800 12px ${FONT_FAMILY}`;
    ctx.fillStyle = PALETTE.INK_SOFT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const waveLabel = this.isEndless ? `无尽第 ${this.waveIndex} 波` : `第 ${this.waveIndex}/${this.level.waves.length} 波`;
    ctx.fillText(`${waveLabel} · 本局已获秘宝: ${this.pickedRelics.length}`, SCREEN_WIDTH / 2, my + 60);

    const r1 = { x: mx + 35, y: my + 84, w: mw - 70, h: 46 };
    const r2 = { x: mx + 35, y: my + 144, w: mw - 70, h: 46 };
    const r3 = { x: mx + 35, y: my + 204, w: mw - 70, h: 46 };
    this.uiHitboxes.resumeBtn = r1;
    this.uiHitboxes.restartBtn = r2;
    this.uiHitboxes.homeBtn = r3;

    drawJellyButton(ctx, r1.x, r1.y, r1.w, r1.h, {
      fill: PALETTE.MINT,
      icon: (c, cx, cy, r) => drawPlayIcon(c, cx, cy, r * 0.85, PALETTE.WHITE, 'none'),
      label: '继续防守',
      fontSize: 16,
    });
    drawJellyButton(ctx, r2.x, r2.y, r2.w, r2.h, {
      fill: PALETTE.SKY,
      icon: drawRefreshIcon,
      label: '重新挑战',
      fontSize: 16,
    });
    drawJellyButton(ctx, r3.x, r3.y, r3.w, r3.h, {
      fill: PALETTE.ORANGE,
      icon: drawHomeIcon,
      label: '返回大厅',
      fontSize: 16,
    });
    ctx.restore();
  }

  canOfferRewardedAd() {
    const ad = this.adManager;
    if (!ad) return false;
    if (typeof ad.canOfferRewarded === 'function') return ad.canOfferRewarded();
    return Boolean(typeof ad.isRewardedAvailable === 'function' && ad.isRewardedAvailable());
  }

  maybeTriggerInterstitialOnLeave() {
    if (!this.adManager || typeof this.adManager.maybeShowInterstitial !== 'function') return;
    if (this.isEndless) return;
    if (this.resultState === 'win' || (this.resultState === 'lose' && !this.adUsedThisRun)) {
      this.adManager.maybeShowInterstitial(this.level.id);
    }
  }

  isRewardedLoadingForUi() {
    const ad = this.adManager;
    return Boolean(ad && typeof ad.isRewardedLoading === 'function' && ad.isRewardedLoading());
  }

  rewardedActionLabel(baseLabel) {
    const ad = this.adManager;
    if (ad && typeof ad.isRewardedAvailable === 'function' && !ad.isRewardedAvailable()) {
      return this.isRewardedLoadingForUi() ? '广告加载中...' : '点击加载广告';
    }
    return baseLabel;
  }

  getPendingDoubleAd() {
    if (!this.databus || typeof this.databus.getPendingAdIntents !== 'function') return null;
    const list = this.databus.getPendingAdIntents();
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i];
      if (!item || item.placement !== 'win_double_coins') continue;
      if (this.winToken && item.winToken && item.winToken !== this.winToken) continue;
      return item;
    }
    return null;
  }

  onAdRewardsReconciled(result) {
    if (!result || !Array.isArray(result.recovered) || !this.winToken) return;
    for (let i = 0; i < result.recovered.length; i++) {
      const rec = result.recovered[i];
      if (!rec || rec.placement !== 'win_double_coins') continue;
      if (rec.winToken && rec.winToken !== this.winToken) continue;
      this.doublePending = false;
      this.doubleClaimed = true;
      this.doubleAwardedCoins = Math.max(0, Math.floor(Number(rec.grantedCoins) || 0));
      this.doubleMessage = '双倍奖励已到账（延迟同步）';
      if (this.audio) this.audio.play('coin', 50);
      return;
    }
  }

  renderResultModal(ctx) {
    ctx.save();
    ctx.fillStyle = 'rgba(63, 46, 38, 0.65)';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    const isWin = this.resultState === 'win';
    const summary = this.rewardSummary || { stars: 0, goldenCarrot: false, allClear: false, rewardCoins: 0 };
    const hasAd = this.canOfferRewardedAd();
    const pendingDoubleAd = isWin ? this.getPendingDoubleAd() : null;
    const isEndlessLose = !isWin && this.isEndless;
    const pendingWin = isWin && this.completionState === 'pending';
    // 双倍按钮只在服务端确认首通（拿到 winToken）后展示；广告未就绪时若有待对账 intent 仍展示同步态
    const showDbl = isWin && this.completionState === 'confirmed' && summary.firstClear === true &&
      Boolean(this.winToken) && !this.doubleClaimed && (this.doublePending || hasAd || Boolean(pendingDoubleAd));
    const showRetry = isWin && this.completionState === 'failed' && this.completionRetryable;
    const showRevive = !isWin && !this.adUsedThisRun && hasAd;
    const mw = Math.min(332, SCREEN_WIDTH - 28);
    const mh = isWin ? (showDbl ? 416 : 364) : (showRevive ? 332 : 272);
    const mx = (SCREEN_WIDTH - mw) / 2;
    const my = (SCREEN_HEIGHT - mh) / 2;

    drawCartoonCard(ctx, mx, my, mw, mh, { radius: 28, fill: PALETTE.CARD_CREAM, lip: 7, borderWidth: 3.5 });
    const titleText = isWin
      ? (pendingWin ? '结算确认中...' : (summary.goldenCarrot ? '金萝卜达成！' : '防守成功！'))
      : (this.isEndless ? `无尽战绩 ${summary.endlessWaves} 波！` : '萝卜被啃啦！');
    drawRibbonHeader(ctx, SCREEN_WIDTH / 2, my + 4, mw * 0.78, 44, titleText, isWin ? PALETTE.YELLOW : PALETTE.PEACH);

    drawCarrotCharacter(ctx, SCREEN_WIDTH / 2, my + 92, 34, {
      skinId: this.skin.id,
      mood: isWin ? 'cool' : 'hurt',
      time: this.time,
    });

    if (isWin) {
      for (let i = 0; i < 3; i++) {
        drawStarIcon(ctx, SCREEN_WIDTH / 2 + (i - 1) * 42, my + 154, 16, i < summary.stars);
      }

      drawMiniCarrotIcon(ctx, SCREEN_WIDTH / 2 - 68, my + 196, 13, summary.goldenCarrot ? 'gold' : false);
      ctx.font = `800 13px ${FONT_FAMILY}`;
      ctx.fillStyle = PALETTE.INK;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(summary.goldenCarrot ? '完美无伤金萝卜' : '通关心萝卜', SCREEN_WIDTH / 2 - 48, my + 196);

      // 奖励行：只有服务端确认（或离线单机钱包入账）后才显示到账金额
      drawCoinIcon(ctx, SCREEN_WIDTH / 2 - 74, my + 228, 9);
      ctx.textAlign = 'left';
      ctx.font = `800 14px ${FONT_FAMILY}`;
      let coinLine = '';
      let coinColor = '#059669';
      if (this.completionState === 'pending') {
        coinLine = '正在确认结算奖励...';
        coinColor = '#D97706';
      } else if (this.completionState === 'failed') {
        coinLine = '+0 萝卜币（结算未确认）';
        coinColor = '#DC2626';
      } else if (summary.source === 'offline') {
        coinLine = `+${summary.rewardCoins} 萝卜币（离线单机钱包）`;
        coinColor = '#B45309';
      } else if (summary.firstClear) {
        const totalShown = summary.rewardCoins + (this.doubleClaimed ? this.doubleAwardedCoins : 0);
        coinLine = `+${totalShown} 萝卜币${this.doubleClaimed ? '（含双倍已到账）' : ''}`;
      } else {
        coinLine = '重打关卡 · 不发放金币奖励';
        coinColor = '#64748B';
      }
      ctx.fillStyle = coinColor;
      ctx.fillText(coinLine, SCREEN_WIDTH / 2 - 60, my + 228);

      // 结算/双倍状态说明
      let statusMsg = '';
      let statusColor = PALETTE.INK_SOFT;
      if (this.completionState === 'pending') {
        statusMsg = this.completionMessage || '正在向服务器确认结算...';
        statusColor = '#D97706';
      } else if (this.completionState === 'failed') {
        statusMsg = this.completionMessage || '结算未确认，奖励未发放';
        statusColor = '#DC2626';
      } else if (this.doublePending) {
        statusMsg = '正在确认广告双倍奖励...';
        statusColor = '#D97706';
      } else if (pendingDoubleAd) {
        statusMsg = '广告奖励同步中，稍后自动到账';
        statusColor = '#D97706';
      } else if (this.doubleMessage) {
        statusMsg = this.doubleMessage;
        statusColor = this.doubleClaimed ? '#059669' : '#DC2626';
      } else if (this.completionMessage) {
        statusMsg = this.completionMessage;
        statusColor = summary.source === 'offline' ? '#B45309' : '#059669';
      }
      if (statusMsg) {
        ctx.font = `700 10px ${FONT_FAMILY}`;
        ctx.fillStyle = statusColor;
        ctx.textAlign = 'center';
        ctx.fillText(statusMsg.length > 27 ? `${statusMsg.slice(0, 26)}…` : statusMsg, SCREEN_WIDTH / 2, my + 247);
      }

      // 服务端确认首通后的双倍奖励入口（走 SSV intent，服务端确认后才标记已领取）
      if (showDbl) {
        const bDbl = { x: mx + 22, y: my + 258, w: mw - 44, h: 46 };
        this.uiHitboxes.doubleBtn = bDbl;
        drawJellyButton(ctx, bDbl.x, bDbl.y, bDbl.w, bDbl.h, {
          fill: PALETTE.MINT,
          icon: drawTvAdIcon,
          label: pendingDoubleAd
            ? '广告奖励同步中，稍后自动到账'
            : (this.doublePending ? '正在确认双倍奖励...' : this.rewardedActionLabel(`看视频双倍领币 +${summary.rewardCoins}`)),
          fontSize: 13,
          disabled: this.doublePending || Boolean(pendingDoubleAd),
        });
      }

      const rowY = showDbl ? my + 310 : my + 258;
      if (showRetry) {
        const retryBtn = { x: mx + 22, y: rowY, w: mw - 44, h: 34 };
        this.uiHitboxes.retryCompleteBtn = retryBtn;
        drawJellyButton(ctx, retryBtn.x, retryBtn.y, retryBtn.w, retryBtn.h, {
          fill: PALETTE.SKY_LIGHT,
          icon: drawRefreshIcon,
          label: '重试上报结算',
          textColor: PALETTE.INK,
          textStrokeWidth: 0,
          fontSize: 12,
          lip: 3,
        });
      } else {
        const shareBtn = { x: mx + 22, y: rowY, w: mw - 44, h: 34 };
        this.uiHitboxes.shareBtn = shareBtn;
        drawJellyButton(ctx, shareBtn.x, shareBtn.y, shareBtn.w, shareBtn.h, {
          fill: PALETTE.YELLOW_SOFT,
          label: '炫耀战绩给好友',
          textColor: PALETTE.INK,
          textStrokeWidth: 0,
          fontSize: 12,
          lip: 3,
        });
      }

      const bHome = { x: mx + 18, y: my + mh - 64, w: (mw - 48) / 2, h: 46 };
      const bNext = { x: mx + 30 + (mw - 48) / 2, y: my + mh - 64, w: (mw - 48) / 2, h: 46 };
      this.uiHitboxes.homeBtn = bHome;
      this.uiHitboxes.nextBtn = bNext;

      drawJellyButton(ctx, bHome.x, bHome.y, bHome.w, bHome.h, {
        fill: PALETTE.WHITE,
        icon: drawHomeIcon,
        label: '返回大厅',
        textColor: PALETTE.INK,
        textStrokeWidth: 0,
        fontSize: 15,
      });
      drawJellyButton(ctx, bNext.x, bNext.y, bNext.w, bNext.h, {
        fill: PALETTE.ORANGE,
        icon: (c, cx, cy, r) => drawPlayIcon(c, cx, cy, r * 0.85, PALETTE.WHITE, 'none'),
        label: this.level.id < LEVEL_CONFIGS.length ? '下一关' : '再次挑战',
        fontSize: 15,
      });
    } else {
      if (isEndlessLose) {
        let msg = '正在提交无尽战绩并确认奖励...';
        let color = '#D97706';
        if (this.endlessFinalizeState === 'confirmed') {
          const deferred = Math.max(0, Math.floor(Number(summary.deferredCoins) || 0));
          msg = `已上榜！本局奖励 +${summary.rewardCoins} 萝卜币` +
            `${deferred > 0 ? `，另有 ${deferred} 将按日补发` : ''}（服务端确认）`;
          color = '#059669';
        } else if (this.endlessFinalizeState === 'failed') {
          msg = `未能计入联机榜：${this.endlessFinalizeMessage || '联机结算失败'}`;
          color = '#DC2626';
        } else if (this.endlessFinalizeState === 'offline') {
          msg = `离线单机：+${summary.rewardCoins} 萝卜币已存入离线钱包，未上榜`;
          color = '#B45309';
        } else if (this.endlessFinalizeState === 'deferred') {
          msg = `已清 ${summary.endlessWaves} 波：复活可继续冲榜，离开则按当前波次结算`;
          color = PALETTE.INK_SOFT;
        } else if (this.endlessFinalizeState === 'pending') {
          msg = '正在提交无尽战绩并确认奖励...';
          color = '#D97706';
        }
        ctx.font = `700 11px ${FONT_FAMILY}`;
        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        this.drawWrappedText(ctx, msg, SCREEN_WIDTH / 2, showRevive ? my + 150 : my + 146, mw - 34, 16);
      } else {
        ctx.font = `700 13px ${FONT_FAMILY}`;
        ctx.fillStyle = PALETTE.INK_SOFT;
        ctx.textAlign = 'center';
        ctx.fillText(
          '差一点点就守住了，再加几座塔试试！',
          SCREEN_WIDTH / 2,
          my + 162
        );
      }

      if (showRevive) {
        const bRevive = { x: mx + 26, y: my + 194, w: mw - 52, h: 46 };
        this.uiHitboxes.reviveBtn = bRevive;
        drawJellyButton(ctx, bRevive.x, bRevive.y, bRevive.w, bRevive.h, {
          fill: PALETTE.MINT,
          icon: drawTvAdIcon,
          label: this.rewardedActionLabel('看视频满血复活 +180币'),
          fontSize: 14,
        });
      }

      const bHome = { x: mx + 18, y: my + mh - 64, w: (mw - 48) / 2, h: 46 };
      const bRetry = { x: mx + 30 + (mw - 48) / 2, y: my + mh - 64, w: (mw - 48) / 2, h: 46 };
      this.uiHitboxes.homeBtn = bHome;
      this.uiHitboxes.restartBtn = bRetry;

      drawJellyButton(ctx, bHome.x, bHome.y, bHome.w, bHome.h, {
        fill: PALETTE.WHITE,
        icon: drawHomeIcon,
        label: '返回大厅',
        textColor: PALETTE.INK,
        textStrokeWidth: 0,
        fontSize: 15,
      });
      drawJellyButton(ctx, bRetry.x, bRetry.y, bRetry.w, bRetry.h, {
        fill: PALETTE.ORANGE,
        icon: drawRefreshIcon,
        label: '重新挑战',
        fontSize: 15,
      });
    }

    ctx.restore();
  }

  drawWrappedText(ctx, text, cx, startY, maxW, lineH) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let line = '';
    let y = startY;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const test = line + ch;
      if (ctx.measureText(test).width > maxW && line.length > 0) {
        if ('%％，。！、)'.indexOf(ch) >= 0 || /[0-9]/.test(ch)) {
          let cut = line.length;
          while (cut > 1 && /[+0-9.]/.test(line[cut - 1])) cut--;
          if (cut === line.length && line.length > 1) cut = line.length - 1;
          if (cut > 0) {
            const carry = line.slice(cut);
            ctx.fillText(line.slice(0, cut), cx, y);
            line = carry + ch;
          } else {
            ctx.fillText(line, cx, y);
            line = ch;
          }
        } else {
          ctx.fillText(line, cx, y);
          line = ch;
        }
        y += lineH;
      } else {
        line = test;
      }
    }
    if (line) ctx.fillText(line, cx, y);
    ctx.restore();
  }

  handleTap(x, y) {
    if (this.skillRescueSkill) {
      if (this.uiHitboxes.rescueConfirm && pointInRect(x, y, this.uiHitboxes.rescueConfirm)) {
        const sk = this.skillRescueSkill;
        this.skillRescueSkill = null;
        this.adManager.showRewarded(`skill_rescue_${sk}`, () => {
          if (sk === 'freeze') {
            this.freezeCd = 16 * this.mods.skillCooldownMult;
            this.triggerFreezeAll(4.0, true);
          } else {
            this.executeNuke();
          }
        });
      } else if (this.uiHitboxes.rescueCancel && pointInRect(x, y, this.uiHitboxes.rescueCancel)) {
        this.skillRescueSkill = null;
      }
      return;
    }

    if (this.relicChoices) {
      const cards = this.uiHitboxes.relicCards || [];
      for (let i = 0; i < cards.length; i++) {
        if (pointInRect(x, y, cards[i])) {
          this.pickRelic(cards[i].relic);
          return;
        }
      }
      if (this.uiHitboxes.relicReroll && pointInRect(x, y, this.uiHitboxes.relicReroll)) {
        this.adManager.showRewarded('relic_reroll', () => {
          this.openRelicChoice();
          this.audio.play('pop', 50);
        });
        return;
      }
      if (this.uiHitboxes.relicAllBtn && pointInRect(x, y, this.uiHitboxes.relicAllBtn)) {
        this.adManager.showRewarded('relic_take_all', () => {
          const all = this.relicChoices ? this.relicChoices.slice() : [];
          for (let i = 0; i < all.length; i++) {
            this.pickedRelics.push(all[i]);
            this.relicStacks[all[i].id] = (this.relicStacks[all[i].id] || 0) + 1;
            all[i].apply(this.mods, this);
          }
          this.relicChoices = null;
          this.waveCooldown = 1.2;
          this.audio.play('victory', 60);
          this.particles.showBanner('全都要! 三秘宝同时生效!', 1.8);
        });
      }
      return;
    }

    if (this.paused) {
      if (this.uiHitboxes.resumeBtn && pointInRect(x, y, this.uiHitboxes.resumeBtn)) {
        this.paused = false;
      } else if (this.uiHitboxes.restartBtn && pointInRect(x, y, this.uiHitboxes.restartBtn)) {
        if (this.isEndless && this.lastClearedWave > 0) {
          this.finalizeEndlessRun();
        }
        this.onNextLevel(this.level.id, { endless: this.isEndless });
      } else if (this.uiHitboxes.homeBtn && pointInRect(x, y, this.uiHitboxes.homeBtn)) {
        if (this.isEndless && this.lastClearedWave > 0) {
          this.finalizeEndlessRun();
        }
        this.onExitHome();
      }
      return;
    }

    if (this.resultState) {
      if (this.uiHitboxes.retryCompleteBtn && pointInRect(x, y, this.uiHitboxes.retryCompleteBtn) &&
        this.completionState === 'failed' && this.completionRetryable) {
        // 复用同一 levelToken + 同一 requestId 重试上报（服务端幂等）
        this.submitLevelResult({ retry: true });
        return;
      }
      if (this.uiHitboxes.doubleBtn && pointInRect(x, y, this.uiHitboxes.doubleBtn) && !this.doubleClaimed && !this.doublePending) {
        const pendingDouble = this.getPendingDoubleAd();
        if (pendingDouble) {
          if (typeof wx !== 'undefined' && wx.showToast) {
            wx.showToast({ title: '广告奖励同步中，稍后自动到账', icon: 'none', duration: 1600 });
          }
          if (this.network && typeof this.network.reconcilePendingAdIntents === 'function') {
            Promise.resolve(this.network.reconcilePendingAdIntents(this.databus)).then((result) => {
              if (!result) return;
              if (Array.isArray(result.recovered) && result.recovered.length) {
                this.onAdRewardsReconciled(result);
                if (typeof wx !== 'undefined' && wx.showToast) {
                  wx.showToast({ title: '广告奖励已到账', icon: 'none', duration: 1600 });
                }
                return;
              }
              const terminal = Array.isArray(result.terminal) ? result.terminal : [];
              for (let i = 0; i < terminal.length; i++) {
                const item = terminal[i];
                if (item && item.placement === 'win_double_coins') {
                  this.doubleMessage = '该广告奖励已失效，请重新尝试';
                  if (typeof wx !== 'undefined' && wx.showToast) {
                    wx.showToast({ title: '该广告奖励已失效，请重新尝试', icon: 'none', duration: 1600 });
                  }
                  break;
                }
              }
            }).catch(() => {});
          }
          return;
        }
        if (this.completionState !== 'confirmed' || !this.winToken || !this.rewardSummary.firstClear) {
          if (typeof wx !== 'undefined' && wx.showToast) {
            wx.showToast({ title: '当前结算状态暂不可领取双倍奖励', icon: 'none', duration: 1400 });
          }
          return;
        }
        // 双倍奖励走 SSV：AdManager 展示前已创建 intent 并设置透传；完播回调只给 adIntentId。
        // 第四个参数把 winToken 交给 AdManager 预检，服务端 intent 必须与同一通关凭证绑定。
        this.adManager.showRewarded('win_double_coins', (payload) => {
          const adIntentId = payload && payload.adIntentId ? payload.adIntentId : '';
          if (!adIntentId) {
            this.doubleMessage = '缺少广告凭证，双倍奖励未发放';
            return;
          }
          this.doublePending = true;
          this.doubleMessage = '正在确认双倍奖励...';
          const coinsBefore = this.databus.getServerCoins();
          const requestId = this.makeRequestIdSafe('dbl');
          Promise.resolve(this.network.claimDoubleWinReward(this.databus, {
            winToken: this.winToken,
            adIntentId,
            requestId,
          })).then((res) => {
            this.doublePending = false;
            if (res && res.ok) {
              // 只有服务端确认（含 202 pending 轮询结束）后才标记已领取；余额由权威 profile 更新
              // 服务端 /api/level/double 返回 bonusCoins（SSV 回调已入账金额）；兼容 rewardCoins 或余额差值兜底
              let bonus = 0;
              if (typeof res.bonusCoins === 'number' && Number.isFinite(res.bonusCoins)) {
                bonus = Math.max(0, Math.floor(res.bonusCoins));
              } else if (typeof res.rewardCoins === 'number' && Number.isFinite(res.rewardCoins)) {
                bonus = Math.max(0, Math.floor(res.rewardCoins));
              } else {
                bonus = Math.max(0, this.databus.getServerCoins() - coinsBefore);
              }
              this.doubleAwardedCoins = bonus;
              this.doubleClaimed = true;
              this.doubleMessage = '双倍奖励已由服务端确认到账';
              this.audio.play('coin', 50);
            } else {
              // 未确认：不标记 doubleClaimed、不在本地加币；待对账记录存在时进入“同步中”安抚态，禁止重复看广告
              if (this.getPendingDoubleAd()) {
                this.doubleMessage = '广告奖励同步中，稍后自动到账';
              } else {
                this.doubleMessage = formatNetworkError(res, '双倍奖励未确认，未到账');
              }
              if (this.network && typeof this.network.refreshProfile === 'function') {
                this.network.refreshProfile(this.databus);
              }
            }
          }).catch(() => {
            this.doublePending = false;
            this.doubleMessage = this.getPendingDoubleAd()
              ? '广告奖励同步中，稍后自动到账'
              : '双倍奖励确认异常，未到账';
          });
        }, () => {
          // 取消 / 预检失败：不标记已领取、不发奖（AdManager 已按原因 toast 提示）
        }, { winToken: this.winToken });
        return;
      }
      if (this.uiHitboxes.reviveBtn && pointInRect(x, y, this.uiHitboxes.reviveBtn)) {
        this.adManager.showRewarded('battle_revive', () => {
          this.adUsedThisRun = true;
          this.resultState = null;
          this.carrot.hp = this.carrot.maxHp;
          this.gold += 180;
          this.triggerFreezeAll(4.0, true);
          this.particles.showBanner('满血复活！反击时刻！', 1.6);
        });
        return;
      }
      if (this.uiHitboxes.shareBtn && pointInRect(x, y, this.uiHitboxes.shareBtn)) {
        if (typeof wx !== 'undefined' && wx.shareAppMessage) {
          wx.shareAppMessage({
            title: `我在《萝卜别慌！》拿下第${this.level.chapterIndex + 1}-${this.level.levelInChapter}关${this.rewardSummary.goldenCarrot ? '金萝卜' : '胜利'}，快来挑战！`,
            query: `from=win_share&level=${this.level.id}`,
          });
        }
        this.audio.play('pop', 60);
        return;
      }
      if (this.uiHitboxes.nextBtn && pointInRect(x, y, this.uiHitboxes.nextBtn)) {
        this.maybeTriggerInterstitialOnLeave();
        const nextId = this.level.id < LEVEL_CONFIGS.length ? this.level.id + 1 : this.level.id;
        this.onNextLevel(nextId);
        return;
      }
      if (this.uiHitboxes.restartBtn && pointInRect(x, y, this.uiHitboxes.restartBtn)) {
        if (this.resultState === 'lose') this.reportLevelFailureOnce();
        if (this.isEndless) this.finalizeEndlessRun();
        this.maybeTriggerInterstitialOnLeave();
        this.onNextLevel(this.level.id, { endless: this.isEndless });
        return;
      }
      if (this.uiHitboxes.homeBtn && pointInRect(x, y, this.uiHitboxes.homeBtn)) {
        if (this.resultState === 'lose') this.reportLevelFailureOnce();
        if (this.isEndless) this.finalizeEndlessRun();
        this.maybeTriggerInterstitialOnLeave();
        this.onExitHome();
      }
      return;
    }

    if (this.uiHitboxes.pause && pointInRect(x, y, this.uiHitboxes.pause)) {
      this.paused = true;
      return;
    }
    if (this.uiHitboxes.speed && pointInRect(x, y, this.uiHitboxes.speed)) {
      this.speedMult = this.speedMult === 1 ? 2 : (this.speedMult === 2 ? 3 : 1);
      this.audio.play('pop', 50);
      return;
    }

    if (this.uiHitboxes.skillFreeze && pointInRect(x, y, this.uiHitboxes.skillFreeze)) {
      this.triggerFreezeAll(4.0, false);
      return;
    }
    if (this.uiHitboxes.skillNuke && pointInRect(x, y, this.uiHitboxes.skillNuke)) {
      this.triggerNukeAll();
      return;
    }
    if (this.uiHitboxes.skillRage && pointInRect(x, y, this.uiHitboxes.skillRage)) {
      this.triggerRage();
      return;
    }

    if (this.selectedEmptyCell && this.uiHitboxes.buildOptions) {
      for (let i = 0; i < this.uiHitboxes.buildOptions.length; i++) {
        const opt = this.uiHitboxes.buildOptions[i];
        if (pointInRect(x, y, opt)) {
          const cost = this.getTowerCost(opt.towerId);
          if (this.gold >= cost) {
            this.gold -= cost;
            const t = new Tower(
              opt.towerId,
              this.selectedEmptyCell.col,
              this.selectedEmptyCell.row,
              this.isWifiTile(this.selectedEmptyCell.col, this.selectedEmptyCell.row)
            );
            t.totalSpent = cost;
            this.towers.push(t);
            const p = this.gridToPx(t.col, t.row);
            this.particles.burst(p.x, p.y, t.cfg.color, 10);
            this.audio.play('upgrade', 50);
            this.selectedEmptyCell = null;
          } else {
            this.particles.showBanner('金币不足！快拆障碍物打钱~', 1.0);
          }
          return;
        }
      }
    }

    if (this.selectedTower) {
      if (this.uiHitboxes.upgradeBtn && pointInRect(x, y, this.uiHitboxes.upgradeBtn)) {
        if (this.selectedTower.canUpgrade()) {
          const cost = this.selectedTower.getUpgradeCost(this.mods.costDiscount);
          if (this.gold >= cost) {
            this.gold -= cost;
            this.selectedTower.upgrade(cost);
            const p = this.gridToPx(this.selectedTower.col, this.selectedTower.row);
            this.particles.burst(p.x, p.y, PALETTE.YELLOW, 12);
            this.audio.play('upgrade', 50);
            if (!this.selectedTower.canUpgrade()) {
              this.selectedTower = null;
            }
          } else {
            this.particles.showBanner('金币不足，差一点就能升级！', 1.0);
          }
        }
        return;
      }
      if (this.uiHitboxes.sellBtn && pointInRect(x, y, this.uiHitboxes.sellBtn)) {
        const val = this.selectedTower.getSellValue();
        this.gold += val;
        const idx = this.towers.indexOf(this.selectedTower);
        if (idx >= 0) this.towers.splice(idx, 1);
        this.audio.play('coin', 50);
        this.selectedTower = null;
        return;
      }
    }

    if (this.uiHitboxes.earlyWave && pointInRect(x, y, this.uiHitboxes.earlyWave)) {
      this.callWaveEarly();
      return;
    }

    if (this.uiHitboxes.airdropBtn && pointInRect(x, y, this.uiHitboxes.airdropBtn)) {
      this.adManager.showRewarded('wave1_airdrop_lv3', () => {
        this.triggerAirdropTower();
      });
      return;
    }

    if (pointInRect(x, y, this.boardRect)) {
      this.selectedEmptyCell = null;
      this.selectedTower = null;

      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i];
        if (e.alive && Math.hypot(e.x - x, e.y - y) <= this.cellSize * 0.48) {
          this.focusTarget = this.focusTarget === e ? null : e;
          this.particles.spawnFloatingText(e.x, e.y - 20, this.focusTarget ? '集火锁定!' : '取消集火', '#EF4444', 12);
          return;
        }
      }

      const col = Math.floor((x - this.boardRect.x) / this.cellSize);
      const row = Math.floor((y - this.boardRect.y) / this.cellSize);
      if (col < 0 || col >= this.level.cols || row < 0 || row >= this.level.rows) return;

      if (col === this.carrot.col && row === this.carrot.row) {
        this.carrot.bounce = 1;
        this.carrot.say();
        this.audio.play('pop', 80);
        return;
      }

      const existingTower = this.getTowerAt(col, row);
      if (existingTower) {
        this.selectedTower = existingTower;
        this.audio.play('pop', 50);
        return;
      }

      const obs = this.getObstacleAt(col, row);
      if (obs) {
        this.focusTarget = this.focusTarget === obs ? null : obs;
        this.particles.spawnFloatingText(obs.px, obs.py - 18, this.focusTarget ? '优先拆除!' : '取消集火', '#EF4444', 12);
        return;
      }

      if (!this.mapRenderer.isPathCell(col, row)) {
        this.selectedEmptyCell = { col, row };
        this.audio.play('pop', 50);
      }
      return;
    }

    this.selectedEmptyCell = null;
    this.selectedTower = null;
  }
}
