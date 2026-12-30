import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAnalytics } from '../lib/analytics.js';

test('بدون مفتاح Windsor لا تُفعَّل التحليلات', () => {
  assert.equal(createAnalytics({}), null);
});

test('يجمع الأرقام اليومية ويرجعها مرتبة لكل منصة', async () => {
  const calls = [];
  const fake = async (url) => {
    calls.push(String(url));
    const isIg = String(url).includes('/instagram');
    const data = isIg
      ? [{ date: '2026-12-29', reach_1d: 10, views: 4, likes: 2, comments: 1, saves: 0, shares: 0, follower_count_1d: 3 },
         { date: '2026-12-28', reach_1d: 5, views: 1, likes: 0, comments: 0, saves: 1, shares: 0, follower_count_1d: 0 }]
      : [{ date: '2026-12-29', unique_video_views: 7, likes: 1, comments: 0, shares: 0, profile_views: 2, daily_total_followers: 1 }];
    return { ok: true, json: async () => ({ data }) };
  };
  const a = createAnalytics({ WINDSOR_API_KEY: 'k' }, fake);
  const r = await a.summary(7, new Date('2026-12-30T10:00:00Z'));
  assert.equal(r.from, '2026-12-24');
  assert.equal(r.to, '2026-12-30');
  assert.equal(r.platforms.instagram.totals.reach, 15);
  assert.equal(r.platforms.instagram.totals.newFollowers, 3);
  assert.equal(r.platforms.tiktok_organic.totals.reach, 7);
  assert.equal(r.totals.reach, 22);
  assert.equal(r.platforms.instagram.daily[0].date, '2026-12-28');
  assert.ok(calls.every((u) => u.includes('api_key=k') && u.includes('date_from=2026-12-24')));
});

test('خطأ من Windsor يرفع استثناء بدون كشف المفتاح', async () => {
  const a = createAnalytics({ WINDSOR_API_KEY: 'secret-key' }, async () => ({ ok: false, status: 401 }));
  await assert.rejects(a.summary(3), (err) => /401/.test(err.message) && !err.message.includes('secret-key'));
});
