// 판매자 정보 변경 결정의 감사 본문과 거절 세기(J-T43 ②④, F-07-9-audit).
// 정본: docs/features/settlement.md §8 '판매자 정보 변경 결정' 행(남기는 칸·남기지 않는 칸)·§12·§13 J-T43, docs/api/guidelines.md §8.1 'ops-svc 감사 기록 받기(core-svc …)' 행.
// 순수 함수만 본다: 저장된 결정 하나 → ops 감사 받기 본문(사건 키·종류·기록 ID·일어난 시각 + payload 여섯 칸), 거절 한 번 뒤의 거절 수·영구 실패.
import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { nextSellerChangeAuditRefusal, sellerChangeAuditEventKey, sellerChangeAuditRecord, type DecidedSellerChange } from '../src/modules/catalog/domain/seller-change-audit.js';
import { SellerProfileProblem } from '../src/modules/catalog/domain/seller-profile.js';

const REQUEST_ID = '0190f3a1-0000-7000-8000-00000000a001';
const PROMOTER_ID = '0190f3a1-0000-7000-8000-00000000b001';
const REVIEWER_ID = '0190f3a1-0000-7000-8000-00000000c001';
const DECIDED_AT = new Date('2026-12-08T02:30:00.000Z');

/** 시험이 실행 중에 사유 해시를 만든다(정본: trim한 사유의 UTF-8 SHA-256, 글자 그대로 적지 않는다) */
const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** 요청 칸 차례를 일부러 7항목 표 차례와 다르게 둔다(요청한 차례를 지키는지 본다) */
const ITEMS = [
  { field: 'phone', newValue: '02-1111-2222' },
  { field: 'mailOrderReportNo', newValue: '2026-서울-9999' },
  { field: 'legalName', newValue: '(주)피켓공연 새이름' },
  { field: 'representative', newValue: '박대표' },
  { field: 'address', newValue: '서울시 성동구 새 주소 2' },
  { field: 'email', newValue: 'new-seller@example.test' },
  { field: 'businessRegNo', newValue: '111-22-33333' },
];
const EVIDENCE = '사업자등록증 2026-12 보관함 B-7';
const REASON = '사업자등록증과 통신판매업 신고증을 대조했습니다';

const row = (over: Partial<DecidedSellerChange> = {}): DecidedSellerChange => ({
  requestId: REQUEST_ID,
  promoterId: PROMOTER_ID,
  status: 'APPLIED',
  changes: { items: ITEMS, evidenceRef: EVIDENCE },
  decidedAt: DECIDED_AT,
  decidedBy: REVIEWER_ID,
  decisionReason: REASON,
  ...over,
});

describe('J-T43 ② 감사 본문(sellerChangeAuditRecord)', () => {
  test('J-T43 ② 사건 키는 seller-profile-change:{요청 ID}:decided다', () => {
    expect(sellerChangeAuditEventKey(REQUEST_ID)).toBe(`seller-profile-change:${REQUEST_ID}:decided`);
  });

  test('J-T43 ② 승인 결정 하나를 사건 키·종류·기록 ID·일어난 시각과 payload 여섯 칸만으로 만든다 [ASVS v5.0.0-16.3.3]', () => {
    const record = sellerChangeAuditRecord(row());
    expect(record).toEqual({
      eventKey: `seller-profile-change:${REQUEST_ID}:decided`,
      recordType: 'SELLER_PROFILE_CHANGE_DECIDED',
      recordId: REQUEST_ID,
      occurredAt: DECIDED_AT,
      payload: {
        promoterId: PROMOTER_ID,
        actorAccountId: REVIEWER_ID,
        decision: 'APPLIED',
        fields: ['phone', 'mailOrderReportNo', 'legalName', 'representative', 'address', 'email', 'businessRegNo'],
        identityReviewRequired: true,
        reasonSha256: sha256(REASON),
      },
    });
    // JSON으로 나갈 때도 키가 정확히 다섯·여섯이다(본문 바깥 다섯 칸은 ops AuditRecordIntakeBody의 칸)
    const json = JSON.parse(JSON.stringify(record)) as { payload: Record<string, unknown> } & Record<string, unknown>;
    expect(Object.keys(json).sort()).toEqual(['eventKey', 'occurredAt', 'payload', 'recordId', 'recordType']);
    expect(Object.keys(json.payload).sort()).toEqual(['actorAccountId', 'decision', 'fields', 'identityReviewRequired', 'promoterId', 'reasonSha256']);
    expect(json.occurredAt).toBe('2026-12-08T02:30:00.000Z');
  });

  test('J-T43 ② 본문 JSON에 판매자 7항목 값·사유 원문·근거 서류가 0건이다 [ASVS v5.0.0-16.2.5]', () => {
    const text = JSON.stringify(sellerChangeAuditRecord(row()));
    const leaked = [...ITEMS.map((i) => i.newValue), EVIDENCE, REASON, 'evidenceRef', 'newValue', 'changes', 'reason"'].filter((needle) => text.includes(needle));
    expect(leaked).toEqual([]);
  });

  test('J-T43 ② 반려도 요청한 칸 이름을 싣는다(빈 목록이 아니다)', () => {
    const record = sellerChangeAuditRecord(row({ status: 'REJECTED', changes: { items: [{ field: 'email', newValue: 'x@example.test' }, { field: 'address', newValue: '다른 주소 3' }] }, decisionReason: '신고증이 확인되지 않았습니다' }));
    expect(record.payload).toEqual({
      promoterId: PROMOTER_ID,
      actorAccountId: REVIEWER_ID,
      decision: 'REJECTED',
      fields: ['email', 'address'],
      identityReviewRequired: false,
      reasonSha256: sha256('신고증이 확인되지 않았습니다'),
    });
  });

  test.each([
    ['상호만', ['legalName'], true],
    ['대표자만', ['representative'], true],
    ['주소와 상호', ['address', 'legalName'], true],
    ['전화·이메일', ['phone', 'email'], false],
    ['사업자번호·신고번호', ['businessRegNo', 'mailOrderReportNo'], true],
    ['주소·신고번호', ['address', 'mailOrderReportNo'], false],
  ] as const)('J-T43 ② identityReviewRequired는 상호·대표자·사업자등록번호를 바꾸는 요청에서만 참이다(ADR-0665)(%s)', (_label, fields, expected) => {
    const record = sellerChangeAuditRecord(row({ changes: { items: fields.map((field) => ({ field, newValue: `새 ${field}` })) } }));
    expect(record.payload.fields).toEqual([...fields]);
    expect(record.payload.identityReviewRequired).toBe(expected);
  });

  test('J-T43 ② 사유 SHA-256은 앞뒤 공백을 뺀 사유의 UTF-8 SHA-256이고, 1자·500자 사유도 64자리 소문자 16진이다', () => {
    expect(sellerChangeAuditRecord(row({ decisionReason: `  ${REASON}\n ` })).payload.reasonSha256).toBe(sha256(REASON));
    const one = sellerChangeAuditRecord(row({ decisionReason: '가' })).payload.reasonSha256;
    const max = sellerChangeAuditRecord(row({ decisionReason: '나'.repeat(500) })).payload.reasonSha256;
    expect(one).toBe(sha256('가'));
    expect(max).toBe(sha256('나'.repeat(500)));
    for (const h of [one, max]) expect(h).toMatch(/^[0-9a-f]{64}$/);
    // 사유가 다르면 해시도 다르다(같은 값을 아무 사유에나 싣지 않는다)
    expect(one).not.toBe(max);
  });

  test.each([
    ['칸 목록 빔', { items: [] }],
    ['items 없음', { evidenceRef: EVIDENCE }],
    ['changes가 null', null],
    ['모르는 칸 이름', { items: [{ field: 'accountNumber', newValue: '110987654321' }] }],
  ] as const)('J-T43 ② 칸 이름이 없거나 모르는 저장 값은 422 seller-change-invalid다(%s)', (_label, changes) => {
    let thrown: unknown;
    try {
      sellerChangeAuditRecord(row({ changes }));
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(SellerProfileProblem);
    expect(thrown).toMatchObject({ type: 'seller-change-invalid', status: 422 });
  });
});

describe('J-T43 ④ 거절 세기(nextSellerChangeAuditRefusal)', () => {
  test('J-T43 ④ 거절 0→1·1→2는 아직 보낼 수 있고, 2→3(3번째 거절)에 영구 실패다', () => {
    expect(nextSellerChangeAuditRefusal(0)).toEqual({ refusedCount: 1, failed: false });
    expect(nextSellerChangeAuditRefusal(1)).toEqual({ refusedCount: 2, failed: false });
    expect(nextSellerChangeAuditRefusal(2)).toEqual({ refusedCount: 3, failed: true });
  });
});
