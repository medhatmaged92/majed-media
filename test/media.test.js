import test from 'node:test';
import assert from 'node:assert/strict';
import { createMedia, presignPut } from '../lib/media.js';

const env = {
  AWS_ENDPOINT_URL_S3: 'https://s3.example.com', AWS_REGION: 'us-east-2',
  AWS_ACCESS_KEY_ID: 'AKID', AWS_SECRET_ACCESS_KEY: 'secret', MEDIA_BUCKET: 'media',
};

test('الرفع غير مفعّل لو ناقص إعداد', () => {
  assert.equal(createMedia({ ...env, MEDIA_BUCKET: '' }), null);
});

test('تجهيز الرفع يعطي رابط رفع ورابطًا عامًا لنفس الملف', () => {
  const { uploadUrl, url } = createMedia(env).prepare({ type: 'video/mp4', size: 1000 });
  assert.match(url, /^https:\/\/s3\.example\.com\/media\/uploads\/[0-9a-f-]{36}\.mp4$/);
  assert.equal(uploadUrl.split('?')[0], url);
  assert.ok(!uploadUrl.includes('secret'));
});

test('يرفض الأنواع والأحجام غير المسموحة', () => {
  const media = createMedia(env);
  assert.throws(() => media.prepare({ type: 'text/html', size: 10 }), /غير مدعوم/);
  assert.throws(() => media.prepare({ type: 'constructor', size: 10 }), /غير مدعوم/);
  assert.throws(() => media.prepare({ type: 'video/mp4', size: 0 }), /فارغ/);
  assert.throws(() => media.prepare({ type: 'image/png', size: 21 * 1024 * 1024 }), /كبير/);
});

test('التوقيع يطابق توقيع boto3 لنفس المدخلات', () => {
  const url = presignPut({
    endpoint: env.AWS_ENDPOINT_URL_S3, region: 'us-east-2', accessKeyId: 'AKID', secretAccessKey: 'secret',
    bucket: 'media', key: 'uploads/a.mp4', contentType: 'video/mp4', expires: 3600, now: new Date('2027-01-02T03:04:05Z'),
  });
  assert.equal(new URL(url).searchParams.get('X-Amz-Signature'), '4767d46728f39cc346e492d343b0b6bd544649e99f8f69c6877eb7e07558e6de');
});
