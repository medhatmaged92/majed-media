import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInstagramInbox } from '../lib/instagram-inbox.js';

const NOW = new Date('2026-12-30T12:00:00Z');
const rows = [
  { conversation_id: 'c1', message_id: 'm1', message_from_id: 'ACC', message_from_username: 'me', message_text: 'أهلا', message_timestamp: '2026-12-29T10:00:00+0000' },
  { conversation_id: 'c1', message_id: 'm2', message_from_id: 'U1', message_from_username: 'ahmed', message_text: 'بكام؟', message_timestamp: '2026-12-30T09:00:00+0000' },
  { conversation_id: 'c2', message_id: 'm3', message_from_id: 'U2', message_from_username: 'sara', message_text: 'قديمة', message_timestamp: '2026-12-20T09:00:00+0000' },
];

function fakeFetch(data, seen = []) {
  return async (url) => {
    seen.push(String(url));
    return { ok: true, json: async () => ({ data }) };
  };
}

test('بدون مفتاح Windsor لا يتفعّل صندوق إنستجرام', () => {
  assert.equal(createInstagramInbox({}), null);
});

test('يجمع الرسايل في محادثات ويحدد اللي محتاج ردك', async () => {
  const seen = [];
  const inbox = createInstagramInbox({ WINDSOR_API_KEY: 'k', INSTAGRAM_ACCOUNT_ID: 'ACC' }, fakeFetch(rows, seen), () => NOW);
  const r = await inbox.conversations(7);
  assert.equal(r.conversations.length, 2);
  const [first, second] = r.conversations;
  assert.equal(first.id, 'c1');
  assert.equal(first.name, 'ahmed');
  assert.equal(first.lastText, 'بكام؟');
  assert.equal(first.needsReply, true);
  assert.equal(first.messages[0].fromUs, true);
  assert.equal(second.needsReply, false, 'أكتر من 24 ساعة ما ينفعش الرد');
  assert.match(seen[0], /date_from=2026-12-24/);
  assert.match(seen[0], /date_to=2026-12-30/);
});

test('لو مفيش ID للحساب نعرف رسايلنا بالـ username', async () => {
  const inbox = createInstagramInbox({ WINDSOR_API_KEY: 'k', INSTAGRAM_USERNAME: 'ME' }, fakeFetch(rows), () => NOW);
  const r = await inbox.conversations(7);
  assert.equal(r.conversations[0].messages[0].fromUs, true);
  assert.equal(r.conversations[0].needsReply, true);
});
