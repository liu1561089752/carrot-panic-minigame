import {
  DEFAULT_AD_POLICY,
  getAdConfigStatus,
} from '../config/ads';

// 超时：登录请求 6000ms（服务端 code2Session 3500ms，必须大于它）；业务请求 5000ms。
export const LOGIN_TIMEOUT_MS = 6000;
export const BUSINESS_TIMEOUT_MS = 5000;
// 广告奖励 pending（202）轮询：约 800ms 一次，最多 15s。
export const AD_PENDING_POLL_MS = 800;
export const AD_PENDING_TIMEOUT_MS = 15000;

const LOGIN_MAX_ATTEMPTS = 2;
const LOGIN_RETRY_DELAY_MS = 500;
const LOGIN_CODE_TIMEOUT_MS = 6000;
const REQUEST_ID_RETRY_DELAY_MS = 300;
const REQUEST_GUARD_EXTRA_MS = 150;

let instance = null;

const LOCAL_SEED_LEADERBOARD = [
  { rank: 1, playerId: 'seed_1', isSeed: true, nickname: '萝卜队长(示例)', skin: 'rich', stars: 68, goldenCarrots: 21, endlessBest: 32, weeklyEndlessBest: 32, score: 16000 },
  { rank: 2, playerId: 'seed_2', isSeed: true, nickname: '摸鱼阿波(示例)', skin: 'cool', stars: 54, goldenCarrots: 16, endlessBest: 24, weeklyEndlessBest: 24, score: 12000 },
  { rank: 3, playerId: 'seed_3', isSeed: true, nickname: '宇航脆波(示例)', skin: 'astronaut', stars: 39, goldenCarrots: 11, endlessBest: 17, weeklyEndlessBest: 17, score: 8500 },
  { rank: 4, playerId: 'seed_4', isSeed: true, nickname: '拆迁办(示例)', skin: 'classic', stars: 21, goldenCarrots: 6, endlessBest: 12, weeklyEndlessBest: 12, score: 6000 },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPendingAdResponse(res) {
  return Boolean(res) && res.ok !== true && (
    res.pending === true ||
    res.code === 'AD_VERIFICATION_PENDING' ||
    res.statusCode === 202
  );
}

function isTransientSettlementFailure(res) {
  if (!res) return true;
  if (res.timeout || res.offline || res.pendingAuth || res.configInvalid) return true;
  if (res.statusCode === 401 || res.code === 'UNAUTHORIZED' || res.code === 'AUTH_EXPIRED') return true;
  if (res.statusCode >= 500 && res.statusCode < 600) return true;
  return res.code === 'SESSION_NOT_READY' || res.code === 'CONFIG_INVALID';
}

function shouldKeepPendingAdIntent(res) {
  if (!res) return true;
  if (res.ok) return false;
  if (res.pending || res.timeout || res.offline || res.pendingAuth || res.configInvalid) return true;
  if (res.statusCode === 401 || res.code === 'UNAUTHORIZED' || res.code === 'AUTH_EXPIRED') return true;
  if (res.statusCode >= 500 && res.statusCode < 600) return true;
  return res.code === 'SESSION_NOT_READY' || res.code === 'CONFIG_INVALID';
}

/**
 * 未登录/离线等“请求根本没发出去”的失败：调用方可用单机钱包处理。
 * 已发出但超时/网络中断的失败不在此列（避免服务端已处理时重复发奖）。
 */
export function isLocalWalletFailure(res) {
  if (!res || res.ok) return false;
  return Boolean(res.configInvalid || (res.notLoggedIn && !res.pending && !res.timeout));
}

export function formatNetworkError(res, fallback) {
  const code = res && res.code ? res.code : '';
  const map = {
    OFFLINE: '网络不可用，已进入离线单机模式',
    NOT_LOGGED_IN: '未登录，无法使用联机功能',
    LOGIN_FAILED: '登录失败，已进入离线单机模式',
    CONFIG_INVALID: '服务配置无效，已禁用联机功能',
    SESSION_NOT_READY: '正在连接服务器，请稍后重试',
    TIMEOUT: '请求超时，请稍后重试',
    AUTH_EXPIRED: '登录已过期，请重试',
    UNAUTHORIZED: '登录已过期，请重试',
    HTTP_ERROR: '服务器繁忙，请稍后重试',
    REQUEST_ID_REQUIRED: '请求标识缺失，请重试',
    AD_INTENT_REQUIRED: '缺少广告凭证，奖励未发放',
    AD_PROOF_REQUIRED: '缺少有效广告凭证，奖励未发放',
    AD_INTENT_INVALID: '广告凭证无效或已过期，奖励未发放',
    AD_INTENT_EXPIRED: '广告凭证已过期，请重试',
    AD_INTENT_MISMATCH: '广告凭证与奖励不匹配，奖励未发放',
    AD_INTENT_DAILY_LIMIT: '今日广告奖励次数已用完',
    AD_INTENT_RATE_LIMIT: '操作过于频繁，请稍后再试',
    AD_REWARD_DAILY_LIMIT: '今日该广告奖励次数已用完',
    AD_REWARD_ALREADY_GRANTED: '今日广告签到奖励已领取',
    AD_INTENT_ALREADY_COMPLETED: '广告奖励已发放',
    AD_INTENT_FORBIDDEN: '广告凭证不属于当前账号',
    AD_VERIFICATION_PENDING: '广告奖励同步中，稍后自动到账',
    AD_VERIFICATION_TIMEOUT: '广告奖励同步中，稍后自动到账',
    LEVEL_TOKEN_REQUIRED: '缺少通关凭证，本局未计入联机',
    LEVEL_SESSION_REQUIRED: '缺少通关凭证，本局未计入联机',
    LEVEL_SESSION_INVALID: '通关凭证已失效，本局未计入联机',
    LEVEL_SESSION_EXPIRED: '通关凭证已过期，本局未计入联机',
    LEVEL_SESSION_USED: '通关凭证已被使用，本局未计入联机',
    LEVEL_TOO_FAST: '结算过快，本局奖励未发放',
    LEVEL_MISMATCH: '关卡不匹配，本局奖励未发放',
    INVALID_STAR_GOLDEN_COMBINATION: '结算数据校验失败，本局奖励未发放',
    PREVIOUS_LEVEL_NOT_CLEARED: '前置关卡尚未通关',
    WIN_TOKEN_REQUIRED: '缺少通关凭证，无法领取双倍奖励',
    INVALID_WIN_TOKEN: '通关奖励凭证无效，无法双倍',
    WIN_TOKEN_UNAVAILABLE: '通关奖励凭证已失效或已领取',
    WIN_TOKEN_FORBIDDEN: '通关奖励凭证不匹配',
    RUN_TOKEN_REQUIRED: '缺少无尽挑战凭证，本局无法上榜',
    ENDLESS_RUN_INVALID: '无尽挑战会话已失效，本局无法上榜',
    ENDLESS_RUN_USED: '无尽挑战已结算，本局无法重复上榜',
    ENDLESS_WAVES_MISMATCH: '服务端未确认全部波次，本局无法上榜',
    ENDLESS_TOO_FAST: '波次进度过快，请稍后重试',
    INVALID_WAVE_SEQUENCE: '波次进度不连续，本局无法上榜',
  };
  if (code && map[code]) return map[code];
  if (res && typeof res.error === 'string' && res.error) {
    const textMap = {
      'insufficient coins': '金币不足',
      'achievement already claimed': '该成就奖励已领取',
      'achievement requirements not met': '成就条件尚未达成',
      'tower already max level': '该炮塔科研已满级',
      'invalid towerId': '无效炮塔',
      'invalid skinId': '无效皮肤',
      'invalid achievementId': '无效成就',
      'ad reward verification is pending': '广告奖励确认中，请稍后重试',
    };
    if (textMap[res.error]) return textMap[res.error];
    return res.error;
  }
  return fallback || '请求失败，请稍后重试';
}

export default class NetworkClient {
  constructor() {
    if (instance) return instance;
    instance = this;

    this.online = false;
    // initializing | authenticated | guest | offline | failed | retrying
    this.authState = 'initializing';
    this.sessionToken = '';
    this.lastWinToken = '';
    this.lastError = null;
    this.networkConnected = true;
    this.sessionPromise = null;
    this.pendingFlushPromise = null;
    this.reconcilePromise = null;
    this.databusRef = null;
    this._boundNetworkChange = null;

    this.leaderboardTab = 'weekly';
    this.remotePolicy = Object.assign({}, DEFAULT_AD_POLICY);
    this.notice = '24关全4章已上线！周赛无尽冲榜火热开启~';
    this.weeklyBuff = { id: 'endless_overclock', title: '本周词缀: 全塔攻速+15% / 开局+80G', fireRateMult: 1.15, bonusGold: 80 };
    this.leaderboard = LOCAL_SEED_LEADERBOARD.slice();
    this.myRank = null;

    const cfg = getAdConfigStatus();
    if (!cfg || !cfg.configValid) {
      this.authState = 'failed';
      this.lastError = { code: 'CONFIG_INVALID', error: '服务配置无效，已禁用联机功能，单机模式可正常游玩' };
    }
    this.bindNetworkStatus();
  }

  /** 处理网络状态变化：断网标记 offline；恢复后自动重新 ensureSession（单例去重）。 */
  handleNetworkStatusChange(res) {
    const connected = Boolean(res && res.isConnected);
    this.networkConnected = connected;
    if (!connected) {
      this.online = false;
      if (this.authState !== 'failed') this.authState = 'offline';
      return Promise.resolve(false);
    }
    if (this.authState === 'offline') this.authState = 'initializing';
    return this.ensureSession(this.databusRef);
  }

  /** 绑定网络状态监听：断网标记 offline；恢复后自动重新 ensureSession。 */
  bindNetworkStatus() {
    if (typeof wx === 'undefined' || !wx || typeof wx.onNetworkStatusChange !== 'function') return;
    if (this._boundNetworkChange) return;
    try {
      this._boundNetworkChange = (res) => {
        this.handleNetworkStatusChange(res);
      };
      wx.onNetworkStatusChange(this._boundNetworkChange);
    } catch (e) {
      this._boundNetworkChange = null;
    }
  }

  makeRequestId(prefix) {
    return `${prefix || 'req'}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  hasSession() {
    return Boolean(this.sessionToken) && (this.authState === 'authenticated' || this.authState === 'guest');
  }

  isOnlineSession() {
    return Boolean(this.online && this.hasSession());
  }

  getSessionStatus() {
    const cfg = getAdConfigStatus();
    return {
      authState: this.authState,
      online: this.online,
      hasSession: this.hasSession(),
      onlineSession: this.isOnlineSession(),
      configValid: Boolean(cfg && cfg.configValid),
      code: this.lastError ? this.lastError.code : '',
      error: this.lastError ? this.lastError.error : '',
    };
  }

  notLoggedInResult(extra) {
    let res;
    if (this.authState === 'offline') {
      res = { ok: false, offline: true, notLoggedIn: true, code: 'OFFLINE', error: '离线单机模式，未连接服务器' };
    } else if (this.authState === 'failed') {
      const code = (this.lastError && this.lastError.code) || 'LOGIN_FAILED';
      res = {
        ok: false,
        notLoggedIn: true,
        code,
        error: (this.lastError && this.lastError.error) || '登录失败，已进入离线单机模式',
      };
      if (code === 'CONFIG_INVALID') res.configInvalid = true;
    } else if (this.authState === 'initializing' || this.authState === 'retrying') {
      res = { ok: false, pendingAuth: true, code: 'SESSION_NOT_READY', error: '正在连接服务器，请稍后重试' };
    } else {
      res = { ok: false, notLoggedIn: true, code: 'NOT_LOGGED_IN', error: '未登录，无法使用联机功能' };
    }
    return Object.assign(res, extra || {});
  }

  sessionFailureResult(errorFallback) {
    const base = this.notLoggedInResult();
    base.notLoggedIn = true;
    if (errorFallback) {
      base.error = base.error ? `${errorFallback}（${base.error}）` : errorFallback;
    }
    return base;
  }

  invalidateSession(code) {
    this.sessionToken = '';
    this.lastWinToken = '';
    this.authState = 'failed';
    this.lastError = { code: code || 'AUTH_EXPIRED', error: '登录状态已失效，请重新登录' };
  }

  handleTransportOffline() {
    this.online = false;
    if (this.authState === 'authenticated' || this.authState === 'guest' || this.authState === 'initializing' || this.authState === 'retrying') {
      this.authState = 'offline';
    }
  }

  /**
   * 底层请求：区分超时 / 离线（无法连接）/ HTTP 错误。
   * opts.auth=true 时要求已登录会话；未登录不会发出请求。
   */
  request(method, path, data, options) {
    const opts = options || {};
    const timeoutMs = opts.timeoutMs || BUSINESS_TIMEOUT_MS;
    const cfg = getAdConfigStatus();
    if (!cfg || !cfg.configValid || !cfg.serverBaseUrl) {
      return Promise.resolve({
        ok: false,
        code: 'CONFIG_INVALID',
        configInvalid: true,
        error: '服务配置无效，已禁用联机功能',
      });
    }
    if (opts.auth && !this.hasSession()) {
      return Promise.resolve(this.notLoggedInResult());
    }
    if (typeof wx === 'undefined' || !wx || typeof wx.request !== 'function') {
      this.online = false;
      this.handleTransportOffline();
      return Promise.resolve({ ok: false, offline: true, code: 'OFFLINE', error: '当前环境不支持网络请求' });
    }

    return new Promise((resolve) => {
      let finished = false;
      let guardTimer = null;
      let task = null;
      const finish = (result) => {
        if (finished) return;
        finished = true;
        if (guardTimer) {
          clearTimeout(guardTimer);
          guardTimer = null;
        }
        resolve(result);
      };

      const headers = { 'Content-Type': 'application/json' };
      if (this.sessionToken) headers.Authorization = `Bearer ${this.sessionToken}`;
      const requestTimeout = Math.max(1000, timeoutMs);

      try {
        task = wx.request({
          url: `${cfg.serverBaseUrl}${path}`,
          method,
          data: data || undefined,
          timeout: requestTimeout,
          header: headers,
          success: (res) => {
            const statusCode = res && typeof res.statusCode === 'number' ? res.statusCode : 0;
            const body = res && res.data && typeof res.data === 'object' ? res.data : null;
            if (statusCode >= 200 && statusCode < 300) {
              this.online = true;
              if (!body) {
                finish({ ok: false, code: 'BAD_RESPONSE', statusCode, error: '服务端返回格式异常' });
                return;
              }
              finish(Object.assign({}, body, { statusCode }));
              return;
            }
            if (statusCode === 401 && opts.auth) {
              this.invalidateSession('AUTH_EXPIRED');
            }
            const code = (body && body.code) || (statusCode === 401 ? 'UNAUTHORIZED' : (statusCode === 403 ? 'FORBIDDEN' : 'HTTP_ERROR'));
            const error = (body && body.error) || `请求失败 (HTTP ${statusCode})`;
            finish(Object.assign({}, body || {}, {
              ok: false,
              code,
              error,
              statusCode,
              httpError: true,
            }));
          },
          fail: (err) => {
            const errMsg = (err && (err.errMsg || err.message)) || '';
            if (/timeout|超时/i.test(errMsg)) {
              finish({ ok: false, timeout: true, code: 'TIMEOUT', statusCode: 0, error: '请求超时，请稍后重试' });
            } else {
              this.online = false;
              this.handleTransportOffline();
              finish({ ok: false, offline: true, code: 'OFFLINE', statusCode: 0, error: '网络不可用或无法连接服务器' });
            }
          },
        });
      } catch (e) {
        this.online = false;
        finish({ ok: false, offline: true, code: 'OFFLINE', statusCode: 0, error: '网络请求发起失败' });
        return;
      }

      // wx.request 自身的 timeout 之外再兜底，确保 Promise 必定 settle
      guardTimer = setTimeout(() => {
        try {
          if (task && typeof task.abort === 'function') task.abort();
        } catch (e) {
          // ignore
        }
        finish({ ok: false, timeout: true, code: 'TIMEOUT', statusCode: 0, error: '请求超时，请稍后重试' });
      }, requestTimeout + REQUEST_GUARD_EXTRA_MS);
    });
  }

  getWxLoginCode() {
    return new Promise((resolve) => {
      if (typeof wx === 'undefined' || !wx || typeof wx.login !== 'function') {
        resolve('');
        return;
      }
      let done = false;
      let timer = null;
      const finish = (code) => {
        if (done) return;
        done = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        resolve(typeof code === 'string' ? code : '');
      };
      timer = setTimeout(() => finish(''), LOGIN_CODE_TIMEOUT_MS);
      try {
        wx.login({
          success: (res) => finish((res && res.code) ? res.code : ''),
          fail: () => finish(''),
        });
      } catch (e) {
        finish('');
      }
    });
  }

  loadRemoteConfig() {
    return this.request('GET', '/api/config', undefined, { timeoutMs: LOGIN_TIMEOUT_MS }).then((res) => {
      if (res && res.ok) {
        if (res.adPolicy && typeof res.adPolicy === 'object') {
          this.remotePolicy = Object.assign({}, DEFAULT_AD_POLICY, res.adPolicy);
        }
        if (res.notice) this.notice = res.notice;
        if (res.weeklyBuff) this.weeklyBuff = res.weeklyBuff;
      }
      return res;
    }).catch(() => null);
  }

  /**
   * 单例登录流程：并发调用共享同一个 promise；initSession 也走它。
   * 失败重试时会重新 wx.login 获取新 code。
   */
  ensureSession(databus) {
    if (databus) this.databusRef = databus;
    const cfg = getAdConfigStatus();
    if (!cfg || !cfg.configValid) {
      this.authState = 'failed';
      this.online = false;
      this.lastError = { code: 'CONFIG_INVALID', error: '服务配置无效，已禁用联机功能，单机模式可正常游玩' };
      return Promise.resolve(false);
    }
    if (this.isOnlineSession()) return Promise.resolve(true);
    if (this.sessionPromise) return this.sessionPromise;
    const ref = databus || this.databusRef;
    if (!ref) return Promise.resolve(false);

    this.sessionPromise = this.runSessionFlow(ref)
      .catch(() => {
        if (this.authState !== 'offline') this.authState = 'failed';
        if (!this.lastError) this.lastError = { code: 'LOGIN_FAILED', error: '登录失败，请稍后重试' };
        return false;
      })
      .then((ok) => {
        this.sessionPromise = null;
        return ok;
      });
    return this.sessionPromise;
  }

  initSession(databus) {
    return this.ensureSession(databus);
  }

  async runSessionFlow(databus) {
    this.lastError = null;
    this.sessionToken = '';
    this.lastWinToken = '';

    for (let attempt = 1; attempt <= LOGIN_MAX_ATTEMPTS; attempt += 1) {
      this.authState = attempt === 1 ? 'initializing' : 'retrying';
      if (attempt === 1) {
        // /api/config 失败不阻塞登录；离线时下面的 login 请求会立即失败并进入 offline
        await this.loadRemoteConfig();
      }

      // 每次尝试（含失败重试）都重新 wx.login，避免复用已消费/过期的 code
      const code = await this.getWxLoginCode();
      if (!code) {
        this.lastError = { code: 'LOGIN_CODE_FAILED', error: '微信登录失败，请重试' };
        if (attempt < LOGIN_MAX_ATTEMPTS) {
          this.authState = 'retrying';
          await sleep(LOGIN_RETRY_DELAY_MS);
          continue;
        }
        this.authState = 'failed';
        return false;
      }

      const res = await this.request('POST', '/api/login', {
        code,
        openId: databus.save.openId,
        nickname: databus.save.nickname,
      }, { timeoutMs: LOGIN_TIMEOUT_MS, auth: false });

      if (res && res.ok && res.user) {
        this.sessionToken = (typeof res.token === 'string' && res.token) ? res.token : '';
        this.online = true;
        this.authState = res.verified ? 'authenticated' : 'guest';
        this.lastError = null;
        databus.applyServerProfile(res.user);
        return true;
      }

      if (res && res.offline) {
        this.authState = 'offline';
        this.lastError = { code: 'OFFLINE', error: '网络不可用，已进入离线单机模式' };
        return false;
      }

      if (res && res.timeout) {
        // 服务端 code2Session 最长 3500ms，客户端等 6000ms；超时后用全新 wx.login code 再试一次
        this.lastError = { code: 'LOGIN_TIMEOUT', error: '连接服务器超时，请检查网络后重试' };
        if (attempt < LOGIN_MAX_ATTEMPTS) {
          this.authState = 'retrying';
          await sleep(LOGIN_RETRY_DELAY_MS);
          continue;
        }
        this.authState = 'failed';
        return false;
      }

      this.lastError = {
        code: (res && res.code) || 'LOGIN_REJECTED',
        error: (res && res.error) || '登录失败，请稍后重试',
        statusCode: res ? res.statusCode : 0,
      };
      if (attempt < LOGIN_MAX_ATTEMPTS) {
        this.authState = 'retrying';
        await sleep(LOGIN_RETRY_DELAY_MS);
        continue;
      }
      this.authState = 'failed';
      return false;
    }

    this.authState = 'failed';
    return false;
  }

  /** 带 requestId 的幂等 POST：超时/5xx 重试时复用同一个 requestId 与请求体。 */
  postIdempotent(path, payload, requestId, options) {
    const rid = requestId || this.makeRequestId('req');
    const body = Object.assign({}, payload, { requestId: rid });
    const opts = options || {};
    const maxAttempts = Math.max(1, Number(opts.maxAttempts) || 1);
    const timeoutMs = opts.timeoutMs || BUSINESS_TIMEOUT_MS;
    let attempt = 0;
    const run = () => {
      attempt += 1;
      return this.request('POST', path, body, { auth: true, timeoutMs }).then((res) => {
        const retryable = Boolean(res) && (res.timeout || (res.statusCode >= 500 && res.statusCode < 600));
        if (retryable && attempt < maxAttempts) {
          return sleep(REQUEST_ID_RETRY_DELAY_MS).then(run);
        }
        return res;
      });
    };
    return run();
  }

  applyRewardResponse(databus, res) {
    // 服务端返回的 user 永远比本地权威：即使 ok:false（如 alreadyClaimed 附带最新 profile）也应同步
    if (res && res.user && databus && typeof databus.applyServerProfile === 'function') {
      databus.applyServerProfile(res.user);
    }
    return res;
  }

  /**
   * 广告奖励接口遇到 202 / AD_VERIFICATION_PENDING 时轮询同一 requestId（约 800ms，最多 15s）。
   * 只有服务端最终 ok 才返回成功；超时/离线返回 ok:false 且 pending:true，调用方不得本地发奖。
   */
  async pollPendingAdReward(exec) {
    const deadline = Date.now() + AD_PENDING_TIMEOUT_MS;
    let sawPending = false;
    for (;;) {
      let res = null;
      try {
        res = await exec();
      } catch (e) {
        res = null;
      }

      if (isPendingAdResponse(res)) {
        sawPending = true;
      } else {
        const transient = Boolean(res) && (res.timeout || (res.statusCode >= 500 && res.statusCode < 600));
        if (!sawPending || !transient) {
          return res || { ok: false, code: 'REQUEST_FAILED', error: '网络请求失败，请稍后重试' };
        }
      }

      if (res && res.offline && !this.networkConnected) {
        return {
          ok: false,
          pending: true,
          offline: true,
          code: 'OFFLINE',
          error: '网络中断，广告奖励尚未确认，请稍后重试',
        };
      }
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        return {
          ok: false,
          pending: true,
          timeout: true,
          code: 'AD_VERIFICATION_TIMEOUT',
          error: '广告奖励确认超时，请稍后重试',
        };
      }
      // Wait the exact remainder on the last iteration so the budget is truly ~15s.
      await sleep(Math.min(AD_PENDING_POLL_MS, remainingMs));
    }
  }

  refreshProfile(databus) {
    if (!this.hasSession()) return Promise.resolve(this.notLoggedInResult());
    return this.request('GET', '/api/profile', undefined, { auth: true }).then((res) => {
      if (res && res.ok && res.user) databus.applyServerProfile(res.user);
      return res;
    }).catch(() => ({ ok: false, code: 'REQUEST_FAILED', error: '刷新资料失败' }));
  }

  // ---------------------------------------------------------------------------
  // 关卡
  // ---------------------------------------------------------------------------

  /**
   * 依次重放上次未确认的关卡/无尽结算（原始 requestId + 原始凭证），成功后移除队列。
   * 只处理有会话的状态；瞬时失败保留队列，永久拒绝才丢弃，避免重复发奖或永久卡队列。
   */
  flushPendingSettlements(databus) {
    if (!databus || typeof databus.getPendingSettlements !== 'function') {
      return Promise.resolve({ ok: true, flushed: 0, remaining: 0 });
    }
    const pending = databus.getPendingSettlements();
    if (!pending.length) return Promise.resolve({ ok: true, flushed: 0, remaining: 0 });
    if (!this.hasSession()) {
      // Token may have expired after a 401. Try one fresh login before giving up;
      // if config is invalid or offline, pending stays intact for the next launch.
      return this.ensureSession(databus).then((ready) => {
        if (!ready) {
          return {
            ok: false,
            code: 'SESSION_NOT_READY',
            flushed: 0,
            remaining: databus.getPendingSettlements().length,
          };
        }
        return this.flushPendingSettlements(databus);
      });
    }
    if (this.pendingFlushPromise) return this.pendingFlushPromise;

    this.pendingFlushPromise = (async () => {
      let flushed = 0;
      for (let i = 0; i < pending.length; i += 1) {
        const op = pending[i];
        if (!op || !op.id) {
          continue;
        }
        if (!this.hasSession()) break;
        let res = null;
        try {
          if (op.type === 'level') {
            res = await this.completeLevel(databus, {
              levelToken: op.levelToken,
              levelId: op.levelId,
              stars: op.stars,
              goldenCarrot: op.goldenCarrot,
              allClear: op.allClear,
              obstaclesCleared: op.obstaclesCleared,
              mysteryBoxesCleared: op.mysteryBoxesCleared,
              requestId: op.id,
              trackWinToken: false,
            });
          } else if (op.type === 'endless') {
            res = await this.finishEndlessRun(databus, op.waves, op.runToken, {
              obstaclesCleared: op.obstaclesCleared,
              mysteryBoxesCleared: op.mysteryBoxesCleared,
            }, op.id);
          } else {
            databus.removePendingSettlement(op.id);
            continue;
          }
        } catch (e) {
          res = null;
        }
        if (res && res.ok) {
          databus.removePendingSettlement(op.id);
          flushed += 1;
          continue;
        }
        // 永久拒绝（凭证无效/过期/数据不合法）不再重试；网络/5xx/登录问题保留待下次。
        if (!isTransientSettlementFailure(res)) {
          databus.removePendingSettlement(op.id);
        } else {
          break;
        }
      }
      const remaining = databus.getPendingSettlements().length;
      return { ok: remaining === 0, flushed, remaining };
    })().catch(() => ({
      ok: false,
      flushed: 0,
      remaining: databus.getPendingSettlements().length,
    })).then((result) => {
      this.pendingFlushPromise = null;
      return result;
    });
    return this.pendingFlushPromise;
  }

  /** 登录后、战斗开始前创建关卡通凭证；未登录/离线返回明确失败原因（不抛出）。 */
  startLevel(databus, levelId, requestId) {
    const lid = Math.floor(Number(levelId));
    if (!Number.isFinite(lid) || lid < 1) {
      return Promise.resolve({ ok: false, code: 'INVALID_LEVEL', error: '无效关卡' });
    }
    return this.ensureSession(databus).then((ready) => {
      if (!ready) return this.sessionFailureResult('未登录或离线，本局无法上报联机结算');
      return this.flushPendingSettlements(databus).then(() => this.request('POST', '/api/level/start', {
        levelId: lid,
        requestId: requestId || this.makeRequestId('lvls'),
      }, { auth: true }));
    }).then((res) => {
      if (res && res.ok && res.levelToken) return res;
      if (res && res.ok) return { ok: false, code: 'BAD_RESPONSE', error: '服务端未返回通关凭证' };
      return res || { ok: false, code: 'REQUEST_FAILED', error: '开始关卡失败' };
    });
  }

  /** 结算：必须带 levelToken；不发送客户端计算的金币；只有 ok 才应用权威 profile。 */
  completeLevel(databus, payload) {
    const p = payload || {};
    if (!this.hasSession()) return Promise.resolve(this.notLoggedInResult());
    const levelToken = typeof p.levelToken === 'string' ? p.levelToken : '';
    if (!levelToken) {
      return Promise.resolve({ ok: false, code: 'LEVEL_TOKEN_REQUIRED', error: '缺少通关凭证，本局未上报服务器' });
    }
    if (p.trackWinToken !== false) this.lastWinToken = '';
    const body = {
      levelToken,
      levelId: p.levelId,
      stars: p.stars,
      goldenCarrot: Boolean(p.goldenCarrot),
      allClear: Boolean(p.allClear),
      obstaclesCleared: p.obstaclesCleared || 0,
      mysteryBoxesCleared: p.mysteryBoxesCleared || 0,
    };
    return this.postIdempotent('/api/level/complete', body, p.requestId || this.makeRequestId('lvl'), { maxAttempts: 2 })
      .then((res) => {
        if (res && res.ok) {
          if (p.trackWinToken !== false) {
            this.lastWinToken = (typeof res.winToken === 'string' && res.winToken) ? res.winToken : '';
          }
          if (res.user && databus) databus.applyServerProfile(res.user);
          return res;
        }
        return res || { ok: false, code: 'REQUEST_FAILED', error: '结算失败' };
      });
  }

  /** 上报一次失败结算（仅统计，不发奖/不扣奖）。失败不影响玩家继续游戏。 */
  reportLevelFailure(databus, levelToken, requestId) {
    if (!this.hasSession()) return Promise.resolve(this.notLoggedInResult());
    const token = typeof levelToken === 'string' ? levelToken.trim() : '';
    if (!token) {
      return Promise.resolve({ ok: false, code: 'LEVEL_TOKEN_REQUIRED', error: '缺少关卡凭证，失败统计未上报' });
    }
    return this.postIdempotent('/api/level/fail', { levelToken: token }, requestId || this.makeRequestId('lvlf'), { maxAttempts: 1 })
      .then((res) => {
        if (res && res.user && databus) databus.applyServerProfile(res.user);
        return res;
      });
  }

  trackPendingAdIntent(databus, op) {
    if (!databus || typeof databus.addPendingAdIntent !== 'function') return null;
    const intents = typeof databus.getPendingAdIntents === 'function' ? databus.getPendingAdIntents() : [];
    let existing = null;
    for (let i = 0; i < intents.length; i++) {
      if (intents[i] && intents[i].intentId === op.intentId) {
        existing = intents[i];
        break;
      }
    }
    const requestId = (typeof op.requestId === 'string' && op.requestId.trim())
      ? op.requestId.trim()
      : ((existing && existing.requestId) || this.makeRequestId(op.type === 'double' ? 'dbl' : 'chk'));
    const merged = Object.assign({}, existing || {}, op, {
      requestId,
      createdAt: (existing && existing.createdAt) || op.createdAt || Date.now(),
    });
    databus.addPendingAdIntent(merged);
    return merged;
  }

  finishPendingAdIntent(databus, intentId, res) {
    if (!databus || !intentId || typeof databus.removePendingAdIntent !== 'function') return;
    if (res && res.ok) {
      databus.removePendingAdIntent(intentId);
      return;
    }
    if (!shouldKeepPendingAdIntent(res)) databus.removePendingAdIntent(intentId);
  }

  /** 双倍奖励：winToken + adIntentId + requestId；202 pending 时轮询到服务端确认。 */
  claimDoubleWinReward(databus, options) {
    const opts = (typeof options === 'string') ? { winToken: options } : (options || {});
    const winToken = (typeof opts.winToken === 'string' && opts.winToken) ? opts.winToken : this.lastWinToken;
    const adIntentId = typeof opts.adIntentId === 'string' ? opts.adIntentId.trim() : '';
    if (!this.hasSession()) return Promise.resolve(this.notLoggedInResult());
    if (!winToken) {
      return Promise.resolve({ ok: false, code: 'WIN_TOKEN_REQUIRED', error: '缺少通关凭证，无法领取双倍奖励' });
    }
    if (!adIntentId) {
      return Promise.resolve({ ok: false, code: 'AD_INTENT_REQUIRED', error: '缺少广告凭证，双倍奖励未发放' });
    }
    const tracked = this.trackPendingAdIntent(databus, {
      type: 'double',
      placement: 'win_double_coins',
      intentId: adIntentId,
      winToken,
      requestId: typeof opts.requestId === 'string' ? opts.requestId : '',
    });
    const requestId = (tracked && tracked.requestId) || opts.requestId || this.makeRequestId('dbl');
    const exec = () => this.postIdempotent('/api/level/double', { winToken, adIntentId }, requestId, { maxAttempts: 1 });
    return this.pollPendingAdReward(exec).then((res) => {
      const applied = this.applyRewardResponse(databus, res);
      this.finishPendingAdIntent(databus, adIntentId, res);
      return applied;
    });
  }

  // ---------------------------------------------------------------------------
  // 广告 intent
  // ---------------------------------------------------------------------------

  /** 展示激励视频前创建服务端验证 intent；失败返回 ok:false，调用方必须取消展示。 */
  createAdIntent(databus, placement, winToken, requestId) {
    const place = typeof placement === 'string' ? placement.trim() : '';
    if (!place) return Promise.resolve({ ok: false, code: 'INVALID_PLACEMENT', error: '无效广告位' });

    const cfg = getAdConfigStatus();
    if (!cfg || !cfg.configValid) {
      return Promise.resolve({
        ok: false,
        configInvalid: true,
        code: 'CONFIG_INVALID',
        error: '服务配置无效，广告奖励不可用',
      });
    }
    if (this.authState === 'offline' || this.authState === 'failed') {
      return Promise.resolve(this.notLoggedInResult());
    }
    const readyPromise = this.hasSession() ? Promise.resolve(true) : this.ensureSession(databus);
    return readyPromise.then((ready) => {
      if (!ready) return this.sessionFailureResult('未登录或离线，无法使用广告奖励');
      const intentRequestId = requestId || this.makeRequestId('intent');
      const body = {
        placement: place,
        requestId: intentRequestId,
      };
      if (winToken) body.winToken = winToken;
      return this.request('POST', '/api/ad/intent', body, { auth: true }).then((res) => {
        if (res && res.ok && typeof res.intentId === 'string' && res.intentId) {
          return Object.assign({}, res, { requestId: intentRequestId });
        }
        if (res && res.ok) return { ok: false, code: 'BAD_RESPONSE', error: '服务端未返回广告凭证' };
        return res || { ok: false, code: 'INTENT_FAILED', error: '广告奖励校验失败，请稍后再试' };
      });
    });
  }

  /** 客户端加载失败、展示失败、提前关闭或超时时，使服务端 intent 失效。 */
  cancelAdIntent(intentId, reason, requestId) {
    const id = typeof intentId === 'string' ? intentId.trim() : '';
    if (!id) return Promise.resolve({ ok: false, code: 'AD_INTENT_REQUIRED', error: '缺少广告凭证' });
    if (!this.hasSession()) return Promise.resolve(this.notLoggedInResult());
    const body = {
      intentId: id,
      reason: typeof reason === 'string' && reason ? reason : 'user_cancel',
    };
    const rid = typeof requestId === 'string' ? requestId.trim() : '';
    if (rid) body.requestId = rid;
    return this.request('POST', '/api/ad/intent/cancel', body, { auth: true }).catch(() => ({
      ok: false,
      code: 'REQUEST_FAILED',
      error: '取消广告凭证失败',
    }));
  }

  /** 查询某个 intent 是否已由可信 SSV 回调完成，并在完成时同步权威 profile。 */
  queryAdIntentStatus(databus, intentId) {
    if (!this.hasSession()) return Promise.resolve(this.notLoggedInResult());
    const id = typeof intentId === 'string' ? intentId.trim() : '';
    if (!id) return Promise.resolve({ ok: false, code: 'AD_INTENT_REQUIRED', error: '缺少广告凭证' });
    return this.request('GET', `/api/ad/intent/status?intentId=${encodeURIComponent(id)}`, undefined, { auth: true })
      .then((res) => {
        if (res && res.ok && res.completed && res.user && databus) {
          databus.applyServerProfile(res.user);
        }
        return res;
      });
  }

  /**
   * 对账持久化的广告 intent：完成则同步 profile 并移除；已取消/过期/被替代则清理；
   * 仍在等待 SSV 回调则保留。返回 recovered 供 UI 更新到账态与轻提示。
   * 冻结返回契约：{ ok, recovered, terminal: [{ intentId, placement, status }], remaining }，
   * status 仅 cancelled / expired / superseded / failed / not_found / forbidden。
   */
  reconcilePendingAdIntents(databus) {
    if (!databus || typeof databus.getPendingAdIntents !== 'function') {
      return Promise.resolve({ ok: true, recovered: [], terminal: [], remaining: 0 });
    }
    const pending = databus.getPendingAdIntents();
    if (!pending.length) return Promise.resolve({ ok: true, recovered: [], terminal: [], remaining: 0 });
    if (!this.hasSession()) {
      return Promise.resolve({
        ok: false,
        code: 'SESSION_NOT_READY',
        recovered: [],
        terminal: [],
        remaining: pending.length,
      });
    }
    if (this.reconcilePromise) return this.reconcilePromise;

    this.reconcilePromise = (async () => {
      const recovered = [];
      const terminal = [];
      let remaining = 0;
      for (let i = 0; i < pending.length; i += 1) {
        const item = pending[i];
        if (!item || !item.intentId) continue;
        let res = null;
        try {
          res = await this.queryAdIntentStatus(databus, item.intentId);
        } catch (e) {
          res = null;
        }
        if (res && res.ok && res.completed) {
          recovered.push({
            intentId: item.intentId,
            placement: item.placement,
            winToken: item.winToken || '',
            grantedCoins: Math.max(0, Math.floor(Number(res.grantedCoins) || 0)),
            totalCoins: Math.max(0, Math.floor(Number(res.totalCoins) || 0)),
          });
          databus.removePendingAdIntent(item.intentId);
          continue;
        }
        if (res && res.ok) {
          const serverTerminal = res.status === 'cancelled' || res.status === 'expired' ||
            res.status === 'superseded' || res.status === 'failed';
          const localExpired = Number(item.expiresAt) > 0 &&
            Date.now() > Number(item.expiresAt) + 5 * 60 * 1000;
          if (serverTerminal || localExpired) {
            terminal.push({
              intentId: item.intentId,
              placement: item.placement,
              status: serverTerminal ? res.status : 'expired',
            });
            databus.removePendingAdIntent(item.intentId);
          } else {
            remaining += 1;
          }
          continue;
        }
        if (res && (res.statusCode === 404 || res.code === 'AD_INTENT_INVALID')) {
          terminal.push({ intentId: item.intentId, placement: item.placement, status: 'not_found' });
          databus.removePendingAdIntent(item.intentId);
          continue;
        }
        if (res && (res.statusCode === 403 || res.code === 'AD_INTENT_FORBIDDEN')) {
          terminal.push({ intentId: item.intentId, placement: item.placement, status: 'forbidden' });
          databus.removePendingAdIntent(item.intentId);
          continue;
        }
        // Network/timeout/auth errors keep the record for the next foreground or reconnect.
        remaining += 1;
      }
      return { ok: remaining === 0, recovered, terminal, remaining };
    })().catch(() => ({
      ok: false,
      recovered: [],
      terminal: [],
      remaining: databus.getPendingAdIntents().length,
    })).then((result) => {
      this.reconcilePromise = null;
      return result;
    });
    return this.reconcilePromise;
  }

  // ---------------------------------------------------------------------------
  // 签到
  // ---------------------------------------------------------------------------

  /**
   * 签到：
   * - options { withAd:false, requestId } 普通签到
   * - options { withAd:true, adIntentId, requestId } 广告 3 倍签到（202 pending 时轮询服务端确认）
   * 兼容旧签名 claimCheckin(databus, withAdBoolean, requestId)。
   * 离线/未登录返回 ok:false（notLoggedIn/offline），由调用方决定是否走离线单机钱包。
   */
  claimCheckin(databus, options, maybeRequestId) {
    let opts;
    if (typeof options === 'boolean') {
      opts = { withAd: options, requestId: maybeRequestId };
    } else {
      opts = Object.assign({}, options || {});
    }
    const withAd = Boolean(opts.withAd);
    const explicitRequestId = typeof opts.requestId === 'string' ? opts.requestId.trim() : '';
    const baseRequestId = explicitRequestId || this.makeRequestId('chk');
    if (!this.hasSession()) return Promise.resolve(this.notLoggedInResult());

    if (withAd) {
      const adIntentId = typeof opts.adIntentId === 'string' ? opts.adIntentId.trim() : '';
      if (!adIntentId) {
        return Promise.resolve({ ok: false, code: 'AD_INTENT_REQUIRED', error: '缺少广告凭证，广告签到奖励未发放' });
      }
      const tracked = this.trackPendingAdIntent(databus, {
        type: 'checkin',
        placement: 'daily_checkin_3x',
        intentId: adIntentId,
        winToken: '',
        requestId: explicitRequestId,
      });
      const requestId = (tracked && tracked.requestId) || baseRequestId;
      const exec = () => this.postIdempotent('/api/checkin', { withAd: true, adIntentId }, requestId, { maxAttempts: 1 });
      return this.pollPendingAdReward(exec).then((res) => {
        const applied = this.applyRewardResponse(databus, res);
        this.finishPendingAdIntent(databus, adIntentId, res);
        return applied;
      });
    }

    return this.postIdempotent('/api/checkin', { withAd: false }, baseRequestId, { maxAttempts: 2 })
      .then((res) => this.applyRewardResponse(databus, res));
  }

  // ---------------------------------------------------------------------------
  // 无尽模式
  // ---------------------------------------------------------------------------

  /** 无尽开始必须等待会话；失败返回明确原因（runToken 为空），绝不静默进入联机结算。 */
  startEndlessRun(databus, requestId) {
    return this.ensureSession(databus).then((ready) => {
      if (!ready) {
        const fail = this.sessionFailureResult('未登录或离线，本局无法进入无尽联机榜');
        return Object.assign({ runToken: '' }, fail, { ok: false });
      }
      return this.flushPendingSettlements(databus).then(() => this.request('POST', '/api/endless/start', {
        requestId: requestId || this.makeRequestId('run'),
      }, { auth: true })).then((res) => {
        if (res && res.ok && res.runToken) return res;
        if (res && res.ok) return { ok: false, runToken: '', code: 'BAD_RESPONSE', error: '服务端未返回无尽凭证' };
        return Object.assign({ runToken: '' }, res || { ok: false, code: 'REQUEST_FAILED', error: '开启无尽挑战失败' });
      });
    });
  }

  /** 波次进度上报：同 requestId 重试；425（过快）按 retryAfterMs 重试一次。 */
  reportEndlessWave(databus, runToken, wave, requestId) {
    if (!this.hasSession()) return Promise.resolve(this.notLoggedInResult());
    const token = typeof runToken === 'string' ? runToken : '';
    const w = Math.floor(Number(wave));
    if (!token) return Promise.resolve({ ok: false, code: 'RUN_TOKEN_REQUIRED', error: '缺少无尽挑战凭证' });
    if (!Number.isFinite(w) || w < 1) return Promise.resolve({ ok: false, code: 'INVALID_WAVE', error: '无效波次' });
    const rid = requestId || this.makeRequestId('wave');
    const body = { runToken: token, wave: w };
    const attempt = (retriesLeft) => this.postIdempotent('/api/endless/progress', body, rid, { maxAttempts: 2 })
      .then((res) => {
        if (res && res.statusCode === 425 && retriesLeft > 0) {
          const waitMs = Math.min(5000, Math.max(200, Number(res.retryAfterMs) || 800));
          return sleep(waitMs).then(() => attempt(retriesLeft - 1));
        }
        return res || { ok: false, code: 'REQUEST_FAILED', error: '波次进度上报失败' };
      });
    return attempt(1);
  }

  /** 无尽结算：{ runToken, waves, requestId }；只在服务端 ok 后应用权威 profile。 */
  finishEndlessRun(databus, waves, runToken, statsDelta, requestId) {
    if (!this.hasSession()) return Promise.resolve(this.notLoggedInResult());
    const token = typeof runToken === 'string' ? runToken : '';
    const w = Math.floor(Number(waves));
    if (!token) {
      return Promise.resolve({ ok: false, code: 'RUN_TOKEN_REQUIRED', error: '缺少无尽挑战凭证，本局无法上榜' });
    }
    if (!Number.isFinite(w) || w < 0) {
      return Promise.resolve({ ok: false, code: 'INVALID_WAVES', error: '无效波次' });
    }
    // 契约必填：{ runToken, waves, requestId }；统计字段为可选扩展（服务端仅在新周榜高度时计入）
    const ext = statsDelta && typeof statsDelta === 'object' ? statsDelta : {};
    const body = { runToken: token, waves: w };
    const obs = Math.floor(Number(ext.obstaclesCleared));
    const box = Math.floor(Number(ext.mysteryBoxesCleared));
    if (Number.isFinite(obs) && obs > 0) body.obstaclesCleared = Math.min(40, obs);
    if (Number.isFinite(box) && box > 0) body.mysteryBoxesCleared = Math.min(12, box);
    return this.postIdempotent('/api/endless/finish', body, requestId || this.makeRequestId('end'), { maxAttempts: 2 })
      .then((res) => this.applyRewardResponse(databus, res));
  }

  // ---------------------------------------------------------------------------
  // 商店 / 成就 / 同步
  // ---------------------------------------------------------------------------

  upgradeTowerTech(databus, towerId) {
    if (!this.hasSession()) return Promise.resolve(this.notLoggedInResult());
    return this.postIdempotent('/api/tower/upgrade', { towerId }, this.makeRequestId('upg'), { maxAttempts: 2 })
      .then((res) => {
        if (res && res.ok && res.user) {
          databus.applyServerProfile(res.user);
        } else if (res && res.statusCode === 400) {
          this.refreshProfile(databus);
        }
        return res;
      });
  }

  unlockOrEquipSkin(databus, skinId) {
    if (!this.hasSession()) return Promise.resolve(this.notLoggedInResult());
    return this.postIdempotent('/api/skin/unlock', { skinId }, this.makeRequestId('skin'), { maxAttempts: 2 })
      .then((res) => {
        if (res && res.ok && res.user) {
          databus.applyServerProfile(res.user);
        } else if (res && res.statusCode === 400) {
          this.refreshProfile(databus);
        }
        return res;
      });
  }

  claimAchievement(databus, achievementId) {
    if (!this.hasSession()) return Promise.resolve(this.notLoggedInResult());
    return this.postIdempotent('/api/achievement/claim', { achievementId }, this.makeRequestId('ach'), { maxAttempts: 2 })
      .then((res) => {
        if (res && res.ok && res.user) {
          databus.applyServerProfile(res.user);
        } else if (res && res.statusCode === 400) {
          this.refreshProfile(databus);
        }
        return res;
      });
  }

  /** 同步资料（昵称/皮肤）；离线金币 offlineCoins 永不上传。 */
  syncProgress(databus) {
    if (!this.hasSession()) return Promise.resolve(this.notLoggedInResult());
    return this.request('POST', '/api/sync', {
      nickname: databus.save.nickname,
      skin: databus.save.equippedSkin,
    }, { auth: true }).then((res) => {
      if (res && res.ok && res.user) databus.applyServerProfile(res.user);
      return res;
    }).catch(() => ({ ok: false, code: 'REQUEST_FAILED', error: '同步失败' }));
  }

  // ---------------------------------------------------------------------------
  // 排行榜 / 日志
  // ---------------------------------------------------------------------------

  fetchLeaderboard(databus, tab) {
    const targetTab = tab ? (tab === 'permanent' ? 'permanent' : 'weekly') : (this.leaderboardTab || 'weekly');
    this.leaderboardTab = targetTab;
    return this.request('GET', `/api/leaderboard?tab=${encodeURIComponent(targetTab)}`, undefined, { auth: false })
      .then((res) => {
        if (res && res.ok && Array.isArray(res.list)) {
          this.leaderboard = res.list;
          this.myRank = res.myRank;
          return res;
        }
        const onlineMode = this.isOnlineSession();
        const myScore = databus.computeLeaderboardScore(targetTab);
        const offlineRows = LOCAL_SEED_LEADERBOARD.map((item) => {
          const s = targetTab === 'permanent'
            ? (item.stars * 300 + item.goldenCarrots * 600)
            : ((item.weeklyEndlessBest || item.endlessBest || 0) * 500);
          return Object.assign({}, item, { score: s });
        });
        offlineRows.push({
          playerId: 'local_me',
          isMe: true,
          nickname: `${databus.save.nickname} (我)`,
          skin: databus.save.equippedSkin,
          stars: databus.getTotalStars(),
          goldenCarrots: databus.getTotalGoldenCarrots(),
          endlessBest: targetTab === 'weekly' ? (databus.save.weeklyEndlessBest || databus.save.endlessBest || 0) : (databus.save.endlessBest || 0),
          weeklyEndlessBest: databus.save.weeklyEndlessBest || databus.save.endlessBest || 0,
          score: myScore,
          offlineWalletCoins: databus.save.offlineCoins || 0,
          walletMode: onlineMode ? 'server' : 'offline',
        });
        const merged = offlineRows
          .sort((a, b) => b.score - a.score)
          .map((item, i) => Object.assign({}, item, { rank: i + 1 }));
        this.leaderboard = merged;
        this.myRank = merged.findIndex((x) => x.isMe) + 1;
        return { ok: true, offline: true, tab: targetTab, list: this.leaderboard, myRank: this.myRank };
      }).catch(() => ({ ok: false, offline: true, tab: targetTab, list: this.leaderboard, myRank: this.myRank }));
  }

  reportAdEvent(openId, placement, outcome) {
    if (!this.hasSession()) return;
    this.request('POST', '/api/ad-event', { placement, outcome }, { auth: true });
  }
}
