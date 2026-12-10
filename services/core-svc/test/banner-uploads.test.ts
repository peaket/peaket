// SCR-068 홈 배너 이미지 두 단계 올리기(core gRPC CreateBannerUpload·CompleteBannerUpload, ADR-0062 결정 38·ADR-0148 결정 7).
// 정상 흐름·형식(415)·용량(413)·규격(422)·처리 실패·시간 초과·멱등과 게시용 ACCEPTED 가름을 본다.
// image-worker는 대역이지만, 실제 이미지 바이트(PNG 머리)를 격리 위치에 넣고 파생본 바이트를 준비 위치에 써서
// core가 크기·파일 앞부분을 다시 보고 공개 위치로 옮기는지 확인한다.
import { describe, expect, test } from 'vitest';
import { fakeClock } from '@peaket/platform';
import { MemoryImageObjectStore } from '../src/modules/catalog/adapters/image-store.js';
import { MemoryImageJobStore } from '../src/modules/catalog/adapters/memory-image-jobs.js';
import { acceptedBannerKeys } from '../src/modules/catalog/adapters/db/drizzle-home-layout-publish.js';
import { BannerUploadInvalid, BannerUploadUnavailable, BannerUploads, imageIdOfRequest } from '../src/modules/catalog/application/banner-uploads.js';
import { bannerQuarantineKey, derivativeNames, IMAGE_MAX_BYTES } from '../src/modules/catalog/domain/production-image.js';
import type { ImageProcessing, ProcessOutcome } from '../src/modules/catalog/domain/media-ports.js';

const NOW = Date.parse('2026-12-02T03:00:00.000Z');
const ORIGIN = 'https://img.peaket.test';
const ADMIN = '0194b100-0000-7000-8000-000000000001';

/** PNG 머리(서명 + IHDR). core는 앞부분만 보고, 실제 디코딩은 image-worker가 한다 */
function pngHeader(width = 1_240, height = 400): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  b.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const AVIF = Uint8Array.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0x00, 0x00, 0x00, 0x00, 0x61, 0x76, 0x69, 0x66, 0x6d, 0x69, 0x66, 0x31]);

/** image-worker ProcessImage 대역. 받은 폭·높이와 결과를 정하고, ACCEPTED면 준비 위치에 파생본을 쓴다 */
function worker(objects: MemoryImageObjectStore, plan: { status?: 'ACCEPTED' | 'REJECTED' | 'SCAN_PENDING' | 'UNKNOWN' | 'THROW'; width?: number; height?: number; reason?: string } = {}, jobs?: MemoryImageJobStore) {
  const calls: { sourceKey: string; kind: string; timeoutMs: number }[] = [];
  const processing: ImageProcessing = {
    async process(q) {
      calls.push(q);
      if (plan.status === 'THROW') throw new Error('image-worker 연결 실패');
      if (plan.status === 'SCAN_PENDING') return { status: 'SCAN_PENDING', keepSource: true } satisfies ProcessOutcome;
      if (plan.status === 'UNKNOWN') return { status: 'UNKNOWN' } satisfies ProcessOutcome;
      if (plan.status === 'REJECTED') return { status: 'REJECTED', reason: (plan.reason ?? 'TOO_SMALL') as never } satisfies ProcessOutcome;
      const width = plan.width ?? 1_240;
      const height = plan.height ?? 400;
      const id = q.sourceKey.slice('quarantine/banner/'.length);
      const keys = derivativeNames(width, 'HOME_BANNER').map((n) => `staging/banner/${id}/${n}`);
      for (const key of keys) objects.staging.set(key, key.endsWith('.avif') ? AVIF : WEBP);
      // 실제 ImageJobProcessing은 image-worker 결과를 작업 원장에 적는다. 대역도 같은 자국을 남긴다
      const row = jobs ? await jobs.find(q.sourceKey) : undefined;
      if (row && jobs) await jobs.save({ ...row, status: 'DONE', resultStatus: 'ACCEPTED', width, height, derivativeKeys: keys, nextAttemptAt: null, leaseUntil: null, updatedAt: new Date(NOW) });
      return { status: 'ACCEPTED', width, height, derivativeKeys: keys } satisfies ProcessOutcome;
    },
  };
  return { processing, calls };
}

function service(o: { plan?: Parameters<typeof worker>[1]; objects?: MemoryImageObjectStore; jobs?: MemoryImageJobStore } = {}) {
  const objects = o.objects ?? new MemoryImageObjectStore();
  const jobs = o.jobs ?? new MemoryImageJobStore();
  const w = worker(objects, o.plan, jobs);
  const uploads = new BannerUploads({ jobs, processing: w.processing, objects, clock: fakeClock({ now: NOW }), origin: ORIGIN });
  return { objects, jobs, worker: w, uploads };
}

async function createdAndUploaded(s: ReturnType<typeof service>): Promise<{ imageId: string; bytes: Uint8Array }> {
  const bytes = pngHeader();
  const created = await s.uploads.create({ requestId: 'audit-banner-1', contentType: 'image/png', sizeBytes: bytes.length, actedBy: ADMIN });
  await s.uploads.receiveUpload({ imageId: created.imageId, bytes, contentType: 'image/png', fileName: 'banner.png' });
  return { imageId: created.imageId, bytes };
}

describe('SCR-068 홈 배너 이미지 두 단계 올리기', () => {
  test('BU-01 올리기 주소를 만든 뒤 실제 PNG 바이트를 넣고 Complete하면 ACCEPTED·공개 미리보기 파생본을 돌려준다', async () => {
    const s = service();
    const bytes = pngHeader();
    const created = await s.uploads.create({ requestId: 'audit-banner-1', contentType: 'image/png', sizeBytes: bytes.length, actedBy: ADMIN });
    expect(created.imageId).toBe(imageIdOfRequest('audit-banner-1'));
    expect(created.objectKey).toBe(bannerQuarantineKey(created.imageId));
    expect(created.uploadUrl).toBe(`/internal/v1/banner-uploads/${created.imageId}`);
    expect(created.uploadExpiresAt.getTime()).toBe(NOW + 5 * 60_000);
    // 아직 올리지 않았으면 처리를 시작하지 않는다(작업 워커가 집을 수 없는 상태)
    expect(s.jobs.rows.get(created.objectKey)).toMatchObject({ kind: 'HOME_BANNER', status: 'PENDING', nextAttemptAt: null, resultStatus: null });

    await s.uploads.receiveUpload({ imageId: created.imageId, bytes, contentType: 'image/png', fileName: 'banner.png' });
    const out = await s.uploads.complete(created.imageId);
    expect(out).toMatchObject({ result: 'ACCEPTED', width: 1_240, height: 400 });
    if (out.result !== 'ACCEPTED') throw new Error('ACCEPTED가 아니다');
    expect(out.previewUrl).toBe(`${ORIGIN}/banner/${created.imageId}/960.webp`);
    // 1,240px 원본이라 1,280px 파생본은 없고, 미리보기는 가장 큰 WebP(960)다
    expect([...s.objects.published.keys()].sort()).toEqual(derivativeNames(1_240, 'HOME_BANNER').map((n) => `banner/${created.imageId}/${n}`).sort());
    expect(s.objects.published.get(`banner/${created.imageId}/960.webp`)?.contentType).toBe('image/webp');
    // 공개한 뒤 격리 원본과 준비 위치는 지운다
    expect(s.objects.quarantine.size).toBe(0);
    expect(s.objects.staging.size).toBe(0);
    expect(s.jobs.rows.get(created.objectKey)?.resultStatus).toBe('ACCEPTED');
    expect(s.worker.calls[0]).toMatchObject({ sourceKey: created.objectKey, kind: 'HOME_BANNER', timeoutMs: 30_000 });
  });

  test('BU-02 형식이 다르면 415(받지 않음)이고, 10MB를 넘는 생성 요청은 413이다', async () => {
    const s = service();
    await expect(s.uploads.create({ requestId: 'r-gif', contentType: 'image/gif', sizeBytes: 10, actedBy: ADMIN })).rejects.toMatchObject({ problem: 'TYPE_UNSUPPORTED' });
    await expect(s.uploads.create({ requestId: 'r-big', contentType: 'image/png', sizeBytes: IMAGE_MAX_BYTES + 1, actedBy: ADMIN })).rejects.toMatchObject({ problem: 'TOO_LARGE' });

    const created = await s.uploads.create({ requestId: 'r-ok', contentType: 'image/png', sizeBytes: 32, actedBy: ADMIN });
    const gif = new TextEncoder().encode('GIF89a-not-an-image');
    await expect(s.uploads.receiveUpload({ imageId: created.imageId, bytes: gif, contentType: 'image/gif', fileName: 'banner.gif' })).rejects.toBeInstanceOf(BannerUploadInvalid);
    // 확장자·Content-Type이 맞아도 파일 앞부분이 다르면 받지 않는다
    await expect(s.uploads.receiveUpload({ imageId: created.imageId, bytes: gif, contentType: 'image/png', fileName: 'banner.png' })).rejects.toMatchObject({ problem: 'TYPE_UNSUPPORTED' });
    expect(s.objects.quarantine.size).toBe(0);
  });

  test('BU-03 가로 1,240×400px에 못 미치면 422(TOO_SMALL)이고 image_job은 REJECTED라 게시에 쓰이지 않는다', async () => {
    const s = service({ plan: { width: 1_239, height: 400 } });
    const { imageId } = await createdAndUploaded(s);
    const out = await s.uploads.complete(imageId);
    expect(out).toEqual({ result: 'REJECTED', reason: 'TOO_SMALL' });
    expect(s.jobs.rows.get(bannerQuarantineKey(imageId))).toMatchObject({ status: 'DONE', resultStatus: 'REJECTED', rejectReason: 'TOO_SMALL' });
    expect(s.objects.published.size).toBe(0);
    expect(await s.uploads.complete(imageId)).toEqual({ result: 'REJECTED', reason: 'TOO_SMALL' });
  });

  test('BU-04 처리 실패·검사 대기·시간 초과는 503(잠시 뒤 다시)이고 원본은 다시 맡길 수 있게 남긴다', async () => {
    const scan = service({ plan: { status: 'SCAN_PENDING' } });
    const a = await createdAndUploaded(scan);
    await expect(scan.uploads.complete(a.imageId)).rejects.toMatchObject({ retryAfterSeconds: 60 });
    expect(scan.objects.quarantine.size).toBe(1);

    const down = service({ plan: { status: 'THROW' } });
    const b = await createdAndUploaded(down);
    await expect(down.uploads.complete(b.imageId)).rejects.toBeInstanceOf(BannerUploadUnavailable);
    expect(down.objects.quarantine.size).toBe(1);

    const unknown = service({ plan: { status: 'UNKNOWN' } });
    const c = await createdAndUploaded(unknown);
    await expect(unknown.uploads.complete(c.imageId)).rejects.toBeInstanceOf(BannerUploadUnavailable);
    expect(unknown.jobs.rows.get(bannerQuarantineKey(c.imageId))?.resultStatus).toBe('REJECTED');
  });

  test('BU-05 같은 Complete를 다시 불러도 같은 미리보기를 돌려주고 파생본을 다시 쓰지 않는다', async () => {
    const s = service();
    const { imageId } = await createdAndUploaded(s);
    const first = await s.uploads.complete(imageId);
    const second = await s.uploads.complete(imageId);
    expect(second).toEqual(first);
    expect(s.objects.published.size).toBe(derivativeNames(1_240, 'HOME_BANNER').length);
  });

  test('BU-06 게시는 image_job의 HOME_BANNER·DONE·ACCEPTED 행만 공개 키로 바꾼다', () => {
    const accepted = acceptedBannerKeys([
      { id: 'a', kind: 'HOME_BANNER', status: 'DONE', resultStatus: 'ACCEPTED', width: 1_240, derivativeKeys: ['staging/banner/a/320.avif', 'staging/banner/a/320.webp', 'staging/banner/a/960.avif', 'staging/banner/a/960.webp'] },
      { id: 'b', kind: 'HOME_BANNER', status: 'DONE', resultStatus: 'REJECTED', width: 1_240, derivativeKeys: ['staging/banner/b/960.webp'] },
      { id: 'c', kind: 'HOME_BANNER', status: 'PENDING', resultStatus: null, width: null, derivativeKeys: [] },
      { id: 'd', kind: 'PRODUCTION', status: 'DONE', resultStatus: 'ACCEPTED', width: 1_240, derivativeKeys: ['staging/production/d/960.webp'] },
    ]);
    expect([...accepted]).toEqual([['a', 'banner/a/960.webp']]);
  });
});
