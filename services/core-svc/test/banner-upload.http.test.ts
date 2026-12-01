// 홈 배너 올리기 내부 HTTP 경로(proto upload_url, POST /internal/v1/banner-uploads/{imageId}, ADR-0148 결정 7).
// ops-svc가 multipart로 넣은 실제 PNG 바이트가 격리 위치에 들어가고, CompleteBannerUpload가 그 바이트의 파생본을 공개하는지 본다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryImageObjectStore } from '../src/modules/catalog/adapters/image-store.js';
import { MemoryImageJobStore } from '../src/modules/catalog/adapters/memory-image-jobs.js';
import { BannerUploads } from '../src/modules/catalog/application/banner-uploads.js';
import { derivativeNames } from '../src/modules/catalog/domain/production-image.js';
import type { ProcessOutcome } from '../src/modules/catalog/domain/media-ports.js';
import { FakeIdentity, NOW_MS, quiet, testMedia } from './support.js';

const ADMIN = '0194b100-0000-7000-8000-000000000001';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const AVIF = Uint8Array.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0x00, 0x00, 0x00, 0x00, 0x61, 0x76, 0x69, 0x66, 0x6d, 0x69, 0x66, 0x31]);

let svc: Awaited<ReturnType<typeof createService>>;
let uploads: BannerUploads;
const objects = new MemoryImageObjectStore();
const jobs = new MemoryImageJobStore();
const identity = new FakeIdentity();

const processing = {
  async process(q: { sourceKey: string; kind: string; timeoutMs: number }): Promise<ProcessOutcome> {
    const id = q.sourceKey.slice('quarantine/banner/'.length);
    const keys = derivativeNames(1_240, 'HOME_BANNER').map((n) => `staging/banner/${id}/${n}`);
    for (const key of keys) objects.staging.set(key, key.endsWith('.avif') ? AVIF : WEBP);
    const row = await jobs.find(q.sourceKey);
    if (row) await jobs.save({ ...row, status: 'DONE', resultStatus: 'ACCEPTED', width: 1_240, height: 400, derivativeKeys: keys, nextAttemptAt: null, leaseUntil: null, updatedAt: new Date(NOW_MS) });
    return { status: 'ACCEPTED', width: 1_240, height: 400, derivativeKeys: keys };
  },
};

beforeAll(async () => {
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, media: testMedia({ processing, store: objects, imageJobs: jobs }) }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  uploads = svc.app.get(BannerUploads);
});
afterAll(async () => {
  await svc?.close();
});

async function put(imageId: string, bytes: Uint8Array, o: { type?: string; name?: string } = {}) {
  const fd = new FormData();
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  fd.append('file', new Blob([ab], { type: o.type ?? 'image/png' }), o.name ?? 'banner.png');
  const req = new Request('http://local/', { method: 'POST', body: fd });
  return svc.http.inject({
    method: 'POST',
    url: `/internal/v1/banner-uploads/${imageId}`,
    headers: { 'content-type': req.headers.get('content-type')! },
    payload: Buffer.from(await req.arrayBuffer()),
  });
}

describe('POST /internal/v1/banner-uploads/{imageId}', () => {
  test('BUI-01 multipart PNG를 격리 위치에 넣으면 204이고, Complete가 파생본을 공개한다', async () => {
    const created = await uploads.create({ requestId: 'audit-http-1', contentType: 'image/png', sizeBytes: PNG.length, actedBy: ADMIN });
    const res = await put(created.imageId, PNG);
    expect(res.statusCode).toBe(204);
    expect(objects.quarantine.get(created.objectKey)).toEqual(PNG);
    expect(await uploads.complete(created.imageId)).toMatchObject({ result: 'ACCEPTED', previewUrl: `https://img.peaket.test/banner/${created.imageId}/960.webp` });
  });

  test('BUI-02 파일 칸이 없거나 형식이 다르면 400·415이고, 두 번째 올리기는 409다', async () => {
    const created = await uploads.create({ requestId: 'audit-http-2', contentType: 'image/png', sizeBytes: PNG.length, actedBy: ADMIN });
    const missing = await svc.http.inject({
      method: 'POST',
      url: `/internal/v1/banner-uploads/${created.imageId}`,
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      payload: Buffer.from('--x--\r\n'),
    });
    expect(missing.statusCode).toBe(400);

    const gif = new TextEncoder().encode('GIF89a-not-an-image');
    const wrong = await put(created.imageId, gif, { type: 'image/gif', name: 'banner.gif' });
    expect(wrong.statusCode).toBe(415);

    expect((await put(created.imageId, PNG)).statusCode).toBe(204);
    await uploads.complete(created.imageId);
    const again = await put(created.imageId, PNG);
    expect(again.statusCode).toBe(409);
  });

  test('BUI-03 없는 이미지 주소는 404다', async () => {
    const res = await put('0194b100-0000-7000-8000-0000000000ff', PNG);
    expect(res.statusCode).toBe(404);
  });
});
