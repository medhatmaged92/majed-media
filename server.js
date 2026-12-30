import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './lib/store.js';
import { DEFAULT_RULES, processIncoming } from './lib/bot.js';
import { createBufferClient, InputError } from './lib/buffer.js';
import { adapters, metaParser, PLATFORMS, verifyMetaSignature } from './lib/adapters.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const META_APP_SECRET = process.env.META_APP_SECRET || '';
const WHATSAPP_VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN || '';
const META_VERIFY_TOKEN = process.env.META_VERIFY_TOKEN || '';
const BUFFER_API_KEY = process.env.BUFFER_API_KEY || '';
const DB_FILE = process.env.DB_FILE || path.join(here, 'data', 'db.json');

if (ADMIN_TOKEN.length < 16) {
  console.error('ADMIN_TOKEN مطلوب (16 حرفًا على الأقل).');
  process.exit(1);
}

const store = await new Store({ file: DB_FILE, databaseUrl: process.env.DATABASE_URL }).init();
store.ensureRules(DEFAULT_RULES);
const publisher = BUFFER_API_KEY
  ? createBufferClient({ apiKey: BUFFER_API_KEY, apiUrl: process.env.BUFFER_API_URL || undefined })
  : null;

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const mask = (ch) => ({ ...ch, token: ch.token ? '••••' + ch.token.slice(-4) : '', webhookSecret: undefined });
const byNewest = (a, b) => (a.ts || a.createdAt) < (b.ts || b.createdAt) ? 1 : -1;
const log = (...args) => console.error(new Date().toISOString(), ...args);

// يحفظ الرسالة الواردة ويشغّل البوت. يتجاهل الرسائل المكررة (إعادة إرسال المنصة للويب هوك).
async function ingest(channel, msg) {
  if (msg.externalId && store.list('messages', (m) => m.channelId === channel.id && m.externalId === msg.externalId).length) {
    return null;
  }
  const row = store.insert('messages', {
    channelId: channel.id,
    platform: channel.platform,
    direction: 'in',
    externalId: msg.externalId,
    externalChatId: msg.chatId || '',
    sender: msg.sender,
    text: msg.text,
    ts: msg.ts || new Date().toISOString(),
    status: 'new',
  });
  try {
    await processIncoming(store, row, (text) => deliver(channel, row, text));
  } catch (err) {
    log('bot error:', err.message);
  }
  return row;
}

// يرسل الرد عبر المنصة ويسجله في صندوق الوارد.
async function deliver(channel, msg, text) {
  const adapter = adapters[channel.platform];
  if (!adapter?.send) throw new Error('هذه المنصة لا تدعم الإرسال من النظام، يُرد عليها من التطبيق');
  if (!msg.externalChatId) throw new Error('لا يوجد معرّف محادثة للرد عليها');
  await adapter.send(channel, msg.externalChatId, text);
  store.insert('messages', {
    channelId: channel.id,
    platform: channel.platform,
    direction: 'out',
    externalChatId: msg.externalChatId,
    sender: 'النظام',
    text,
    ts: new Date().toISOString(),
    status: 'sent',
    replyTo: msg.id,
  });
  store.update('messages', msg.id, { status: 'replied' });
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb', verify: (req, _res, buf) => { req.rawBody = buf; } }));

// ---------- واجهة المشرف ----------
const api = express.Router();
api.use((req, res, next) => {
  const token = (req.get('authorization') || '').replace(/^Bearer /, '');
  if (!safeEqual(token, ADMIN_TOKEN)) return res.status(401).json({ error: 'غير مصرّح' });
  next();
});

api.get('/channels', (_req, res) => res.json(store.list('channels').map(mask)));

api.post('/channels', async (req, res) => {
  const { platform, name, token = '', phoneNumberId = '', pageId = '' } = req.body || {};
  if (!PLATFORMS.includes(platform)) return res.status(400).json({ error: 'منصة غير مدعومة' });
  if (!String(name || '').trim()) return res.status(400).json({ error: 'اسم القناة مطلوب' });

  const channel = {
    id: crypto.randomUUID(),
    platform,
    name: String(name).trim(),
    token: String(token).trim(),
    phoneNumberId: String(phoneNumberId).trim(),
    pageId: String(pageId).trim(),
    webhookSecret: crypto.randomBytes(24).toString('hex'),
    status: 'manual',
  };

  if (platform === 'telegram') {
    if (!channel.token) return res.status(400).json({ error: 'توكن البوت مطلوب' });
    if (PUBLIC_URL) {
      try {
        await adapters.telegram.register(channel, PUBLIC_URL);
        channel.status = 'connected';
      } catch (err) {
        return res.status(400).json({ error: 'فشل تسجيل الويب هوك لدى تليجرام: ' + err.message });
      }
    } else {
      channel.status = 'needs-public-url';
    }
  } else if (platform === 'whatsapp') {
    if (!channel.token || !channel.phoneNumberId) return res.status(400).json({ error: 'التوكن ومعرّف رقم الهاتف مطلوبان' });
    channel.status = 'configured';
  } else if (platform === 'facebook' || platform === 'instagram') {
    if (!channel.token || !channel.pageId) return res.status(400).json({ error: 'توكن الوصول ومعرّف الصفحة أو الحساب مطلوبان' });
    channel.status = 'configured';
  }

  const row = store.insert('channels', channel);
  res.status(201).json(mask(row));
});

api.delete('/channels/:id', (req, res) => {
  if (!store.remove('channels', req.params.id)) return res.status(404).json({ error: 'غير موجودة' });
  res.json({ ok: true });
});

api.get('/messages', (req, res) => {
  const { channelId } = req.query;
  const rows = store.list('messages', (m) => !channelId || m.channelId === channelId).sort(byNewest).slice(0, 200);
  res.json(rows);
});

// رسالة يدوية، مثلاً من تيك توك
api.post('/messages', async (req, res) => {
  const { channelId, sender = 'يدوي', text = '' } = req.body || {};
  const channel = store.get('channels', channelId);
  if (!channel) return res.status(404).json({ error: 'القناة غير موجودة' });
  if (!String(text).trim()) return res.status(400).json({ error: 'نص الرسالة مطلوب' });
  const row = await ingest(channel, {
    externalId: `manual-${crypto.randomUUID()}`,
    chatId: '',
    sender: String(sender).slice(0, 80),
    text: String(text).trim(),
  });
  res.status(201).json(row);
});

api.post('/messages/:id/reply', async (req, res) => {
  const msg = store.get('messages', req.params.id);
  if (!msg) return res.status(404).json({ error: 'الرسالة غير موجودة' });
  const channel = store.get('channels', msg.channelId);
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'نص الرد مطلوب' });
  try {
    await deliver(channel, msg, text);
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

const TASK_STATUSES = ['new', 'doing', 'done'];

api.get('/tasks', (_req, res) => res.json(store.list('tasks').sort(byNewest)));

api.post('/tasks', (req, res) => {
  const title = String(req.body?.title || '').trim();
  if (!title) return res.status(400).json({ error: 'عنوان المهمة مطلوب' });
  res.status(201).json(store.insert('tasks', { title: title.slice(0, 200), status: 'new' }));
});

api.patch('/tasks/:id', (req, res) => {
  const patch = {};
  if (req.body?.status !== undefined) {
    if (!TASK_STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'حالة غير صحيحة' });
    patch.status = req.body.status;
  }
  const row = store.update('tasks', req.params.id, patch);
  if (!row) return res.status(404).json({ error: 'المهمة غير موجودة' });
  res.json(row);
});

api.delete('/tasks/:id', (req, res) => {
  if (!store.remove('tasks', req.params.id)) return res.status(404).json({ error: 'غير موجودة' });
  res.json({ ok: true });
});

api.get('/rules', (_req, res) => res.json(store.list('rules')));

api.post('/rules', (req, res) => {
  const keyword = String(req.body?.keyword || '').trim();
  if (!keyword) return res.status(400).json({ error: 'الكلمة المفتاحية مطلوبة' });
  const rule = store.insert('rules', {
    keyword: keyword.slice(0, 60),
    reply: String(req.body?.reply || '').trim().slice(0, 1000),
    createTask: Boolean(req.body?.createTask),
    taskTitle: String(req.body?.taskTitle || '').trim().slice(0, 200),
    handoff: Boolean(req.body?.handoff),
  });
  res.status(201).json(rule);
});

api.delete('/rules/:id', (req, res) => {
  if (!store.remove('rules', req.params.id)) return res.status(404).json({ error: 'غير موجودة' });
  res.json({ ok: true });
});

// ---------- النشر عبر Buffer ----------
const publish = (fn) => async (req, res) => {
  if (!publisher) return res.status(503).json({ error: 'أضف BUFFER_API_KEY في إعدادات الخادم لتفعيل النشر' });
  try {
    await fn(req, res);
  } catch (err) {
    if (!(err instanceof InputError)) log('buffer:', err.message);
    res.status(err instanceof InputError ? 400 : 502).json({ error: err.message });
  }
};

api.get('/publish/status', (_req, res) => res.json({ enabled: Boolean(publisher) }));
api.get('/publish/channels', publish(async (_req, res) => res.json(await publisher.channels())));
api.get('/publish/posts', publish(async (_req, res) => res.json(await publisher.posts())));
api.post('/publish/posts', publish(async (req, res) => res.status(201).json(await publisher.create(req.body))));
api.delete('/publish/posts/:id', publish(async (req, res) => {
  await publisher.remove(req.params.id);
  res.json({ ok: true });
}));

app.use('/api', api);

// ---------- الويب هوك ----------
app.post('/webhooks/telegram/:channelId', (req, res) => {
  const channel = store.get('channels', req.params.channelId);
  const secret = req.get('x-telegram-bot-api-secret-token') || '';
  if (!channel || channel.platform !== 'telegram' || !safeEqual(secret, channel.webhookSecret)) {
    return res.sendStatus(401);
  }
  res.sendStatus(200);
  const msg = adapters.telegram.parse(req.body);
  if (msg) ingest(channel, msg).catch((err) => log('telegram ingest:', err.message));
});

function verifyChallenge(expected) {
  return (req, res) => {
    const ok = req.query['hub.mode'] === 'subscribe' && expected &&
      safeEqual(req.query['hub.verify_token'] || '', expected);
    if (!ok) return res.sendStatus(403);
    res.status(200).send(String(req.query['hub.challenge'] || ''));
  };
}

app.get('/webhooks/whatsapp', verifyChallenge(WHATSAPP_VERIFY_TOKEN));
app.get('/webhooks/meta', verifyChallenge(META_VERIFY_TOKEN));

app.post('/webhooks/whatsapp', (req, res) => {
  if (!verifyMetaSignature(req.rawBody, req.get('x-hub-signature-256'), META_APP_SECRET)) return res.sendStatus(401);
  res.sendStatus(200);
  for (const { phoneNumberId, message } of adapters.whatsapp.parse(req.body)) {
    const channel = store.list('channels', (c) => c.platform === 'whatsapp' && c.phoneNumberId === phoneNumberId)[0];
    if (channel) ingest(channel, message).catch((err) => log('whatsapp ingest:', err.message));
  }
});

app.post('/webhooks/meta', (req, res) => {
  if (!verifyMetaSignature(req.rawBody, req.get('x-hub-signature-256'), META_APP_SECRET)) return res.sendStatus(401);
  res.sendStatus(200);
  for (const { pageId, platform, message } of metaParser.parse(req.body)) {
    const channel = store.list('channels', (c) => c.platform === platform && c.pageId === pageId)[0];
    if (channel) ingest(channel, message).catch((err) => log('meta ingest:', err.message));
  }
});

app.use(express.static(path.join(here, 'public')));

if (!META_APP_SECRET) log('تنبيه: META_APP_SECRET غير مضبوط، ستُرفض كل طلبات واتساب وميتا.');

app.listen(PORT, () => console.log(`منصة إدارة التواصل تعمل على http://localhost:${PORT}`));
