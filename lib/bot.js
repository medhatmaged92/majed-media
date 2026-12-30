// بوت القواعد: يبحث عن كلمات مفتاحية في الرسالة الواردة، ثم يرد تلقائيًا و/أو يُنشئ مهمة.
// keyword: كلمة أو أكثر تفصل بينها فاصلة. و"*" تعني أي رسالة لم تطابق قاعدة أخرى.
// order: الأصغر يُفحص أولًا. القواعد التي يضيفها المستخدم بلا order فتسبق الجاهزة.

export const DEFAULT_RULES = [
  {
    id: 'default-human',
    order: 1,
    keyword: 'موظف، خدمة العملاء، اكلم حد، حد يرد، اكلم شخص',
    reply: 'حاضر، حوّلت محادثتك لحد من فريقنا، وهيرد عليك هنا في أقرب وقت.',
    createTask: true,
    taskTitle: 'رد بشري: العميل طلب يكلم موظف',
    handoff: true,
  },
  {
    id: 'default-problem',
    order: 2,
    keyword: 'مشكلة، شكوى، مش شغال، استرجاع، استبدال، الغاء',
    reply: 'نأسف جدًا للي حصل. ابعتلنا التفاصيل ورقم الطلب لو موجود، وحد من فريقنا هيتابع معاك هنا.',
    createTask: true,
    taskTitle: 'متابعة مشكلة أو شكوى',
    handoff: true,
  },
  {
    id: 'default-price',
    order: 3,
    keyword: 'سعر، اسعار، بكام، بكم، تكلفة، التمن، price',
    reply: 'أهلًا بيك! ابعتلنا اسم المنتج أو الخدمة والكمية اللي محتاجها، وهنرد عليك بالسعر في أقرب وقت.',
    createTask: true,
    taskTitle: 'الرد على استفسار عن السعر',
  },
  {
    id: 'default-booking',
    order: 4,
    keyword: 'حجز، احجز، موعد، ميعاد، اطلب، اوردر',
    reply: 'تمام! ابعتلنا الاسم والمطلوب واليوم المناسب ليك، وهنأكد معاك هنا.',
    createTask: true,
    taskTitle: 'تأكيد حجز أو طلب',
  },
  {
    id: 'default-info',
    order: 5,
    keyword: 'عنوان، فين، مكانكم، مواعيد، توصيل، شحن، الدفع',
    reply: 'وصلنا سؤالك، وحد من فريقنا هيبعتلك التفاصيل هنا في أقرب وقت.',
    createTask: true,
    taskTitle: 'الرد على سؤال عن المكان أو المواعيد أو التوصيل',
  },
  {
    id: 'default-thanks',
    order: 6,
    keyword: 'شكرا، متشكر، تسلم',
    reply: 'العفو! لو احتجت أي حاجة تانية ابعتلنا.',
  },
  {
    id: 'default-hello',
    order: 7,
    keyword: '/start، السلام عليكم، سلام عليكم، اهلا، مرحبا، صباح الخير، مساء الخير، hello',
    reply: 'أهلًا بيك! نقدر نساعدك في إيه؟\nاكتب: سعر، أو حجز، أو مشكلة، أو موظف لو عايز تكلم حد من فريقنا.',
  },
  {
    id: 'default-other',
    order: 8,
    keyword: '*',
    reply: 'وصلتنا رسالتك، وحد من فريقنا هيرد عليك هنا في أقرب وقت.',
    createTask: true,
    taskTitle: 'رسالة محتاجة رد',
  },
];

// الرد العام على الرسائل غير المفهومة لا يُرسل لو رددنا على نفس المحادثة خلال هذه المدة،
// حتى لا يقاطع البوت محادثة جارية مع الفريق.
const FALLBACK_QUIET_MS = 60 * 60 * 1000;

// تطبيع النص العربي للمقارنة: إزالة التشكيل والتطويل وتوحيد الألف والياء والتاء المربوطة.
export function normalize(text = '') {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim();
}

const keywordsOf = (rule) => String(rule.keyword || '').split(/[،,]/).map((k) => normalize(k)).filter(Boolean);
const escapeRegExp = (k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// الكلمات القصيرة تُطابق ككلمة مستقلة (مع "ال" أو "بال" أو ضمير في آخرها) حتى لا تظهر داخل كلمة أخرى.
function matches(haystack, keyword) {
  if (keyword.length > 3) return haystack.includes(keyword);
  const word = new RegExp(`^[وف]?[بلك]?(ال|ل)?${escapeRegExp(keyword)}(ه|ها|هم|كم|ك|ي|نا)?$`);
  return haystack.split(/[^\p{L}\p{N}]+/u).some((token) => word.test(token));
}

// أول قاعدة تطابق تُطبَّق فقط، حتى لا يتلقى العميل ردودًا متعددة.
export function findRule(rules, text) {
  const haystack = normalize(text);
  const sorted = [...rules].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return sorted.find((rule) => keywordsOf(rule).some((k) => k !== '*' && matches(haystack, k)))
    ?? sorted.find((rule) => keywordsOf(rule).includes('*'))
    ?? null;
}

function repliedRecently(store, message) {
  const since = new Date(Date.now() - FALLBACK_QUIET_MS).toISOString();
  return store.list('messages', (m) => m.direction === 'out' && m.channelId === message.channelId
    && m.externalChatId === message.externalChatId && m.ts > since).length > 0;
}

// deliver(text) ترسل الرد عبر المنصة، وتُرمي خطأ إن تعذّر ذلك.
export async function processIncoming(store, message, deliver) {
  const rule = findRule(store.list('rules'), message.text || '');
  if (!rule) return null;
  if (keywordsOf(rule).includes('*') && repliedRecently(store, message)) return null;

  const result = { ruleId: rule.id, replied: false, taskId: null, error: null };

  if (rule.reply) {
    try {
      await deliver(rule.reply);
      result.replied = true;
    } catch (err) {
      result.error = err.message;
      store.update('messages', message.id, { status: 'needs-reply' });
    }
  }

  if (rule.createTask) {
    const task = store.insert('tasks', {
      title: rule.taskTitle || `رد على: ${(message.text || '').slice(0, 60)}`,
      messageId: message.id,
      channelId: message.channelId,
      status: 'new',
    });
    result.taskId = task.id;
  }

  // التحويل للإنسان: الرسالة تظهر للفريق كمحوّلة، ولو الرد التلقائي اتبعت ما بيتكررش
  if (rule.handoff) {
    result.handoff = true;
    store.update('messages', message.id, { ruleId: rule.id, status: 'handoff', handoffAt: new Date().toISOString() });
  } else {
    store.update('messages', message.id, { ruleId: rule.id });
  }
  return result;
}
