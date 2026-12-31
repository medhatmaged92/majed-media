// رسايل Direct لإنستجرام من Windsor.ai (قراءة فقط). مفيش Meta app هنا: Windsor بيقرأ الرسايل من الحساب المربوط.
// الرد لسه مش من التطبيق: بيتم من إنستجرام أو Windsor لحد ما نربط كتابة الرد.

const isoDay = (d) => d.toISOString().slice(0, 10);
const FIELDS = ['conversation_id', 'message_id', 'message_from_id', 'message_from_username', 'message_text', 'message_timestamp'];
const DAY_MS = 24 * 60 * 60 * 1000;

export function createInstagramInbox(env, fetchImpl = fetch, now = () => new Date()) {
  const apiKey = env.WINDSOR_API_KEY || '';
  if (!apiKey) return null;
  const baseUrl = env.WINDSOR_API_URL || 'https://connectors.windsor.ai';
  const accountId = env.INSTAGRAM_ACCOUNT_ID || '';
  const username = String(env.INSTAGRAM_USERNAME || '').toLowerCase();

  async function fetchMessages(days) {
    const to = now();
    const from = new Date(to.getTime() - (days - 1) * DAY_MS);
    const url = new URL('/instagram', baseUrl);
    url.searchParams.set('api_key', apiKey);
    url.searchParams.set('fields', FIELDS.join(','));
    url.searchParams.set('date_from', isoDay(from));
    url.searchParams.set('date_to', isoDay(to));
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`Windsor instagram messages: ${res.status}`);
    const body = await res.json();
    return Array.isArray(body) ? body : body.data || [];
  }

  // نحدد هل الرسالة من الحساب بتاعنا: بالـ ID لو متعرف، وإلا بالـ username.
  function isOurs(r) {
    if (accountId) return String(r.message_from_id || '') === accountId;
    return Boolean(username) && String(r.message_from_username || '').toLowerCase() === username;
  }

  async function conversations(days = 7) {
    const n = Math.min(Math.max(parseInt(days, 10) || 7, 1), 30);
    const rows = await fetchMessages(n);
    const byChat = new Map();
    for (const r of rows) {
      const key = r.conversation_id || r.message_from_id || r.message_from_username || 'unknown';
      if (!byChat.has(key)) byChat.set(key, []);
      byChat.get(key).push({
        id: r.message_id || '',
        fromUs: isOurs(r),
        sender: r.message_from_username || '',
        text: r.message_text || '',
        ts: r.message_timestamp || '',
      });
    }
    const nowMs = now().getTime();
    const out = [];
    for (const [id, msgs] of byChat) {
      msgs.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
      const last = msgs[msgs.length - 1];
      const theirs = msgs.filter((m) => !m.fromUs);
      const name = theirs.length ? theirs[theirs.length - 1].sender : last.sender;
      const lastMs = Date.parse(last.ts) || 0;
      out.push({
        id,
        name,
        lastText: last.text,
        lastTs: last.ts,
        lastFromUs: last.fromUs,
        // ينفع الرد لحد 24 ساعة من آخر رسالة من الشخص
        needsReply: !last.fromUs && nowMs - lastMs < DAY_MS,
        messages: msgs.slice(-20),
      });
    }
    out.sort((a, b) => (a.lastTs < b.lastTs ? 1 : a.lastTs > b.lastTs ? -1 : 0));
    return { days: n, conversations: out };
  }

  return { conversations };
}
