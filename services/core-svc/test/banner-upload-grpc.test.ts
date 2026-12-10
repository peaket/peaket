// core-svc CatalogAdminService.CreateBannerUpload·CompleteBannerUpload gRPC 경계(SCR-068, proto core.proto, ADR-0148 결정 7).
// 실제 포트로 내부 토큰·호출자 확인, 요청·응답 필드, ACCEPTED/REJECTED/모름(처리 중) 옮김을 본다.
import 'reflect-metadata';
import * as grpc from '@grpc/grpc-js';
import { afterEach, describe, expect, test } from 'vitest';
import { fakeClock, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { MemoryImageObjectStore } from '../src/modules/catalog/adapters/image-store.js';
import { MemoryImageJobStore } from '../src/modules/catalog/adapters/memory-image-jobs.js';
import { BannerUploads } from '../src/modules/catalog/application/banner-uploads.js';
import { bannerUploadHandlers } from '../src/modules/catalog/inbound/banner-upload.grpc.js';
import { corePackage } from '../src/modules/catalog/index.js';
import { derivativeNames } from '../src/modules/catalog/domain/production-image.js';
import type { ProcessOutcome } from '../src/modules/catalog/domain/media-ports.js';
import { startGrpcServer } from '../src/grpc-server.js';

type Message = Record<string, unknown>;
type Cb = (e: grpc.ServiceError | null, v?: Message) => void;
type Unary = (req: Message, md: grpc.Metadata, opts: grpc.CallOptions, cb: Cb) => void;
type Client = grpc.Client & { CreateBannerUpload: Unary; CompleteBannerUpload: Unary };

const TOKEN = 'test-internal-token';
const NOW = Date.parse('2026-12-02T03:00:00.000Z');
const ADMIN = '0194b100-0000-7000-8000-000000000001';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const AVIF = Uint8Array.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0x00, 0x00, 0x00, 0x00, 0x61, 0x76, 0x69, 0x66, 0x6d, 0x69, 0x66, 0x31]);

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()));
});

async function serve(o: { outcome?: ProcessOutcome | 'THROW'; token?: string } = {}) {
  const objects = new MemoryImageObjectStore();
  const jobs = new MemoryImageJobStore();
  const uploads = new BannerUploads({
    jobs,
    objects,
    clock: fakeClock({ now: NOW }),
    origin: 'https://img.peaket.test',
    processing: {
      async process(q) {
        if (o.outcome === 'THROW') throw new Error('image-worker 연결 실패');
        if (o.outcome !== undefined) return o.outcome;
        const id = q.sourceKey.slice('quarantine/banner/'.length);
        const keys = derivativeNames(1_240, 'HOME_BANNER').map((n) => `staging/banner/${id}/${n}`);
        for (const key of keys) objects.staging.set(key, key.endsWith('.avif') ? AVIF : WEBP);
        return { status: 'ACCEPTED', width: 1_240, height: 400, derivativeKeys: keys };
      },
    },
  });
  const errors: [string, unknown][] = [];
  const server = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    services: [{ definition: corePackage().CatalogAdminService.service, handlers: bannerUploadHandlers({ uploads, ...(o.token ? { token: o.token } : {}), onError: (m, e) => errors.push([m, e]) }) }],
  });
  const client = new (corePackage().CatalogAdminService)(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure()) as unknown as Client;
  closers.push(async () => {
    client.close();
    await server.close();
  });
  const call = (method: 'CreateBannerUpload' | 'CompleteBannerUpload', req: Message, token = TOKEN, caller = 'ops-svc') => {
    const md = new grpc.Metadata();
    if (token !== '') md.set(INTERNAL_GRPC_TOKEN_HEADER, token);
    if (caller !== '') md.set(INTERNAL_GRPC_CALLER_HEADER, caller);
    return new Promise<Message>((res, rej) => (client as unknown as Record<string, Unary>)[method]!(req, md, { deadline: Date.now() + 5_000 }, (e, v) => (e ? rej(e) : res(v!))));
  };
  return { objects, jobs, uploads, errors, call };
}

const failureOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return grpc.status[(e as grpc.ServiceError).code]!;
  }
};

describe('core-svc CatalogAdminService 배너 이미지 gRPC', () => {
  test('BUG-01 올리기 주소를 만들고, 원본을 넣은 뒤 Complete하면 ACCEPTED·미리보기 주소를 돌려준다', async () => {
    const s = await serve();
    const created = await s.call('CreateBannerUpload', { request_id: 'audit-1', content_type: 'image/png', size_bytes: PNG.length, acted_by: ADMIN });
    expect(created).toMatchObject({ object_key: `quarantine/banner/${created.image_id}`, upload_url: `/internal/v1/banner-uploads/${created.image_id}` });
    expect(created.upload_expires_at).toEqual({ seconds: Math.floor((NOW + 5 * 60_000) / 1000), nanos: 0 });

    await s.uploads.receiveUpload({ imageId: String(created.image_id), bytes: PNG, contentType: 'image/png', fileName: 'banner.png' });
    const done = await s.call('CompleteBannerUpload', { request_id: 'audit-1', image_id: created.image_id, acted_by: ADMIN });
    expect(done).toMatchObject({ result: 'BANNER_UPLOAD_RESULT_ACCEPTED', preview_key: `https://img.peaket.test/banner/${created.image_id}/960.webp`, width: 1_240, height: 400 });
  });

  test('BUG-02 거절 사유를 enum으로, 처리 중(SCAN_PENDING)은 result를 비워 503 안내로 돌려준다', async () => {
    const rejected = await serve({ outcome: { status: 'REJECTED', reason: 'TOO_SMALL' } });
    const c1 = await rejected.call('CreateBannerUpload', { request_id: 'r1', content_type: 'image/png', size_bytes: PNG.length, acted_by: ADMIN });
    await rejected.uploads.receiveUpload({ imageId: String(c1.image_id), bytes: PNG, contentType: 'image/png', fileName: 'banner.png' });
    expect(await rejected.call('CompleteBannerUpload', { image_id: c1.image_id })).toMatchObject({ result: 'BANNER_UPLOAD_RESULT_REJECTED', reject_reason: 'BANNER_REJECT_REASON_TOO_SMALL' });

    const pending = await serve({ outcome: { status: 'SCAN_PENDING', keepSource: true } });
    const c2 = await pending.call('CreateBannerUpload', { request_id: 'r2', content_type: 'image/png', size_bytes: PNG.length, acted_by: ADMIN });
    await pending.uploads.receiveUpload({ imageId: String(c2.image_id), bytes: PNG, contentType: 'image/png', fileName: 'banner.png' });
    expect(await pending.call('CompleteBannerUpload', { image_id: c2.image_id })).toMatchObject({ result: 'BANNER_UPLOAD_RESULT_UNSPECIFIED' });
  });

  test('BUG-03 내부 토큰·호출자가 틀리면 거절하고, 없는 이미지 Complete는 NOT_FOUND다', async () => {
    const s = await serve({ token: TOKEN });
    expect(await failureOf(s.call('CreateBannerUpload', { request_id: 'x', content_type: 'image/png', size_bytes: 10, acted_by: ADMIN }, 'wrong'))).toBe('UNAUTHENTICATED');
    expect(await failureOf(s.call('CreateBannerUpload', { request_id: 'x', content_type: 'image/png', size_bytes: 10, acted_by: ADMIN }, TOKEN, 'other-svc'))).toBe('UNAUTHENTICATED');
    expect(await failureOf(s.call('CompleteBannerUpload', { image_id: '0194b100-0000-7000-8000-0000000000ff' }))).toBe('NOT_FOUND');
  });
});
