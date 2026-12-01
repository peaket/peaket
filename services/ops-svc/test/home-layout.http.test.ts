// 홈 구성 HTTP 경계(F-03-5 OPS-410, openapi getOpsHomeLayout·putOpsHomeLayout, SCR-068 [홈 구성] 탭).
// 정본: openapi HomeLayout·HomeLayoutInput(2715~2791행), proto CatalogAdminService.HomeLayout·HomeLayoutProblem,
// docs/data.md §2 home_layout, ADR-0063, ADR-0199 결정 5. 판매 승인 확인은 core-svc 내부 경로가 아직 없어 시험 대역으로 본다.
// 이 시험은 구현 전 트리에서 모듈이 없어 GET·PUT 모두 404로 실패한다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import {
  MemoryHomeLayoutStore,
  type HomeLayoutCache,
  type HomeLayoutProductionApprovals,
} from '../src/modules/home-layout/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-01T03:00:00.000Z');
const FROM = '2026-12-05T00:00:00.000Z';
const UNTIL = '2027-01-05T00:00:00.000Z';
const identity = new FakeIdentity();

let svc: Awaited<ReturnType<typeof createService>>;
let store: MemoryHomeLayoutStore;
let chain: MemoryAuditChain;
let approvals: ReturnType<typeof fakeApprovals>;
let cache: ReturnType<typeof fakeCache>;
const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

/** 판매 승인 대역: approvedIds만 승인됐다고 답한다. fail이면 원천 장애다 */
function fakeApprovals(approvedIds: string[] = []) {
  const state = { approvedIds: new Set(approvedIds), fail: false, calls: [] as string[][] };
  const port: HomeLayoutProductionApprovals = {
    async approved(ids) {
      if (state.fail) throw new Error('core-svc 판매 승인 확인 불가');
      state.calls.push([...ids]);
      return new Set(ids.filter((id) => state.approvedIds.has(id)));
    },
  };
  return { state, port };
}

/** 홈 캐시 대역: 부른 횟수와 실패를 센다 */
function fakeCache() {
  const state = { count: 0, fail: false };
  const port: HomeLayoutCache = {
    async invalidate() {
      if (state.fail) throw new Error('core-svc 홈 캐시 무효화 실패');
      state.count += 1;
    },
  };
  return { state, port };
}

async function harness(): Promise<void> {
  store = new MemoryHomeLayoutStore();
  chain = new MemoryAuditChain();
  approvals = fakeApprovals(['prd-approved']);
  cache = fakeCache();
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain: chain, homeLayout: { store, approvals: approvals.port, cache: cache.port } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
}

const send = (method: 'GET' | 'PUT', url: string, who: Record<string, string>, body?: unknown, headers: Record<string, string> = {}) =>
  svc.http.inject({
    method,
    url,
    headers: { ...who, ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });
const get = (who: Record<string, string>) => send('GET', '/v1/ops/home-layout', who);
const put = (who: Record<string, string>, body: unknown, ifMatch?: string) => send('PUT', '/v1/ops/home-layout', who, body, ifMatch === undefined ? {} : { 'if-match': ifMatch });

const theme = (o: Record<string, unknown> = {}) => ({
  name: '겨울 공연',
  productionIds: ['prd-approved'],
  displayFrom: FROM,
  displayUntil: UNTIL,
  ...o,
});
const banner = (o: Record<string, unknown> = {}) => ({
  productionId: 'prd-approved',
  imageId: 'img-banner-1',
  alt: '겨울 공연 배너',
  displayFrom: FROM,
  displayUntil: UNTIL,
  ...o,
});
const layout = (o: Record<string, unknown> = {}) => ({ version: 0, banners: [], themes: [], reason: '겨울 시즌 홈 구성을 바꿉니다', ...o });
const problemType = (payload: string): string => (JSON.parse(payload) as { type: string }).type;
const published = () => chain.entries.filter((e) => e.recordType === 'HOME_LAYOUT_PUBLISHED');

describe('GET /v1/ops/home-layout', () => {
  test('HL-01 viewer 이상이 읽고, 저장 전에는 판 0·빈 배너·빈 테마이며 ETag와 no-store를 싣는다', async () => {
    await harness();
    for (const role of ['viewer', 'operator', 'commander'] as const) {
      const res = await get(identity.ops(role));
      expect(res.statusCode).toBe(200);
      expect(res.headers.etag).toBe('"0"');
      expect(res.headers['cache-control']).toContain('no-store');
      expect(JSON.parse(res.payload)).toEqual({ version: 0, banners: [], themes: [] });
    }
    // viewer·CS는 읽기만 할 수 있고 저장은 403이다
    expect((await get(identity.ops('cs_agent'))).statusCode).toBe(403);
    expect((await put(identity.ops('viewer'), layout(), '"0"')).statusCode).toBe(403);
    expect((await put(identity.ops('cs_lead'), layout(), '"0"')).statusCode).toBe(403);
  });
});

describe('PUT /v1/ops/home-layout 저장', () => {
  test('HL-02 첫 저장은 판 1·ETag "1"이고 갱신자·갱신 시각을 채우며, 다음 저장은 판 2로 오른다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const first = await put(operator, layout({ themes: [theme()] }), '"0"');
    expect(first.statusCode).toBe(200);
    expect(first.headers.etag).toBe('"1"');
    const saved = JSON.parse(first.payload) as { version: number; banners: unknown[]; themes: { name: string }[]; updatedBy: string; updatedAt: string };
    expect(saved).toMatchObject({ version: 1, banners: [], updatedBy: operator['x-user-id'], updatedAt: new Date(NOW).toISOString() });
    expect(saved.themes).toHaveLength(1);
    expect(saved.themes[0]).toMatchObject({ name: '겨울 공연', productionIds: ['prd-approved'], displayFrom: FROM, displayUntil: UNTIL });
    expect(store.record).toMatchObject({ version: 1, updatedBy: operator['x-user-id'] });
    expect(cache.state.count).toBe(1);

    const commander = identity.ops('commander');
    const second = await put(commander, layout({ version: 1, themes: [theme({ name: '겨울 공연(고침)' })] }), '"1"');
    expect(second.statusCode).toBe(200);
    expect(second.headers.etag).toBe('"2"');
    expect(JSON.parse(second.payload)).toMatchObject({ version: 2, themes: [{ name: '겨울 공연(고침)' }] });
    expect(cache.state.count).toBe(2);

    // 읽기도 마지막 판·갱신자를 보여 준다
    const read = await get(operator);
    expect(read.headers.etag).toBe('"2"');
    expect(JSON.parse(read.payload)).toMatchObject({ version: 2, updatedBy: commander['x-user-id'] });
  });

  test('HL-03 If-Match가 없거나 꼴이 틀리면 428 precondition-required다', async () => {
    await harness();
    const operator = identity.ops('operator');
    for (const header of [undefined, 'abc', '1']) {
      const res = await put(operator, layout(), header);
      expect(res.statusCode).toBe(428);
      expect(problemType(res.payload)).toBe('https://peaket.example/problems/precondition-required');
    }
    expect(store.record).toBeUndefined();
    expect(published()).toHaveLength(0);
  });

  test('HL-04 다른 판(헤더·본문)으로 저장하면 412 precondition-failed이고 아무것도 바꾸지 않는다', async () => {
    await harness();
    const operator = identity.ops('operator');
    expect((await put(operator, layout(), '"0"')).statusCode).toBe(200);

    const staleHeader = await put(operator, layout({ version: 0 }), '"0"');
    expect(staleHeader.statusCode).toBe(412);
    expect(problemType(staleHeader.payload)).toBe('https://peaket.example/problems/precondition-failed');
    // 헤더는 지금 판인데 본문 판이 다르면 그것도 412다
    const staleBody = await put(operator, layout({ version: 0 }), '"1"');
    expect(staleBody.statusCode).toBe(412);
    const future = await put(operator, layout({ version: 9 }), '"9"');
    expect(future.statusCode).toBe(412);
    expect(store.record?.version).toBe(1);
    expect(cache.state.count).toBe(1);
    expect(published()).toHaveLength(1);
  });

  test('HL-05 사유·본문 꼴이 틀리면 400이고, 끝이 시작 뒤가 아니면 422 home-layout-invalid-period다', async () => {
    await harness();
    const operator = identity.ops('operator');
    expect((await send('PUT', '/v1/ops/home-layout', operator, { version: 0, banners: [], themes: [] }, { 'if-match': '"0"' })).statusCode).toBe(400);
    expect((await put(operator, layout({ reason: '' }), '"0"')).statusCode).toBe(400);
    expect((await put(operator, layout({ reason: '가'.repeat(501) }), '"0"')).statusCode).toBe(400);
    expect((await put(operator, layout({ extra: true }), '"0"')).statusCode).toBe(400);
    expect((await put(operator, layout({ banners: [{ ...banner(), extra: true }] }), '"0"')).statusCode).toBe(400);
    expect((await put(operator, layout({ themes: [theme({ name: '가'.repeat(31) })] }), '"0"')).statusCode).toBe(400);
    expect((await put(operator, layout({ themes: [theme({ productionIds: [] })] }), '"0"')).statusCode).toBe(400);
    expect((await put(operator, layout({ themes: Array.from({ length: 6 }, () => theme()) }), '"0"')).statusCode).toBe(400);
    // JSON이 아닌 본문도 400이다
    const notJson = await svc.http.inject({ method: 'PUT', url: '/v1/ops/home-layout', headers: { ...operator, 'if-match': '"0"', 'content-type': 'application/json' }, payload: '{' });
    expect(notJson.statusCode).toBe(400);

    const equal = await put(operator, layout({ themes: [theme({ displayUntil: FROM })] }), '"0"');
    expect(equal.statusCode).toBe(422);
    expect(problemType(equal.payload)).toBe('https://peaket.example/problems/home-layout-invalid-period');
    const reversed = await put(operator, layout({ themes: [theme({ displayUntil: '2026-11-01T00:00:00.000Z' })] }), '"0"');
    expect(reversed.statusCode).toBe(422);
    expect(store.record).toBeUndefined();
    expect(cache.state.count).toBe(0);
    expect(published()).toHaveLength(0);
  });

  test('HL-06 판매 승인 전 공연을 배너·테마에 넣으면 422 home-layout-production-not-approved이고 확인 원천 장애는 503이다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const unapprovedTheme = await put(operator, layout({ themes: [theme({ productionIds: ['prd-draft'] })] }), '"0"');
    expect(unapprovedTheme.statusCode).toBe(422);
    expect(problemType(unapprovedTheme.payload)).toBe('https://peaket.example/problems/home-layout-production-not-approved');
    expect((JSON.parse(unapprovedTheme.payload) as { detail?: string }).detail).toBe('prd-draft');

    // 배너도 공연 확인이 이미지 확인보다 먼저다
    const unapprovedBanner = await put(operator, layout({ banners: [banner({ productionId: 'prd-draft' })] }), '"0"');
    expect(unapprovedBanner.statusCode).toBe(422);
    expect(problemType(unapprovedBanner.payload)).toBe('https://peaket.example/problems/home-layout-production-not-approved');

    approvals.state.fail = true;
    const unavailable = await put(operator, layout({ themes: [theme()] }), '"0"');
    expect(unavailable.statusCode).toBe(503);
    expect(problemType(unavailable.payload)).toBe('https://peaket.example/problems/dependency-unavailable');
    expect(store.record).toBeUndefined();
    expect(published()).toHaveLength(0);
    expect(cache.state.count).toBe(0);
  });

  test('HL-07 이번 범위에서는 배너 이미지를 확인할 수 없어 배너가 하나라도 있으면 422 home-banner-image-unknown이다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const res = await put(operator, layout({ banners: [banner()] }), '"0"');
    expect(res.statusCode).toBe(422);
    expect(problemType(res.payload)).toBe('https://peaket.example/problems/home-banner-image-unknown');
    expect((JSON.parse(res.payload) as { detail?: string }).detail).toBe('banners[0].imageId');
    expect(store.record).toBeUndefined();
    expect(cache.state.count).toBe(0);
    expect(published()).toHaveLength(0);

    // 배너가 없으면 저장된다(이번 범위의 허용 모양)
    expect((await put(operator, layout({ themes: [theme()] }), '"0"')).statusCode).toBe(200);
  });

  test('HL-08 저장은 감사 기록 한 건(사유·전후 구성·판·행위자)을 남긴다', async () => {
    await harness();
    const operator = identity.ops('operator');
    expect((await put(operator, layout({ themes: [theme({ name: '첫 구성' })] }), '"0"')).statusCode).toBe(200);
    const first = published();
    expect(first).toHaveLength(1);
    expect(first[0]!.payload).toMatchObject({
      actorId: operator['x-user-id'],
      role: 'operator',
      version: 1,
      previousVersion: 0,
      reason: '겨울 시즌 홈 구성을 바꿉니다',
      before: null,
    });
    expect((first[0]!.payload?.after as { themes: { name: string }[] }).themes[0]!.name).toBe('첫 구성');

    const second = await put(operator, layout({ version: 1, themes: [theme({ name: '둘째 구성' })] }), '"1"');
    expect(second.statusCode).toBe(200);
    const records = published();
    expect(records).toHaveLength(2);
    const diff = records[1]!.payload as { before: { themes: { name: string }[] }; after: { themes: { name: string }[] }; reason: string };
    expect(diff.before.themes[0]!.name).toBe('첫 구성');
    expect(diff.after.themes[0]!.name).toBe('둘째 구성');
    expect(diff.reason).toBe('겨울 시즌 홈 구성을 바꿉니다');
  });

  test('HL-09 홈 캐시 무효화가 실패해도 저장은 200이고 감사 기록은 남는다(best-effort)', async () => {
    await harness();
    cache.state.fail = true;
    const res = await put(identity.ops('operator'), layout({ themes: [theme()] }), '"0"');
    expect(res.statusCode).toBe(200);
    expect(res.headers.etag).toBe('"1"');
    expect(store.record?.version).toBe(1);
    expect(published()).toHaveLength(1);
  });
});
