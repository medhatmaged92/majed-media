// بوت القواعد: يبحث عن كلمات مفتاحية في الرسالة الواردة، ثم يرد تلقائيًا و/أو يُنشئ مهمة.

export const DEFAULT_RULES = [
  {
    keyword: 'سعر',
    reply: 'شكرًا لتواصلك! سنرسل لك الأسعار قريبًا. ما اسم المنتج الذي تسأل عنه؟',
    createTask: true,
    taskTitle: 'الرد على استفسار عن السعر',
  },
  {
    keyword: 'مشكلة',
    reply: 'نأسف للإزعاج، تم تحويل طلبك إلى فريق الدعم وسيتواصل معك قريبًا.',
    createTask: true,
    taskTitle: 'متابعة مشكلة أو شكوى',
  },
  {
    keyword: 'موعد',
    reply: 'شكرًا لك، سنؤكد لك الموعد المتاح في أقرب وقت.',
    createTask: true,
    taskTitle: 'تأكيد موعد مع العميل',
  },
  {
    keyword: 'موظف',
    reply: 'تم تحويل محادثتك لأحد أفراد فريقنا، وسيرد عليك في أقرب وقت.',
    createTask: true,
    taskTitle: 'رد بشري: العميل طلب التحدث مع موظف',
    handoff: true,
  },
];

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

// أول قاعدة تطابق تُطبَّق فقط، حتى لا يتلقى العميل ردودًا متعددة.
export function findRule(rules, text) {
  const haystack = normalize(text);
  return rules.find((rule) => rule.keyword && haystack.includes(normalize(rule.keyword))) ?? null;
}

// deliver(text) ترسل الرد عبر المنصة، وتُرمي خطأ إن تعذّر ذلك.
export async function processIncoming(store, message, deliver) {
  const rule = findRule(store.list('rules'), message.text || '');
  if (!rule) return null;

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
