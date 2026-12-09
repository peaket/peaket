// F07C ② 미수금 저장소(메모리) 키셋 경계 시험(F-07-15-cursor, GAT-130, J-T32, settlement §7·§9).
// 정렬은 (createdAt DESC, id DESC)이고 커서는 마지막으로 돌려준 줄의 `${createdAt ms}:${receivableId}` base64url이다(계획 §3.3).
// 같은 발생 시각 두 줄이 쪽 경계에 걸려도 ID로 갈라 중복·누락이 없어야 한다. 구현 전에는 저장소가 배열을 주어 page.items가 undefined다.
import { describe, expect, test } from 'vitest';
import { MemorySettlementStore, type ReceivableRecord } from '../src/modules/settlement/index.js';

/** 커서 인코딩은 domain/receivable-cursor.ts 한 곳이지만, 시험은 그 모양을 풀어 마지막 줄과 맞춘다 */
const decodeCursor = (cursor: string): string => Buffer.from(cursor, 'base64url').toString('utf8');

const row = (o: { id: string; at: string; status?: ReceivableRecord['status'] }): ReceivableRecord => ({
  receivableId: o.id,
  promoterId: 'promoter-1',
  pg: 'TOSS',
  cause: 'REFUND_AFTER_PAYOUT',
  amount: 100_000,
  remaining: 100_000,
  status: o.status ?? 'OPEN',
  createdAt: new Date(o.at),
  updatedAt: new Date(o.at),
});

/** 같은 시각 두 줄(t2: rec-5·rec-4)이 1쪽과 2쪽 경계에 걸리도록 시각·ID를 잡는다 */
const ROWS: ReceivableRecord[] = [
  row({ id: 'rec-6', at: '2026-12-09T03:00:00.000Z', status: 'OPEN' }),
  row({ id: 'rec-5', at: '2026-12-08T03:00:00.000Z', status: 'BILLED' }),
  row({ id: 'rec-4', at: '2026-12-08T03:00:00.000Z', status: 'OPEN' }),
  row({ id: 'rec-3', at: '2026-12-07T03:00:00.000Z', status: 'BILLED' }),
  row({ id: 'rec-2', at: '2026-12-07T03:00:00.000Z', status: 'OPEN' }),
  row({ id: 'rec-1', at: '2026-12-07T03:00:00.000Z', status: 'CLOSED' }),
  row({ id: 'rec-0', at: '2026-12-06T03:00:00.000Z', status: 'CLOSED' }),
];

const storeWithRows = async (): Promise<MemorySettlementStore> => {
  const store = new MemorySettlementStore();
  for (const record of ROWS) await store.saveReceivable(record);
  return store;
};

describe('F07C ② 미수금 메모리 저장소 키셋', () => {
  test('F07C ② 발생 시각·ID 내림차순 키셋은 2·2·2·1쪽에서 중복·누락 없이 끝나고 nextCursor는 마지막 반환 줄의 커서다', async () => {
    const store = await storeWithRows();
    const expectedPages = [
      ['rec-6', 'rec-5'],
      ['rec-4', 'rec-3'],
      ['rec-2', 'rec-1'],
      ['rec-0'],
    ];
    const read: string[] = [];
    let cursor: string | null = null;

    for (const expected of expectedPages) {
      const page = await store.listReceivables({ limit: 2, ...(cursor === null ? {} : { cursor }) });
      expect(page.items.map((r) => r.receivableId), `${read.length + 1}번째 쪽`).toEqual(expected);
      read.push(...page.items.map((r) => r.receivableId));

      // 마지막 쪽이면 커서를 null로 닫고 멈춘다(끝은 nextCursor null로만 판정한다).
      cursor = page.nextCursor;
      if (cursor === null) {
        expect(expected.length).toBeLessThan(2);
        break;
      }
      expect(cursor).not.toBe('');
      const last = page.items.at(-1);
      expect(last, 'nextCursor가 있는데 돌려준 줄이 없다').toBeDefined();
      expect(decodeCursor(cursor), 'nextCursor가 마지막으로 돌려준 줄의 커서가 아니다').toBe(`${last!.createdAt.getTime()}:${last!.receivableId}`);
    }

    // 합친 목록이 전체와 같다(중복·누락 없음).
    expect(read).toEqual(['rec-6', 'rec-5', 'rec-4', 'rec-3', 'rec-2', 'rec-1', 'rec-0']);
    expect(new Set(read).size).toBe(ROWS.length);
    expect(cursor).toBeNull();
  });

  test('F07C ② 상태 필터는 OPEN·BILLED만 남기고 빈 결과는 nextCursor null로 끝난다', async () => {
    const store = await storeWithRows();

    const filtered = await store.listReceivables({ status: ['OPEN', 'BILLED'], limit: 100 });
    expect(filtered.items.map((r) => r.receivableId)).toEqual(['rec-6', 'rec-5', 'rec-4', 'rec-3', 'rec-2']);
    expect(filtered.nextCursor).toBeNull();

    // 쪽을 나눠도 필터가 유지된다.
    const first = await store.listReceivables({ status: ['CLOSED'], limit: 1 });
    expect(first.items.map((r) => r.receivableId)).toEqual(['rec-1']);
    expect(first.nextCursor).not.toBeNull();
    const second = await store.listReceivables({ status: ['CLOSED'], limit: 1, cursor: first.nextCursor! });
    expect(second.items.map((r) => r.receivableId)).toEqual(['rec-0']);
    expect(second.nextCursor).toBeNull();

    const empty = await store.listReceivables({ status: ['GUARANTEE'], limit: 100 });
    expect(empty).toEqual({ items: [], nextCursor: null });
  });
});
