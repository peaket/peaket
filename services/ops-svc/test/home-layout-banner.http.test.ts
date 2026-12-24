// 홈 배너 이미지 HTTP 경계(openapi createOpsHomeLayoutBannerImage, SCR-068 [홈 구성], ADR-0062 결정 38·ADR-0148 결정 7).
// operator·commander만 올리고(X-Requested-With 필수), 201 imageId·미리보기 주소, 형식 415·용량 413·규격 422·처리 실패 503을 본다.
// core gRPC 두 단계는 대역으로 두고, 넘긴 바이트·관리 계정·요청 ID와 그 imageId가 홈 구성 저장으로 이어지는지만 확인한다.
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  HomeBannerImageRejected,
  HomeBannerImageOff,
  HomeBannerImageUnavailable,
  type HomeBannerImageUploadInput,
  type HomeBannerImageUploader,
  type HomeLayoutPublishInput,
  type HomeLayoutPublisher,
  MemoryHomeLayoutStore,
} from '../src/modules/home-layout/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-01T03:00:00.000Z');
const FROM = '2026-12-05T00:00:00.000Z';
const UNTIL = '2027-01-05T00:00:00.000Z';
const identity = new FakeIdentity();
const BANNER_ID = '0194b100-0000-7000-8000-0000000000aa';
const PREVIEW = `https://img.peaket.test/banner/${BANNER_ID}/960.webp`;

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const GIF = new TextEncoder().encode('GIF89a-not-an-image');

let svc: Awaited<ReturnType<typeof createService>>;
let store: MemoryHomeLayoutStore;
let publisher: ReturnType<typeof fakePublisher>;
let uploader: ReturnType<typeof fakeUploader>;
const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

function fakeUploader() {
  const state = { calls: [] as HomeBannerImageUploadInput[], error: undefined as Error | undefined };
  const port: HomeBannerImageUploader = {
    async upload(input) {
      state.calls.push(input);
      if (state.error) throw state.error;
      return { imageId: BANNER_ID, previewUrl: PREVIEW };
    },
  };
  return { state, port };
}

function fakePublisher() {
  const state = { calls: [] as HomeLayoutPublishInput[], result: 'APPLIED' as 'APPLIED' | 'INVALID_CONTENT' };
  const port: HomeLayoutPublisher = {
    async publish(input) {
      state.calls.push(input);
      return state.result === 'APPLIED' ? { result: 'APPLIED' } : { result: 'INVALID_CONTENT', issues: [{ problem: 'IMAGE_NOT_FOUND', refId: input.banners[0]?.imageId ?? '' }] };
    },
  };
  return { state, port };
}

async function harness(o: { uploader?: boolean } = {}): Promise<void> {
  store = new MemoryHomeLayoutStore();
  publisher = fakePublisher();
  uploader = fakeUploader();
  const saved = process.env.PEAKET_CORE_GRPC_URL;
  delete process.env.PEAKET_CORE_GRPC_URL;
  try {
    svc = await createService({
      name: 'ops-svc',
      module: AppModule.register({ memory: true, homeLayout: { store, publisher: publisher.port, ...(o.uploader === false ? {} : { bannerImages: uploader.port }) } }),
      env: { PEAKET_ENV: 'ci' },
      clock: fakeClock({ now: NOW }),
      logDestination: quiet() as Writable,
      adminAuthz: identity,
    });
  } finally {
    if (saved !== undefined) process.env.PEAKET_CORE_GRPC_URL = saved;
  }
  opened.push(svc);
}

async function upload(bytes: Uint8Array, o: { type?: string; name?: string; who?: Record<string, string>; header?: boolean } = {}) {
  const fd = new FormData();
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  fd.append('file', new Blob([ab], { type: o.type ?? 'image/png' }), o.name ?? 'banner.png');
  const req = new Request('http://local/', { method: 'POST', body: fd });
  return svc.http.inject({
    method: 'POST',
    url: '/v1/ops/home-layout/banner-images',
    headers: { ...(o.who ?? identity.ops('operator')), 'content-type': req.headers.get('content-type')!, ...(o.header === false ? {} : { 'x-requested-with': 'XMLHttpRequest' }) },
    payload: Buffer.from(await req.arrayBuffer()),
  });
}

const problemType = (payload: string): string => (JSON.parse(payload) as { type: string }).type;
const put = (who: Record<string, string>, body: unknown, ifMatch: string) =>
  svc.http.inject({ method: 'PUT', url: '/v1/ops/home-layout', headers: { ...who, 'if-match': ifMatch, 'content-type': 'application/json' }, payload: JSON.stringify(body) });

describe('POST /v1/ops/home-layout/banner-images', () => {
  test('HB-01 operator가 올리면 201·imageId·미리보기 주소이고, 넘긴 바이트와 관리 계정이 core로 간다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const res = await upload(PNG, { who: operator });
    expect(res.statusCode).toBe(201);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(JSON.parse(res.payload)).toEqual({ imageId: BANNER_ID, previewUrl: PREVIEW });
    expect(uploader.state.calls).toHaveLength(1);
    expect(uploader.state.calls[0]).toMatchObject({ contentType: 'image/png', fileName: 'banner.png', actedBy: operator['x-user-id'] });
    expect(Buffer.from(uploader.state.calls[0]!.bytes)).toEqual(Buffer.from(PNG));
    expect(uploader.state.calls[0]!.requestId).toMatch(/^[0-9a-f-]{36}$/);

    // 올린 이미지 ID를 그대로 홈 구성 저장에 쓸 수 있다(core 게시가 실제 원장을 본다)
    const banner = { productionId: 'prd-approved', imageId: BANNER_ID, alt: '겨울 공연 배너', displayFrom: FROM, displayUntil: UNTIL };
    const saved = await put(operator, { version: 0, banners: [banner], themes: [], reason: '겨울 시즌 홈 구성을 바꿉니다' }, '"0"');
    expect(saved.statusCode).toBe(200);
    expect(publisher.state.calls[0]?.banners[0]?.imageId).toBe(BANNER_ID);
  });

  test('HB-02 형식이 아니면 415, 10MB를 넘으면 413이고 core를 부르지 않는다', async () => {
    await harness();
    const notImage = await upload(PNG, { type: 'image/png', name: 'banner.txt' });
    expect(notImage.statusCode).toBe(415);
    expect(problemType(notImage.payload)).toBe('https://peaket.example/problems/home-banner-image-type-unsupported');
    const disguised = await upload(GIF, { type: 'image/png', name: 'banner.png' });
    expect(disguised.statusCode).toBe(415);

    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    big.set(PNG);
    const tooLarge = await upload(big);
    expect(tooLarge.statusCode).toBe(413);
    expect(problemType(tooLarge.payload)).toBe('https://peaket.example/problems/home-banner-image-too-large');
    expect(uploader.state.calls).toHaveLength(0);
  });

  test('HB-03 core가 규격 미달(422)·악성(422)·처리 실패(503)를 돌려주면 계약 오류로 옮긴다', async () => {
    await harness();
    uploader.state.error = new HomeBannerImageRejected('TOO_SMALL');
    const small = await upload(PNG);
    expect(small.statusCode).toBe(422);
    expect(problemType(small.payload)).toBe('https://peaket.example/problems/home-banner-image-spec-invalid');
    expect((JSON.parse(small.payload) as { detail?: string }).detail).toBe('TOO_SMALL');

    uploader.state.error = new HomeBannerImageRejected('MALWARE');
    expect((await upload(PNG)).statusCode).toBe(422);
    // core(image-worker)의 화소 상한 초과는 용량(413)이 아니라 규격(422)이다
    uploader.state.error = new HomeBannerImageRejected('PIXEL_LIMIT');
    expect((await upload(PNG)).statusCode).toBe(422);

    uploader.state.error = new HomeBannerImageUnavailable(30);
    const unavailable = await upload(PNG);
    expect(unavailable.statusCode).toBe(503);
    expect(problemType(unavailable.payload)).toBe('https://peaket.example/problems/dependency-unavailable');
    expect((unavailable.headers['retry-after'] as string | undefined) ?? '30').toBe('30');

    // 이미지 처리를 끈 환경(D25-6): 기다리라고 하지 않는다
    uploader.state.error = new HomeBannerImageOff();
    const off = await upload(PNG);
    expect([off.statusCode, problemType(off.payload), off.headers['retry-after']]).toEqual([409, 'https://peaket.example/problems/feature-off', undefined]);
  });

  test('HB-04 viewer는 403, X-Requested-With가 없으면 400이다', async () => {
    await harness();
    expect((await upload(PNG, { who: identity.ops('viewer') })).statusCode).toBe(403);
    expect((await upload(PNG, { who: identity.ops('cs_agent') })).statusCode).toBe(403);
    const noHeader = await upload(PNG, { header: false });
    expect(noHeader.statusCode).toBe(400);
    expect(uploader.state.calls).toHaveLength(0);
  });

  test('HB-05 core 주소가 없으면(올리기 미배선) 503 dependency-unavailable이다', async () => {
    await harness({ uploader: false });
    const res = await upload(PNG);
    expect(res.statusCode).toBe(503);
    expect(problemType(res.payload)).toBe('https://peaket.example/problems/dependency-unavailable');
    expect(uploader.state.calls).toHaveLength(0);
  });
});
