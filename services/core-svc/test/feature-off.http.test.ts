// 바깥 값 셋이 없을 때 그 기능만 끄고 뜨는 규칙(소유자 결정 D25-6): 무엇을 끄는지, 틀린 값은 시작을 막는지,
// 꺼진 기능이 파일을 저장하거나 작업을 적기 전에 409 feature-off로 답하는지, 나머지 경로는 그대로인지 본다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { BannerUploadOff, BannerUploads } from '../src/modules/catalog/application/banner-uploads.js';
import { MemoryImageJobStore } from '../src/modules/catalog/adapters/memory-image-jobs.js';
import { MemoryCatalogRepository, MemoryImageObjectStore, offImageProcessing, offPublicFileStore, offSeatmapParser } from '../src/modules/catalog/index.js';
import { optionalFeaturesFromEnv } from '../src/optional-features.js';
import { multipart } from '../test-int/media-support.js';
import { FakeIdentity, fan, NOW_MS, quiet, testMedia } from './support.js';

const ALL = { PEAKET_IMAGE_GRPC_URL: 'image-worker:50051', PEAKET_SEATMAP_GRPC_URL: 'seatmap-worker:50051', PEAKET_PUBLIC_FILE_DIR: '/var/peaket/public' };
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const OFF_TYPE = 'https://peaket.example/problems/feature-off';

describe('D25-6 없으면 끄는 값 셋', () => {
  test('D25-6 ④ 모두 있으면 꺼진 기능이 없고, 하나씩 빼거나 비우면 그 기능 하나만 꺼진다', () => {
    expect(optionalFeaturesFromEnv(ALL)).toEqual({ imageGrpc: 'image-worker:50051', seatmapGrpc: 'seatmap-worker:50051', publicFileDir: '/var/peaket/public', disabled: [] });
    for (const [name, feature] of [['PEAKET_IMAGE_GRPC_URL', 'image-processing'], ['PEAKET_SEATMAP_GRPC_URL', 'seatmap-import'], ['PEAKET_PUBLIC_FILE_DIR', 'seatmap-publish']] as const) {
      for (const empty of [undefined, '']) {
        expect(optionalFeaturesFromEnv({ ...ALL, [name]: empty }).disabled.map((d) => [d.feature, d.missing])).toEqual([[feature, name]]);
      }
    }
  });

  test('D25-6 ⑤ 값이 있는데 꼴이 틀리면 끄지 않고 시작을 막는다', () => {
    for (const [name, bad] of [['PEAKET_IMAGE_GRPC_URL', 'image-worker'], ['PEAKET_IMAGE_GRPC_URL', 'http://image-worker'], ['PEAKET_SEATMAP_GRPC_URL', 'seatmap-worker:0'], ['PEAKET_SEATMAP_GRPC_URL', ' '], ['PEAKET_PUBLIC_FILE_DIR', '  ']] as const) {
      expect(() => optionalFeaturesFromEnv({ ...ALL, [name]: bad }), `${name}=${bad}`).toThrow(name);
    }
  });
});

describe('D25-6 꺼진 기능의 답', () => {
  let svc: Awaited<ReturnType<typeof createService>>;
  const repo = new MemoryCatalogRepository();
  const objects = new MemoryImageObjectStore();
  const identity = new FakeIdentity();
  const cleanups: unknown[] = [];
  const [TENANT, PROD, EVENT] = [randomUUID(), randomUUID(), randomUUID()];
  const who = () => identity.partner(TENANT, 'partner_member');

  beforeAll(async () => {
    repo.sellerNames.set(TENANT, '(주)피켓공연');
    repo.productions.set(PROD, { id: PROD, promoterId: TENANT, placeId: null, title: '겨울 콘서트', genre: '콘서트', saleReview: 'DRAFT', saleApprovedAt: null });
    repo.events.set(EVENT, { id: EVENT, productionId: PROD, venueId: null, openAt: new Date('2026-11-20T11:00:00Z'), startsAt: new Date('2026-12-24T10:00:00Z'), status: 'SCHEDULED' });
    svc = await createService({
      name: 'core-svc',
      module: AppModule.register({ memory: true, catalog: repo, media: testMedia({ store: objects, processing: offImageProcessing(async (q) => void cleanups.push(q)), seatmap: offSeatmapParser, publicFiles: offPublicFileStore }) }),
      env: { PEAKET_ENV: 'ci' },
      clock: fakeClock({ now: NOW_MS }),
      logDestination: quiet(),
      adminAuthz: identity,
    });
  });
  afterAll(async () => {
    await svc?.close();
  });

  const post = async (url: string, headers: Record<string, string>, fields: Record<string, string>, file: { name: string; type: string; bytes: Uint8Array }) => {
    const { payload, contentType } = await multipart(fields, [file]);
    return svc.http.inject({ method: 'POST', url, headers: { ...headers, 'idempotency-key': randomUUID(), 'content-type': contentType, 'x-requested-with': 'XMLHttpRequest' }, payload });
  };
  const expectOff = (r: { statusCode: number; payload: string; headers: Record<string, unknown> }) => {
    expect([r.statusCode, (JSON.parse(r.payload) as { type: string }).type]).toEqual([409, OFF_TYPE]);
    // 기다리면 된다고 말하지 않는다
    expect(r.headers['retry-after']).toBeUndefined();
  };

  test('D25-6 ⑥ 공연 이미지와 후기 사진은 원본을 저장하기 전에 feature-off이고, 남의 공연은 여전히 404다', async () => {
    const png = { name: 'poster.png', type: 'image/png', bytes: PNG };
    expectOff(await post(`/v1/partner/productions/${PROD}/images`, who(), { kind: 'POSTER', alt: '포스터' }, png));
    expectOff(await post('/v1/review-images', fan(), {}, png));
    expect(objects.quarantine.size).toBe(0);
    const other = await post(`/v1/partner/productions/${PROD}/images`, identity.partner(randomUUID(), 'partner_member'), { kind: 'POSTER', alt: '포스터' }, png);
    expect(other.statusCode).toBe(404);
  });

  test('D25-6 ⑦ 좌석맵 가져오기와 회차가 있는 공연의 저장은 feature-off이고 판이 오르지 않는다', async () => {
    expectOff(await post(`/v1/partner/productions/${PROD}/seatmap-imports`, who(), { format: 'JSON' }, { name: 'seatmap.json', type: 'application/json', bytes: new TextEncoder().encode('{}') }));
    const url = `/v1/partner/productions/${PROD}/seatmap`;
    const body = {
      canvas: { width: 1000, height: 600 },
      sections: [{ sectionId: 'A', name: 'A구역', shape: { kind: 'POLYGON', points: [[0, 0], [400, 0], [400, 400], [0, 400]] }, tierId: 'R', seats: [{ seatId: 'A-1-1', row: '1', number: 1, x: 10, y: 10 }] }],
      priceTiers: [{ tierId: 'R', name: 'R석', price: 150_000 }],
    };
    const put = () => svc.http.inject({ method: 'PUT', url, headers: { ...who(), 'content-type': 'application/json', 'if-match': '"0"' }, payload: JSON.stringify(body) });
    expectOff(await put());
    // 같은 판(0)으로 다시 보내도 412가 아니다: 저장되지 않았다
    expectOff(await put());
  });

  test('D25-6 ⑧ 배너 올리기는 작업을 적기 전에 멈추고, 옛 파생본 지우기는 그대로 맡긴다', async () => {
    const jobs = new MemoryImageJobStore();
    const processing = offImageProcessing(async (q) => void cleanups.push(q));
    const uploads = new BannerUploads({ jobs, processing, objects, clock: fakeClock({ now: NOW_MS }), origin: 'https://img.peaket.test' });
    await expect(uploads.create({ requestId: 'audit-1', contentType: 'image/png', sizeBytes: 100, actedBy: 'admin' })).rejects.toBeInstanceOf(BannerUploadOff);
    expect(await jobs.leaseDue(new Date(NOW_MS), 10, 1_000)).toEqual([]);
    const q = { sourceKey: 'cleanup/production/x', kind: 'PRODUCTION' as const, derivativeKeys: ['k'] };
    await processing.enqueueCleanup!(q);
    expect(cleanups).toEqual([q]);
  });
});
