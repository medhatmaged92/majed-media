import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// تخزين بسيط في ملف JSON. مناسب لحجم صغير إلى متوسط؛ للإنتاج الكبير استبدله بقاعدة بيانات.
const EMPTY = { channels: [], messages: [], tasks: [], rules: [] };

export class Store {
  constructor(file) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.data = fs.existsSync(file)
      ? { ...structuredClone(EMPTY), ...JSON.parse(fs.readFileSync(file, 'utf8')) }
      : structuredClone(EMPTY);
  }

  save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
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
    this.save();
    return row;
  }

  update(collection, id, patch) {
    const row = this.get(collection, id);
    if (!row) return null;
    Object.assign(row, patch);
    this.save();
    return row;
  }

  remove(collection, id) {
    const index = this.data[collection].findIndex((row) => row.id === id);
    if (index < 0) return false;
    this.data[collection].splice(index, 1);
    this.save();
    return true;
  }

  ensureRules(defaults) {
    if (this.data.rules.length === 0) {
      for (const rule of defaults) this.insert('rules', rule);
    }
  }
}
