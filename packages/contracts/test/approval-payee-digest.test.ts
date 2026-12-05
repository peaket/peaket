// F-06-3 S2a: ApprovalRequest 계약이 PAYOUT_BATCH의 지급 대상 지문(payeeDigest)을 싣는지 본다.
// 정본: docs/features/settlement.md §5.1·§9, docs/api/openapi.yaml ApprovalRequest,
// docs/review/plans/F-06-3-settle.md §3, docs/review/plans/BAT-625.md RV-02.
// 실행: pnpm --filter @peaket/contracts test test/approval-payee-digest.test.ts
// 기준 트리에서는 생성 Zod에 칸이 없어 4개가 모두 실패한다(값은 plan '## 실패 확인').
import { describe, expect, test } from 'vitest';
import { ApprovalRequest } from '@peaket/contracts/openapi/model';

const DIGEST = 'a'.repeat(64);

describe('F-06-3 S2a ApprovalRequest.payeeDigest 계약', () => {
  test('F-06-3 S2a 64자 소문자 16진 지문을 받고 그대로 보존한다', () => {
    const parsed = ApprovalRequest.parse({ approvalId: '0194f063-0000-7000-8000-000000000001', kind: 'PAYOUT_BATCH', payeeDigest: DIGEST }) as Record<string, unknown>;
    expect(parsed.payeeDigest).toBe(DIGEST);
  });

  test('F-06-3 S2a 지문은 null을 받고, 칸이 없는 기존 승인 종류도 깨지지 않는다', () => {
    const withNull = ApprovalRequest.parse({ approvalId: '0194f063-0000-7000-8000-000000000001', kind: 'PAYOUT_BATCH', payeeDigest: null }) as Record<string, unknown>;
    expect(withNull.payeeDigest).toBeNull();
    const withoutField = ApprovalRequest.parse({ approvalId: '0194f063-0000-7000-8000-000000000002', kind: 'SYSTEM_FAULT_REFUND' }) as Record<string, unknown>;
    expect(withoutField.payeeDigest).toBeUndefined();
  });

  test('F-06-3 S2a 63자·대문자·16진 밖 지문은 거른다', () => {
    for (const bad of ['a'.repeat(63), 'A'.repeat(64), 'g'.repeat(64), `${DIGEST}a`]) {
      expect(ApprovalRequest.safeParse({ approvalId: '0194f063-0000-7000-8000-000000000001', kind: 'PAYOUT_BATCH', payeeDigest: bad }).success, bad).toBe(false);
    }
  });

  test('F-06-3 S2a 계약 스키마에 payeeDigest 칸이 있다', () => {
    const shape: Record<string, unknown> = ApprovalRequest.shape;
    expect(shape.payeeDigest).toBeDefined();
  });
});
