import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAnalytics, formatAnalyticsReport } from '../scripts/analytics-report.mjs';

test('analytics report separates server activity, ad telemetry, SSV rewards and imported revenue', () => {
  const db = {
    users: {
      u1: {
        openId: 'u1',
        firstSeenDate: '2026-12-20',
        seenDates: ['2026-12-20', '2026-12-21'],
      },
      u2: {
        openId: 'u2',
        firstSeenDate: '2026-12-20',
        seenDates: ['2026-12-20'],
      },
      u3: {
        openId: 'u3',
        firstSeenDate: '2026-12-21',
        seenDates: ['2026-12-21', '2026-12-22'],
      },
      seed_1: {
        openId: 'seed_1',
        isSeed: true,
        firstSeenDate: '2026-12-20',
        seenDates: ['2026-12-20', '2026-12-21', '2026-12-22'],
      },
    },
    metrics: {
      days: {
        '2026-12-20': {
          adEvents: {
            'win_double_coins|rewarded': 2,
            'win_double_coins|skipped': 1,
            'daily_checkin_3x|rewarded': 1,
          },
          adIntents: { win_double_coins: 4 },
          ssvRewards: { win_double_coins: 2, daily_checkin_3x: 1 },
          ssvCoins: { win_double_coins: 600, daily_checkin_3x: 300 },
          levelStarts: { 1: 2, 2: 1 },
          levelClears: { 1: 1, 2: 1 },
          levelFirstClears: { 1: 1, 2: 1 },
          levelFails: { 1: 1 },
          levelPlayMs: { 1: 30000 },
          endlessStarts: { all: 2 },
          endlessFinishes: { all: 1 },
          endlessRewardCoins: { all: 50 },
        },
      },
    },
  };

  const report = computeAnalytics(db, {
    endDate: '2026-12-22',
    days: 3,
    revenue: { rows: [{ date: '2026-12-20', incomeYuan: 10 }] },
  });

  assert.equal(report.daily.length, 3);
  const d0 = report.daily[0];
  assert.equal(d0.date, '2026-12-20');
  assert.equal(d0.dau, 2, 'seed users excluded from analytics');
  assert.equal(d0.newUsers, 2);
  assert.equal(d0.cohortD1.eligible, 2);
  assert.equal(d0.cohortD1.returned, 1);
  assert.equal(d0.cohortD1.rate, 0.5);
  assert.equal(d0.adOutcomes.rewarded, 3);
  assert.equal(d0.rewardedCompletionRate, 0.75);
  assert.equal(d0.rewardedImpressionsPerDau, 1.5);
  assert.equal(d0.ssvRewards.win_double_coins, 2);
  assert.equal(d0.level.starts, 3);
  assert.equal(d0.level.clears, 2);
  assert.equal(d0.level.fails, 1);
  assert.equal(d0.level.passRate, 2 / 3);
  assert.equal(d0.level.failRate, 1 / 3);
  assert.equal(d0.level.averagePlaySeconds, 10);
  assert.equal(d0.endless.finishes, 1);
  assert.equal(d0.revenueYuan, 10);
  assert.equal(d0.arpdau, 5);

  const d1 = report.daily[1];
  assert.equal(d1.dau, 2);
  assert.equal(d1.newUsers, 1);
  assert.equal(d1.revenueYuan, null);
  assert.equal(d1.arpdau, null);

  const text = formatAnalyticsReport(report);
  assert.match(text, /口径/);
  assert.match(text, /客户端埋点/);
  assert.match(text, /¥10\.00/);
  assert.match(text, /ARPDAU/);
});
