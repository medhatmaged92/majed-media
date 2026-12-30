import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPostInput, createBufferClient, InputError } from '../lib/buffer.js';

const fb = { id: 'f1', service: 'facebook', name: 'صفحة' };
const ig = { id: 'i1', service: 'instagram', name: 'حساب' };
const now = Date.parse('2026-12-30T10:00:00Z');

test('منشور فيسبوك مجدول', () => {
  assert.deepEqual(buildPostInput({ text: ' أهلًا ', mode: 'schedule', dueAt: '2026-12-31T20:00:00+02:00' }, fb, now), {
    channelId: 'f1', text: 'أهلًا', schedulingType: 'automatic', mode: 'customScheduled',
    dueAt: '2026-12-31T18:00:00.000Z', metadata: { facebook: { type: 'post' } },
  });
});

test('فيديو إنستغرام يتحول إلى ريلز', () => {
  const input = buildPostInput({ mode: 'queue', mediaUrl: 'https://x.test/a.mp4', mediaKind: 'video' }, ig, now);
  assert.deepEqual(input.assets, [{ video: { url: 'https://x.test/a.mp4' } }]);
  assert.deepEqual(input.metadata, { instagram: { type: 'reel', shouldShareToFeed: true } });
});

test('المدخلات غير الصحيحة مرفوضة', () => {
  const bad = [
    [{ mode: 'queue' }, fb],
    [{ mode: 'queue', text: 'أ' }, ig],
    [{ mode: 'queue', text: 'أ', type: 'reel' }, fb],
    [{ mode: 'queue', text: 'أ', mediaUrl: 'http://x.test/a.png' }, fb],
    [{ mode: 'schedule', text: 'أ' }, fb],
    [{ mode: 'schedule', text: 'أ', dueAt: '2026-12-29T10:00:00Z' }, fb],
    [{ mode: 'toString', text: 'أ' }, fb],
  ];
  for (const [body, ch] of bad) assert.throws(() => buildPostInput(body, ch, now), InputError);
});

function fake(createPost) {
  const calls = [];
  const fetchImpl = async (_url, opts) => {
    const { query, variables } = JSON.parse(opts.body);
    calls.push({ query, variables, auth: opts.headers.authorization });
    const data = query.includes('organizations') ? { account: { organizations: [{ id: 'o1' }] } }
      : query.includes('channels(') ? { channels: [fb, { id: 'x', service: 'linkedin' }] }
      : { createPost };
    return new Response(JSON.stringify({ data }), { status: 200 });
  };
  return { calls, client: createBufferClient({ apiKey: 'k', fetchImpl }) };
}

test('العميل ينشئ المنشور ويخزّن القنوات مؤقتًا', async () => {
  const { calls, client } = fake({ __typename: 'PostActionSuccess', post: { id: 'p1' } });
  assert.equal((await client.channels()).length, 1);
  assert.equal((await client.create({ channelId: 'f1', text: 'أ', mode: 'queue' })).id, 'p1');
  assert.equal(calls.length, 3);
  assert.equal(calls[0].auth, 'Bearer k');
  await assert.rejects(client.create({ channelId: 'x', text: 'أ', mode: 'queue' }), InputError);
});

test('رفض Buffer يظهر كخطأ وليس نجاحًا', async () => {
  const { client } = fake({ __typename: 'LimitReachedError', message: 'limit' });
  await assert.rejects(client.create({ channelId: 'f1', text: 'أ', mode: 'queue' }), /limit/);
});
