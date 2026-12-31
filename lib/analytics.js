// تحليلات المنصات من Windsor.ai (قراءة فقط). المفتاح يُضبط كسر WINDSOR_API_KEY ولا يظهر للمتصفح.

const CONNECTORS = {
  instagram: {
    label: 'إنستجرام',
    fields: ['date', 'reach_1d', 'views', 'likes', 'comments', 'saves', 'shares', 'follower_count_1d'],
    map: { reach_1d: 'reach', follower_count_1d: 'newFollowers' },
  },
  tiktok_organic: {
    label: 'تيك توك',
    fields: ['date', 'unique_video_views', 'likes', 'comments', 'shares', 'profile_views', 'daily_total_followers'],
    map: { unique_video_views: 'reach', daily_total_followers: 'newFollowers' },
  },
  facebook: {
    label: 'إعلانات فيسبوك',
    fields: ['date', 'campaign', 'spend', 'impressions', 'clicks'],
    map: { impressions: 'views', spend: 'spend', clicks: 'clicks' },
  },
  facebook_organic: {
    label: 'فيسبوك (For Parties)',
    fields: ['date', 'page_impressions', 'page_post_engagements', 'page_views_total'],
    map: { page_impressions: 'views', page_post_engagements: 'engagements', page_views_total: 'profile_views' },
  },
};
const METRICS = ['reach', 'views', 'likes', 'comments', 'saves', 'shares', 'newFollowers', 'profile_views', 'engagements', 'spend', 'clicks'];
const isoDay = (d) => d.toISOString().slice(0, 10);

export function createAnalytics(env, fetchImpl = fetch) {
  const apiKey = env.WINDSOR_API_KEY || '';
  if (!apiKey) return null;
  const baseUrl = env.WINDSOR_API_URL || 'https://connectors.windsor.ai';

  async function fetchConnector(connector, dateFrom, dateTo) {
    const spec = CONNECTORS[connector];
    const url = new URL('/' + connector, baseUrl);
    url.searchParams.set('api_key', apiKey);
    url.searchParams.set('fields', spec.fields.join(','));
    url.searchParams.set('date_from', dateFrom);
    url.searchParams.set('date_to', dateTo);
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`Windsor ${connector}: ${res.status}`);
    const body = await res.json();
    const rows = Array.isArray(body) ? body : body.data || [];
    // صف لكل يوم: الإعلانات بترجع صف لكل حملة، فبنجمّعها على التاريخ.
    const byDate = new Map();
    for (const r of rows) {
      const out = byDate.get(r.date) || { date: r.date };
      for (const key of Object.keys(r)) {
        if (key === 'date' || typeof r[key] === 'string' && Number.isNaN(Number(r[key]))) continue;
        const name = spec.map[key] || key;
        out[name] = (out[name] || 0) + (Number(r[key]) || 0);
      }
      byDate.set(r.date, out);
    }
    return [...byDate.values()];
  }

  // يرجع أرقام آخر N يوم لكل منصة، ومجموع كل مقياس.
  async function summary(days = 7, now = new Date()) {
    const n = Math.min(Math.max(parseInt(days, 10) || 7, 1), 90);
    const to = new Date(now);
    const from = new Date(now);
    from.setUTCDate(from.getUTCDate() - (n - 1));
    const dateFrom = isoDay(from);
    const dateTo = isoDay(to);
    const platforms = {};
    const totals = Object.fromEntries(METRICS.map((m) => [m, 0]));
    for (const connector of Object.keys(CONNECTORS)) {
      let rows;
      try {
        rows = await fetchConnector(connector, dateFrom, dateTo);
      } catch (err) {
        // منصة واحدة تفشل (مثلًا حساب الإعلانات مش متوصل) ما تبوظش باقي الصفحة
        platforms[connector] = { label: CONNECTORS[connector].label, error: err.message, totals: {}, daily: [] };
        continue;
      }
      const sums = Object.fromEntries(METRICS.map((m) => [m, 0]));
      for (const r of rows) for (const m of METRICS) if (r[m]) sums[m] += r[m];
      for (const m of METRICS) totals[m] += sums[m];
      platforms[connector] = { label: CONNECTORS[connector].label, totals: sums, daily: rows.sort((a, b) => a.date.localeCompare(b.date)) };
    }
    return { from: dateFrom, to: dateTo, days: n, totals, platforms };
  }

  // أعلى المحتوى حسب مقياس (views أو likes) لكل منصة، للفترة المطلوبة.
  const POST_FIELDS = {
    instagram: {
      fields: ['media_id', 'media_type', 'media_caption', 'media_permalink', 'media_views', 'media_total_like_count', 'timestamp'],
      read: (r) => ({
        id: r.media_id, type: r.media_type, caption: r.media_caption, url: r.media_permalink,
        date: String(r.timestamp || '').slice(0, 10), views: Number(r.media_views) || 0, likes: Number(r.media_total_like_count) || 0,
      }),
    },
    tiktok_organic: {
      fields: ['video_id', 'video_caption', 'video_views_count', 'video_likes', 'video_share_url', 'date'],
      read: (r) => ({
        id: r.video_id, type: 'فيديو', caption: r.video_caption, url: r.video_share_url,
        date: String(r.date || '').slice(0, 10), views: Number(r.video_views_count) || 0, likes: Number(r.video_likes) || 0,
      }),
    },
  };

  async function topPosts(metric = 'views', days = 7, now = new Date(), limit = 20) {
    const n = Math.min(Math.max(parseInt(days, 10) || 7, 1), 90);
    const m = metric === 'likes' ? 'likes' : 'views';
    const from = new Date(now);
    from.setUTCDate(from.getUTCDate() - (n - 1));
    const out = [];
    const errors = {};
    for (const [connector, spec] of Object.entries(POST_FIELDS)) {
      try {
        const url = new URL('/' + connector, baseUrl);
        url.searchParams.set('api_key', apiKey);
        url.searchParams.set('fields', spec.fields.join(','));
        url.searchParams.set('date_from', isoDay(from));
        url.searchParams.set('date_to', isoDay(now));
        const res = await fetchImpl(url);
        if (!res.ok) throw new Error(`Windsor ${connector}: ${res.status}`);
        const body = await res.json();
        const rows = Array.isArray(body) ? body : body.data || [];
        for (const r of rows) out.push({ platform: connector, label: CONNECTORS[connector].label, ...spec.read(r) });
      } catch (err) {
        errors[connector] = err.message;
      }
    }
    out.sort((a, b) => b[m] - a[m]);
    return { metric: m, days: n, items: out.slice(0, limit).map((x) => ({ ...x, value: x[m] })), errors };
  }

  return { summary, topPosts };
}
