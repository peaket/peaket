// J-T32 ⑤ 미수금 목록 응답이 발생 시각(createdAt)을 싣는지 본다(F-07-15-scr049, settlement §7, d5 §7.10).
// 정본: docs/api/openapi.yaml `Receivable`, docs/features/settlement.md §7('보증금·이행보증보험 징수의 첫 구현'·'청구·회수·손실의 수동 전이').
// 발생 30일 유예를 화면이 셈하려면 목록 응답에 createdAt이 있어야 한다. 더하기만 하는 읽기 전용 칸이라 옛 응답(칸 없음)도 파싱한다.
// 구현 전에는 생성 스키마(ListOpsReceivablesResponse)가 모르는 칸을 지워 createdAt이 사라지므로 이 시험이 실패한다.
import { describe, expect, test } from 'vitest';
import { ListOpsReceivablesResponse } from '@peaket/contracts/openapi/ops';

/** openapi `Receivable`의 필수에 가까운 기존 칸. createdAt만 더한다(§3.1) */
const receivable = {
  receivableId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01',
  promoterId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02',
  pg: 'TOSS',
  cause: 'REFUND_AFTER_PAYOUT',
  eventId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e03',
  amount: 500_000,
  remaining: 445_000,
  status: 'OPEN',
} as const;

describe('J-T32 ⑤ 미수금 목록 응답 계약', () => {
  test('J-T32 ⑤ 미수금 목록 응답 계약이 발생 시각(createdAt)을 싣는다', () => {
    const createdAt = '2026-12-01T03:00:00.000Z';
    const withCreatedAt = ListOpsReceivablesResponse.parse({
      items: [{ ...receivable, createdAt }],
      nextCursor: null,
    });
    // 같은 값을 그대로 돌려준다(스키마가 모르는 칸으로 지우지 않는다).
    expect(withCreatedAt.items?.[0]).toEqual({ ...receivable, createdAt });

    // 옛 모양(createdAt 없음)도 파싱한다. 더하기만 하는 읽기 전용 변경이라 필수가 아니다.
    const oldShape = ListOpsReceivablesResponse.parse({ items: [receivable], nextCursor: null });
    expect(oldShape.items?.[0]).toEqual(receivable);
    expect(oldShape.items?.[0]).not.toHaveProperty('createdAt');
  });
});
