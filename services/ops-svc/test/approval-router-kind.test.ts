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

describe('승인 업무 목록의 이어 받기', () => {
  test('SCR-046 ⑤ 커서로 끝까지 받으면 원천이 여럿이어도 빠지거나 겹치는 업무가 없고, 사이에 새 업무가 생겨도 이미 본 줄을 다시 주지 않는다', async () => {
    const payouts = rows('PAYOUT_BATCH', 40, 0);
    // 계약 변경은 지급과 같은 시각에 섞여 있다
    const contracts = rows('CONTRACT_TERMS_CHANGE', 25, 10);
    const paged = new ApprovalRouter(source('payouts', payouts.reverse()), source('contracts', contracts.reverse()), source('roles', []));
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const r: Awaited<ReturnType<typeof paged.list>> = await paged.list({ limit: 10, ...(cursor ? { cursor } : {}) }, ACTOR);
      seen.push(...r.items.map((i) => i.approvalId));
      if (page === 0) payouts.unshift(...rows('PAYOUT_BATCH_NEW', 3, 900));
      cursor = r.nextCursor;
      if (!cursor) break;
    }
    expect(cursor).toBeNull();
    expect(seen).toHaveLength(65);
    expect(new Set(seen).size).toBe(65);
    await expect(paged.list({ limit: 10, cursor: 'bm90LWpzb24' }, ACTOR)).rejects.toMatchObject({ status: 400, slug: 'invalid-query' });
  });
});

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
