// 홈 구성 HTTP 경계(F-03-5 OPS-410, openapi getOpsHomeLayout·putOpsHomeLayout, SCR-068 [홈 구성] 탭).
// 정본: openapi HomeLayout·HomeLayoutInput(2715~2791행), proto CatalogAdminService.PublishHomeLayout·HomeLayoutProblem,
// docs/data.md §2 home_layout, ADR-0063, ADR-0199 결정 5.
// 저장 순서는 ① 로컬 저장 ② core 게시 ③ core가 같은 호출에서 홈 캐시 무효화다. core 게시는 시험 대역으로 본다.
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import {
  MemoryHomeLayoutStore,
  type HomeLayoutPublishInput,
  type HomeLayoutPublishIssue,
  type HomeLayoutPublisher,
} from '../src/modules/home-layout/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-01T03:00:00.000Z');
const FROM = '2026-12-05T00:00:00.000Z';
const UNTIL = '2027-01-05T00:00:00.000Z';
const identity = new FakeIdentity();

let svc: Awaited<ReturnType<typeof createService>>;
let store: MemoryHomeLayoutStore;
let chain: MemoryAuditChain;
let publisher: ReturnType<typeof fakePublisher>;
const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

/** core 게시 대역: 결과·issues·호출 실패를 정하고, 넘어온 입력을 모은다 */
function fakePublisher() {
  const state = {
    result: 'APPLIED' as 'APPLIED' | 'VERSION_MISMATCH' | 'INVALID_CONTENT',
    issues: [] as HomeLayoutPublishIssue[],
    fail: false,
    calls: [] as HomeLayoutPublishInput[],
  };
  const port: HomeLayoutPublisher = {
    async publish(input) {
      if (state.fail) throw new Error('core-svc 게시 호출 불가');
      state.calls.push(input);
      if (state.result === 'INVALID_CONTENT') return { result: 'INVALID_CONTENT', issues: state.issues };
      if (state.result === 'VERSION_MISMATCH') return { result: 'VERSION_MISMATCH' };
      return { result: 'APPLIED', version: input.expectedVersion + 1 };
    },
  };
  return { state, port };
}

interface HarnessOptions {
  /** false면 게시자를 넘기지 않는다(주소 없는 local·ci) */
  publisher?: boolean;
  /** 로그 줄을 모은다 */
  logLines?: string[];
}

async function harness(o: HarnessOptions = {}): Promise<void> {
  store = new MemoryHomeLayoutStore();
  chain = new MemoryAuditChain();
  publisher = fakePublisher();
  const logDestination = o.logLines
    ? new Writable({ write: (chunk, _e, cb) => { o.logLines!.push(String(chunk)); cb(); } })
    : quiet();
  const savedCoreGrpc = process.env.PEAKET_CORE_GRPC_URL;
  if (o.publisher === false) delete process.env.PEAKET_CORE_GRPC_URL;
  try {
    svc = await createService({
      name: 'ops-svc',
      module: AppModule.register({
        memory: true,
        auditChain: chain,
        homeLayout: { store, ...(o.publisher === false ? {} : { publisher: publisher.port }) },
      }),
      env: { PEAKET_ENV: 'ci' },
      clock: fakeClock({ now: NOW }),
      logDestination,
      adminAuthz: identity,
    });
  } finally {
    if (savedCoreGrpc !== undefined) process.env.PEAKET_CORE_GRPC_URL = savedCoreGrpc;
  }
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
  test('HL-02 첫 저장은 판 1·ETag "1"이고 로컬 저장 뒤 core 게시를 부르며, 다음 저장은 판 2로 오른다', async () => {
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
    expect(publisher.state.calls).toHaveLength(1);
    expect(publisher.state.calls[0]).toMatchObject({
      expectedVersion: 0,
      actedBy: operator['x-user-id'],
      reason: '겨울 시즌 홈 구성을 바꿉니다',
      banners: [],
      themes: [{ name: '겨울 공연', productionIds: ['prd-approved'], displayFrom: FROM, displayUntil: UNTIL }],
    });

    const commander = identity.ops('commander');
    const second = await put(commander, layout({ version: 1, themes: [theme({ name: '겨울 공연(고침)' })] }), '"1"');
    expect(second.statusCode).toBe(200);
    expect(second.headers.etag).toBe('"2"');
    expect(JSON.parse(second.payload)).toMatchObject({ version: 2, themes: [{ name: '겨울 공연(고침)' }] });
    expect(publisher.state.calls).toHaveLength(2);
    expect(publisher.state.calls[1]).toMatchObject({ expectedVersion: 1, actedBy: commander['x-user-id'] });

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
    expect(publisher.state.calls).toHaveLength(0);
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
    expect(published()).toHaveLength(1);
    expect(publisher.state.calls).toHaveLength(1);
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
    // 같은 배너·테마 ID나 같은 테마 안의 같은 공연은 저장소 기본 키에서 부딪히므로 본문 오류로 거른다
    expect((await put(operator, layout({ banners: [banner({ bannerId: 'b-1' }), banner({ bannerId: 'b-1' })] }), '"0"')).statusCode).toBe(400);
    expect((await put(operator, layout({ themes: [theme({ productionIds: ['prd-approved', 'prd-approved'] })] }), '"0"')).statusCode).toBe(400);
    expect((await put(operator, layout({ themes: [theme({ themeId: 't-1' }), theme({ themeId: 't-1' })] }), '"0"')).statusCode).toBe(400);
    // JSON이 아닌 본문도 400이다
    const notJson = await svc.http.inject({ method: 'PUT', url: '/v1/ops/home-layout', headers: { ...operator, 'if-match': '"0"', 'content-type': 'application/json' }, payload: '{' });
    expect(notJson.statusCode).toBe(400);

    const equal = await put(operator, layout({ themes: [theme({ displayUntil: FROM })] }), '"0"');
    expect(equal.statusCode).toBe(422);
    expect(problemType(equal.payload)).toBe('https://peaket.example/problems/home-layout-invalid-period');
    const reversed = await put(operator, layout({ themes: [theme({ displayUntil: '2026-11-01T00:00:00.000Z' })] }), '"0"');
    expect(reversed.statusCode).toBe(422);
    expect(store.record).toBeUndefined();
    expect(published()).toHaveLength(0);
    expect(publisher.state.calls).toHaveLength(0);
  });

  test('HL-06 core 게시가 판매 승인 전 공연을 거절하면 422 home-layout-production-not-approved이고, 호출 실패는 503이다', async () => {
    await harness();
    const operator = identity.ops('operator');
    publisher.state.result = 'INVALID_CONTENT';
    publisher.state.issues = [{ problem: 'PRODUCTION_NOT_APPROVED', refId: 'prd-draft' }];
    const unapprovedTheme = await put(operator, layout({ themes: [theme({ productionIds: ['prd-draft'] })] }), '"0"');
    expect(unapprovedTheme.statusCode).toBe(422);
    expect(problemType(unapprovedTheme.payload)).toBe('https://peaket.example/problems/home-layout-production-not-approved');
    expect((JSON.parse(unapprovedTheme.payload) as { detail?: string }).detail).toBe('prd-draft');
    // core가 내용으로 거절(422)하면 ops 저장을 되돌린다: 판은 첫 저장 전(0) 그대로다(계획 F-03-5-lobby D-6 (나), 소유자 결정 2026-12-05)
    expect(store.record?.version ?? 0).toBe(0);
    expect(publisher.state.calls).toHaveLength(1);

    // 호출 자체를 못 하면 503 dependency-unavailable이다(주소 없음은 HL-09)
    await harness();
    const operator2 = identity.ops('operator');
    publisher.state.fail = true;
    const unavailable = await put(operator2, layout({ themes: [theme()] }), '"0"');
    expect(unavailable.statusCode).toBe(503);
    expect(problemType(unavailable.payload)).toBe('https://peaket.example/problems/dependency-unavailable');
    expect(store.record?.version).toBe(1);
  });

  test('HL-07 core 게시가 배너 이미지를 거절하면 422 home-banner-image-unknown이다', async () => {
    await harness();
    const operator = identity.ops('operator');
    publisher.state.result = 'INVALID_CONTENT';
    publisher.state.issues = [{ problem: 'IMAGE_NOT_FOUND', refId: 'img-banner-1' }];
    const res = await put(operator, layout({ banners: [banner()] }), '"0"');
    expect(res.statusCode).toBe(422);
    expect(problemType(res.payload)).toBe('https://peaket.example/problems/home-banner-image-unknown');
    expect((JSON.parse(res.payload) as { detail?: string }).detail).toBe('img-banner-1');
    // 422 home-banner-image-unknown도 core가 반영하지 않은 것이 확실하므로 ops 저장을 되돌린다(계획 F-03-5-lobby D-6 (나)·§3.4)
    expect(store.record?.version ?? 0).toBe(0);
    expect(publisher.state.calls).toHaveLength(1);

    // core가 받으면 배너가 있는 구성도 저장된다
    await harness();
    expect((await put(identity.ops('operator'), layout({ banners: [banner()] }), '"0"')).statusCode).toBe(200);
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

  test('F035-HL ① 판 3에서 core가 422로 거절하면 응답 422이고 ops 저장(판·구성·감사 행)을 되돌려 GET은 판 3·이전 구성이다. 이어서 core 호출 실패(503)는 판 4로 남는다', async () => {
    // 계획 docs/review/plans/F-03-5-lobby.md D-6 (나)·§3.4·§4.4(소유자 결정 2026-12-05): 422는 되돌리고, 503·시간 초과는 core 반영 여부를 몰라 남긴다
    await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const names = ['첫 구성', '둘째 구성', '셋째 구성'];
    for (const [v, name] of names.entries()) {
      const saved = await put(v === 2 ? commander : operator, layout({ version: v, themes: [theme({ name })] }), `"${v}"`);
      expect(saved.statusCode).toBe(200);
    }
    const before = await get(operator);
    expect(before.headers.etag).toBe('"3"');
    const beforeBody = JSON.parse(before.payload) as { version: number; themes: { name: string }[]; updatedBy: string };
    expect(beforeBody).toMatchObject({ version: 3, themes: [{ name: '셋째 구성' }], updatedBy: commander['x-user-id'] });
    expect(published()).toHaveLength(3);

    // core 422 두 가지(판매 승인 전 공연·모르는 배너 이미지) 모두 되돌린다
    publisher.state.result = 'INVALID_CONTENT';
    for (const [issue, body, problem] of [
      [{ problem: 'PRODUCTION_NOT_APPROVED', refId: 'prd-draft' }, layout({ version: 3, themes: [theme({ name: '거절될 구성', productionIds: ['prd-draft'] })] }), 'home-layout-production-not-approved'],
      [{ problem: 'IMAGE_NOT_FOUND', refId: 'img-banner-1' }, layout({ version: 3, banners: [banner()], themes: [theme({ name: '거절될 구성' })] }), 'home-banner-image-unknown'],
    ] as const) {
      publisher.state.issues = [issue];
      const rejected = await put(operator, body, '"3"');
      expect(rejected.statusCode).toBe(422);
      expect(problemType(rejected.payload)).toBe(`https://peaket.example/problems/${problem}`);
      expect(publisher.state.calls.at(-1)).toMatchObject({ expectedVersion: 3 });
      const after = await get(operator);
      expect(after.headers.etag).toBe('"3"');
      expect(JSON.parse(after.payload)).toEqual(beforeBody);
      expect(store.record).toMatchObject({ version: 3, updatedBy: commander['x-user-id'] });
      expect(store.record?.themes.map((t) => t.name)).toEqual(['셋째 구성']);
      expect(store.record?.banners).toEqual([]);
      expect(published()).toHaveLength(3);
    }
    expect(publisher.state.calls).toHaveLength(5);

    // core 호출 자체가 실패하면(503) core가 반영했는지 모르므로 판 4로 남긴다(지금 동작)
    publisher.state.fail = true;
    const unavailable = await put(operator, layout({ version: 3, themes: [theme({ name: '넷째 구성' })] }), '"3"');
    expect(unavailable.statusCode).toBe(503);
    expect(problemType(unavailable.payload)).toBe('https://peaket.example/problems/dependency-unavailable');
    const kept = await get(operator);
    expect(kept.headers.etag).toBe('"4"');
    expect(JSON.parse(kept.payload)).toMatchObject({ version: 4, themes: [{ name: '넷째 구성' }], updatedBy: operator['x-user-id'] });
    expect(store.record?.version).toBe(4);
    expect(published()).toHaveLength(4);
  });

  test('HL-09 게시 주소가 없으면 저장은 200이고 계약 밖 필드 없이 로그만 남긴다', async () => {
    const logLines: string[] = [];
    await harness({ publisher: false, logLines });
    const res = await put(identity.ops('operator'), layout({ themes: [theme()] }), '"0"');
    expect(res.statusCode).toBe(200);
    expect(res.headers.etag).toBe('"1"');
    expect(JSON.parse(res.payload)).toMatchObject({ version: 1, banners: [], themes: [{ name: '겨울 공연' }] });
    expect(store.record?.version).toBe(1);
    expect(published()).toHaveLength(1);
    expect(logLines.join('')).toContain('home_layout_publish_unwired');
  });
});
