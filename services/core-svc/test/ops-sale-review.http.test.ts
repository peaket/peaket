// 관제 판매 승인 목록·상세·반려 사유·CDN 무효화(S-T41 ④⑤⑩, BAT-616 LCH-080, ADR-0327).
// 메모리 판매 저장소로 상태 필터·커서·역할·개인정보 비노출·반려 사유·CDN 태그를 본다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCdnInvalidation, MemoryCatalogRepository, MemorySaleConfigStore, OpsSaleReviews, type SaleSuspensionPendingLookup } from '../src/modules/catalog/index.js';
import type { CdnInvalidation } from '../src/modules/catalog/domain/media-ports.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';
import { publishLayout } from './published-layout.js';
import { problem as payoutProblem, readyView, RecordingPayoutRegistration } from './payout-registration-double.js';

let svc: Awaited<ReturnType<typeof createService>>;
const repo = new MemoryCatalogRepository();
const identity = new FakeIdentity();
const saleConfigs = new MemorySaleConfigStore();
const cdn = new MemoryCdnInvalidation();
const flakyCdn: CdnInvalidation = {
  invalidate: async (tags) => {
    if (failCdn) throw new Error('cdn down');
    await cdn.invalidate(tags);
  },
  invalidatePaths: async (paths) => cdn.invalidatePaths(paths),
};
let failCdn = false;
const TENANT = randomUUID();
const PLACE = randomUUID();
const P = 'https://peaket.example/problems/';
const WEB_TOKEN = 'home-cache-approval-token';
const originalToken = process.env.PEAKET_INTERNAL_TOKEN;
const originalWeb = process.env.PEAKET_WEB_INTERNAL_URL;
let web: Server | undefined;
let webStatus = 204;
let webHits: { method: string | undefined; url: string | undefined; token: string | undefined }[] = [];
/** 판매 중지·재개 승인 대기 대역(F-07-4). 시험마다 pendingIds·failure를 바꾼다 */
let pendingIds = new Set<string>();
let pendingFailure: Error | undefined;
const suspensionCalls: string[][] = [];
const suspensions: SaleSuspensionPendingLookup = {
  pending: async (eventIds) => {
    suspensionCalls.push([...eventIds]);
    if (pendingFailure) throw pendingFailure;
    return eventIds.filter((id) => pendingIds.has(id.toLowerCase()));
  },
};

beforeEach(() => {
  pendingIds = new Set();
  pendingFailure = undefined;
  suspensionCalls.length = 0;
});

beforeAll(async () => {
  repo.places.add(PLACE);
  repo.placeNames.push({ id: PLACE, name: '피켓홀', address: '서울 어딘가 1', aliases: [] });
  repo.promoters.set(TENANT, sellerRow(TENANT, '(주)피켓공연'));
  web = createServer((req, res) => {
    webHits.push({ method: req.method, url: req.url, token: req.headers['x-peaket-internal-token'] as string | undefined });
    res.statusCode = webStatus;
    res.end();
  });
  await new Promise<void>((resolve) => web!.listen(0, '127.0.0.1', () => resolve()));
  const address = web.address();
  if (address === null || typeof address === 'string') throw new Error('웹 대역 주소를 읽지 못했다');
  process.env.PEAKET_INTERNAL_TOKEN = WEB_TOKEN;
  process.env.PEAKET_WEB_INTERNAL_URL = `http://127.0.0.1:${address.port}`;
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo, saleConfigs, media: { cdn: flakyCdn }, saleSuspensions: suspensions }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});

afterAll(async () => {
  await svc?.close();
  await new Promise<void>((resolve) => (web ? web.close(() => resolve()) : resolve()));
  web = undefined;
  if (originalToken === undefined) delete process.env.PEAKET_INTERNAL_TOKEN;
  else process.env.PEAKET_INTERNAL_TOKEN = originalToken;
  if (originalWeb === undefined) delete process.env.PEAKET_WEB_INTERNAL_URL;
  else process.env.PEAKET_WEB_INTERNAL_URL = originalWeb;
});

function sellerRow(promoterId: string, legalName: string) {
  return {
    promoterId,
    legalName,
    representative: '대표자',
    address: '서울 어딘가 1',
    phone: '02-1234-5678',
    email: 'seller@example.test',
    businessRegNo: '123-45-67890',
    mailOrderReportNo: '2026-서울-0001',
    exemptionBasis: null,
    verifiedAt: new Date('2026-10-01T00:00:00Z'),
    commissionRateBp: 1000,
    pendingContractApprovalId: null,
  };
}

const general = { version: 1, name: '일반', rounds: 'ALL' as const, rule: { then: { limitPerPerson: 4 } } };

function production(o: { saleReview?: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'SUSPENDED'; submittedAt?: Date | null; approvedAt?: Date | null; rejectionReason?: string | null; events?: number; placeId?: string | null; rules?: unknown[]; pendingRules?: unknown[] } = {}) {
  const id = randomUUID();
  publishLayout(repo, id);
  repo.productions.set(id, {
    id,
    promoterId: TENANT,
    placeId: o.placeId === undefined ? PLACE : o.placeId,
    title: `공연-${id.slice(0, 8)}`,
    genre: '콘서트',
    saleReview: o.saleReview ?? 'SUBMITTED',
    saleApprovedAt: o.approvedAt ?? null,
    saleSubmittedAt: o.submittedAt ?? (o.saleReview === 'SUBMITTED' ? new Date(NOW_MS) : null),
    rejectionReason: o.rejectionReason ?? null,
    ...(o.placeId === null ? { requestedPlace: null } : {}),
  });
  const eventIds = Array.from({ length: o.events ?? 1 }, (_, i) => {
    const eventId = randomUUID();
    repo.events.set(eventId, { id: eventId, productionId: id, venueId: null, openAt: new Date(NOW_MS + (i + 1) * 3_600_000), startsAt: new Date(NOW_MS + (i + 1) * 86_400_000), status: 'SCHEDULED' });
    return eventId;
  });
  if (o.rules !== undefined || o.pendingRules !== undefined) repo.salePolicies.set(id, { rules: (o.rules ?? []) as never[], version: 2, ...(o.pendingRules ? { pending: o.pendingRules as never[] } : {}) });
  return { id, eventIds };
}

const ops = (role: 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead' = 'operator') => identity.ops(role);
const problem = (r: { payload: string }) => JSON.parse(r.payload) as { type: string; status: number; title: string };
const list = (headers: Record<string, string>, q = '') => svc.http.inject({ method: 'GET', url: `/v1/ops/sale-reviews${q}`, headers });
const detail = (headers: Record<string, string>, id: string) => svc.http.inject({ method: 'GET', url: `/v1/ops/sale-reviews/${id}`, headers });
const approval = (headers: Record<string, string>, id: string, body: unknown) =>
  svc.http.inject({ method: 'POST', url: `/v1/ops/sale-reviews/${id}/approvals`, headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
const rejection = (headers: Record<string, string>, id: string, body: unknown) =>
  svc.http.inject({ method: 'POST', url: `/v1/ops/sale-reviews/${id}/rejections`, headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(body) });

describe('관제 판매 승인 목록·상세·반려·CDN(S-T41 ④⑤⑩)', () => {
  test('S-T41 ④_ 반려 사유 1~1,000자를 REJECTED와 함께 남기고 목록·상세·파트너 현황이 같은 사유를 보인다', async () => {
    const p = production({ events: 1 });
    const r = await rejection(ops(), p.id, { reason: '판매자 정보를 보완해 주세요' });
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.payload)).toEqual({ applied: true });
    expect(repo.productions.get(p.id)).toMatchObject({ saleReview: 'REJECTED', rejectionReason: '판매자 정보를 보완해 주세요' });

    const d = await detail(ops('viewer'), p.id);
    expect(d.statusCode).toBe(200);
    expect(JSON.parse(d.payload).rejectionReason).toBe('판매자 정보를 보완해 주세요');
    const l = await list(ops('cs_agent'), '?status=REJECTED&limit=100');
    expect(l.statusCode).toBe(200);
    const item = (JSON.parse(l.payload).items as { productionId: string }[]).find((x) => x.productionId === p.id);
    expect(item).toBeDefined();
    const s = await svc.http.inject({ method: 'GET', url: `/v1/partner/productions/${p.id}/sale-review`, headers: identity.partner(TENANT, 'partner_member') });
    expect(s.statusCode).toBe(200);
    expect(JSON.parse(s.payload)).toMatchObject({ saleReview: 'REJECTED', rejectionReason: '판매자 정보를 보완해 주세요' });

    // 사유 없음·1,001자는 계약의 닫힌 본문 검사가 400으로 막는다(openapi createOpsSaleReviewRejection)
    const p2 = production();
    expect((await rejection(ops(), p2.id, {})).statusCode).toBe(400);
    expect((await rejection(ops(), p2.id, { reason: 'x'.repeat(1001) })).statusCode).toBe(400);
    expect(repo.productions.get(p2.id)?.saleReview).toBe('SUBMITTED');

    // 승인된 공연은 반려할 수 없다
    const p3 = production();
    expect((await approval(ops(), p3.id, { scales: [{ eventId: p3.eventIds[0], scale: 'SMALL' }], placeId: PLACE })).statusCode).toBe(200);
    const late = await rejection(ops(), p3.id, { reason: '늦은 반려' });
    expect(late.statusCode).toBe(409);
    expect(problem(late).type).toBe(`${P}sale-review-not-submitted`);
  });

  test('SCR-048 재승인 상세는 더한 회차와 바뀐 시각을 싣고, 그 회차 모두의 규모를 보내면 승인된다', async () => {
    const p = production({ approvedAt: new Date(NOW_MS - 86_400_000) });
    const [published] = p.eventIds as [string];
    const openAt = new Date(NOW_MS + 5 * 3_600_000);
    const added = randomUUID();
    const startsAt = new Date(NOW_MS + 10 * 86_400_000);
    repo.eventChanges.set(p.id, { [published]: { openAt } });
    repo.pending.set(p.id, [
      { eventId: added, openAt, startsAt, endsAt: new Date(startsAt.getTime() + 7_200_000), lobbyMinutes: 10, lobbyShuffle: true, openBatch: true, seatAssignment: 'PICK', perPersonLimit: 4, addedAt: new Date(NOW_MS) } as never,
    ]);
    const before = JSON.parse((await detail(ops(), p.id)).payload).events as Record<string, unknown>[];
    expect(before).toEqual([
      expect.objectContaining({ eventId: published, added: false, openAt: new Date(NOW_MS + 3_600_000).toISOString(), nextOpenAt: openAt.toISOString(), nextStartsAt: null }),
      expect.objectContaining({ eventId: added, added: true, openAt: openAt.toISOString(), startsAt: startsAt.toISOString(), nextOpenAt: null }),
    ]);
    const itemOf = async (q = '') => (JSON.parse((await list(ops(), `?limit=100${q}`)).payload).items as { productionId: string }[]).find((x) => x.productionId === p.id);
    expect(await itemOf()).toMatchObject({ eventCount: 1, addedEventCount: 1 });
    const r = await approval(ops(), p.id, { scales: before.map((e) => ({ eventId: e.eventId, scale: 'SMALL' })), placeId: PLACE });
    expect(r.statusCode, r.payload).toBe(200);
    // 승인하면 바뀐 값이 공개본이 되고 대기 값은 비워진다
    expect(await itemOf('&status=APPROVED')).toMatchObject({ eventCount: 2, addedEventCount: 0 });
    const after = JSON.parse((await detail(ops(), p.id)).payload).events as Record<string, unknown>[];
    expect(after.map((e) => [e.added, e.nextOpenAt, e.openAt])).toEqual([[false, null, openAt.toISOString()], [false, null, openAt.toISOString()]]);
  });

  test('SCR-048 상세는 판매 중지의 사유와 시각, 공연의 다른 이름과 고칠 판을 싣고, 그 판으로 다른 이름을 고친다', async () => {
    const p = production({ saleReview: 'SUSPENDED', approvedAt: new Date(NOW_MS - 86_400_000) });
    const suspendedAt = new Date(NOW_MS - 3_600_000);
    repo.productions.set(p.id, { ...repo.productions.get(p.id)!, suspendedAt, suspensionReasonCode: 'LEGAL_REQUEST', suspensionReason: '법원 결정' });
    const before = JSON.parse((await detail(ops('viewer'), p.id)).payload);
    expect(before).toMatchObject({ suspension: { reasonCode: 'LEGAL_REQUEST', reason: '법원 결정', suspendedAt: suspendedAt.toISOString() }, aliases: [], version: 1 });
    const put = await svc.http.inject({ method: 'PUT', url: `/v1/ops/productions/${p.id}/aliases`, headers: { ...ops(), 'content-type': 'application/json', 'if-match': `"${before.version}"` }, payload: JSON.stringify({ aliases: ['겨울콘'], reason: '팬이 줄여 부른다' }) });
    expect(put.statusCode, put.payload).toBe(200);
    expect(JSON.parse((await detail(ops('viewer'), p.id)).payload)).toMatchObject({ aliases: ['겨울콘'], version: 2 });
    const open = JSON.parse((await detail(ops(), production().id)).payload);
    expect(open.suspension).toBeNull();
  });

  test('S-T41 ⑤_ 목록은 기본 SUBMITTED만 상태 필터·커서·limit·오래된 순으로 주고 viewer·CS가 읽되 계좌·연락처·사업자번호를 싣지 않는다 [ASVS v5.0.0-8.2.2] [ASVS v5.0.0-8.2.3]', async () => {
    const base = NOW_MS;
    const old = production({ submittedAt: new Date(base - 3 * 3_600_000) });
    const mid = production({ submittedAt: new Date(base - 2 * 3_600_000) });
    const recent = production({ submittedAt: new Date(base - 3_600_000) });
    const rejected = production({ saleReview: 'REJECTED', submittedAt: new Date(base - 4 * 3_600_000), approvedAt: new Date(base - 5 * 3_600_000), rejectionReason: '서류 보완' });
    const approved = production({ saleReview: 'APPROVED', submittedAt: null, approvedAt: new Date(base - 6 * 3_600_000) });
    const draft = production({ saleReview: 'DRAFT' });
    const suspended = production({ saleReview: 'SUSPENDED', approvedAt: new Date(base - 7 * 3_600_000) });
    const ids: string[] = [old.id, mid.id, recent.id, rejected.id, approved.id, draft.id, suspended.id];

    const def = await list(ops('viewer'), '?limit=100');
    expect(def.statusCode).toBe(200);
    expect(def.headers['cache-control']).toBe('no-store');
    const defaults = (JSON.parse(def.payload).items as { productionId: string; status: string; submittedAt: string | null }[]).filter((x) => ids.includes(x.productionId));
    expect(defaults.map((x) => x.productionId)).toEqual([old.id, mid.id, recent.id]);
    expect(defaults.every((x) => x.status === 'SUBMITTED')).toBe(true);
    expect(defaults.every((x) => x.submittedAt !== null)).toBe(true);

    const filtered = await list(ops('cs_lead'), '?status=SUBMITTED,REJECTED,SUSPENDED&limit=100');
    expect(filtered.statusCode).toBe(200);
    const filteredIds = (JSON.parse(filtered.payload).items as { productionId: string }[]).map((x) => x.productionId);
    for (const id of [old.id, mid.id, recent.id, rejected.id, suspended.id]) expect(filteredIds).toContain(id);
    expect(filteredIds).not.toContain(approved.id);
    expect(filteredIds).not.toContain(draft.id);

    // 파트너사 하나의 판매 승인 이력(SCR-065, ADR-0679)
    const mine = await list(ops('cs_agent'), `?status=SUBMITTED,APPROVED,REJECTED,SUSPENDED&limit=100&promoterId=${TENANT}`);
    expect((JSON.parse(mine.payload).items as { promoterId: string }[]).every((x) => x.promoterId === TENANT)).toBe(true);
    expect((JSON.parse(mine.payload).items as { productionId: string }[]).map((x) => x.productionId)).toContain(approved.id);
    expect(JSON.parse((await list(ops(), `?promoterId=${randomUUID()}`)).payload).items).toEqual([]);

    // 커서: 한 번에 둘씩 넘고 다음 커서로 이어 읽는다
    const page1 = await list(ops(), '?status=SUBMITTED,REJECTED,SUSPENDED&limit=2');
    expect(page1.statusCode).toBe(200);
    const p1 = JSON.parse(page1.payload) as { items: { productionId: string }[]; nextCursor: string | null };
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).not.toBeNull();
    const page2 = await list(ops(), `?status=SUBMITTED,REJECTED,SUSPENDED&limit=2&cursor=${encodeURIComponent(p1.nextCursor!)}`);
    expect(page2.statusCode).toBe(200);
    const p2 = JSON.parse(page2.payload) as { items: { productionId: string }[] };
    expect(new Set([...p1.items, ...p2.items].map((x) => x.productionId)).size).toBe(4);

    // 역할: viewer·CS·CS 팀장은 읽고, 팬·파트너는 이 경로를 못 쓴다. viewer·CS는 승인·반려를 못 한다
    for (const role of ['viewer', 'cs_agent', 'cs_lead'] as const) expect((await list(ops(role))).statusCode, role).toBe(200);
    expect((await list({ 'x-user-id': randomUUID(), 'x-session-id': randomUUID(), 'x-user-aud': 'fan', 'x-user-scope': 'openid' })).statusCode).toBe(401);
    expect((await approval(ops('viewer'), old.id, { scales: [{ eventId: old.eventIds[0], scale: 'SMALL' }], placeId: PLACE })).statusCode).toBe(403);
    expect((await rejection(ops('cs_agent'), old.id, { reason: 'x' })).statusCode).toBe(403);

    // 목록에는 계좌번호 전체·연락처·사업자번호가 없다(판매자 상호만)
    const text = JSON.stringify(JSON.parse(def.payload));
    for (const secret of ['1002-345-678901', '홍길동', '02-1234-5678', '123-45-67890']) expect(text).not.toContain(secret);
    for (const item of JSON.parse(def.payload).items) expect(item).not.toHaveProperty('seller');

    // 잘못된 필터·커서·limit은 400이다
    expect((await list(ops(), '?status=DRAFT')).statusCode).toBe(400);
    expect((await list(ops(), '?cursor=not-a-cursor')).statusCode).toBe(400);
    expect((await list(ops(), '?limit=0')).statusCode).toBe(400);
    expect((await list(ops(), '?limit=101')).statusCode).toBe(400);
  });

  // W12-prf192: 목록 조건 오류는 invalid-query 400 '목록 조건이 올바르지 않습니다'다(openapi x-peaket-problem-types, guidelines §2).
  // 계약 쿼리 스키마를 지나는 커서는 HTTP로, 스키마가 먼저 막는 상태·limit은 저장소 앞에서 다시 보는 모듈 공개 함수로 본다.
  test('W12P-03 ① 판매 승인 목록의 잘못된 커서·limit 0·상태 DRAFT는 400 invalid-query다', async () => {
    const want = { type: `${P}invalid-query`, status: 400, title: '목록 조건이 올바르지 않습니다' };
    const r = await list(ops('viewer'), '?cursor=not-a-cursor');
    expect(r.statusCode, r.payload).toBe(400);
    expect(problem(r)).toMatchObject(want);
    const reviews = svc.app.get(OpsSaleReviews);
    await expect(reviews.list({ limit: 0 })).rejects.toMatchObject(want);
    await expect(reviews.list({ statuses: ['DRAFT'] })).rejects.toMatchObject(want);
    await expect(reviews.list({ cursor: 'not-a-cursor' })).rejects.toMatchObject(want);
  });

  test('S-T41 ⑤_ 잘못된 커서 UUID·반복 쿼리·limit 범위 밖은 400이고 500이 아니다', async () => {
    const nonUuid = Buffer.from(JSON.stringify(['2026-11-07T00:00:00.000Z', 'x'])).toString('base64url');
    const badTime = Buffer.from(JSON.stringify(['언젠가', randomUUID()])).toString('base64url');
    const repeated = Buffer.from(JSON.stringify(['2026-11-07T00:00:00.000Z', randomUUID()])).toString('base64url');
    const cases = [
      `?cursor=${nonUuid}`,
      `?cursor=${badTime}`,
      '?cursor=not-a-cursor',
      '?cursor=',
      '?status=SUBMITTED&status=REJECTED',
      `?cursor=${repeated}&cursor=${repeated}`,
      '?limit=1&limit=2',
      '?limit=0',
      '?limit=101',
      '?limit=abc',
      '?limit=1.5',
      '?unknown=1',
    ];
    for (const q of cases) {
      const r = await list(ops('viewer'), q);
      expect({ q, status: r.statusCode }).toEqual({ q, status: 400 });
    }
  });

  test('S-T41 ⑤_ 상세는 판매자 정보·회차·규모·판매 정책·수요 예측 링크를 주고 DRAFT·없는 공연은 404이며 no-store다', async () => {
    const p = production({ events: 2, rules: [general], pendingRules: [{ ...general, name: '재승인 대기 규칙' }] });
    repo.eventScales.set(p.eventIds[0]!, 'MEDIUM');
    repo.eventChanges.set(p.id, { [p.eventIds[1]!]: { perPersonLimit: 2 } });
    const d = await detail(ops('viewer'), p.id);
    expect(d.statusCode).toBe(200);
    expect(d.headers['cache-control']).toBe('no-store');
    const out = JSON.parse(d.payload) as {
      seller: Record<string, unknown>;
      events: { eventId: string; scale?: string; demandForecastPath: string }[];
      salePolicy: unknown[];
      suspensionApprovalPending: boolean;
    };
    expect(out.seller).toMatchObject({ legalName: '(주)피켓공연', representative: '대표자', phone: '02-1234-5678', businessRegNo: '123-45-67890' });
    expect(out.events).toHaveLength(2);
    expect(out.events.find((e) => e.eventId === p.eventIds[0])?.scale).toBe('MEDIUM');
    expect(out.events[0]!.demandForecastPath).toBe(`/v1/ops/events/${p.eventIds[0]}/demand-forecast`);
    expect(out.salePolicy).toEqual([{ ...general, name: '재승인 대기 규칙' }]);
    // F-07-4: 서버 값은 ops 명령 기록 조회 결과다. ops가 대기 없다고 답한 이 공연은 false이고, 회차 ID 둘을 한 번에 묻는다
    expect(suspensionCalls).toEqual([[p.eventIds[0], p.eventIds[1]]]);
    expect(out.suspensionApprovalPending).toBe(false);

    const draft = production({ saleReview: 'DRAFT' });
    expect((await detail(ops(), draft.id)).statusCode).toBe(404);
    const missing = await detail(ops(), randomUUID());
    expect(missing.statusCode).toBe(404);
    expect(missing.headers['cache-control']).toBe('no-store');
    expect(problem(missing).type).toBe(`${P}not-found`);
  });

  test('S-T41 ⑤⑫ 상세는 등록 공연장·휠체어 확인·취소 회차를 주고, 승인은 scales만으로도 되며 artistIds·aliases는 400이다', async () => {
    const p = production({ events: 2 });
    const cancelled = randomUUID();
    repo.events.set(cancelled, { id: cancelled, productionId: p.id, venueId: null, openAt: new Date(NOW_MS + 5 * 3_600_000), startsAt: new Date(NOW_MS + 5 * 86_400_000), status: 'CANCELLED' });
    repo.productions.set(p.id, { ...repo.productions.get(p.id)!, accessibleSeatingCheck: true });

    const d = await detail(ops('cs_lead'), p.id);
    expect(d.statusCode).toBe(200);
    const out = JSON.parse(d.payload) as { placeId: string | null; placeName: string | null; requestedPlace: boolean; accessibleSeatingCheck: boolean | null; events: { eventId: string; status: string }[] };
    expect(out).toMatchObject({ placeId: PLACE, placeName: '피켓홀', requestedPlace: false, accessibleSeatingCheck: true });
    expect(out.events.map((e) => e.eventId)).toContain(cancelled);
    expect(out.events.find((e) => e.eventId === cancelled)?.status).toBe('CANCELLED');

    // 검토 중인 판매자 정보 변경은 항목 이름만 싣고, 결정이 끝난 요청은 싣지 않는다(ADR-0665)
    expect(out).toMatchObject({ sellerChangeFields: [] });
    const change = { id: randomUUID(), promoterId: TENANT, changes: { items: [{ field: 'phone', newValue: '02-9999-9999' }] }, requestedAt: new Date(NOW_MS), decidedAt: null };
    repo.sellerChanges.set(TENANT, [{ ...change, status: 'IN_REVIEW' }]);
    const reviewing = await detail(ops(), p.id);
    expect(JSON.parse(reviewing.payload)).toMatchObject({ sellerChangeFields: ['phone'] });
    expect(reviewing.payload).not.toContain('02-9999-9999');
    repo.sellerChanges.set(TENANT, [{ ...change, status: 'APPLIED', decidedAt: new Date(NOW_MS) }]);
    expect(JSON.parse((await detail(ops(), p.id)).payload)).toMatchObject({ sellerChangeFields: [] });
    repo.sellerChanges.delete(TENANT);

    // 새 공연장 요청이면 placeId는 null이고 요청한 이름을 보인다
    const requested = production({ placeId: null });
    repo.productions.set(requested.id, { ...repo.productions.get(requested.id)!, requestedPlace: { name: '새 공연장', address: '서울 새로 2' } });
    const rd = JSON.parse((await detail(ops(), requested.id)).payload) as { placeId: string | null; placeName: string | null; requestedPlace: boolean };
    expect(rd).toMatchObject({ placeId: null, placeName: '새 공연장', requestedPlace: true, requestedPlaceAddress: '서울 새로 2' });

    // 승인은 placeId 없이 scales만으로 되고, 계약 밖 artistIds·aliases는 닫힌 본문이 400으로 막는다
    const noPlace = production({ events: 1 });
    expect((await approval(ops(), noPlace.id, { scales: [{ eventId: noPlace.eventIds[0], scale: 'SMALL' }] })).statusCode).toBe(200);
    const strict = production({ events: 1 });
    expect((await approval(ops(), strict.id, { scales: [{ eventId: strict.eventIds[0], scale: 'SMALL' }], artistIds: [] })).statusCode).toBe(400);
    expect((await approval(ops(), strict.id, { scales: [{ eventId: strict.eventIds[0], scale: 'SMALL' }], aliases: ['LUMEN'] })).statusCode).toBe(400);
    expect(repo.productions.get(strict.id)?.saleReview).toBe('SUBMITTED');
  });

  test('S-T41 ⑩_ 승인은 event·production·home 태그를 무효화하고 웹 재검증을 부르며, 반려는 부르지 않고 CDN·웹 실패에도 200이다', async () => {
    const before = cdn.calls.length;
    const webBefore = webHits.length;
    const p = production({ events: 2, rules: [general] });
    const r = await approval(ops('commander'), p.id, { scales: p.eventIds.map((eventId) => ({ eventId, scale: 'SMALL' })), placeId: PLACE });
    expect(r.statusCode).toBe(200);
    // HomeCacheInvalidator가 ['home']을 기존 event·production 호출과 따로 부를 수 있다(TR-02). 호출 수는 1~2만 본다.
    const calls = cdn.calls.slice(before);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(calls.length).toBeLessThanOrEqual(2);
    expect(new Set(calls.flat())).toEqual(new Set([`event:${p.eventIds[0]!.toLowerCase()}`, `event:${p.eventIds[1]!.toLowerCase()}`, `production:${p.id.toLowerCase()}`, 'home']));
    // 승인 뒤 apps/web 재검증(TR-03).
    expect(webHits.slice(webBefore)).toEqual([{ method: 'POST', url: '/internal/v1/home-cache', token: WEB_TOKEN }]);

    const p2 = production({ events: 1 });
    const afterApprove = cdn.calls.length;
    const webAfterApprove = webHits.length;
    expect((await rejection(ops(), p2.id, { reason: '공개본이 바뀌지 않는 반려' })).statusCode).toBe(200);
    expect(cdn.calls.length).toBe(afterApprove);
    expect(webHits.length).toBe(webAfterApprove);
    expect(repo.productions.get(p2.id)?.saleReview).toBe('REJECTED');

    // CDN이 실패해도 웹 재검증을 부르고 승인은 성공이다(로그만 남긴다).
    const p3 = production({ events: 1, rules: [general] });
    const webBeforeCdnFail = webHits.length;
    failCdn = true;
    try {
      expect((await approval(ops(), p3.id, { scales: [{ eventId: p3.eventIds[0], scale: 'SMALL' }], placeId: PLACE })).statusCode).toBe(200);
    } finally {
      failCdn = false;
    }
    expect(repo.productions.get(p3.id)?.saleReview).toBe('APPROVED');
    expect(webHits.length).toBe(webBeforeCdnFail + 1);

    // 웹 재검증이 500이어도 CDN 무효화를 부르고 승인은 200이다(TR-03).
    const p4 = production({ events: 1, rules: [general] });
    const cdnBeforeWebFail = cdn.calls.length;
    webStatus = 500;
    try {
      expect((await approval(ops(), p4.id, { scales: [{ eventId: p4.eventIds[0], scale: 'SMALL' }], placeId: PLACE })).statusCode).toBe(200);
    } finally {
      webStatus = 204;
    }
    expect(new Set(cdn.calls.slice(cdnBeforeWebFail).flat())).toEqual(new Set([`event:${p4.eventIds[0]!.toLowerCase()}`, `production:${p4.id.toLowerCase()}`, 'home']));
  });
});

// F-07-4 시험 담당(2026-12-03): 관제 판매 승인 목록·상세의 판매 중지·재개 승인 대기 표시(LCH-090 ④).
// ops-svc 명령 기록의 SALE_STOP·SALE_RESUME PENDING_APPROVAL을 묶어 읽어 채우고, 읽기 실패는 200+false+경고로 닫는다.
describe('LCH-090 ④ 판매 중지·재개 승인 대기 표시(F-07-4)', () => {
  test('LCH-090 ④ 상세는 대기 중인 회차가 있으면 true이고 회차 ID를 한 번에 묻는다', async () => {
    const p = production({ events: 2 });
    const cancelled = randomUUID();
    repo.events.set(cancelled, { id: cancelled, productionId: p.id, venueId: null, openAt: new Date(NOW_MS + 5 * 3_600_000), startsAt: new Date(NOW_MS + 5 * 86_400_000), status: 'CANCELLED' });
    pendingIds = new Set([p.eventIds[1]!.toLowerCase()]);

    const d = await detail(ops('viewer'), p.id);
    expect(d.statusCode).toBe(200);
    expect(JSON.parse(d.payload).suspensionApprovalPending).toBe(true);
    // 상세가 보이는 회차(취소 회차 포함)를 한 번에 묻는다. op 호출은 한 번이다
    expect(suspensionCalls).toHaveLength(1);
    expect(suspensionCalls[0]).toEqual(expect.arrayContaining([p.eventIds[0], p.eventIds[1], cancelled]));

    // 대기가 풀리면(승인·거부 뒤) 다시 읽어 false다. 상세를 읽을 때마다 ops에 한 번 묻는다
    suspensionCalls.length = 0;
    pendingIds = new Set();
    expect(JSON.parse((await detail(ops('viewer'), p.id)).payload).suspensionApprovalPending).toBe(false);
    expect(suspensionCalls).toHaveLength(1);
  });

  test('LCH-090 ④ 목록은 페이지의 회차 ID를 한 번에 묻고 공연 줄마다 대기 여부를 채우며, 내부 eventIds는 응답에 싣지 않는다 [ASVS v5.0.0-8.2.2]', async () => {
    const pending = production({ events: 2, submittedAt: new Date(NOW_MS - 2 * 3_600_000) });
    const quietOne = production({ events: 1, submittedAt: new Date(NOW_MS - 3 * 3_600_000) });
    pendingIds = new Set([pending.eventIds[1]!.toLowerCase()]);

    const l = await list(ops('operator'), '?status=SUBMITTED&limit=100');
    expect(l.statusCode).toBe(200);
    const out = JSON.parse(l.payload) as { items: { productionId: string; suspensionApprovalPending: boolean; eventIds?: unknown }[] };
    const row = (id: string) => out.items.find((x) => x.productionId === id);
    expect(row(pending.id)?.suspensionApprovalPending).toBe(true);
    expect(row(quietOne.id)?.suspensionApprovalPending).toBe(false);
    // 페이지 전체 회차 ID를 한 번에 묻는다(공연 수만큼 부르지 않는다)
    expect(suspensionCalls).toHaveLength(1);
    expect(suspensionCalls[0]).toEqual(expect.arrayContaining([...pending.eventIds, ...quietOne.eventIds]));
    for (const item of out.items) expect(item).not.toHaveProperty('eventIds');
    expect(l.payload).not.toContain('eventIds');
  });

  test('LCH-090 ④ ops 조회가 실패해도 상세·목록은 200이고 false로 닫는다(상세를 503으로 막지 않는다)', async () => {
    const p = production({ events: 2 });
    pendingFailure = new Error('ops-svc down');

    const d = await detail(ops('viewer'), p.id);
    expect(d.statusCode).toBe(200);
    expect(JSON.parse(d.payload).suspensionApprovalPending).toBe(false);
    // 실패해도 상세의 나머지 값은 그대로다
    expect(JSON.parse(d.payload).events).toHaveLength(2);

    const l = await list(ops('viewer'), '?status=SUBMITTED&limit=100');
    expect(l.statusCode).toBe(200);
    for (const item of JSON.parse(l.payload).items as { suspensionApprovalPending: boolean }[]) expect(item.suspensionApprovalPending).toBe(false);
  });
});

// F-07-7 시험 담당(2026-11-23): 관제 판매 승인 상세의 지급대행 등록 값은 payment 등록 읽기와 같다(J-T39 ⑧, ADR-0370 결정 4).
// 화면 표시(SCR-048 확인 패널)는 동결이지만 응답 값은 남는다. 결제사의 셀러 ID·파트너 ID 원문은 싣지 않고, CS 두 역할에게 정산 계좌는 null이다.
describe('J-T39 ⑧ 판매 승인 상세의 지급대행 등록 값(F-07-7)', () => {
  const payout = new RecordingPayoutRegistration();
  const repo2 = new MemoryCatalogRepository();
  const T2 = randomUUID();
  let svc2: Awaited<ReturnType<typeof createService>>;
  // 결제사 원문 ID 모양(읽기 응답에는 없지만, 구현이 다른 곳에서 섞어 넣는지 본다)
  const RAW_IDS = ['toss-seller-', 'peaket-', 'tossSellerId', 'portonePartnerId'];

  beforeAll(async () => {
    repo2.places.add(PLACE);
    repo2.placeNames.push({ id: PLACE, name: '피켓홀', address: '서울 어딘가 1', aliases: [] });
    repo2.promoters.set(T2, sellerRow(T2, '(주)스텔라엔터'));
    svc2 = await createService({
      name: 'core-svc',
      module: AppModule.register({ memory: true, catalog: repo2, payoutRegistration: payout }),
      env: { PEAKET_ENV: 'ci' },
      clock: fakeClock({ now: NOW_MS }),
      logDestination: quiet(),
      adminAuthz: identity,
    });
  });

  afterAll(async () => {
    await svc2?.close();
  });

  const submitted2 = () => {
    const id = randomUUID();
    publishLayout(repo2, id);
    repo2.productions.set(id, { id, promoterId: T2, placeId: PLACE, title: `공연-${id.slice(0, 8)}`, genre: '콘서트', saleReview: 'SUBMITTED', saleApprovedAt: null, saleSubmittedAt: new Date(NOW_MS), rejectionReason: null });
    const eventId = randomUUID();
    repo2.events.set(eventId, { id: eventId, productionId: id, venueId: null, openAt: new Date(NOW_MS + 3_600_000), startsAt: new Date(NOW_MS + 86_400_000), status: 'SCHEDULED' });
    return id;
  };
  const detail2 = (role: Parameters<typeof ops>[0], id: string) => svc2.http.inject({ method: 'GET', url: `/v1/ops/sale-reviews/${id}`, headers: identity.ops(role) });

  test('J-T39 ⑧ 상세의 payoutAccount·pgRegistration이 payment 등록 읽기와 같고 셀러·파트너 ID 원문이 없다 [ASVS v5.0.0-8.2.2] [ASVS v5.0.0-14.2.6]', async () => {
    payout.reset();
    payout.views.set(T2, readyView({ standard: 'KYC_REQUIRED', escrow: 'PENDING', payoutAccount: { bankCode: '88', last4: '4321', holdUntil: '2026-11-11T01:00:00.000Z', holderVerified: true } }));
    const id = submitted2();
    for (const role of ['operator', 'commander', 'viewer'] as const) {
      const r = await detail2(role, id);
      expect(r.statusCode, role).toBe(200);
      expect(r.headers['cache-control'], role).toBe('no-store');
      const out = JSON.parse(r.payload) as { payoutAccount: unknown; pgRegistration: unknown };
      expect(out.payoutAccount, role).toEqual({ bankCode: '88', last4: '4321', holdUntil: '2026-11-11T01:00:00.000Z', holderVerified: true });
      expect(out.pgRegistration, role).toEqual({
        tossEnabled: true,
        portoneEnabled: true,
        tossSellers: [
          { pgStore: 'STANDARD', status: 'KYC_REQUIRED' },
          { pgStore: 'ESCROW', status: 'PENDING' },
        ],
        portonePartnerRegistered: true,
        readFailed: false,
      });
      expect(RAW_IDS.filter((needle) => r.payload.includes(needle)), role).toEqual([]);
    }
    expect(payout.reads).toContain(T2);
  });

  test('J-T39 ⑧ cs_agent·cs_lead에게 payoutAccount는 null이고 pgRegistration은 그대로다 [ASVS v5.0.0-8.2.2] [ASVS v5.0.0-14.2.6]', async () => {
    payout.reset();
    payout.views.set(T2, readyView());
    const id = submitted2();
    for (const role of ['cs_agent', 'cs_lead'] as const) {
      const r = await detail2(role, id);
      expect(r.statusCode, role).toBe(200);
      const out = JSON.parse(r.payload) as { payoutAccount: unknown; pgRegistration: { tossEnabled: boolean; portonePartnerRegistered: boolean } };
      expect(out.payoutAccount, role).toBeNull();
      expect(out.pgRegistration, role).toMatchObject({ tossEnabled: true, portoneEnabled: true, portonePartnerRegistered: true });
      // 따옴표째 본다: 무작위 UUID 안의 4321에 걸리지 않게
      expect(r.payload, role).not.toContain('"4321"');
    }
  });

  test('J-T39 ⑧ 등록 읽기가 실패해도 상세는 200이고 payoutAccount null·pgRegistration은 둘 다 꺼진 모양에 읽기 실패 표시가 있다', async () => {
    payout.reset();
    payout.readError = payoutProblem('payout-dependency-unavailable', 503);
    const id = submitted2();
    const r = await detail2('operator', id);
    expect(r.statusCode).toBe(200);
    const out = JSON.parse(r.payload) as { payoutAccount: unknown; pgRegistration: unknown };
    expect(out.payoutAccount).toBeNull();
    expect(out.pgRegistration).toEqual({ tossEnabled: false, portoneEnabled: false, tossSellers: [], portonePartnerRegistered: false, readFailed: true });
  });
});
