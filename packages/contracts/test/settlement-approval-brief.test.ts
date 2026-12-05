// F-06-3 S3 정산 승인 브리프 계약 시험(SCR-046, GAT-290, docs/features/settlement.md §4.3·§9,
// docs/review/plans/F-06-3-s3.md §3·§6). 여덟 칸만 싣고, 결제사·계좌·묶음·대사 제외 결제·판본·기간은 싣지 않는다.
// 응답은 docs/api/guidelines.md §1대로 열어 둔다(IR-01). 그래서 추가 칸 거절이 아니라 properties 여덟 칸·민감 칸 부재를 본다.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { SettlementApprovalBrief } from '@peaket/contracts/openapi/model';

/** 계약 원본의 properties/required를 직접 본다(생성 Zod의 shape와 함께, IR-01). */
const spec = parse(readFileSync(new URL('../../../docs/api/openapi.yaml', import.meta.url), 'utf8')) as {
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }> };
};
const source = spec.components.schemas.SettlementApprovalBrief;

const STATUSES = ['CALCULATED', 'NOTIFIED', 'DISPUTED', 'CONFIRMED', 'HELD', 'SCHEDULED', 'FAILED', 'PAID', 'CARRIED_OVER', 'SUPERSEDED'] as const;
const EIGHT = ['statementId', 'status', 'grossAmount', 'refundAmount', 'commissionAmount', 'commissionVat', 'offsetAmount', 'payoutAmount'] as const;
/** 계약이 실으면 안 되는 칸(정산서 원본·결제사·계좌·묶음·대사 제외 결제·판본·기간, 계획 §3.2) */
const NOT_ALLOWED = [
  'kind',
  'eventId',
  'periodStart',
  'periodEnd',
  'pg',
  'pgStore',
  'payoutBankCode',
  'payoutAccountLast4',
  'payoutBatchId',
  'excludedPayments',
  'holdReason',
  'revision',
  'supersedesId',
  'disputeDueAt',
  'adjustmentAmount',
  'payoutDate',
  'promoterId',
  'statementAdjustment',
  'statement_adjustment',
  // payment·account·payout IDs (IR-01: 응답을 열어도 이 이름들은 properties에 없다)
  'paymentId',
  'paymentIds',
  'payoutId',
  'payoutIds',
  'payoutAccountId',
  'accountNumber',
  'bankAccount',
  'pgPaymentId',
  'transferId',
];

const base = () => ({
  statementId: '0194c000-0000-7000-8000-00000000f001',
  status: 'NOTIFIED' as const,
  grossAmount: 30_000_000,
  refundAmount: 2_000_000,
  commissionAmount: 2_800_000,
  commissionVat: 280_000,
  offsetAmount: 0,
  payoutAmount: 24_920_000,
});

describe('F-06-3 S3 정산 승인 브리프 계약', () => {
  test('F-06-3 S3 ① 여덟 칸을 그대로 받고 값(음수 payoutAmount 포함)을 보존한다', () => {
    const brief = base();
    const parsed = SettlementApprovalBrief.parse(brief);
    expect(parsed).toEqual(brief);
    expect(Object.keys(parsed).sort()).toEqual([...EIGHT].sort());
    expect(SettlementApprovalBrief.parse({ ...brief, payoutAmount: -300_000 }).payoutAmount).toBe(-300_000);
    expect(SettlementApprovalBrief.parse({ ...brief, payoutAmount: 0 }).payoutAmount).toBe(0);
  });

  test('[ASVS v5.0.0-8.2.2] F-06-3 S3 ② properties가 여덟 칸뿐이고 민감 칸이 없으며 모두 required다', () => {
    // 계약 원본(docs/api/openapi.yaml)과 생성 Zod의 shape를 함께 본다.
    expect(Object.keys(source.properties ?? {}).sort()).toEqual([...EIGHT].sort());
    expect([...(source.required ?? [])].sort()).toEqual([...EIGHT].sort());
    for (const key of NOT_ALLOWED) expect(Object.keys(source.properties ?? {}), key).not.toContain(key);

    const shape = SettlementApprovalBrief.shape;
    expect(Object.keys(shape).sort()).toEqual([...EIGHT].sort());
    for (const key of EIGHT) {
      expect({ key, optional: shape[key]!.isOptional() }).toEqual({ key, optional: false });
      expect({ key, undefinedOk: shape[key]!.safeParse(undefined).success }).toEqual({ key, undefinedOk: false });
    }
    for (const key of NOT_ALLOWED) expect(Object.keys(shape), key).not.toContain(key);
    // docs/api/guidelines.md §1: 응답에서 오는 객체 스키마는 닫지 않는다. 그래서 추가 칸 거절을 요구하지 않는다.
    // openapi의 SettlementApprovalBrief.additionalProperties에서 { not: {} }를 빼고 regen하면 추가 칸을 거르지 않는다(IR-01).
  });

  test('F-06-3 S3 ③ 여덟 칸이 하나씩 빠지면 거른다', () => {
    for (const key of EIGHT) {
      const missing = { ...base() } as Record<string, unknown>;
      delete missing[key];
      expect({ key, ok: SettlementApprovalBrief.safeParse(missing).success }).toEqual({ key, ok: false });
    }
    expect(SettlementApprovalBrief.safeParse(null).success).toBe(false);
    expect(SettlementApprovalBrief.safeParse({}).success).toBe(false);
  });

  test('F-06-3 S3 ④ 열 상태를 받고 모르는 상태·빈 문자열은 거른다', () => {
    for (const status of STATUSES) expect({ status, ok: SettlementApprovalBrief.safeParse({ ...base(), status }).success }).toEqual({ status, ok: true });
    for (const status of ['', 'PENDING_APPROVAL', 'notified', 'DONE', 'UNKNOWN']) {
      expect({ status, ok: SettlementApprovalBrief.safeParse({ ...base(), status }).success }).toEqual({ status, ok: false });
    }
  });

  test('F-06-3 S3 ⑤ 소수·문자열·NaN 금액과 음수 판매 대금/환급/수수료/부가세/상계를 거르고 payoutAmount 음수는 받는다', () => {
    for (const key of ['grossAmount', 'refundAmount', 'commissionAmount', 'commissionVat', 'offsetAmount'] as const) {
      for (const amount of [-1, 1.5, '100', Number.NaN, Number.POSITIVE_INFINITY]) {
        expect({ key, amount, ok: SettlementApprovalBrief.safeParse({ ...base(), [key]: amount }).success }).toEqual({ key, amount, ok: false });
      }
    }
    for (const amount of [-1, -300_000, 0]) {
      expect({ amount, ok: SettlementApprovalBrief.safeParse({ ...base(), payoutAmount: amount }).success }).toEqual({ amount, ok: true });
    }
    for (const amount of [1.5, '100', Number.NaN, Number.POSITIVE_INFINITY]) {
      expect({ amount, ok: SettlementApprovalBrief.safeParse({ ...base(), payoutAmount: amount }).success }).toEqual({ amount, ok: false });
    }
    // int64지만 JS는 안전 정수만 다룬다. 안전 정수 경계는 받고 그 밖은 닫는다(계획 §3.2·열린 질문 5)
    expect(SettlementApprovalBrief.safeParse({ ...base(), payoutAmount: Number.MAX_SAFE_INTEGER }).success).toBe(true);
    expect(SettlementApprovalBrief.safeParse({ ...base(), payoutAmount: Number.MAX_SAFE_INTEGER + 1 }).success).toBe(false);
    expect(SettlementApprovalBrief.safeParse({ ...base(), grossAmount: Number.MAX_SAFE_INTEGER + 1 }).success).toBe(false);
    expect(SettlementApprovalBrief.safeParse({ ...base(), payoutAmount: -(Number.MAX_SAFE_INTEGER + 1) }).success).toBe(false);
  });
});
