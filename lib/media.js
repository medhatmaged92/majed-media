import crypto from 'node:crypto';
import { InputError } from './buffer.js';

// رفع الصور والفيديو إلى تخزين متوافق مع S3 (مثل Neon Object Storage).
// الخادم يوقّع رابط رفع مؤقتًا، والمتصفح يرفع الملف مباشرة إلى التخزين.

const MB = 1024 * 1024;
const TYPES = {
  'image/jpeg': { ext: 'jpg', max: 20 * MB },
  'image/png': { ext: 'png', max: 20 * MB },
  'image/webp': { ext: 'webp', max: 20 * MB },
  'video/mp4': { ext: 'mp4', max: 500 * MB },
  'video/quicktime': { ext: 'mov', max: 500 * MB },
};
const EXPIRES = 60 * 60; // ثانية: يكفي لرفع فيديو كبير على إنترنت بطيء

const encode = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();

// توقيع AWS Signature V4 لرابط PUT
export function presignPut({ endpoint, region, accessKeyId, secretAccessKey, bucket, key, contentType, expires = EXPIRES, now = new Date() }) {
  const { host, origin } = new URL(endpoint);
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const scope = `${stamp.slice(0, 8)}/${region}/s3/aws4_request`;
  const path = `/${encode(bucket)}/${key.split('/').map(encode).join('/')}`;
  const query = Object.entries({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${scope}`,
    'X-Amz-Date': stamp,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'content-type;host',
  }).map(([k, v]) => `${k}=${encode(v)}`).join('&');
  const canonical = ['PUT', path, query, `content-type:${contentType}`, `host:${host}`, '', 'content-type;host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, crypto.createHash('sha256').update(canonical).digest('hex')].join('\n');
  const signingKey = scope.split('/').reduce((k, part) => hmac(k, part), 'AWS4' + secretAccessKey);
  return `${origin}${path}?${query}&X-Amz-Signature=${hmac(signingKey, toSign).toString('hex')}`;
}

export function createMedia(env) {
  const config = {
    endpoint: env.AWS_ENDPOINT_URL_S3,
    region: env.AWS_REGION,
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
    bucket: env.MEDIA_BUCKET,
  };
  if (Object.values(config).some((v) => !v)) return null;

  return {
    prepare(body) {
      const type = Object.hasOwn(TYPES, body?.type) ? TYPES[body.type] : null;
      if (!type) throw new InputError('نوع الملف غير مدعوم. استخدم JPG أو PNG أو WEBP أو MP4 أو MOV');
      const size = Number(body.size);
      if (!(size > 0)) throw new InputError('الملف فارغ');
      if (size > type.max) throw new InputError(`الملف كبير. الحد الأقصى ${type.max / MB} ميجا`);
      const key = `uploads/${crypto.randomUUID()}.${type.ext}`;
      return {
        uploadUrl: presignPut({ ...config, key, contentType: body.type }),
        url: `${new URL(config.endpoint).origin}/${encode(config.bucket)}/${key}`,
      };
    },
  };
}
