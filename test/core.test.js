import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { Store } from '../lib/store.js';
import { DEFAULT_RULES, findRule, normalize, processIncoming } from '../lib/bot.js';
import { metaParser, verifyMetaSignature, adapters } from '../lib/adapters.js';

async function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-'));
  const s = await new Store({ file: path.join(dir, 'db.json') }).init();
  s.ensureRules(DEFAULT_RULES);
  return s;
}

test('normalize يوحّد الهمزات والتشكيل والتاء المربوطة', () => {
  assert.equal(normalize('أَسعـار'), 'اسعار');
  assert.equal(normalize('مَشكِلة'), 'مشكله');
});

test('findRule يطابق الكلمة داخل الجملة', () => {
  assert.equal(findRule(DEFAULT_RULES, 'كم السعر من فضلك؟').id, 'default-price');
  assert.equal(findRule([{ keyword: 'سعر' }], 'مرحبا'), null);
});

test('processIncoming ينشئ مهمة ويرسل الرد', async () => {
  const s = await tmpStore();
  const msg = s.insert('messages', { channelId: 'c1', text: 'عندي مشكلة في الطلب', status: 'new' });
  const sent = [];
  const result = await processIncoming(s, msg, async (t) => { sent.push(t); });
  assert.equal(sent.length, 1);
  assert.equal(result.replied, true);
  assert.ok(result.taskId);
  assert.equal(s.get('tasks', result.taskId).status, 'new');
});

test('processIncoming يعلّم الرسالة إن تعذّر الرد', async () => {
  const s = await tmpStore();
  const msg = s.insert('messages', { channelId: 'c1', text: 'ما هو السعر؟', status: 'new' });
  const result = await processIncoming(s, msg, async () => { throw new Error('محظور'); });
  assert.equal(result.replied, false);
  assert.equal(result.error, 'محظور');
  assert.equal(s.get('messages', msg.id).status, 'needs-reply');
});

test('التوقيع يقبل الصحيح ويرفض الخاطئ', () => {
  const body = Buffer.from('{"object":"page"}');
  const secret = 'abc';
  const good = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
  assert.equal(verifyMetaSignature(body, good, secret), true);
  assert.equal(verifyMetaSignature(body, good, 'other'), false);
  assert.equal(verifyMetaSignature(body, undefined, secret), false);
  assert.equal(verifyMetaSignature(body, good, ''), false);
});

test('محلل ميتا يستخرج رسائل فيسبوك ويتجاهل الصدى', () => {
  const out = metaParser.parse({
    object: 'page',
    entry: [{ id: '111', messaging: [
      { sender: { id: 'u1' }, timestamp: 1700000000000, message: { mid: 'm1', text: 'سعر' } },
      { sender: { id: 'me' }, timestamp: 1700000000000, message: { mid: 'm2', text: 'رد', is_echo: true } },
    ] }],
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].platform, 'facebook');
  assert.equal(out[0].pageId, '111');
  assert.equal(out[0].message.chatId, 'u1');
});

test('محلل واتساب يستخرج الرسائل النصية', () => {
  const out = adapters.whatsapp.parse({
    entry: [{ changes: [{ value: {
      metadata: { phone_number_id: '999' },
      contacts: [{ wa_id: '2010', profile: { name: 'أحمد' } }],
      messages: [{ id: 'w1', from: '2010', type: 'text', timestamp: '1700000000', text: { body: 'موعد' } }],
    } }] }],
  });
  assert.equal(out[0].phoneNumberId, '999');
  assert.equal(out[0].message.sender, 'أحمد');
  assert.equal(out[0].message.text, 'موعد');
});

test('قاعدة التحويل تضع الرسالة في حالة handoff وتنشئ مهمة', async () => {
  const s = await tmpStore();
  const msg = s.insert('messages', { channelId: 'c1', text: 'عايز أكلم موظف', status: 'new' });
  const sent = [];
  const result = await processIncoming(s, msg, async (t) => { sent.push(t); });
  assert.equal(result.handoff, true);
  assert.equal(sent.length, 1);
  assert.equal(s.get('messages', msg.id).status, 'handoff');
  assert.ok(s.get('messages', msg.id).handoffAt);
  assert.ok(result.taskId);
});

test('قاعدة عادية لا تحوّل المحادثة', async () => {
  const s = await tmpStore();
  const msg = s.insert('messages', { channelId: 'c1', text: 'ما هو السعر', status: 'new' });
  const result = await processIncoming(s, msg, async () => {});
  assert.equal(result.handoff, undefined);
  assert.notEqual(s.get('messages', msg.id).status, 'handoff');
});

test('الردود الجاهزة تختار القاعدة المناسبة', () => {
  const cases = {
    'السلام عليكم بكام الطقم؟': 'default-price',
    'عايز اعرف سعرها': 'default-price',
    'عايز أحجز يوم الجمعة': 'default-booking',
    'انتو فين': 'default-info',
    'عايز أكلم موظف': 'default-human',
    'الموظفين عندكم فيهم مشكلة': 'default-human',
    'شكرًا': 'default-thanks',
    'السلام عليكم': 'default-hello',
    '/start': 'default-hello',
    'لونها أزرق': 'default-other',
    'مدفين': 'default-other',
  };
  for (const [text, id] of Object.entries(cases)) assert.equal(findRule(DEFAULT_RULES, text).id, id, text);
});

test('قاعدة المستخدم تسبق الردود الجاهزة', () => {
  assert.equal(findRule([...DEFAULT_RULES, { id: 'mine', keyword: 'بكام' }], 'بكام؟').id, 'mine');
});

test('الرد العام لا يتكرر في محادثة جارية', async () => {
  const s = await tmpStore();
  const base = { channelId: 'c1', externalChatId: 'x' };
  const msg = s.insert('messages', { ...base, direction: 'in', text: 'لونها أزرق', status: 'new' });
  const sent = [];
  const deliver = async (text) => {
    sent.push(text);
    s.insert('messages', { ...base, direction: 'out', text, ts: new Date().toISOString() });
  };
  await processIncoming(s, msg, deliver);
  assert.equal(await processIncoming(s, msg, deliver), null);
  assert.equal(sent.length, 1);
  await processIncoming(s, { ...msg, text: 'بكام' }, deliver);
  assert.equal(sent.length, 2);
});
