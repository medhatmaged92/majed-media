// نقطة الدخول على Neon Functions: Request -> تطبيق Express -> Response.
// قد تعمل أكثر من نسخة معًا، لذلك تُقرأ البيانات من PostgreSQL مع كل طلب
// ولا يُرسل الرد إلا بعد حفظ التغييرات.
import http from 'node:http';
import crypto from 'node:crypto';
import { createPool, Store } from '../../lib/store.js';
import { DEFAULT_RULES } from '../../lib/bot.js';
import { createApp, readConfig } from '../../lib/app.js';

const config = readConfig();
const pending = new Map();
const HOP = ['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'content-encoding', 'host', 'expect', 'upgrade'];
const NO_BODY = [204, 304];

let ready;
function start() {
  ready ??= (async () => {
    const pool = await createPool(process.env.DATABASE_URL);
    const server = http.createServer((req, res) => {
      const app = pending.get(req.headers['x-hub-request']);
      if (!app) return res.writeHead(404).end();
      app(req, res);
    });
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    return { pool, port: server.address().port };
  })().catch((err) => { ready = null; throw err; });
  return ready;
}

async function handle(request) {
  const url = new URL(request.url);
  const { pool, port } = await start();
  const store = await new Store({ pool }).init();
  store.ensureRules(DEFAULT_RULES);
  const app = createApp({ store, ...config, publicUrl: config.publicUrl || `https://${url.host}` });

  const id = crypto.randomUUID();
  pending.set(id, app);
  try {
    const headers = new Headers(request.headers);
    for (const h of HOP) headers.delete(h);
    headers.set('x-hub-request', id);
    const hasBody = !['GET', 'HEAD'].includes(request.method);
    const res = await fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {
      method: request.method, headers, redirect: 'manual', body: hasBody ? await request.arrayBuffer() : undefined,
    });
    const body = NO_BODY.includes(res.status) ? null : await res.arrayBuffer();
    await store.flush();
    const out = new Headers(res.headers);
    for (const h of HOP) out.delete(h);
    return new Response(body, { status: res.status, headers: out });
  } finally {
    pending.delete(id);
  }
}

const handler = {
  async fetch(request) {
    try {
      return await handle(request);
    } catch (err) {
      console.error('request failed:', err.message);
      return Response.json({ error: 'خطأ في الخادم' }, {
        status: 500,
        headers: config.allowedOrigin ? { 'access-control-allow-origin': config.allowedOrigin } : {},
      });
    }
  },
};

export default handler;
