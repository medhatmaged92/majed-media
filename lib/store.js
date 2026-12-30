import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';

// تخزين بسيط. نفس الواجهة في الحالتين:
// - مع DATABASE_URL: PostgreSQL (مناسب للنشر على خطة مجانية بلا disk دائم).
// - بدونه: ملف JSON محلي.
// القراءة من الذاكرة دائمًا، والكتابة تُحفظ في الخلفية بالترتيب.

const COLLECTIONS = ['channels', 'messages', 'tasks', 'rules'];
const EMPTY = () => ({ channels: [], messages: [], tasks: [], rules: [] });

// أقصى عدد رسائل يُحمّل من قاعدة البيانات (الأقدم يبقى محفوظًا فيها)
const MAX_MESSAGES = 1000;

export async function createPool(databaseUrl, max = 5) {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max,
    ssl: /localhost|127\.0\.0\.1/.test(databaseUrl) ? false : { rejectUnauthorized: false },
  });
  pool.on('error', (err) => console.error('db connection:', err.message));
  // القفل يمنع خطأ التكرار لو بدأت نسختان من الخادم معًا أول مرة
  await pool.query(`
    SELECT pg_advisory_xact_lock(481516);
    CREATE TABLE IF NOT EXISTS hub_rows (
      collection text NOT NULL,
      id text NOT NULL,
      data jsonb NOT NULL,
      PRIMARY KEY (collection, id)
    )`);
  return pool;
}

export class Store {
  constructor({ file, databaseUrl, pool } = {}) {
    this.file = file;
    this.databaseUrl = databaseUrl || '';
    this.pool = pool || null;
    this.queue = Promise.resolve();
    this.writeError = null;
    this.data = EMPTY();
  }

  async init() {
    if (this.databaseUrl && !this.pool) this.pool = await createPool(this.databaseUrl);
    if (this.pool) {
      const { rows } = await this.pool.query(`
        SELECT collection, data FROM (
          SELECT collection, data, row_number() OVER (PARTITION BY collection ORDER BY data->>'createdAt' DESC) AS n
          FROM hub_rows
        ) t WHERE collection <> 'messages' OR n <= $1
        ORDER BY data->>'createdAt'`, [MAX_MESSAGES]);
      for (const row of rows) {
        if (COLLECTIONS.includes(row.collection)) this.data[row.collection].push(row.data);
      }
      return this;
    }

    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    if (fs.existsSync(this.file)) {
      this.data = { ...EMPTY(), ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    }
    return this;
  }

  // ينتظر حتى تُحفظ كل الكتابات المعلّقة (مفيد للاختبارات وعند الإيقاف)
  async flush() {
    await this.queue;
    if (this.writeError) throw this.writeError;
  }

  #persist(collection, row) {
    if (this.pool) {
      this.queue = this.queue.then(() => this.pool.query(
        `INSERT INTO hub_rows (collection, id, data) VALUES ($1, $2, $3)
         ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data`,
        [collection, row.id, JSON.stringify(row)],
      )).catch((err) => { this.writeError = err; console.error('db write failed:', err.message); });
      return;
    }
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  #delete(collection, id) {
    if (this.pool) {
      this.queue = this.queue.then(() => this.pool.query(
        'DELETE FROM hub_rows WHERE collection = $1 AND id = $2', [collection, id],
      )).catch((err) => { this.writeError = err; console.error('db delete failed:', err.message); });
      return;
    }
    this.#persist(collection, { id });
  }

  list(collection, filter = () => true) {
    return this.data[collection].filter(filter);
  }

  get(collection, id) {
    return this.data[collection].find((row) => row.id === id) ?? null;
  }

  insert(collection, fields) {
    const row = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...fields };
    this.data[collection].push(row);
    this.#persist(collection, row);
    return row;
  }

  update(collection, id, patch) {
    const row = this.get(collection, id);
    if (!row) return null;
    Object.assign(row, patch);
    this.#persist(collection, row);
    return row;
  }

  remove(collection, id) {
    const index = this.data[collection].findIndex((row) => row.id === id);
    if (index < 0) return false;
    this.data[collection].splice(index, 1);
    this.#delete(collection, id);
    return true;
  }

  ensureRules(defaults) {
    if (this.data.rules.length === 0) {
      // معرّف ثابت حتى لا تتكرر القواعد لو بدأت نسختان معًا
      for (const rule of defaults) this.insert('rules', { id: `default-${rule.keyword}`, ...rule });
    }
  }
}
