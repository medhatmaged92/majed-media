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
    const u = String(url);
    const data = u.includes('/facebook?')
      ? []
      : u.includes('/facebook_organic')
      ? [{ date: '2026-12-29', page_impressions: 40, page_post_engagements: 6, page_views_total: 3 }]
      : u.includes('/instagram')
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
  assert.equal(r.platforms.facebook_organic.totals.views, 40);
  assert.equal(r.platforms.facebook_organic.totals.engagements, 6);
  assert.equal(r.platforms.facebook_organic.daily[0].views, 40);
  assert.equal(r.platforms.instagram.daily[0].date, '2026-12-28');
  assert.ok(calls.every((u) => u.includes('api_key=k') && u.includes('date_from=2026-12-24')));
});

test('خطأ من Windsor في منصة واحدة لا يوقف الباقي، ومن غير كشف المفتاح', async () => {
  const a = createAnalytics({ WINDSOR_API_KEY: 'secret-key' }, async (url) => (
    String(url).includes('/facebook?') ? { ok: false, status: 401 } : { ok: true, json: async () => ({ data: [] }) }));
  const r = await a.summary(3);
  assert.match(r.platforms.facebook.error, /401/);
  assert.ok(!r.platforms.facebook.error.includes('secret-key'));
  assert.equal(r.platforms.instagram.error, undefined);
});

test('إعلانات فيسبوك بتتجمع على التاريخ', async () => {
  const a = createAnalytics({ WINDSOR_API_KEY: 'k' }, async () => ({ ok: true, json: async () => ({ data: [
    { date: '2026-12-29', campaign: 'A', spend: 10.5, impressions: 100, clicks: 3 },
    { date: '2026-12-29', campaign: 'B', spend: 4.5, impressions: 50, clicks: 1 }] }) }));
  const r = await a.summary(1, new Date('2026-12-29T10:00:00Z'));
  assert.equal(r.platforms.facebook.daily.length, 1);
  assert.equal(r.platforms.facebook.totals.spend, 15);
  assert.equal(r.platforms.facebook.totals.views, 150);
  assert.equal(r.platforms.facebook.daily[0].clicks, 4);
});

test('أعلى المحتوى مرتب حسب المشاهدات من إنستجرام وتيك توك', async () => {
  const a = createAnalytics({ WINDSOR_API_KEY: 'k' }, async (url) => {
    const u = String(url);
    const data = u.includes('/instagram')
      ? [{ media_id: '1', media_type: 'REEL', media_caption: 'ريل', media_permalink: 'https://ig/1', media_views: 640, media_total_like_count: 30, timestamp: '2026-12-18T10:00:00Z' },
         { media_id: '2', media_type: 'IMAGE', media_caption: 'بوست', media_permalink: 'https://ig/2', media_views: 310, media_total_like_count: 12, timestamp: '2026-12-14T10:00:00Z' }]
      : [{ video_id: 'v', video_caption: 'تيك', video_views_count: 100, video_likes: 5, video_share_url: 'https://tt/v', date: '2026-12-19' }];
    return { ok: true, json: async () => ({ data }) };
  });
  const r = await a.topPosts('views', 30, new Date('2026-12-30T10:00:00Z'));
  assert.equal(r.items[0].id, '1');
  assert.equal(r.items[0].value, 640);
  assert.equal(r.items.length, 3);
  assert.equal(r.items[2].platform, 'tiktok_organic');
  const l = await a.topPosts('likes', 30, new Date('2026-12-30T10:00:00Z'));
  assert.equal(l.metric, 'likes');
  assert.equal(l.items[0].value, 30);
});
