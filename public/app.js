const $ = (sel) => document.querySelector(sel);
const PLATFORM = { telegram: 'تليجرام', whatsapp: 'واتساب', facebook: 'فيسبوك', instagram: 'إنستغرام', tiktok: 'تيك توك' };
const TASK_STATUS = { new: 'جديدة', doing: 'قيد التنفيذ', done: 'مكتملة' };
const CHANNEL_STATUS = {
  connected: ['متصل', 'ok'],
  configured: ['مُعدّ، يحتاج ضبط الويب هوك في Meta', 'warn'],
  manual: ['إدخال يدوي', ''],
  'needs-public-url': ['يحتاج PUBLIC_URL', 'warn'],
};

let token = localStorage.getItem('adminToken') || '';
let channels = [];
let selectedMessageId = null;
let activeTab = 'home';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString('ar', { dateStyle: 'short', timeStyle: 'short' }) : '');

function notify(text, isError = false) {
  const el = $('#notice');
  el.textContent = text;
  el.className = 'notice' + (isError ? ' error' : '');
  el.hidden = false;
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => { el.hidden = true; }, 5000);
}

const TOKEN_OK = /^[\x21-\x7e]+$/;

async function api(path, opts = {}) {
  // الرمز لازم يكون حروف إنجليزي وأرقام. الرمز القديم اللي فيه حروف عربي بيتمسح علشان ما يفضلش عالق.
  if (token && !TOKEN_OK.test(token)) {
    token = '';
    localStorage.removeItem('adminToken');
  }
  if (!token) {
    token = (prompt('أدخل رمز المشرف (ADMIN_TOKEN) بالكيبورد الإنجليزي:') || '').trim();
    if (token && !TOKEN_OK.test(token)) {
      token = '';
      throw new Error('الرمز فيه حروف عربي. غيّر الكيبورد للإنجليزي واكتبه تاني.');
    }
    if (token) localStorage.setItem('adminToken', token);
  }
  const res = await fetch((window.API_BASE || '') + '/api' + path, {
    method: opts.method || 'GET',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401) {
    token = '';
    localStorage.removeItem('adminToken');
    throw new Error('الرمز غير صحيح');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'حدث خطأ');
  return data;
}

async function run(fn) {
  try { await fn(); } catch (err) { notify(err.message, true); }
}

// ---------- التبويبات ----------
document.querySelectorAll('nav button').forEach((btn) => {
  btn.addEventListener('click', () => showTab(btn.dataset.tab));
});

function showTab(name) {
  activeTab = name;
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('active', s.id === 'tab-' + name));
  refresh();
}

async function refresh() {
  await run(async () => {
    channels = await api('/channels');
    if (activeTab === 'home') await loadHome();
    if (activeTab === 'inbox') await loadInbox();
    if (activeTab === 'publish') await loadPublish();
    if (activeTab === 'tasks') await loadTasks();
    if (activeTab === 'analytics') await loadAnalytics();
    if (activeTab === 'channels') { renderChannels(); await loadConnections(); }
    if (activeTab === 'rules') await loadRules();
  });
}

// ---------- الوارد ----------
async function loadInbox() {
  loadInstagramInbox();
  const msgs = (await api('/messages')).filter((m) => m.direction === 'in');
  const chName = Object.fromEntries(channels.map((c) => [c.id, c.name]));
  $('#msg-list').innerHTML = msgs.length ? msgs.map((m) => `
    <li class="${m.id === selectedMessageId ? 'selected' : ''}" data-id="${esc(m.id)}">
      <div class="item-main">
        <div class="item-title">${esc(m.sender)}</div>
        <div class="meta">${esc(PLATFORM[m.platform] || m.platform)} · ${esc(chName[m.channelId] || '')} · ${fmtTime(m.ts)}</div>
        <div>${esc(m.text.slice(0, 120))}</div>
      </div>
      ${statusBadge(m.status)}
    </li>`).join('') : '<li class="muted">لا توجد رسائل بعد.</li>';

  $('#msg-list').querySelectorAll('li[data-id]').forEach((li) => {
    li.addEventListener('click', () => { selectedMessageId = li.dataset.id; loadInbox(); renderDetail(msgs); });
  });
  renderDetail(msgs);
}

function statusBadge(status) {
  const map = {
    new: ['جديدة', 'warn'],
    'needs-reply': ['تحتاج ردًا يدويًا', 'bad'],
    handoff: ['محوّلة لفريقك', 'bad'],
    replied: ['تم الرد', 'ok'],
  };
  const [label, cls] = map[status] || [status, ''];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

function renderDetail(msgs) {
  const msg = msgs.find((m) => m.id === selectedMessageId);
  const box = $('#msg-detail');
  if (!msg) { box.innerHTML = '<p class="muted">اختر رسالة لعرضها والرد عليها.</p>'; return; }
  const ch = channels.find((c) => c.id === msg.channelId);
  const canSend = ch && ['telegram', 'whatsapp', 'facebook', 'instagram'].includes(ch.platform);
  box.innerHTML = `
    <div class="item-title">${esc(msg.sender)}</div>
    <div class="meta">${esc(PLATFORM[msg.platform] || msg.platform)} · ${fmtTime(msg.ts)}</div>
    <div class="text">${esc(msg.text)}</div>
    <form id="reply-form" class="form" style="margin:0;max-width:none">
      <textarea name="text" rows="3" maxlength="2000" placeholder="${canSend ? 'اكتب ردك' : 'هذه المنصة لا تدعم الرد من النظام، رُد من التطبيق'}" ${canSend ? '' : 'disabled'}></textarea>
      <div class="actions">
        <button ${canSend ? '' : 'disabled'}>إرسال الرد</button>
        <button type="button" class="ghost" id="make-task">حوّلها إلى مهمة</button>
      </div>
    </form>`;

  $('#reply-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = e.target.text.value.trim();
    if (!text) return;
    run(async () => {
      await api(`/messages/${msg.id}/reply`, { method: 'POST', body: { text } });
      notify('تم إرسال الرد');
      await loadInbox();
    });
  });

  $('#make-task').addEventListener('click', () => run(async () => {
    await api('/tasks', { method: 'POST', body: { title: `متابعة: ${msg.text.slice(0, 80)}` } });
    notify('أُضيفت المهمة');
  }));
}

// ---------- النشر ----------
const POST_STATUS = { scheduled: ['مجدول', 'ok'], draft: ['مسودة', ''], error: ['فشل النشر', 'bad'] };

async function loadPublish() {
  const { enabled, uploads } = await api('/publish/status');
  $('#publish-off').hidden = enabled;
  $('#publish-on').hidden = !enabled;
  if (!enabled) return;
  $('#file-field').hidden = !uploads;
  const select = $('#publish-form').channelId;
  const chosen = select.value;
  const list = await api('/publish/channels');
  select.innerHTML = list.map((c) => `<option value="${esc(c.id)}">${esc(PLATFORM[c.service])} · ${esc(c.name)}</option>`).join('');
  if (list.some((c) => c.id === chosen)) select.value = chosen;
  await loadPosts();
}

async function loadPosts() {
  const posts = await api('/publish/posts');
  $('#publish-list').innerHTML = posts.length ? posts.map((p) => {
    const [label, cls] = POST_STATUS[p.status] || [p.status, ''];
    return `
    <li data-id="${esc(p.id)}">
      <div class="item-main">
        <div>${esc((p.text || 'بدون نص').slice(0, 200))}</div>
        <div class="meta">${esc(PLATFORM[p.channel?.service] || p.channel?.service)} · <bdi>${esc(p.channel?.name)}</bdi> ${p.dueAt ? '· <bdi>' + fmtTime(p.dueAt) + '</bdi>' : ''}</div>
      </div>
      <span class="badge ${cls}">${esc(label)}</span>
      <button class="danger" data-del>حذف</button>
    </li>`;
  }).join('') : '<li class="muted">لا توجد منشورات مجدولة.</li>';

  $('#publish-list').querySelectorAll('button[data-del]').forEach((b) => b.addEventListener('click', () => run(async () => {
    if (!confirm('حذف هذا المنشور نهائيًا؟')) return;
    await api(`/publish/posts/${encodeURIComponent(b.closest('li').dataset.id)}`, { method: 'DELETE' });
    await loadPosts();
  })));
}

function syncPublishMode() {
  const f = $('#publish-form');
  const scheduled = f.mode.value === 'schedule';
  $('#due-field').hidden = !scheduled;
  f.dueAt.required = scheduled;
  f.querySelector('button').textContent = { schedule: 'جدولة المنشور', queue: 'إضافة إلى الطابور', now: 'نشر الآن' }[f.mode.value];
}
$('#publish-form').mode.addEventListener('change', syncPublishMode);

// اختيار ملف من الجهاز يغني عن الرابط ونوع الملف
function syncPublishFile() {
  const picked = $('#publish-form').file.files.length > 0;
  $('#url-field').hidden = picked;
  $('#kind-field').hidden = picked;
}
$('#publish-form').file.addEventListener('change', syncPublishFile);

const uploaded = new WeakMap(); // لو فشل النشر بعد الرفع، لا نرفع نفس الملف مرة ثانية
async function uploadFile(file) {
  if (uploaded.has(file)) return uploaded.get(file);
  const { uploadUrl, url } = await api('/publish/uploads', { method: 'POST', body: { type: file.type, size: file.size } });
  const bar = $('#upload-progress');
  bar.value = 0;
  bar.hidden = false;
  try {
    await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', uploadUrl);
      xhr.setRequestHeader('content-type', file.type);
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) bar.value = (e.loaded / e.total) * 100; };
      xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`تعذر رفع الملف (${xhr.status})`)));
      xhr.onerror = () => reject(new Error('انقطع الاتصال أثناء رفع الملف. حاول مرة أخرى'));
      xhr.send(file);
    });
  } finally {
    bar.hidden = true;
  }
  uploaded.set(file, url);
  return url;
}

$('#publish-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  const file = f.file.files[0];
  const body = Object.fromEntries(new FormData(f));
  delete body.file;
  // وقت المتصفح المحلي يتحول إلى UTC
  body.dueAt = body.mode === 'schedule' ? new Date(body.dueAt).toISOString() : undefined;
  if (body.mode === 'now' && !confirm('المنشور هينزل على الصفحة فورًا. متأكد؟')) return;
  const button = f.querySelector('button');
  button.disabled = true; // يمنع النشر مرتين بضغطة مزدوجة
  const label = button.textContent;
  run(async () => {
    if (file) {
      button.textContent = 'جاري رفع الملف...';
      body.mediaUrl = await uploadFile(file);
      body.mediaKind = file.type.startsWith('video/') ? 'video' : 'image';
      button.textContent = label;
    }
    await api('/publish/posts', { method: 'POST', body });
    f.text.value = '';
    f.mediaUrl.value = '';
    f.file.value = '';
    syncPublishFile();
    notify(body.mode === 'now' ? 'تم إرسال المنشور للنشر' : 'تمت جدولة المنشور');
    await loadPosts();
  }).finally(() => { button.disabled = false; button.textContent = label; });
});

// ---------- المهام ----------
async function loadTasks() {
  const tasks = await api('/tasks');
  $('#task-list').innerHTML = tasks.length ? tasks.map((t) => `
    <li data-id="${esc(t.id)}">
      <div class="item-main">
        <div class="item-title">${esc(t.title)}</div>
        <div class="meta">${fmtTime(t.createdAt)}</div>
      </div>
      <div class="actions">
        ${Object.entries(TASK_STATUS).map(([k, v]) => `<button class="${t.status === k ? '' : 'ghost'}" data-status="${k}">${v}</button>`).join('')}
        <button class="danger" data-del>حذف</button>
      </div>
    </li>`).join('') : '<li class="muted">لا توجد مهام.</li>';

  $('#task-list').querySelectorAll('li[data-id]').forEach((li) => {
    const id = li.dataset.id;
    li.querySelectorAll('button[data-status]').forEach((b) => b.addEventListener('click', () =>
      run(async () => { await api(`/tasks/${id}`, { method: 'PATCH', body: { status: b.dataset.status } }); await loadTasks(); })));
    li.querySelector('button[data-del]').addEventListener('click', () => run(async () => {
      await api(`/tasks/${id}`, { method: 'DELETE' }); await loadTasks();
    }));
  });
}

$('#task-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = e.target.title.value.trim();
  run(async () => {
    await api('/tasks', { method: 'POST', body: { title } });
    e.target.reset();
    await loadTasks();
  });
});

// ---------- القنوات ----------
function renderChannels() {
  $('#channel-list').innerHTML = channels.length ? channels.map((c) => {
    const [label, cls] = CHANNEL_STATUS[c.status] || [c.status, ''];
    return `
    <li data-id="${esc(c.id)}">
      <div class="item-main">
        <div class="item-title">${esc(c.name)}</div>
        <div class="meta">${esc(PLATFORM[c.platform])} ${c.token ? '· التوكن ' + esc(c.token) : ''} ${c.phoneNumberId ? '· رقم ' + esc(c.phoneNumberId) : ''} ${c.pageId ? '· معرّف ' + esc(c.pageId) : ''}</div>
      </div>
      <span class="badge ${cls}">${esc(label)}</span>
      <button class="danger" data-del>حذف</button>
    </li>`;
  }).join('') : '<li class="muted">لم تُربط أي قناة بعد.</li>';

  $('#channel-list').querySelectorAll('li[data-id]').forEach((li) => {
    li.querySelector('button[data-del]').addEventListener('click', () => run(async () => {
      if (!confirm('حذف هذه القناة؟')) return;
      await api(`/channels/${li.dataset.id}`, { method: 'DELETE' });
      await refresh();
    }));
  });
}

$('#channel-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  run(async () => {
    await api('/channels', { method: 'POST', body: f });
    e.target.reset();
    notify('تم ربط القناة');
    await refresh();
  });
});

// ---------- قواعد البوت ----------
async function loadRules() {
  const rules = (await api('/rules')).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  $('#rule-list').innerHTML = rules.length ? rules.map((r) => `
    <li data-id="${esc(r.id)}">
      <div class="item-main">
        <div class="item-title">${r.keyword === '*' ? 'أي رسالة أخرى' : `إذا وردت: ${esc(r.keyword)}`}</div>
        <div class="meta">${r.reply ? 'الرد: ' + esc(r.reply) : 'بدون رد تلقائي'} ${r.createTask ? '· تُنشأ مهمة' : ''} ${r.handoff ? '· تحويل للفريق' : ''}</div>
      </div>
      <button class="danger" data-del>حذف</button>
    </li>`).join('') : '<li class="muted">لا توجد قواعد.</li>';

  $('#rule-list').querySelectorAll('li[data-id]').forEach((li) => {
    li.querySelector('button[data-del]').addEventListener('click', () => run(async () => {
      await api(`/rules/${li.dataset.id}`, { method: 'DELETE' }); await loadRules();
    }));
  });
}

$('#rule-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  const body = {
    keyword: f.keyword.value,
    reply: f.reply.value,
    createTask: f.createTask.checked,
    taskTitle: f.taskTitle.value,
    handoff: f.handoff.checked,
  };
  run(async () => {
    await api('/rules', { method: 'POST', body });
    f.reset();
    f.createTask.checked = true;
    f.handoff.checked = false;
    await loadRules();
  });
});

// تحديث دوري للوارد والمهام
// لا نحدّث الوارد أثناء كتابة الرد حتى لا يضيع النص
setInterval(() => {
  if (document.hidden) return; // لا نشغّل قاعدة البيانات والصفحة في الخلفية
  const typing = document.activeElement?.tagName === 'TEXTAREA' && document.activeElement.value.trim();
  if (typing) return;
  if (activeTab === 'home' || activeTab === 'inbox' || activeTab === 'tasks') refresh();
}, 5000);
refresh();

// ---------- التحليل ----------
const LABELS = { reach: 'الوصول', views: 'المشاهدات', likes: 'الإعجابات', comments: 'التعليقات', saves: 'الحفظ', shares: 'المشاركات', newFollowers: 'متابعين جدد', profile_views: 'زيارات البروفايل', engagements: 'التفاعلات', spend: 'الإنفاق', clicks: 'النقرات' };

function statCard(label, value) {
  const div = document.createElement('div');
  div.className = 'card stat';
  const strong = document.createElement('strong');
  strong.textContent = Number(value).toLocaleString('ar-EG');
  const span = document.createElement('span');
  span.textContent = label;
  div.append(strong, span);
  return div;
}

async function loadAnalytics() {
  const days = document.getElementById('analytics-days').value;
  const data = await api('/analytics?days=' + encodeURIComponent(days));
  const note = document.getElementById('analytics-note');
  const totals = document.getElementById('analytics-totals');
  const platforms = document.getElementById('analytics-platforms');
  totals.replaceChildren();
  platforms.replaceChildren();
  if (!data.enabled) {
    note.hidden = false;
    note.textContent = 'التحليلات مش مفعّلة. لازم يتضاف مفتاح Windsor على السيرفر.';
    return;
  }
  note.hidden = true;
  note.textContent = '';
  const period = document.createElement('p');
  period.className = 'muted';
  period.textContent = `من ${data.from} إلى ${data.to}`;
  platforms.append(period);
  for (const key of ['reach', 'likes', 'comments', 'newFollowers']) {
    totals.append(statCard(LABELS[key], data.totals[key]));
  }
  for (const p of Object.values(data.platforms)) {
    const card = document.createElement('section');
    card.className = 'card';
    const h = document.createElement('h3');
    h.textContent = p.label;
    card.append(h);
    if (p.error) {
      const e = document.createElement('p');
      e.className = 'muted';
      e.textContent = 'مش متوصلة أو فيها مشكلة: تأكد من ربطها في Windsor.' + (p.error ? ' السبب: ' + p.error : '');
      card.append(e);
      platforms.append(card);
      continue;
    }
    const ul = document.createElement('ul');
    ul.className = 'stats';
    for (const [key, label] of Object.entries(LABELS)) {
      if (p.totals[key] !== undefined && (p.totals[key] || key === 'reach')) {
        const card = statCard(label, p.totals[key]);
        if (key === 'views' || key === 'likes') {
          card.classList.add('clickable');
          card.title = 'اضغط لعرض المحتوى اللي جاب الرقم ده';
          card.addEventListener('click', () => showDrill(key, label));
        }
        ul.append(card);
      }
    }
    card.append(ul);
    if (!p.daily.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'مفيش بيانات في الفترة دي. جرّب 90 يوم، ولو لسه فاضي اتأكد إن الحساب متوصل في Windsor وفيه إعلانات شغالة.';
      card.append(empty);
      platforms.append(card);
      continue;
    }
    const table = document.createElement('table');
    table.className = 'daily';
    const head = table.insertRow();
    ['اليوم', 'الوصول / المشاهدات', 'الإعجابات / التفاعل', 'التعليقات'].forEach((t) => { const th = document.createElement('th'); th.textContent = t; head.append(th); });
    for (const row of [...p.daily].reverse()) {
      const tr = table.insertRow();
      [row.date, row.reach ?? row.views ?? 0, row.likes ?? row.engagements ?? 0, row.comments ?? 0].forEach((v) => { tr.insertCell().textContent = String(v); });
    }
    card.append(table);
    platforms.append(card);
  }
}
document.getElementById('analytics-days').addEventListener('change', () => refresh());

// ---------- الرئيسية ----------
function homeStat(label, value, hint) {
  const div = document.createElement('div');
  div.className = 'card stat';
  const strong = document.createElement('strong');
  strong.textContent = Number(value).toLocaleString('ar-EG');
  const span = document.createElement('span');
  span.textContent = label + (hint ? ' · ' + hint : '');
  div.append(strong, span);
  return div;
}

function homeItem(title, meta) {
  const li = document.createElement('li');
  const main = document.createElement('div');
  main.className = 'item-main';
  const t = document.createElement('div');
  t.className = 'item-title';
  t.textContent = title;
  const m = document.createElement('div');
  m.className = 'meta';
  m.textContent = meta;
  main.append(t, m);
  li.append(main);
  return li;
}

async function loadHome() {
  const [messages, tasks, posts, analytics] = await Promise.all([
    api('/messages'),
    api('/tasks'),
    api('/publish/posts').catch(() => []),
    api('/analytics?days=7').catch(() => ({ enabled: false })),
  ]);

  // رسالة "محتاجة ردك" = آخر رسالة في المحادثة وارد، ومفيش رد بعدها
  const lastByChat = new Map();
  for (const m of [...messages].sort((a, b) => (a.ts < b.ts ? -1 : 1))) {
    lastByChat.set(m.channelId + '|' + (m.externalChatId || m.sender), m);
  }
  const needs = [...lastByChat.values()].filter((m) => m.direction === 'in').reverse();
  const openTasks = tasks.filter((t) => t.status !== 'done');
  const scheduled = (Array.isArray(posts) ? posts : []).filter((p) => p.status === 'scheduled');
  const chName = Object.fromEntries(channels.map((c) => [c.id, c.name]));

  const stats = $('#home-stats');
  stats.replaceChildren(
    homeStat('رسالة محتاجة رد', needs.length),
    homeStat('مهمة مفتوحة', openTasks.length),
    homeStat('بوست مجدول', scheduled.length),
    homeStat('وصول آخر 7 أيام', analytics.enabled ? analytics.totals.reach : 0, analytics.enabled ? '' : 'التحليل مش مفعّل'),
  );

  $('#home-needs').replaceChildren(...(needs.length
    ? needs.slice(0, 5).map((m) => homeItem(m.sender || 'عميل', `${PLATFORM[m.platform] || m.platform} · ${chName[m.channelId] || ''} · ${fmtTime(m.ts)}`))
    : [homeItem('مفيش رسايل مستنية ردك', '')]));

  $('#home-tasks').replaceChildren(...(openTasks.length
    ? openTasks.slice(0, 5).map((t) => homeItem(t.title, TASK_STATUS[t.status] || ''))
    : [homeItem('مفيش مهام مفتوحة', '')]));

  $('#home-posts').replaceChildren(...(scheduled.length
    ? scheduled.slice(0, 5).map((p) => homeItem(p.text ? p.text.slice(0, 60) : '(بدون نص)', fmtTime(p.dueAt || p.createdAt)))
    : [homeItem('مفيش بوستات مجدولة', '')]));
}

document.querySelectorAll('[data-go]').forEach((btn) => btn.addEventListener('click', () => showTab(btn.dataset.go)));

// ---------- حالة المنصات (صفحة الربط) ----------
const WINDSOR_SOURCE = { facebook_organic: 'facebook_organic', instagram: 'instagram', tiktok: 'tiktok_organic' };

function connBadge(label, state) {
  const span = document.createElement('span');
  const map = { ok: ['متصل', 'ok'], error: ['مفصول', 'bad'], empty: ['متصل، بدون بيانات', ''], off: ['مش متاح', ''], none: ['مش مربوط', ''] };
  const [text, cls] = map[state] || [state, ''];
  span.className = 'badge ' + cls;
  span.textContent = label + ': ' + text;
  return span;
}

async function loadConnections() {
  const data = await api('/connections');
  const list = $('#conn-list');
  list.replaceChildren();
  const rows = [
    { key: 'telegram', name: 'تليجرام', msg: data.messaging.some((c) => c.platform === 'telegram' && c.status === 'connected') ? 'ok' : 'none', pub: 'none', an: 'none', fix: null },
    { key: 'facebook', name: 'فيسبوك (For Parties)', msg: 'none', pub: data.publishing.some((c) => c.platform === 'facebook') ? 'ok' : (data.publishingError ? 'off' : 'none'), an: data.analytics.facebook_organic || (data.analyticsEnabled ? 'none' : 'off'), fix: 'facebook_organic' },
    { key: 'instagram', name: 'إنستجرام', msg: 'none', pub: data.publishing.some((c) => c.platform === 'instagram') ? 'ok' : (data.publishingError ? 'off' : 'none'), an: data.analytics.instagram || (data.analyticsEnabled ? 'none' : 'off'), fix: 'instagram' },
    { key: 'tiktok', name: 'تيك توك', msg: 'none', pub: data.publishing.some((c) => c.platform === 'tiktok') ? 'ok' : (data.publishingError ? 'off' : 'none'), an: data.analytics.tiktok_organic || (data.analyticsEnabled ? 'none' : 'off'), fix: 'tiktok_organic' },
    { key: 'whatsapp', name: 'واتساب', msg: data.messaging.some((c) => c.platform === 'whatsapp') ? 'ok' : 'none', pub: 'none', an: 'none', fix: null },
  ];
  for (const r of rows) {
    const li = document.createElement('li');
    const main = document.createElement('div');
    main.className = 'item-main';
    const t = document.createElement('div');
    t.className = 'item-title';
    t.textContent = r.name;
    const badges = document.createElement('div');
    badges.className = 'meta';
    badges.append(connBadge('الرسايل', r.msg), document.createTextNode(' '), connBadge('النشر', r.pub), document.createTextNode(' '), connBadge('التحليل', r.an));
    main.append(t, badges);
    li.append(main);
    if (r.fix && (r.an === 'error' || r.an === 'off')) {
      const a = document.createElement('a');
      a.className = 'btn-link';
      a.href = `https://onboard.windsor.ai?datasource=${encodeURIComponent(WINDSOR_SOURCE[r.fix] || r.fix)}`;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = 'أعيد الربط';
      li.append(a);
    }
    list.append(li);
  }
}

// ---------- قايمة المحتوى اللي جاب الرقم ----------
async function showDrill(metric, label) {
  const days = document.getElementById('analytics-days').value;
  const box = document.getElementById('analytics-drill');
  box.hidden = false;
  box.replaceChildren();
  const h = document.createElement('h3');
  h.textContent = `${label} (آخر ${days} يوم)`;
  box.append(h);
  const data = await api(`/analytics/posts?metric=${encodeURIComponent(metric)}&days=${encodeURIComponent(days)}`);
  if (!data.enabled) { box.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'التحليل مش مفعّل.' })); return; }
  if (!data.items.length) {
    box.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'مفيش محتوى في الفترة دي. جرّب 30 يوم، أو اتأكد إن المنصة متوصلة.' }));
    return;
  }
  const ul = document.createElement('ul');
  ul.className = 'list drill';
  for (const it of data.items) {
    const li = document.createElement('li');
    const main = document.createElement('div');
    main.className = 'item-main';
    const kind = document.createElement('div');
    kind.className = 'kind';
    kind.textContent = `${it.label} · ${(it.type || '').toString()} · ${it.date || ''}`;
    const title = document.createElement('div');
    title.className = 'item-title';
    title.textContent = it.caption ? it.caption.slice(0, 80) : '(بدون كابشن)';
    main.append(kind, title);
    if (it.url) {
      const a = document.createElement('a');
      a.href = it.url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.className = 'btn-link';
      a.textContent = 'افتح المنشور';
      main.append(a);
    }
    const num = document.createElement('strong');
    num.className = 'drill-num';
    num.textContent = Number(it.value).toLocaleString('ar-EG');
    li.append(main, num);
    ul.append(li);
  }
  box.append(ul);
  if (Object.keys(data.errors || {}).length) {
    box.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'بعض المنصات مش متوصلة وما ظهرتش.' }));
  }
}

// ---------- رسايل إنستجرام من Windsor ----------
async function loadInstagramInbox() {
  const list = document.getElementById('ig-list');
  const note = document.getElementById('ig-note');
  list.replaceChildren();
  let data;
  try {
    data = await api('/instagram/inbox?days=7');
  } catch (err) {
    note.textContent = 'تعذر جلب رسايل إنستجرام. تأكد من الربط في Windsor.';
    return;
  }
  if (!data.enabled) { note.textContent = 'ربط Windsor مش مفعّل، فمش هنقدر نعرض رسايل إنستجرام.'; return; }
  const waiting = data.conversations.filter((c) => c.needsReply).length;
  note.textContent = `آخر 7 أيام: ${data.conversations.length} محادثة${waiting ? '، ' + waiting + ' محتاجة ردك' : ''}. الرد لسه من إنستجرام مباشرة.`;
  if (!data.conversations.length) {
    list.append(Object.assign(document.createElement('li'), { className: 'muted', textContent: 'مفيش رسايل في الفترة دي.' }));
    return;
  }
  for (const c of data.conversations) {
    const li = document.createElement('li');
    const main = document.createElement('div');
    main.className = 'item-main';
    const title = document.createElement('div');
    title.className = 'item-title';
    title.textContent = '@' + (c.name || 'مستخدم');
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = (c.lastFromUs ? 'آخر رد: أنت' : 'آخر رسالة منه') + ' · ' + fmtTime(c.lastTs);
    const text = document.createElement('div');
    text.textContent = (c.lastText || '(بدون نص)').slice(0, 120);
    main.append(title, meta, text);
    if (c.messages.length) {
      const details = document.createElement('details');
      const sum = document.createElement('summary');
      sum.textContent = 'عرض المحادثة';
      details.append(sum);
      for (const m of c.messages) {
        const row = document.createElement('div');
        row.className = 'meta';
        row.textContent = (m.fromUs ? 'أنت: ' : '@' + m.sender + ': ') + (m.text || '(بدون نص)');
        details.append(row);
      }
      main.append(details);
    }
    li.append(main);
    if (c.needsReply) {
      const badge = document.createElement('span');
      badge.className = 'badge bad';
      badge.textContent = 'تحتاج ردك';
      li.append(badge);
    }
    list.append(li);
  }
}
