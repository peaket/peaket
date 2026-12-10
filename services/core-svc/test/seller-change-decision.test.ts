// F-07-9 남은 T2: 판매자 정보 변경 요청의 운영자 검토(APPLIED/REJECTED) 판정.
// 공개 계약(openapi)에 검토 경로가 아직 없어 받는 층·저장소는 붙이지 않았고, 전이 규칙만 순수 함수로 본다.
// 권한(operator·commander), 사유 필수, 한 번만 결정, 같은 결정 재요청의 멱등, APPLIED의 7항목 덮기를 확인한다.
import { describe, expect, test } from 'vitest';
import { planSellerChangeDecision, sellerChangeSummary, type SellerChangeDecisionInput } from '../src/modules/catalog/domain/seller-profile.js';
import type { SellerRow } from '../src/modules/catalog/domain/event-detail.js';

const NOW = new Date('2026-12-02T03:00:00.000Z');
const DECIDED_AT = new Date('2026-12-01T09:30:00.000Z');

const current: SellerRow = {
  legalName: '(주)피켓공연',
  representative: '김대표',
  address: '서울시 마포구 어딘가 1',
  phone: '02-0000-0001',
  email: 'seller@example.test',
  businessRegNo: '123-45-67890',
  mailOrderReportNo: '2026-서울-0001',
  exemptionBasis: null,
};

const changes = {
  items: [
    { field: 'legalName', newValue: '  (주)피켓공연 새이름  ' },
    { field: 'representative', newValue: '박대표' },
    { field: 'address', newValue: '서울시 성동구 새 주소 2' },
    { field: 'phone', newValue: '02-1111-2222' },
    { field: 'email', newValue: 'new-seller@example.test' },
    { field: 'businessRegNo', newValue: '111-22-33333' },
    { field: 'mailOrderReportNo', newValue: '2026-서울-9999' },
  ],
  evidenceRef: '사업자등록증 2026-12',
};

const input = (over: Partial<SellerChangeDecisionInput> = {}): SellerChangeDecisionInput => ({
  requestId: '0190f3a1-0000-7000-8000-000000000001',
  status: 'IN_REVIEW',
  changes,
  current,
  decision: 'APPLIED',
  reason: '  사업자등록증과 대조했습니다  ',
  reviewer: { accountId: 'admin-1', role: 'operator' },
  now: NOW,
  ...over,
});

const problemOf = (fn: () => unknown): { type: string; status: number } => {
  try {
    fn();
  } catch (e) {
    return e as { type: string; status: number };
  }
  throw new Error('오류가 나지 않았다');
};

describe('F-07-9 T2-01 판매자 정보 변경 검토 — APPLIED는 promoter 7항목을 덮는다', () => {
  test('F-07-9 T2-01_승인하면_7항목이_새_값으로_바뀌고_면제_근거는_그대로다', () => {
    const out = planSellerChangeDecision(input());
    expect(out.kind).toBe('decided');
    expect(out.status).toBe('APPLIED');
    expect(out.decidedAt).toEqual(NOW);
    expect(out.reason).toBe('사업자등록증과 대조했습니다');
    expect(out.fields).toEqual(['legalName', 'representative', 'address', 'phone', 'email', 'businessRegNo', 'mailOrderReportNo']);
    expect(out.patch).toEqual({
      legalName: '(주)피켓공연 새이름',
      representative: '박대표',
      address: '서울시 성동구 새 주소 2',
      phone: '02-1111-2222',
      email: 'new-seller@example.test',
      businessRegNo: '111-22-33333',
      mailOrderReportNo: '2026-서울-9999',
    });
    expect(out.seller).toMatchObject(out.patch);
    // 바꾸지 않은 칸(면제 근거)은 지금 값을 그대로 쓴다
    expect(out.seller.exemptionBasis).toBeNull();
    // 지금 값은 덮어쓰지 않고 결과로만 준다(저장소가 patch를 쓴다)
    expect(current.legalName).toBe('(주)피켓공연');
  });

  test('F-07-9 T2-02_일부_항목만_바꾸면_그_칸만_덮는다', () => {
    const out = planSellerChangeDecision(input({ changes: { items: [{ field: 'phone', newValue: '02-9999-0000' }] } }));
    expect(out.fields).toEqual(['phone']);
    expect(out.patch).toEqual({ phone: '02-9999-0000' });
    expect(out.seller).toEqual({ ...current, phone: '02-9999-0000' });
  });
});

describe('F-07-9 T2-03 검토 권한과 사유', () => {
  test('F-07-9 T2-03_operator와_commander만_결정하고_CS·viewer는_403이다', () => {
    for (const role of ['operator', 'commander']) {
      expect(planSellerChangeDecision(input({ reviewer: { accountId: 'admin-1', role } })).status).toBe('APPLIED');
    }
    for (const role of ['cs_agent', 'cs_lead', 'viewer', 'partner_admin', '']) {
      const p = problemOf(() => planSellerChangeDecision(input({ reviewer: { accountId: 'admin-1', role } })));
      expect(p).toMatchObject({ type: 'seller-review-role-required', status: 403 });
    }
  });

  test('F-07-9 T2-04_사유가_비었거나_500자를_넘으면_422이고_공백은_지운다', () => {
    for (const reason of ['', '   ', '\n\t']) {
      const p = problemOf(() => planSellerChangeDecision(input({ reason })));
      expect(p).toMatchObject({ type: 'seller-change-reason-required', status: 422 });
    }
    expect(problemOf(() => planSellerChangeDecision(input({ reason: '가'.repeat(501) })))).toMatchObject({ type: 'seller-change-reason-required', status: 422 });
    expect(planSellerChangeDecision(input({ reason: '가'.repeat(500) })).reason).toHaveLength(500);
    expect(planSellerChangeDecision(input({ reason: '  앞뒤 공백  ' })).reason).toBe('앞뒤 공백');
  });

  test('F-07-9 T2-05_반려도_사유가_필수이고_7항목을_바꾸지_않는다', () => {
    const out = planSellerChangeDecision(input({ decision: 'REJECTED', reason: '사업자등록증이 확인되지 않았습니다' }));
    expect(out).toMatchObject({ kind: 'decided', status: 'REJECTED', fields: [], patch: {} });
    expect(out.seller).toEqual(current);
    expect(problemOf(() => planSellerChangeDecision(input({ decision: 'REJECTED', reason: ' ' })))).toMatchObject({ type: 'seller-change-reason-required', status: 422 });
  });
});

describe('F-07-9 T2-06 한 번만 결정하고 같은 결정은 멱등이다', () => {
  test('F-07-9 T2-06_같은_결정을_다시_받으면_처음_결정_시각과_같은_결과를_준다', () => {
    const first = planSellerChangeDecision(input());
    const retry = planSellerChangeDecision(input({ status: 'APPLIED', decidedAt: DECIDED_AT, current: { ...current, ...first.patch } }));
    expect(retry.kind).toBe('already');
    expect(retry.status).toBe('APPLIED');
    expect(retry.decidedAt).toEqual(DECIDED_AT);
    expect(retry.fields).toEqual(first.fields);
    expect(retry.patch).toEqual(first.patch);
    // 재요청 시점의 promoter 값(이미 새 값)을 그대로 답한다
    expect(retry.seller.legalName).toBe('(주)피켓공연 새이름');
  });

  test('F-07-9 T2-06_같은_결정의_재요청은_처음_저장한_사유를_그대로_준다', () => {
    const retry = planSellerChangeDecision(input({ status: 'APPLIED', decidedAt: DECIDED_AT, decidedReason: '처음 저장한 사유', reason: '다른 사유로 다시 보냄' }));
    expect(retry).toMatchObject({ kind: 'already', status: 'APPLIED', reason: '처음 저장한 사유', decidedAt: DECIDED_AT });
  });

  test('F-07-9 T2-06_반려를_다시_받아도_멱등이고_APPLIED로_뒤집을_수_없다', () => {
    const retry = planSellerChangeDecision(input({ decision: 'REJECTED', status: 'REJECTED', decidedAt: DECIDED_AT }));
    expect(retry).toMatchObject({ kind: 'already', status: 'REJECTED', decidedAt: DECIDED_AT, fields: [], patch: {} });
    expect(problemOf(() => planSellerChangeDecision(input({ status: 'REJECTED', decision: 'APPLIED' })))).toMatchObject({ type: 'seller-change-decided', status: 409 });
    expect(problemOf(() => planSellerChangeDecision(input({ status: 'APPLIED', decision: 'REJECTED' })))).toMatchObject({ type: 'seller-change-decided', status: 409 });
  });

  test('F-07-9 T2-06_검토_중이_아닌_모르는_상태는_409로_닫는다', () => {
    expect(problemOf(() => planSellerChangeDecision(input({ status: 'CANCELLED' })))).toMatchObject({ type: 'seller-change-decided', status: 409 });
  });
});

describe('F-07-9 T2-07 저장된 요청의 모양을 다시 본다', () => {
  test('F-07-9 T2-07_항목이_없거나_모양이_깨진_요청은_결정하지_않는다', () => {
    for (const broken of [null, {}, { items: [] }, { items: [{ field: 'unknownField', newValue: '값' }] }, { items: [{ field: 'phone', newValue: '' }] }]) {
      const p = problemOf(() => planSellerChangeDecision(input({ changes: broken })));
      expect(p.status).toBe(422);
    }
    expect(problemOf(() => planSellerChangeDecision(input({ changes: { items: [{ field: 'phone', newValue: '9'.repeat(31) }] } })))).toMatchObject({
      type: 'seller-change-invalid',
      status: 422,
    });
  });

  test('F-07-9 T2-07_같은_항목이_두_번_있으면_뒤_값이_이긴다(저장_때_막지만_옛_행_방어)', () => {
    const out = planSellerChangeDecision(input({ changes: { items: [{ field: 'phone', newValue: '02-1' }, { field: 'phone', newValue: '02-2' }] } }));
    expect(out.patch).toEqual({ phone: '02-2' });
    expect(out.fields).toEqual(['phone']);
  });
});

describe('F-07-9 T2-08 검토 화면용 요약', () => {
  test('F-07-9 T2-08_바꿀_값과_근거_서류_참조를_함께_준다', () => {
    const summary = sellerChangeSummary('req-1', changes, 'IN_REVIEW', new Date('2026-12-02T01:00:00.000Z'));
    expect(summary).toMatchObject({ requestId: 'req-1', status: 'IN_REVIEW', requestedAt: '2026-12-02T01:00:00.000Z', identityReviewRequired: true, evidenceRef: '사업자등록증 2026-12' });
    expect(summary.changes).toEqual(changes.items);
    expect(summary.fields).toEqual(changes.items.map((item) => item.field));
  });

  test('F-07-9 T2-08_모양이_깨진_행은_빈_항목과_근거_없음으로_읽는다', () => {
    expect(sellerChangeSummary('req-1', { items: [{ field: 'nope', newValue: '값' }], evidenceRef: ' ' }, 'REJECTED', new Date(0))).toMatchObject({
      requestId: 'req-1',
      status: 'REJECTED',
      changes: [],
      fields: [],
      identityReviewRequired: false,
    });
    expect(sellerChangeSummary('req-1', null, 'UNKNOWN', new Date(0)).status).toBe('IN_REVIEW');
  });
});
