// F-07-9 남은 T2: 판매자 정보 변경 요청의 운영자 검토(APPLIED/REJECTED) 판정.
// 공개 계약(openapi)에 검토 경로가 아직 없어 받는 층·저장소는 붙이지 않았고, 전이 규칙만 순수 함수로 본다.
// 권한(operator·commander), 사유 필수, 한 번만 결정, 같은 결정 재요청의 멱등, APPLIED의 7항목 덮기를 확인한다.
import { describe, expect, test } from 'vitest';
import { SELLER_REJECTION_CATEGORIES, planSellerChangeDecision, sellerChangeOutcome, sellerChangeSummary, type SellerChangeDecisionInput } from '../src/modules/catalog/domain/seller-profile.js';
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
    const out = planSellerChangeDecision(input({ decision: 'REJECTED', reason: '사업자등록증이 확인되지 않았습니다', reasonCategory: 'EVIDENCE_MISSING' }));
    expect(out).toMatchObject({ kind: 'decided', status: 'REJECTED', fields: [], patch: {}, reason: '사업자등록증이 확인되지 않았습니다', reasonCategory: 'EVIDENCE_MISSING' });
    expect(out.seller).toEqual(current);
    expect(problemOf(() => planSellerChangeDecision(input({ decision: 'REJECTED', reason: ' ', reasonCategory: 'EVIDENCE_MISSING' })))).toMatchObject({ type: 'seller-change-reason-required', status: 422 });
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

// ---- 반려 사유 범주와 파트너에게 보일 결과(F-07-9-partner-result, settlement §6·§13 J-T45, ADR-0460) ----

/** settlement §6 표의 다섯 코드(표의 차례) */
const CATEGORIES = ['EVIDENCE_MISSING', 'EVIDENCE_MISMATCH', 'REGISTRY_MISMATCH', 'DIFFERENT_BUSINESS', 'OTHER'] as const;
const CATEGORY_INVALID = { type: 'seller-change-category-invalid', status: 422 };

describe('J-T45 ① 반려에는 사유 범주 하나가 있고 승인에는 없다', () => {
  test.each(CATEGORIES)('J-T45 ① 범주 %s로 반려하면 그 범주가 결과에 남고 값은 바꾸지 않는다 [ASVS v5.0.0-2.2.1]', (reasonCategory) => {
    expect([...SELLER_REJECTION_CATEGORIES]).toEqual([...CATEGORIES]);
    const out = planSellerChangeDecision(input({ decision: 'REJECTED', reasonCategory }));
    expect(out).toMatchObject({ kind: 'decided', status: 'REJECTED', decidedAt: NOW, reasonCategory, fields: [], patch: {} });
    expect(out.seller).toEqual(current);
  });

  test('J-T45 ① 범주가 없는 반려와 범주가 있는 승인은 422 seller-change-category-invalid다 [ASVS v5.0.0-2.2.1]', () => {
    expect(problemOf(() => planSellerChangeDecision(input({ decision: 'REJECTED' })))).toMatchObject(CATEGORY_INVALID);
    expect(problemOf(() => planSellerChangeDecision(input({ decision: 'REJECTED', reasonCategory: null })))).toMatchObject(CATEGORY_INVALID);
    for (const reasonCategory of CATEGORIES) {
      expect(problemOf(() => planSellerChangeDecision(input({ decision: 'APPLIED', reasonCategory }))), reasonCategory).toMatchObject(CATEGORY_INVALID);
    }
    // 범주가 없는 승인은 지금처럼 되고 범주는 null이다
    expect(planSellerChangeDecision(input({ decision: 'APPLIED' }))).toMatchObject({ kind: 'decided', status: 'APPLIED', reasonCategory: null });
    expect(planSellerChangeDecision(input({ decision: 'APPLIED', reasonCategory: null }))).toMatchObject({ kind: 'decided', status: 'APPLIED', reasonCategory: null });
  });

  test('J-T45 ① 검사 차례는 역할 403 → 글 422 → 항목 422 → 이미 다른 결정 409 → 범주 422다', () => {
    const bad = { decision: 'REJECTED' } as const;
    const viewer = { accountId: 'admin-1', role: 'viewer' };
    expect(problemOf(() => planSellerChangeDecision(input({ ...bad, reviewer: viewer, reason: ' ', changes: null, status: 'APPLIED' })))).toMatchObject({ type: 'seller-review-role-required', status: 403 });
    expect(problemOf(() => planSellerChangeDecision(input({ ...bad, reason: ' ', changes: null, status: 'APPLIED' })))).toMatchObject({ type: 'seller-change-reason-required', status: 422 });
    expect(problemOf(() => planSellerChangeDecision(input({ ...bad, changes: null, status: 'APPLIED' })))).toMatchObject({ type: 'seller-change-invalid', status: 422 });
    expect(problemOf(() => planSellerChangeDecision(input({ ...bad, status: 'APPLIED' })))).toMatchObject({ type: 'seller-change-decided', status: 409 });
    expect(problemOf(() => planSellerChangeDecision(input({ decision: 'APPLIED', reasonCategory: 'OTHER', status: 'REJECTED' })))).toMatchObject({ type: 'seller-change-decided', status: 409 });
    expect(problemOf(() => planSellerChangeDecision(input(bad)))).toMatchObject(CATEGORY_INVALID);
  });
});

describe('J-T45 ③ 같은 결정을 다시 보내면 처음 저장한 범주와 시각이다', () => {
  const decided = { decision: 'REJECTED', status: 'REJECTED', decidedAt: DECIDED_AT, decidedReason: '처음 글' } as const;

  test('J-T45 ③ 다른 범주를 싣거나 범주 없이 다시 반려해도 처음 범주·시각·글을 답한다', () => {
    const first = { kind: 'already', status: 'REJECTED', decidedAt: DECIDED_AT, reason: '처음 글', reasonCategory: 'EVIDENCE_MISMATCH', fields: [], patch: {} };
    expect(planSellerChangeDecision(input({ ...decided, decidedReasonCategory: 'EVIDENCE_MISMATCH', reasonCategory: 'OTHER' }))).toMatchObject(first);
    // 이전 판 콘솔이 범주 없이 다시 보낸 같은 반려도 지금처럼 된다
    expect(planSellerChangeDecision(input({ ...decided, decidedReasonCategory: 'EVIDENCE_MISMATCH' }))).toMatchObject(first);
  });

  test('J-T45 ③⑥ 범주가 비어 있던 옛 반려를 범주와 함께 다시 보내도 범주는 null 그대로다', () => {
    expect(planSellerChangeDecision(input({ ...decided, decidedReasonCategory: null, reasonCategory: 'OTHER' }))).toMatchObject({ kind: 'already', decidedAt: DECIDED_AT, reasonCategory: null });
  });

  test('J-T45 ③ 이미 승인된 요청을 범주와 함께 다시 승인해도 처음 시각의 같은 결과이고 범주는 null이다', () => {
    expect(planSellerChangeDecision(input({ status: 'APPLIED', decidedAt: DECIDED_AT, reasonCategory: 'OTHER' }))).toMatchObject({ kind: 'already', status: 'APPLIED', decidedAt: DECIDED_AT, reasonCategory: null });
  });
});

describe('J-T45 ② 저장된 결정에서 파트너에게 보일 여섯 칸만 만든다', () => {
  const REQUESTED_AT = new Date('2026-12-01T01:00:00.000Z');
  const row = { id: 'req-9', changes, status: 'REJECTED', requestedAt: REQUESTED_AT, decidedAt: DECIDED_AT, reasonCategory: 'REGISTRY_MISMATCH' };

  test('J-T45 ② 반려는 요청 ID·상태·요청한 항목 이름·두 시각·범주 여섯 칸이고 바꿀 값과 근거 서류는 없다 [ASVS v5.0.0-8.2.3]', () => {
    // 저장소 행에 다른 칸이 딸려 와도 옮기지 않는다
    const wide = { ...row, decisionReason: '내부 글', decidedBy: 'admin-1', auditSentAt: DECIDED_AT };
    expect(sellerChangeOutcome(wide)).toStrictEqual({
      requestId: 'req-9',
      status: 'REJECTED',
      fields: ['legalName', 'representative', 'address', 'phone', 'email', 'businessRegNo', 'mailOrderReportNo'],
      requestedAt: '2026-12-01T01:00:00.000Z',
      decidedAt: '2026-12-01T09:30:00.000Z',
      reasonCategory: 'REGISTRY_MISMATCH',
    });
  });

  test('J-T45 ②⑥ 승인과 범주가 없는 옛 반려는 범주가 null이고, 검토 중이거나 결정 시각이 없으면 결과가 없다', () => {
    expect(sellerChangeOutcome({ ...row, status: 'APPLIED', reasonCategory: null })).toMatchObject({ status: 'APPLIED', decidedAt: '2026-12-01T09:30:00.000Z', reasonCategory: null });
    expect(sellerChangeOutcome({ ...row, reasonCategory: null })).toMatchObject({ status: 'REJECTED', reasonCategory: null });
    expect(sellerChangeOutcome({ ...row, status: 'IN_REVIEW', decidedAt: null, reasonCategory: null })).toBeNull();
    expect(sellerChangeOutcome({ ...row, status: 'IN_REVIEW' })).toBeNull();
    expect(sellerChangeOutcome({ ...row, decidedAt: null })).toBeNull();
  });
});

describe('J-T45 ②③ 저장된 범주를 좁히지 않는다(ADR-0460 결정 5)', () => {
  test('J-T45 ②③ 저장된 범주는 모르는 값이어도 그대로 싣는다', () => {
    const row = { id: 'req-9', changes, status: 'REJECTED', requestedAt: DECIDED_AT, decidedAt: DECIDED_AT };
    const replay = { decision: 'REJECTED', status: 'REJECTED', decidedAt: DECIDED_AT, reasonCategory: 'OTHER' } as const;
    // 새 판이 늘린 범주를 이전 판이 읽을 때다. null이면 '범주를 두기 전의 옛 반려'라는 다른 뜻이 된다
    expect(sellerChangeOutcome({ ...row, reasonCategory: 'NEW_CATEGORY' })).toHaveProperty('reasonCategory', 'NEW_CATEGORY');
    expect(planSellerChangeDecision(input({ ...replay, decidedReasonCategory: 'NEW_CATEGORY' }))).toMatchObject({ kind: 'already', reasonCategory: 'NEW_CATEGORY' });
    expect(sellerChangeOutcome({ ...row, reasonCategory: null })).toHaveProperty('reasonCategory', null);
    expect(planSellerChangeDecision(input({ ...replay, decidedReasonCategory: null }))).toMatchObject({ kind: 'already', reasonCategory: null });
  });
});
