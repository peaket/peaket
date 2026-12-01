// core-svc CatalogAdminService.PublishHomeLayout gRPC(F-03-5 OPS-410, proto core.proto, ADR-0063·0148 결정 7).
// 정상 게시·판매 승인 전 공연 거절·없는 배너 이미지 거절·판 증가와 교체·내부 토큰 없음 거절을 실제 포트로 본다.
import 'reflect-metadata';
import * as grpc from '@grpc/grpc-js';
import { afterEach, describe, expect, test } from 'vitest';
import { MemoryHomeLayoutPublisher, PublishHomeLayout, corePackage, publishHomeLayoutHandlers } from '../src/modules/catalog/index.js';
import { startGrpcServer } from '../src/grpc-server.js';
import { INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';

type Message = Record<string, unknown>;
type Cb = (e: grpc.ServiceError | null, v?: Message) => void;
type Unary = (req: Message, md: grpc.Metadata, opts: grpc.CallOptions, cb: Cb) => void;
type Client = grpc.Client & { PublishHomeLayout: Unary };

const NOW = Date.parse('2026-12-02T03:00:00.000Z');
const FROM = '2026-12-05T00:00:00.000Z';
const UNTIL = '2027-01-05T00:00:00.000Z';
const ADMIN = '0194b100-0000-7000-8000-000000000001';
const PROD = '0194b197-0000-7000-8000-000000000001';
const OTHER_PROD = '0194b197-0000-7000-8000-000000000002';
const IMAGE = 'img-banner-1';
const TOKEN = 'test-internal-token';

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()));
});

const TS = (iso: string) => {
  const ms = Date.parse(iso);
  return { seconds: Math.floor(ms / 1000), nanos: 0 };
};

async function serve(o: { token?: string } = {}) {
  const memory = new MemoryHomeLayoutPublisher();
  const cache = {
    calls: 0,
    async invalidate() {
      this.calls += 1;
    },
  };
  const publisher = new PublishHomeLayout({ store: memory, approvals: memory, images: memory, cache, now: () => NOW });
  const errors: [string, unknown][] = [];
  const handlers = publishHomeLayoutHandlers({
    publisher,
    ...(o.token ? { token: o.token } : {}),
    onError: (method, err) => errors.push([method, err]),
  });
  const server = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    services: [{ definition: corePackage().CatalogAdminService.service, handlers }],
  });
  const client = new (corePackage().CatalogAdminService)(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure()) as unknown as Client;
  closers.push(async () => {
    client.close();
    await server.close();
  });
  const call = (req: Message, token = TOKEN, caller = 'ops-svc') => {
    const md = new grpc.Metadata();
    if (token !== '') md.set(INTERNAL_GRPC_TOKEN_HEADER, token);
    if (caller !== '') md.set(INTERNAL_GRPC_CALLER_HEADER, caller);
    return new Promise<Message>((res, rej) => client.PublishHomeLayout(req, md, { deadline: Date.now() + 5_000 }, (e, v) => (e ? rej(e) : res(v!))));
  };
  return { memory, cache, errors, call };
}

const theme = (o: Message = {}) => ({
  name: '겨울 공연',
  production_ids: [PROD],
  display_from: TS(FROM),
  display_until: TS(UNTIL),
  ...o,
});
const request = (o: Message = {}) => ({
  request_id: 'req-1',
  expected_version: 0,
  banners: [],
  themes: [theme()],
  reason: '겨울 시즌 홈 구성을 바꿉니다',
  acted_by: ADMIN,
  ...o,
});

const failureOf = async (p: Promise<unknown>): Promise<{ code: string; details: string }> => {
  try {
    await p;
  } catch (e) {
    const err = e as grpc.ServiceError;
    return { code: grpc.status[err.code]!, details: err.details };
  }
  return { code: 'OK', details: '' };
};

describe('core-svc CatalogAdminService.PublishHomeLayout', () => {
  test('PHL-01 판매 승인된 공연의 테마를 게시하면 APPLIED·새 판·구성을 돌려주고 저장소를 채운다', async () => {
    const s = await serve();
    s.memory.approvedIds.add(PROD);

    const r = await s.call(request());
    expect(r.result).toBe('CATALOG_WRITE_RESULT_APPLIED');
    expect(r.layout).toMatchObject({
      version: 1,
      banners: [],
      updated_by: ADMIN,
      themes: [{ name: '겨울 공연', production_ids: [PROD], display_from: TS(FROM), display_until: TS(UNTIL) }],
    });
    expect(s.memory.layout).toMatchObject({
      version: 1,
      actedBy: ADMIN,
      banners: [],
      themes: [{ name: '겨울 공연', productionIds: [PROD], sortOrder: 0 }],
    });
    // 저장이 끝난 뒤 공개 홈 캐시(home 태그)를 한 번 비운다
    expect(s.cache.calls).toBe(1);
  });

  test('PHL-02 판매 승인 전 공연을 참조하면 INVALID_CONTENT·PRODUCTION_NOT_APPROVED로 거절하고 저장하지 않는다', async () => {
    const s = await serve();
    const r = await s.call(request());
    expect(r.result).toBe('CATALOG_WRITE_RESULT_INVALID_CONTENT');
    expect(r.issues).toEqual([{ problem: 'HOME_LAYOUT_PROBLEM_PRODUCTION_NOT_APPROVED', ref_id: PROD }]);
    expect(s.memory.layout).toBeUndefined();
    expect(s.cache.calls).toBe(0);
  });

  test('PHL-03 배너 이미지 ID가 원장에 ACCEPTED로 없으면 INVALID_CONTENT·IMAGE_NOT_FOUND로 거절한다', async () => {
    const s = await serve();
    s.memory.approvedIds.add(PROD);
    const r = await s.call(request({ themes: [], banners: [{ production_id: PROD, image_id: IMAGE, alt: '겨울 배너', display_from: TS(FROM), display_until: TS(UNTIL) }] }));
    expect(r.result).toBe('CATALOG_WRITE_RESULT_INVALID_CONTENT');
    expect(r.issues).toEqual([{ problem: 'HOME_LAYOUT_PROBLEM_IMAGE_NOT_FOUND', ref_id: IMAGE }]);
    expect(s.memory.layout).toBeUndefined();
    expect(s.cache.calls).toBe(0);
  });

  test('PHL-04 다시 게시하면 판이 오르고 이전 배너·테마는 통째로 교체된다', async () => {
    const s = await serve();
    s.memory.approvedIds.add(PROD);
    s.memory.approvedIds.add(OTHER_PROD);

    const first = await s.call(request({ themes: [theme({ theme_id: '0194b199-0000-7000-8000-000000000001', name: '첫 테마' })] }));
    expect(first.layout).toMatchObject({ version: 1, themes: [{ name: '첫 테마' }] });

    const second = await s.call(request({ expected_version: 1, themes: [theme({ theme_id: '0194b199-0000-7000-8000-000000000002', name: '둘째 테마', production_ids: [OTHER_PROD] })] }));
    expect(second.result).toBe('CATALOG_WRITE_RESULT_APPLIED');
    expect(second.layout).toMatchObject({ version: 2, themes: [{ name: '둘째 테마', production_ids: [OTHER_PROD] }] });
    expect(s.memory.layout).toMatchObject({ version: 2, themes: [{ name: '둘째 테마', productionIds: [OTHER_PROD] }] });
    expect(s.memory.layout!.themes).toHaveLength(1);
  });

  test('PHL-05 내부 토큰이 없으면 UNAUTHENTICATED, 호출자가 ops-svc가 아니면 PERMISSION_DENIED다', async () => {
    const s = await serve({ token: TOKEN });
    expect(await failureOf(s.call(request(), ''))).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(await failureOf(s.call(request(), 'wrong-token'))).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(await failureOf(s.call(request(), TOKEN, 'purchase-svc'))).toMatchObject({ code: 'PERMISSION_DENIED' });
    // 올바른 토큰·호출자면 지나간다(승인 공연이 없어 INVALID_CONTENT까지 간다)
    expect((await s.call(request(), TOKEN, 'ops-svc')).result).toBe('CATALOG_WRITE_RESULT_INVALID_CONTENT');
  });
});
