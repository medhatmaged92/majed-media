// النشر عبر Buffer (GraphQL على https://api.buffer.com).
// المفتاح يبقى على الخادم فقط ولا يصل إلى المتصفح أبدًا.

export const PUBLISH_SERVICES = ['facebook', 'instagram', 'tiktok'];
const MODES = { queue: 'addToQueue', schedule: 'customScheduled', now: 'shareNow' };
const TYPES = ['post', 'reel', 'story'];
const NEEDS_MEDIA = ['instagram', 'tiktok'];
const CHANNELS_TTL = 5 * 60 * 1000;
const POSTS_TTL = 60 * 1000;

const ERRORS = '... on NotFoundError { message } ... on UnauthorizedError { message } ... on UnexpectedError { message } ... on RestProxyError { message } ... on LimitReachedError { message } ... on InvalidInputError { message }';
const Q = {
  orgs: 'query { account { organizations { id name } } }',
  channels: 'query($orgId: OrganizationId!) { channels(input: { organizationId: $orgId }) { id name service } }',
  posts: 'query($input: PostsInput!) { posts(input: $input, first: 50) { edges { node { id status text createdAt dueAt channel { name service } } } } }',
  create: `mutation($input: CreatePostInput!) { createPost(input: $input) { __typename ... on PostActionSuccess { post { id status dueAt } } ${ERRORS} } }`,
  remove: 'mutation($input: DeletePostInput!) { deletePost(input: $input) { __typename ... on DeletePostSuccess { id } ... on VoidMutationError { message } } }',
};

export class InputError extends Error {}

function mediaUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  let url;
  try { url = new URL(raw); } catch { throw new InputError('رابط الصورة أو الفيديو غير صحيح'); }
  if (url.protocol !== 'https:') throw new InputError('رابط الصورة أو الفيديو لازم يبدأ بـ https');
  return url.href;
}

// يتحقق من طلب النشر ويحوّله إلى صيغة CreatePostInput
export function buildPostInput(body, channel, now = Date.now()) {
  const text = String(body?.text || '').trim();
  const url = mediaUrl(body?.mediaUrl);
  const isVideo = body?.mediaKind === 'video';
  const service = channel.service;
  let type = body?.type || 'post';

  if (!PUBLISH_SERVICES.includes(service)) throw new InputError('النشر على هذه المنصة غير مدعوم');
  if (!Object.hasOwn(MODES, body?.mode)) throw new InputError('طريقة النشر غير صحيحة');
  if (!TYPES.includes(type)) throw new InputError('نوع المنشور غير صحيح');
  if (!text && !url) throw new InputError('اكتب نصًا أو أضف صورة أو فيديو');
  if (!url && NEEDS_MEDIA.includes(service)) throw new InputError('إنستغرام وتيك توك يحتاجان صورة أو فيديو');
  if (service !== 'tiktok') {
    if (type === 'reel' && !(url && isVideo)) throw new InputError('الريلز يحتاج فيديو');
    if (type === 'story' && !url) throw new InputError('الاستوري يحتاج صورة أو فيديو');
  }
  // إنستغرام ينشر الفيديو المفرد كريلز فقط
  if (service === 'instagram' && type === 'post' && isVideo) type = 'reel';

  const input = { channelId: channel.id, text, schedulingType: 'automatic', mode: MODES[body.mode] };
  if (body.mode === 'schedule') {
    const due = new Date(body.dueAt || NaN);
    if (Number.isNaN(due.getTime())) throw new InputError('حدد موعد النشر');
    if (due.getTime() <= now) throw new InputError('موعد النشر لازم يكون في المستقبل');
    input.dueAt = due.toISOString();
  }
  if (url) input.assets = [{ [isVideo ? 'video' : 'image']: { url } }];
  if (service === 'facebook') input.metadata = { facebook: { type } };
  if (service === 'instagram') input.metadata = { instagram: { type, shouldShareToFeed: type !== 'story' } };
  return input;
}

export function createBufferClient({ apiKey, apiUrl = 'https://api.buffer.com', fetchImpl = fetch }) {
  let orgId = null;
  let cached = null;
  let cachedPosts = null;

  async function gql(query, variables) {
    let res;
    try {
      res = await fetchImpl(apiUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new Error('تعذر الاتصال بـ Buffer. لو كنت بتنشر، راجع القائمة قبل إعادة المحاولة');
    }
    if (res.status === 401 || res.status === 403) throw new Error('مفتاح Buffer غير صحيح أو منتهي');
    if (res.status === 429) throw new Error('تجاوزت حد استخدام Buffer، حاول بعد قليل');
    const json = await res.json().catch(() => null);
    if (json?.errors?.length) throw new Error('Buffer: ' + json.errors[0].message);
    if (!res.ok || !json?.data) throw new Error(`رد غير متوقع من Buffer (${res.status})`);
    return json.data;
  }

  async function organization() {
    if (!orgId) {
      orgId = (await gql(Q.orgs)).account?.organizations?.[0]?.id;
      if (!orgId) throw new Error('لا توجد مؤسسة في حساب Buffer');
    }
    return orgId;
  }

  async function channels() {
    if (!cached || Date.now() - cached.at > CHANNELS_TTL) {
      const data = await gql(Q.channels, { orgId: await organization() });
      cached = { at: Date.now(), rows: data.channels.filter((c) => PUBLISH_SERVICES.includes(c.service)) };
    }
    return cached.rows;
  }

  return {
    channels,

    async posts() {
      // كاش قصير عشان فتح الصفحة كذا مرة ما يبعتش طلبات كتير لـ Buffer
      if (cachedPosts && Date.now() - cachedPosts.at < POSTS_TTL) return cachedPosts.rows;
      const input = { organizationId: await organization(), filter: { status: ['draft', 'scheduled', 'error'] } };
      const rows = (await gql(Q.posts, { input })).posts.edges.map((e) => e.node);
      const sorted = rows.sort((a, b) => (a.dueAt || a.createdAt).localeCompare(b.dueAt || b.createdAt));
      cachedPosts = { at: Date.now(), rows: sorted };
      return sorted;
    },

    async create(body) {
      const channel = (await channels()).find((c) => c.id === body?.channelId);
      if (!channel) throw new InputError('اختر قناة للنشر');
      const result = (await gql(Q.create, { input: buildPostInput(body, channel) })).createPost;
      if (result.__typename !== 'PostActionSuccess') throw new Error('Buffer رفض المنشور: ' + (result.message || result.__typename));
      return result.post;
    },

    async remove(id) {
      const result = (await gql(Q.remove, { input: { id } })).deletePost;
      if (result.__typename !== 'DeletePostSuccess') throw new Error('تعذر الحذف: ' + (result.message || result.__typename));
    },
  };
}
