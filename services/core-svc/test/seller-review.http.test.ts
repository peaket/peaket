// F-07-9 T1(남은 T2): 판매자 정보 변경 요청의 운영자 검토 HTTP 경로.
// SCR-065 판매자 정보 탭이 읽는 OpsPromoterDetail.pendingSellerChange와 결정 경로를 메모리 저장소로 본다.
// J-T45 ①③(F-07-9-partner-result, ADR-0460): 반려 사유 범주의 422·400과 처음 저장한 범주, 감사 본문 여섯 칸.
// 경계: 7항목 반영·반려 무변경·같은 결정 멱등·다른 결정 409·역할 403·없는 요청/다른 파트너 404·사유 422·감사 로그·계좌 미노출.
import 'reflect-metadata';
import { createService, fakeClock, ProblemError } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import type { OpsApprovalClient } from '../src/modules/catalog/index.js';
import type { SellerChangeAuditSink } from '../src/modules/catalog/domain/promoter-ports.js';
import type { SellerChangeAuditRecord } from '../src/modules/catalog/domain/seller-change-audit.js';
import { FakeIdentity, logSinkUnit, NOW_MS } from './support.js';
import { RecordingPayoutRegistration } from './payout-registration-double.js';

class NoApprovals implements OpsApprovalClient {
  async createContractTermsChange(): Promise<never> {
    throw new ProblemError({ type: 'dependency-unavailable', status: 503, title: '시험에서는 부르지 않는다' });
  }
}

/** ops 감사 받기의 짝 대역: 늘 받고(202 accepted:true) 본문만 남긴다. 거절·무응답은 seller-change-audit.http.test.ts가 본다 */
class RecordingAuditSink implements SellerChangeAuditSink {
  readonly records: SellerChangeAuditRecord[] = [];
  async send(record: SellerChangeAuditRecord): Promise<void> {
    this.records.push(structuredClone(record));
  }
}

const identity = new FakeIdentity();
const audit = new RecordingAuditSink();
const clock = fakeClock({ now: NOW_MS });
const repo = new MemoryCatalogRepository();
const logs = logSinkUnit();
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'core-svc-seller-review',
    module: AppModule.register({ memory: true, catalog: repo, opsApprovals: new NoApprovals(), payoutRegistration: new RecordingPayoutRegistration(), sellerChangeAuditSink: audit }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: logs.stream,
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});
beforeEach(() => {
  repo.promoters.clear();
  repo.promoterContracts.clear();
  repo.sellerChanges.clear();
  repo.sellerNames.clear();
  audit.records.length = 0;
});

const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const withJson = (h: Record<string, string>): Record<string, string> => ({ ...h, 'content-type': 'application/json' });
const withJsonKey = (h: Record<string, string>): Record<string, string> => ({ ...withJson(h), 'idempotency-key': randomUUID() });

const PROMOTER = (legalName = '(주)피켓공연') => ({
  legalName,
  business: { businessRegNo: '123-45-67891', representative: '김대표', address: '서울시 마포구 어딘가 1', phone: '02-0000-0001', email: 'seller@example.test', mailOrderReportNo: '2026-서울-0001', isVerified: false },
  commissionRateBp: 1000,
  guaranteeRateBp: 1000,
  guaranteeKind: 'DEPOSIT' as const,
});

/** 관제 등록으로 파트너 하나와 첫 계약을 만든 뒤, 판매자 7항목을 이 시험의 값으로 맞춘다. */
async function createPromoter(legalName = '(주)피켓공연'): Promise<string> {
  const r = await svc.http.inject({ method: 'POST', url: '/v1/ops/promoters', headers: withJsonKey(identity.ops('operator')), payload: JSON.stringify(PROMOTER(legalName)) });
  expect(r.statusCode).toBe(201);
  const id = json(r).promoterId as string;
  const p = repo.promoters.get(id);
  if (!p) throw new Error('등록한 파트너가 메모리에 없다');
  p.representative = '김대표';
  p.address = '서울시 마포구 어딘가 1';
  p.phone = '02-0000-0001';
  p.email = 'seller@example.test';
  p.businessRegNo = '123-45-67890';
  p.mailOrderReportNo = '2026-서울-0001';
  return id;
}

const changeBody = (over: Record<string, unknown> = {}) => ({
  changes: [
    { field: 'legalName', newValue: '(주)피켓공연 새이름' },
    { field: 'representative', newValue: '박대표' },
    { field: 'address', newValue: '서울시 성동구 새 주소 2' },
    { field: 'phone', newValue: '02-1111-2222' },
    { field: 'email', newValue: 'new-seller@example.test' },
    { field: 'businessRegNo', newValue: '111-22-33333' },
    { field: 'mailOrderReportNo', newValue: '2026-서울-9999' },
  ],
  evidenceRef: '사업자등록증 2026-12',
  ...over,
});

async function requestChange(promoterId: string, body = changeBody()): Promise<{ statusCode: number; payload: string; requestId: string }> {
  const r = await svc.http.inject({
    method: 'POST',
    url: '/v1/partner/seller-profile/change-requests',
    headers: { ...identity.partner(promoterId), 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    payload: JSON.stringify(body),
  });
  return { statusCode: r.statusCode, payload: r.payload, requestId: (json(r).requestId as string | undefined) ?? '' };
}

const decide = (promoterId: string, requestId: string, body: Record<string, unknown>, role: 'operator' | 'commander' | 'cs_agent' | 'cs_lead' | 'viewer' = 'operator', header = identity.ops(role)) =>
  svc.http.inject({
    method: 'POST',
    url: `/v1/ops/promoters/${promoterId}/seller-profile-change-decisions/${requestId}`,
    headers: withJson(header),
    payload: JSON.stringify(body),
  });

const detail = (promoterId: string, role: 'operator' | 'commander' | 'cs_agent' | 'cs_lead' = 'operator') =>
  svc.http.inject({ method: 'GET', url: `/v1/ops/promoters/${promoterId}`, headers: identity.ops(role) });
const partnerProfile = (promoterId: string) => svc.http.inject({ method: 'GET', url: '/v1/partner/seller-profile', headers: identity.partner(promoterId) });

const auditLines = () => logs.lines().filter((l) => l.event === 'seller_profile_change_decided');

describe('F-07-9 T1-01 판매자 정보 변경 요청 읽기(파트너·관제)', () => {
  test('F-07-9 T1-01_검토_중_요청은_바꿀_값과_근거_서류를_pendingSellerChange로_준다', async () => {
    const promoterId = await createPromoter();
    const accepted = await requestChange(promoterId);
    expect(accepted.statusCode).toBe(202);

    const mine = await partnerProfile(promoterId);
    expect(mine.statusCode).toBe(200);
    expect(json(mine).pendingSellerChange).toMatchObject({
      requestId: accepted.requestId,
      status: 'IN_REVIEW',
      identityReviewRequired: true,
      evidenceRef: '사업자등록증 2026-12',
    });
    expect((json(mine).pendingSellerChange as { changes: { field: string; newValue: string }[] }).changes).toHaveLength(7);

    const ops = await detail(promoterId);
    expect(ops.statusCode).toBe(200);
    expect(json(ops).pendingSellerChange).toMatchObject({ requestId: accepted.requestId, status: 'IN_REVIEW', evidenceRef: '사업자등록증 2026-12' });
    // CS도 판매자 정보와 검토 대기 요청을 읽는다(읽기 전용)
    expect(json(await detail(promoterId, 'cs_lead')).pendingSellerChange).toMatchObject({ requestId: accepted.requestId });
  });
});

describe('F-07-9 T1-02 승인은 7항목을 반영하고 반려는 바꾸지 않는다', () => {
  test('F-07-9 T1-02_APPLIED는_promoter_7항목과_파트너_응답을_갱신하고_대기_요청을_지운다', async () => {
    const promoterId = await createPromoter();
    const requested = await requestChange(promoterId);
    const r = await decide(promoterId, requested.requestId, { decision: 'APPLIED', reason: '  사업자등록증과 대조했습니다  ' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(json(r)).toMatchObject({
      promoterId,
      requestId: requested.requestId,
      status: 'APPLIED',
      reason: '사업자등록증과 대조했습니다',
      fields: ['legalName', 'representative', 'address', 'phone', 'email', 'businessRegNo', 'mailOrderReportNo'],
    });
    expect((json(r).seller as Record<string, unknown>).legalName).toBe('(주)피켓공연 새이름');

    const after = await detail(promoterId);
    expect(json(after).pendingSellerChange).toBeNull();
    expect(json(after).seller).toMatchObject({ legalName: '(주)피켓공연 새이름', representative: '박대표', email: 'new-seller@example.test' });
    expect(json(after).legalName).toBe('(주)피켓공연 새이름');

    const partner = await partnerProfile(promoterId);
    expect(json(partner).pendingChange).toBeNull();
    expect(json(partner).pendingSellerChange).toBeNull();
    expect(json(partner).seller).toMatchObject({ legalName: '(주)피켓공연 새이름', businessRegNo: '111-22-33333' });
  });

  test('F-07-9 T1-03_REJECTED는_값을_바꾸지_않고_사유를_남긴다', async () => {
    const promoterId = await createPromoter();
    const requested = await requestChange(promoterId, changeBody({ changes: [{ field: 'phone', newValue: '02-9999-0000' }] }));
    const r = await decide(promoterId, requested.requestId, { decision: 'REJECTED', reason: '사업자등록증이 확인되지 않았습니다', reasonCategory: 'EVIDENCE_MISSING' });
    expect(r.statusCode).toBe(200);
    expect(json(r)).toMatchObject({ status: 'REJECTED', fields: [], reason: '사업자등록증이 확인되지 않았습니다', reasonCategory: 'EVIDENCE_MISSING' });
    const after = await detail(promoterId);
    expect(json(after).seller).toMatchObject({ phone: '02-0000-0001' });
    expect(json(after).pendingSellerChange).toBeNull();
  });

  test('F-07-9 T1-03_상호만_바꾼_승인도_갱신된_seller_객체를_준다', async () => {
    const promoterId = await createPromoter();
    const requested = await requestChange(promoterId, changeBody({ changes: [{ field: 'legalName', newValue: '(주)상호만바꿈' }] }));
    const r = await decide(promoterId, requested.requestId, { decision: 'APPLIED', reason: '상호만 대조' });
    expect(r.statusCode).toBe(200);
    expect(json(r).seller).toMatchObject({ legalName: '(주)상호만바꿈', representative: '김대표' });
  });
});

describe('F-07-9 T1-04 멱등·동시 결정·이미 결정된 요청', () => {
  test('F-07-9 T1-04_같은_결정_재요청은_처음_시각·사유로_같은_200이다', async () => {
    const promoterId = await createPromoter();
    const requested = await requestChange(promoterId);
    const first = await decide(promoterId, requested.requestId, { decision: 'APPLIED', reason: '처음 사유' });
    expect(first.statusCode).toBe(200);
    const again = await decide(promoterId, requested.requestId, { decision: 'APPLIED', reason: '다른 사유로 다시 보냄' });
    expect(again.statusCode).toBe(200);
    expect(json(again)).toMatchObject({ status: 'APPLIED', decidedAt: json(first).decidedAt, reason: '처음 사유', fields: json(first).fields });
  });

  test('F-07-9 T1-04_다른_결정은_409이고_같은_결정을_동시에_보내도_한_번만_바꾼다', async () => {
    const promoterId = await createPromoter();
    const requested = await requestChange(promoterId);
    const [a, b] = await Promise.all([
      decide(promoterId, requested.requestId, { decision: 'APPLIED', reason: '승인' }),
      decide(promoterId, requested.requestId, { decision: 'APPLIED', reason: '승인' }),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(json(a).decidedAt).toBe(json(b).decidedAt);
    expect((await decide(promoterId, requested.requestId, { decision: 'REJECTED', reason: '반려' })).statusCode).toBe(409);
    const conflict = await decide(promoterId, requested.requestId, { decision: 'REJECTED', reason: '반려' });
    expect(json(conflict)).toMatchObject({ status: 409, type: 'https://peaket.example/problems/seller-change-decided' });
  });
});

describe('F-07-9 T1-05 권한·없는 요청·사유 경계', () => {
  test('F-07-9 T1-05_operator와_commander만_결정하고_CS·viewer는_403이다', async () => {
    const promoterId = await createPromoter();
    const requested = await requestChange(promoterId);
    for (const role of ['cs_agent', 'cs_lead', 'viewer'] as const) {
      const r = await decide(promoterId, requested.requestId, { decision: 'APPLIED', reason: '승인' }, role);
      expect(r.statusCode).toBe(403);
    }
    expect((await decide(promoterId, requested.requestId, { decision: 'APPLIED', reason: '승인' }, 'commander')).statusCode).toBe(200);
  });

  test('F-07-9 T1-05_없는_요청과_다른_파트너의_요청은_같은_404다', async () => {
    const a = await createPromoter('(주)에이');
    const b = await createPromoter('(주)비');
    const requested = await requestChange(b);
    expect((await decide(a, requested.requestId, { decision: 'APPLIED', reason: '승인' })).statusCode).toBe(404);
    expect((await decide(a, randomUUID(), { decision: 'APPLIED', reason: '승인' })).statusCode).toBe(404);
  });

  test('F-07-9 T1-05_사유가_공백이면_422이고_500자를_넘으면_400이며_결정하지_않는다', async () => {
    const promoterId = await createPromoter();
    const requested = await requestChange(promoterId);
    const blank = await decide(promoterId, requested.requestId, { decision: 'APPLIED', reason: '   ' });
    expect(blank.statusCode).toBe(422);
    expect(json(blank)).toMatchObject({ type: 'https://peaket.example/problems/seller-change-reason-required' });
    expect((await decide(promoterId, requested.requestId, { decision: 'APPLIED', reason: '가'.repeat(501) })).statusCode).toBe(400);
    expect(json(await detail(promoterId)).pendingSellerChange).not.toBeNull();
  });
});

describe('F-07-9 T1-06 감사 로그와 민감정보', () => {
  test('F-07-9 T1-06_결정_로그는_행위자·사유·바뀐_칸의_전후_값을_남기고_계좌번호는_없다', async () => {
    const promoterId = await createPromoter();
    const requested = await requestChange(promoterId, changeBody({ changes: [{ field: 'phone', newValue: '02-1111-2222' }] }));
    const r = await decide(promoterId, requested.requestId, { decision: 'APPLIED', reason: '전화번호 대조' });
    expect(r.statusCode).toBe(200);
    const line = auditLines().at(-1);
    expect(line).toMatchObject({
      event: 'seller_profile_change_decided',
      promoterId,
      requestId: requested.requestId,
      decision: 'APPLIED',
      reviewerAccountId: expect.any(String),
      reviewerRole: 'operator',
      reason: '전화번호 대조',
      changes: [{ field: 'phone', from: '02-0000-0001', to: '02-1111-2222' }],
    });
    expect(JSON.stringify(line)).not.toMatch(/accountNumber|account_number|계좌번호/);
    expect(JSON.stringify(json(r))).not.toMatch(/accountNumber|account_number|계좌번호/);
    expect(JSON.stringify(await detail(promoterId).then(json))).not.toMatch(/accountNumber|account_number|계좌번호/);
  });
});

// ---- 반려 사유 범주(F-07-9-partner-result, settlement §13 J-T45 ①③, ADR-0460) ----

/** settlement §6 표의 다섯 코드 */
const CATEGORIES = ['EVIDENCE_MISSING', 'EVIDENCE_MISMATCH', 'REGISTRY_MISMATCH', 'DIFFERENT_BUSINESS', 'OTHER'];

describe('J-T45 ① 반려의 사유 범주(HTTP)', () => {
  test.each([
    ['범주 없는 반려', { decision: 'REJECTED', reason: '반려' }, 422],
    ['범주를 붙인 승인', { decision: 'APPLIED', reason: '승인', reasonCategory: 'OTHER' }, 422],
    ['목록 밖 범주', { decision: 'REJECTED', reason: '반려', reasonCategory: 'FRAUD' }, 400],
    ['소문자 범주', { decision: 'REJECTED', reason: '반려', reasonCategory: 'other' }, 400],
    ['빈 글자 범주', { decision: 'REJECTED', reason: '반려', reasonCategory: '' }, 400],
    ['범주 여러 개', { decision: 'REJECTED', reason: '반려', reasonCategory: ['OTHER'] }, 400],
  ])('J-T45 ① 잘못된 결정(%s)은 거절되고 요청은 검토 중 그대로이며 감사 기록과 결정 로그가 없다 [ASVS v5.0.0-2.2.1]', async (_name, bodyOf, status) => {
    const promoterId = await createPromoter();
    const requested = await requestChange(promoterId);
    const logged = auditLines().length;

    const r = await decide(promoterId, requested.requestId, bodyOf);
    expect(r.statusCode).toBe(status);
    if (status === 422) expect(json(r)).toMatchObject({ status: 422, type: 'https://peaket.example/problems/seller-change-category-invalid' });

    const after = json(await detail(promoterId));
    expect(after.pendingSellerChange).toMatchObject({ requestId: requested.requestId, status: 'IN_REVIEW' });
    expect(after.seller).toMatchObject({ legalName: '(주)피켓공연', representative: '김대표' });
    expect(audit.records).toEqual([]);
    expect(auditLines()).toHaveLength(logged);
    // 거절된 뒤에도 바른 범주로 결정할 수 있다
    expect((await decide(promoterId, requested.requestId, { decision: 'REJECTED', reason: '반려', reasonCategory: 'OTHER' })).statusCode).toBe(200);
  });

  test.each(CATEGORIES)('J-T45 ① 범주 %s로 반려하면 응답·결정 로그·파트너 조회에 그 범주가 남고 감사 본문은 여섯 칸 그대로다', async (reasonCategory) => {
    const promoterId = await createPromoter();
    const requested = await requestChange(promoterId);
    const r = await decide(promoterId, requested.requestId, { decision: 'REJECTED', reason: '확인이 되지 않습니다', reasonCategory });
    expect(r.statusCode).toBe(200);
    expect(json(r)).toMatchObject({ requestId: requested.requestId, status: 'REJECTED', reason: '확인이 되지 않습니다', reasonCategory, fields: [] });
    expect(auditLines().at(-1)).toMatchObject({ requestId: requested.requestId, decision: 'REJECTED', reasonCategory });
    expect(json(await partnerProfile(promoterId)).lastDecision).toMatchObject({ requestId: requested.requestId, status: 'REJECTED', reasonCategory });

    // ops 감사 본문의 칸은 그대로다(ADR-0460 결정 6, J-T43 ②). 범주는 싣지 않는다
    expect(audit.records).toHaveLength(1);
    expect(Object.keys(audit.records[0]!.payload).sort()).toEqual(['actorAccountId', 'decision', 'fields', 'identityReviewRequired', 'promoterId', 'reasonSha256']);
    expect(JSON.stringify(audit.records[0])).not.toContain(reasonCategory);
  });

  test('J-T45 ① 승인 응답과 결정 로그의 범주는 null이다', async () => {
    const promoterId = await createPromoter();
    const requested = await requestChange(promoterId);
    const r = await decide(promoterId, requested.requestId, { decision: 'APPLIED', reason: '서류와 대조했습니다' });
    expect(r.statusCode).toBe(200);
    expect(json(r)).toHaveProperty('reasonCategory', null);
    expect(auditLines().at(-1)).toMatchObject({ requestId: requested.requestId, decision: 'APPLIED', reasonCategory: null });
  });
});

describe('J-T45 ③ 같은 반려를 다시 보내거나 두 반려가 겹친다(HTTP)', () => {
  test('J-T45 ③ 다른 범주로 다시 반려해도 처음 저장한 범주·시각·글을 답하고 파트너가 보는 값도 그대로다', async () => {
    const promoterId = await createPromoter();
    const requested = await requestChange(promoterId);
    const first = await decide(promoterId, requested.requestId, { decision: 'REJECTED', reason: '처음 글', reasonCategory: 'EVIDENCE_MISMATCH' });
    expect(first.statusCode).toBe(200);
    clock.advance(60_000);

    const again = await decide(promoterId, requested.requestId, { decision: 'REJECTED', reason: '다른 글', reasonCategory: 'OTHER' }, 'commander');
    expect(again.statusCode).toBe(200);
    expect(json(again)).toMatchObject({ status: 'REJECTED', decidedAt: json(first).decidedAt, reason: '처음 글', reasonCategory: 'EVIDENCE_MISMATCH' });
    // 이전 판 콘솔이 범주 없이 다시 보낸 같은 반려도 200이다
    const old = await decide(promoterId, requested.requestId, { decision: 'REJECTED', reason: '다른 글' });
    expect(old.statusCode).toBe(200);
    expect(json(old)).toMatchObject({ decidedAt: json(first).decidedAt, reasonCategory: 'EVIDENCE_MISMATCH' });
    expect(json(await partnerProfile(promoterId)).lastDecision).toMatchObject({ requestId: requested.requestId, decidedAt: json(first).decidedAt, reasonCategory: 'EVIDENCE_MISMATCH' });
    expect(audit.records).toHaveLength(1);
  });

  test('J-T45 ③ 서로 다른 범주의 반려 둘을 함께 보내면 범주는 하나만 남고 두 응답이 같다', async () => {
    const promoterId = await createPromoter();
    const requested = await requestChange(promoterId);
    const [a, b] = await Promise.all([
      decide(promoterId, requested.requestId, { decision: 'REJECTED', reason: '글 하나', reasonCategory: 'EVIDENCE_MISSING' }),
      decide(promoterId, requested.requestId, { decision: 'REJECTED', reason: '글 둘', reasonCategory: 'REGISTRY_MISMATCH' }),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    const kept = (json(await partnerProfile(promoterId)).lastDecision as { reasonCategory: string }).reasonCategory;
    expect(['EVIDENCE_MISSING', 'REGISTRY_MISMATCH']).toContain(kept);
    expect([json(a).reasonCategory, json(b).reasonCategory]).toEqual([kept, kept]);
    expect(json(a).decidedAt).toBe(json(b).decidedAt);
  });
});

// ---- 구현 리뷰 IR-02·IR-03(계획 §3.6, settlement §13 J-T45 ③, ADR-0460 결정 5) ----

describe('J-T45 ③ 이미 결정된 요청의 409(HTTP)', () => {
  const FIELDS = ['decidedStatus', 'decidedReasonCategory'];

  test('J-T45 ③ 다른 상태로 이미 결정된 409에는 저장된 상태와 범주만 실린다 [ASVS v5.0.0-8.2.3]', async () => {
    const cases = [
      { first: { decision: 'APPLIED', reason: '처음 내부 글' }, second: { decision: 'REJECTED', reason: '나중 글', reasonCategory: 'OTHER' }, stored: { decidedStatus: 'APPLIED', decidedReasonCategory: null } },
      { first: { decision: 'REJECTED', reason: '처음 내부 글', reasonCategory: 'EVIDENCE_MISMATCH' }, second: { decision: 'APPLIED', reason: '나중 글' }, stored: { decidedStatus: 'REJECTED', decidedReasonCategory: 'EVIDENCE_MISMATCH' } },
    ];
    for (const { first, second, stored } of cases) {
      const promoterId = await createPromoter();
      const { requestId } = await requestChange(promoterId);
      const decider = identity.ops('operator');
      expect((await decide(promoterId, requestId, first, 'operator', decider)).statusCode).toBe(200);

      const conflict = await decide(promoterId, requestId, second, 'commander');
      expect(conflict.statusCode).toBe(409);
      expect(json(conflict)).toMatchObject({ status: 409, type: 'https://peaket.example/problems/seller-change-decided', ...stored });
      expect(conflict.payload).not.toContain('처음 내부 글');
      expect(conflict.payload).not.toContain(decider['x-user-id']);
      // 공용 칸과 위의 둘 말고는 싣지 않는다
      const common = ['type', 'title', 'status', 'detail', 'instance', 'traceId'];
      expect(Object.keys(json(conflict)).filter((k) => !common.includes(k)).sort()).toEqual([...FIELDS].sort());
    }
  });

  test('J-T45 ③ 권한 403·없는 요청 404·범주 422에는 저장된 결정 칸이 없다', async () => {
    const promoterId = await createPromoter();
    const { requestId } = await requestChange(promoterId);
    const invalid = await decide(promoterId, requestId, { decision: 'REJECTED', reason: '반려' });
    expect((await decide(promoterId, requestId, { decision: 'REJECTED', reason: '반려', reasonCategory: 'OTHER' })).statusCode).toBe(200);
    const role = await decide(promoterId, requestId, { decision: 'APPLIED', reason: '승인' }, 'cs_lead');
    const missing = await decide(promoterId, randomUUID(), { decision: 'APPLIED', reason: '승인' });
    expect([invalid.statusCode, role.statusCode, missing.statusCode]).toEqual([422, 403, 404]);
    for (const r of [invalid, role, missing]) for (const field of FIELDS) expect(json(r)).not.toHaveProperty(field);
  });
});

describe('J-T45 ②③ 서버가 모르는 저장 범주(HTTP)', () => {
  test('J-T45 ②③ 서버가 모르는 저장 범주로도 조회와 되풀이가 200이다', async () => {
    const promoterId = await createPromoter();
    const { requestId } = await requestChange(promoterId);
    // 요청으로 받는 값은 여전히 정해 둔 다섯뿐이다 [ASVS v5.0.0-2.2.1]
    expect((await decide(promoterId, requestId, { decision: 'REJECTED', reason: '반려', reasonCategory: 'NEW_CATEGORY' })).statusCode).toBe(400);
    expect((await decide(promoterId, requestId, { decision: 'REJECTED', reason: '반려', reasonCategory: 'OTHER' })).statusCode).toBe(200);
    // 범주를 늘린 새 판이 저장한 행을 흉내 낸다
    const stored = repo.sellerChanges.get(promoterId)?.find((c) => c.id === requestId);
    if (!stored) throw new Error('결정한 요청이 메모리에 없다');
    stored.decisionReasonCategory = 'NEW_CATEGORY';

    const profile = await partnerProfile(promoterId);
    expect(profile.statusCode).toBe(200);
    expect(json(profile).lastDecision).toMatchObject({ requestId, status: 'REJECTED', reasonCategory: 'NEW_CATEGORY' });
    const again = await decide(promoterId, requestId, { decision: 'REJECTED', reason: '반려', reasonCategory: 'OTHER' });
    expect(again.statusCode).toBe(200);
    expect(json(again)).toMatchObject({ requestId, status: 'REJECTED', reasonCategory: 'NEW_CATEGORY' });
    const conflict = await decide(promoterId, requestId, { decision: 'APPLIED', reason: '승인' });
    expect(conflict.statusCode).toBe(409);
    expect(json(conflict)).toMatchObject({ decidedStatus: 'REJECTED', decidedReasonCategory: 'NEW_CATEGORY' });
  });
});
