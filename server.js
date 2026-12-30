import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './lib/store.js';
import { DEFAULT_RULES } from './lib/bot.js';
import { createApp, readConfig } from './lib/app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DB_FILE || path.join(here, 'data', 'db.json');

let config;
try {
  config = readConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const store = await new Store({ file: DB_FILE, databaseUrl: process.env.DATABASE_URL }).init();
store.ensureRules(DEFAULT_RULES);

const app = createApp({ store, ...config });
app.use(express.static(path.join(here, 'public')));

if (!config.metaAppSecret) console.error('تنبيه: META_APP_SECRET غير مضبوط، ستُرفض كل طلبات واتساب وميتا.');

app.listen(PORT, () => console.log(`منصة إدارة التواصل تعمل على http://localhost:${PORT}`));
