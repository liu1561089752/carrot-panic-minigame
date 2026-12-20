#!/usr/bin/env node
// Offline analytics report for Carrot Panic's own server data.
//
// Important: DAU/retention/level metrics here use the project's own login/API
// activity. They are NOT WeChat platform DAU/retention. Ad revenue must be
// imported from WeChat's 流量主后台 / 广告数据接口; client /api/ad-event rows are
// behavior telemetry only and are never treated as revenue.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DAY_MS = 86400000;

function chinaDate(ms) {
  const d = new Date(ms + 8 * 3600 * 1000);
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return `${d.getUTCFullYear()}-${m < 10 ? `0${m}` : m}-${day < 10 ? `0${day}` : day}`;
}

function dateToUtcMs(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function addDays(dateStr, delta) {
  const ms = dateToUtcMs(dateStr);
  if (!Number.isFinite(ms)) return '';
  return chinaDate(ms + delta * DAY_MS);
}

function safeNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function sumBucket(bucket) {
  if (!bucket || typeof bucket !== 'object') return 0;
  return Object.keys(bucket).reduce((sum, key) => sum + safeNum(bucket[key]), 0);
}

function parseOutcomeKey(key) {
  const idx = String(key).lastIndexOf('|');
  if (idx < 0) return { placement: String(key), outcome: '' };
  return { placement: String(key).slice(0, idx), outcome: String(key).slice(idx + 1) };
}

/**
 * @param {object} db parsed server data.json
 * @param {{endDate?: string, days?: number, revenue?: object|Array}} [options]
 * @returns {object} pure report data (no file or console side effects)
 */
export function computeAnalytics(db, options = {}) {
  const users = Object.values((db && db.users) || {}).filter((u) => u && !u.isSeed);
  const days = Math.max(1, Math.min(90, Math.floor(safeNum(options.days) || 7)));
  const endDate = /^\d{4}-\d{2}-\d{2}$/.test(options.endDate || '') ? options.endDate : chinaDate(Date.now());
  const dateList = [];
  for (let i = days - 1; i >= 0; i -= 1) dateList.push(addDays(endDate, -i));

  const revenueByDate = new Map();
  const revenueRows = Array.isArray(options.revenue)
    ? options.revenue
    : (options.revenue && Array.isArray(options.revenue.rows) ? options.revenue.rows : []);
  for (const row of revenueRows) {
    if (!row || !/^\d{4}-\d{2}-\d{2}$/.test(row.date || '')) continue;
    const income = safeNum(row.incomeYuan !== undefined ? row.incomeYuan : row.income);
    revenueByDate.set(row.date, (revenueByDate.get(row.date) || 0) + income);
  }

  const daily = [];
  for (const date of dateList) {
    const active = [];
    const newUsers = [];
    const cohortD1Eligible = [];
    const cohortD7Eligible = [];
    let d1Returned = 0;
    let d7Returned = 0;
    for (const user of users) {
      const seen = Array.isArray(user.seenDates) ? user.seenDates : [];
      if (seen.includes(date)) active.push(user);
      if (user.firstSeenDate === date) {
        newUsers.push(user);
        const next1 = addDays(date, 1);
        const next7 = addDays(date, 7);
        if (next1 <= endDate) {
          cohortD1Eligible.push(user);
          if (seen.includes(next1)) d1Returned += 1;
        }
        if (next7 <= endDate) {
          cohortD7Eligible.push(user);
          if (seen.includes(next7)) d7Returned += 1;
        }
      }
    }

    const metrics = (db && db.metrics && db.metrics.days && db.metrics.days[date])
      ? db.metrics.days[date]
      : {};
    const adOutcomes = {};
    const adPlacements = {};
    const adEvents = metrics.adEvents || {};
    for (const key of Object.keys(adEvents)) {
      const { placement, outcome } = parseOutcomeKey(key);
      const count = safeNum(adEvents[key]);
      adOutcomes[outcome] = (adOutcomes[outcome] || 0) + count;
      if (!adPlacements[placement]) adPlacements[placement] = { outcomes: {}, total: 0 };
      adPlacements[placement].outcomes[outcome] = (adPlacements[placement].outcomes[outcome] || 0) + count;
      adPlacements[placement].total += count;
    }
    const levelStarts = metrics.levelStarts || {};
    const levelClears = metrics.levelClears || {};
    const levelFails = metrics.levelFails || {};
    const totalStarts = sumBucket(levelStarts);
    const totalClears = sumBucket(levelClears);
    const totalFails = sumBucket(levelFails);
    const totalPlayMs = sumBucket(metrics.levelPlayMs);
    const playedCount = totalClears + totalFails;
    const incomeYuan = revenueByDate.has(date) ? revenueByDate.get(date) : null;
    const rewarded = safeNum(adOutcomes.rewarded);
    const skipped = safeNum(adOutcomes.skipped);
    const rewardedAttempts = rewarded + skipped;

    daily.push({
      date,
      dau: active.length,
      newUsers: newUsers.length,
      cohortD1: {
        eligible: cohortD1Eligible.length,
        returned: d1Returned,
        rate: cohortD1Eligible.length ? d1Returned / cohortD1Eligible.length : null,
      },
      cohortD7: {
        eligible: cohortD7Eligible.length,
        returned: d7Returned,
        rate: cohortD7Eligible.length ? d7Returned / cohortD7Eligible.length : null,
      },
      adOutcomes,
      adPlacements,
      rewardedCompletionRate: rewardedAttempts > 0 ? rewarded / rewardedAttempts : null,
      rewardedImpressionsPerDau: active.length > 0 ? rewarded / active.length : null,
      ssvRewards: Object.assign({}, metrics.ssvRewards || {}),
      ssvCoins: Object.assign({}, metrics.ssvCoins || {}),
      adIntents: Object.assign({}, metrics.adIntents || {}),
      level: {
        starts: totalStarts,
        clears: totalClears,
        fails: totalFails,
        firstClears: sumBucket(metrics.levelFirstClears),
        passRate: totalStarts > 0 ? totalClears / totalStarts : null,
        failRate: (totalClears + totalFails) > 0 ? totalFails / (totalClears + totalFails) : null,
        averagePlaySeconds: playedCount > 0 ? totalPlayMs / playedCount / 1000 : null,
        startsByLevel: levelStarts,
        clearsByLevel: levelClears,
        failsByLevel: levelFails,
      },
      endless: {
        starts: sumBucket(metrics.endlessStarts),
        finishes: sumBucket(metrics.endlessFinishes),
        rewardCoins: sumBucket(metrics.endlessRewardCoins),
      },
      revenueYuan: incomeYuan,
      arpdau: incomeYuan !== null && active.length > 0 ? incomeYuan / active.length : null,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    endDate,
    days,
    daily,
    sources: {
      activity: 'server login/authenticated requests + user.seenDates (project data, not WeChat platform DAU)',
      retention: 'registration cohort by firstSeenDate and seenDates (project data)',
      adBehavior: 'client /api/ad-event behavior telemetry (not official ad exposure/income)',
      ssvRewards: 'verified WeChat SSV callbacks (server-verified reward events)',
      revenue: options.revenue ? 'user-imported revenue rows (must come from WeChat 流量主后台/广告数据接口)' : 'not imported',
    },
  };
}

function formatRate(rate) {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return 'N/A';
  return `${(rate * 100).toFixed(1)}%`;
}

function formatMoney(v) {
  return (v === null || v === undefined || !Number.isFinite(v)) ? 'N/A' : `¥${v.toFixed(2)}`;
}

export function formatAnalyticsReport(report) {
  const lines = [];
  lines.push(`# Carrot Panic 数据分析（${report.days} 天，截至 ${report.endDate}）`);
  lines.push('');
  lines.push('> 口径：活动/留存来自项目服务端自有数据；广告行为来自客户端埋点；`/api/ad-event` 不是微信广告曝光或收入。');
  lines.push('> 广告收入必须来自微信流量主后台 / 广告数据接口；未导入时 ARPDAU 显示 N/A。');
  lines.push('');
  lines.push('| 日期 | DAU | 新用户 | D1 (注册队列) | D7 (注册队列) | 激励完播率 | 人均激励展示 | 关卡通过率 | 平均关卡时长(s) | 广告收入(元) | ARPDAU |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const d of report.daily) {
    lines.push([
      d.date,
      d.dau,
      d.newUsers,
      `${formatRate(d.cohortD1.rate)} (${d.cohortD1.returned}/${d.cohortD1.eligible})`,
      `${formatRate(d.cohortD7.rate)} (${d.cohortD7.returned}/${d.cohortD7.eligible})`,
      formatRate(d.rewardedCompletionRate),
      d.rewardedImpressionsPerDau === null ? 'N/A' : d.rewardedImpressionsPerDau.toFixed(2),
      formatRate(d.level.passRate),
      d.level.averagePlaySeconds === null ? 'N/A' : d.level.averagePlaySeconds.toFixed(1),
      formatMoney(d.revenueYuan),
      formatMoney(d.arpdau),
    ].join(' | ').replace(/^/, '| ').replace(/$/, ' |'));
  }
  lines.push('');
  lines.push('## 最近一天分广告位（客户端行为埋点）');
  const latest = report.daily[report.daily.length - 1];
  if (latest && Object.keys(latest.adPlacements).length > 0) {
    for (const placement of Object.keys(latest.adPlacements)) {
      const p = latest.adPlacements[placement];
      lines.push(`- \`${placement}\`: ${Object.keys(p.outcomes).map((k) => `${k}=${p.outcomes[k]}`).join(', ')}`);
    }
  } else {
    lines.push('- 暂无客户端广告行为数据。');
  }
  lines.push('');
  lines.push('## 最近一天关卡漏斗');
  if (latest) {
    lines.push(`- 开始 ${latest.level.starts} / 通关 ${latest.level.clears} / 失败 ${latest.level.fails} / 首通 ${latest.level.firstClears}`);
    lines.push(`- 平均关卡时长：${latest.level.averagePlaySeconds === null ? 'N/A' : `${latest.level.averagePlaySeconds.toFixed(1)}s`}`);
  }
  lines.push('');
  lines.push('## 数据来源');
  for (const key of Object.keys(report.sources)) lines.push(`- ${key}: ${report.sources[key]}`);
  lines.push('');
  lines.push('注意：本报告中的 D1/D7 是注册队列留存（首次出现日期 + 次日/第 7 日是否活跃），不等于微信平台“次日留存/7日留存”官方口径。');
  return lines.join('\n');
}

function parseArgs(argv) {
  const out = { days: 7, endDate: chinaDate(Date.now()), dataFile: '', revenueFile: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--days') out.days = Number(argv[++i]);
    else if (arg === '--date') out.endDate = argv[++i];
    else if (arg === '--data') out.dataFile = argv[++i];
    else if (arg === '--revenue') out.revenueFile = argv[++i];
    else if (arg === '--help' || arg === '-h') out.help = true;
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node server/scripts/analytics-report.mjs [--days 7] [--date YYYY-MM-DD] [--data data.json] [--revenue revenue.json]');
    console.log('Revenue JSON: {"rows":[{"date":"YYYY-MM-DD","incomeYuan":123.45}]}');
    return;
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dataFile = args.dataFile ? path.resolve(args.dataFile) : path.resolve(here, '..', 'data.json');
  if (!fs.existsSync(dataFile)) {
    console.error(`[analytics] data file not found: ${dataFile}`);
    process.exitCode = 1;
    return;
  }
  const db = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  let revenue = null;
  if (args.revenueFile) {
    const revenueFile = path.resolve(args.revenueFile);
    if (!fs.existsSync(revenueFile)) {
      console.error(`[analytics] revenue file not found: ${revenueFile}`);
      process.exitCode = 1;
      return;
    }
    revenue = JSON.parse(fs.readFileSync(revenueFile, 'utf8'));
  }
  const report = computeAnalytics(db, {
    days: args.days,
    endDate: args.endDate,
    revenue,
  });
  console.log(formatAnalyticsReport(report));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
