import crypto from 'node:crypto';

// مهايئات المنصات. كل مهايئ يعرف كيف يحلل تحديثات الويب هوك ويرسل الرسائل.
// تيك توك لا تتيح واجهة عامة للرسائل الخاصة، لذلك تُدار رسائلها يدويًا من النظام.

export const PLATFORMS = ['telegram', 'whatsapp', 'facebook', 'instagram', 'tiktok'];

const GRAPH = 'https://graph.facebook.com/v21.0';

async function postJSON(url, body, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error?.message || data.description || `HTTP ${res.status}`);
  }
  return data;
}

// التحقق من توقيع Meta (X-Hub-Signature-256) لحماية نقاط الويب هوك.
export function verifyMetaSignature(rawBody, header, appSecret) {
  if (!appSecret || !rawBody || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const a = Buffer.from(header.slice(7));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const adapters = {
  telegram: {
    async register(channel, publicUrl) {
      return postJSON(`https://api.telegram.org/bot${channel.token}/setWebhook`, {
        url: `${publicUrl}/webhooks/telegram/${channel.id}`,
        secret_token: channel.webhookSecret,
        allowed_updates: ['message'],
      });
    },
    async send(channel, chatId, text) {
      return postJSON(`https://api.telegram.org/bot${channel.token}/sendMessage`, {
        chat_id: chatId,
        text,
      });
    },
    // يعيد رسالة واحدة أو null
    parse(body) {
      const m = body?.message;
      if (!m?.text) return null;
      return {
        externalId: `${m.chat.id}:${m.message_id}`,
        chatId: String(m.chat.id),
        sender: m.from?.first_name || m.chat.title || 'مستخدم',
        text: m.text,
        ts: new Date(m.date * 1000).toISOString(),
      };
    },
  },

  whatsapp: {
    async send(channel, to, text) {
      return postJSON(
        `${GRAPH}/${channel.phoneNumberId}/messages`,
        { messaging_product: 'whatsapp', to, type: 'text', text: { body: text } },
        { authorization: `Bearer ${channel.token}` },
      );
    },
    // يعيد قائمة {phoneNumberId, message}
    parse(body) {
      const out = [];
      for (const entry of body?.entry ?? []) {
        for (const change of entry.changes ?? []) {
          const value = change.value ?? {};
          const phoneNumberId = String(value.metadata?.phone_number_id ?? '');
          const names = Object.fromEntries((value.contacts ?? []).map((c) => [c.wa_id, c.profile?.name]));
          for (const m of value.messages ?? []) {
            if (m.type !== 'text') continue;
            out.push({
              phoneNumberId,
              message: {
                externalId: m.id,
                chatId: m.from,
                sender: names[m.from] || m.from,
                text: m.text.body,
                ts: new Date(Number(m.timestamp) * 1000).toISOString(),
              },
            });
          }
        }
      }
      return out;
    },
  },

  // فيسبوك وإنستغرام عبر Messenger API وInstagram Messaging API (رسائل خاصة فقط)
  facebook: {
    async send(channel, recipientId, text) {
      return postJSON(
        `${GRAPH}/me/messages`,
        { recipient: { id: recipientId }, message: { text } },
        { authorization: `Bearer ${channel.token}` },
      );
    },
  },
  instagram: {
    async send(channel, recipientId, text) {
      return adapters.facebook.send(channel, recipientId, text);
    },
  },

  tiktok: {
    // لا يوجد إرسال عبر النظام؛ الرسائل تُدخل يدويًا ويُرد عليها من التطبيق.
  },
};

export const metaParser = {
  // يعيد قائمة {pageId, platform, message}
  parse(body) {
    const platform = body?.object === 'instagram' ? 'instagram' : body?.object === 'page' ? 'facebook' : null;
    if (!platform) return [];
    const out = [];
    for (const entry of body.entry ?? []) {
      for (const ev of entry.messaging ?? []) {
        if (!ev.message?.text || ev.message.is_echo) continue;
        out.push({
          pageId: String(entry.id),
          platform,
          message: {
            externalId: ev.message.mid,
            chatId: ev.sender?.id,
            sender: ev.sender?.id || 'مستخدم',
            text: ev.message.text,
            ts: new Date(ev.timestamp || Date.now()).toISOString(),
          },
        });
      }
    }
    return out;
  },
};
