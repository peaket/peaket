// 승인 업무 목록의 종류 거르기(CLEANUP-ops 2026-12-24, 정리 목록 lane5:96 IR-06).
// 정본: docs/api/openapi.yaml listOpsApprovalRequests의 kind(쉼표로 여럿). 앞서는 kind를 읽지 않고 모든 종류를 합친 뒤 limit로 잘라,
// 다른 종류가 100건을 넘으면 계약 조건 변경 카드와 남용 표시의 이어진 승인이 '없음'으로 보였다.
// 라우터는 진짜이고 종류별 원천만 정해진 목록을 주는 대역이다.
import { describe, expect, test } from 'vitest';
import { ApprovalRouter } from '../src/modules/approvals/application/approval-router.js';

const ACTOR = { accountId: 'a', sessionId: 's', role: 'commander' } as never;
const at = (n: number) => new Date(Date.parse('2026-12-24T00:00:00.000Z') + n * 1_000).toISOString();
const rows = (kind: string, count: number, from: number) => Array.from({ length: count }, (_, i) => ({ approvalId: `${kind}-${i}`, kind, requestedAt: at(from + i) }));
const limits: Record<string, number> = {};
const source = (name: string, items: unknown[]) =>
  ({
    list: async (f: { limit: number }) => {
      limits[name] = f.limit;
      return { items: items.slice(0, f.limit), nextCursor: null };
    },
  }) as never;
// 지급 승인 150건이 모두 계약 변경 한 건보다 새것이다
const router = new ApprovalRouter(source('payouts', rows('PAYOUT_BATCH', 150, 1_000)), source('contracts', rows('CONTRACT_TERMS_CHANGE', 1, 0)), source('roles', rows('COMMANDER_ROLE_CHANGE', 1, 10)));

describe('승인 업무 목록의 종류 거르기', () => {
  test('APR-KIND ① 새것 100건 뒤에 있는 계약 변경 승인도 kind로 물으면 나온다', async () => {
    const all = await router.list({ limit: 100 }, ACTOR);
    expect(all.items.some((i) => i.kind === 'CONTRACT_TERMS_CHANGE')).toBe(false);
    const only = await router.list({ limit: 100, kind: ['CONTRACT_TERMS_CHANGE'] }, ACTOR);
    expect(only.items.map((i) => i.approvalId)).toEqual(['CONTRACT_TERMS_CHANGE-0']);
  });

  test('APR-KIND ② 여러 종류를 물으면 그 종류만 최신순으로 limit까지 나온다', async () => {
    const r = await router.list({ limit: 1, kind: ['CONTRACT_TERMS_CHANGE', 'COMMANDER_ROLE_CHANGE'] }, ACTOR);
    expect(r.items.map((i) => i.approvalId)).toEqual(['COMMANDER_ROLE_CHANGE-0']);
  });
});
