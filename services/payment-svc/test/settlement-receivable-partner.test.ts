// F07P ② payment 메모리 저장소 미수금 목록에 판매자 확인 이름을 붙이는지 본다(F-07-15-partner, settlement §7·§9, data.md seller_kyc).
// 이름의 원천은 판매 승인 때 core가 payment에 복사한 seller_kyc.legal_name이고, promoter 표는 없다(계획 §0.2).
// 이름이 없으면 null이고 화면이 promoterId를 대신 보인다. 정렬·커서·상태 필터·쪽 나누기는 이름을 붙이기 전과 같아야 한다.
// 구현 전에는 목록에 이름 칸이 없어 `page.items[0].promoterName`이 undefined다.
import { describe, expect, test } from 'vitest';
import { MemorySettlementStore, type KycRecord, type ReceivableRecord } from '../src/modules/settlement/index.js';

const AT = (iso: string): Date => new Date(iso);

/** 판매 승인 때 core가 써 준 seller_kyc 사본. 이름만 이 묶음이 읽는다 */
const kyc = (promoterId: string, legalName: string | null): KycRecord => ({
  promoterId,
  status: 'VERIFIED',
  businessVerified: true,
  representativeVerified: true,
  legalName,
  representative: '대표자',
  verifiedAt: AT('2026-11-01T00:00:00.000Z'),
  source: 'MANUAL',
  updatedAt: AT('2026-11-01T00:00:00.000Z'),
});

const row = (o: { id: string; promoterId: string; at: string; status: ReceivableRecord['status'] }): ReceivableRecord => ({
  receivableId: o.id,
  promoterId: o.promoterId,
  pg: 'TOSS',
  cause: 'REFUND_AFTER_PAYOUT',
  amount: 100_000,
  remaining: 100_000,
  status: o.status,
  createdAt: AT(o.at),
  updatedAt: AT(o.at),
});

/** 같은 시각(12-08) 두 줄이 1쪽·2쪽 경계에 걸린다. ID 내림차순이라 rec-3 → rec-2다 */
const ROWS: ReceivableRecord[] = [
  row({ id: 'rec-3', promoterId: 'promoter-named', at: '2026-12-08T03:00:00.000Z', status: 'OPEN' }),
  row({ id: 'rec-2', promoterId: 'promoter-blank', at: '2026-12-08T03:00:00.000Z', status: 'BILLED' }),
  row({ id: 'rec-1', promoterId: 'promoter-missing', at: '2026-12-07T03:00:00.000Z', status: 'CLOSED' }),
];

const storeWithKycs = async (): Promise<MemorySettlementStore> => {
  const store = new MemorySettlementStore();
  await store.saveKyc(kyc('promoter-named', '  피켓 공연  '));
  await store.saveKyc(kyc('promoter-blank', ''));
  // promoter-missing은 판매자 확인 전이라 seller_kyc 행이 없다.
  for (const record of ROWS) await store.saveReceivable(record);
  return store;
};

/** 커서는 `${createdAt ms}:${receivableId}` base64url이다(domain/receivable-cursor.ts) */
const decodeCursor = (cursor: string): string => Buffer.from(cursor, 'base64url').toString('utf8');

describe('F07P ② payment 메모리 미수금 목록의 파트너 이름', () => {
  test('F07P ② 이름이 있으면 다듬어 싣고 빈 이름·행 없음은 null이다', async () => {
    const store = await storeWithKycs();
    const page = await store.listReceivables({ limit: 100 });

    // 이름은 앞뒤 공백을 지우고, 빈 문자열과 seller_kyc 없는 파트너는 null이다.
    expect(page.items.map((r) => [r.receivableId, r.promoterName])).toEqual([
      ['rec-3', '피켓 공연'],
      ['rec-2', null],
      ['rec-1', null],
    ]);
    // null은 칸 없음(undefined)이 아니라 계약의 null이어야 한다.
    expect(page.items[1]?.promoterName).toBeNull();
    expect(page.items[2]?.promoterName).toBeNull();
  });

  test('F07P ② 이름을 붙여도 정렬·커서·상태 필터·쪽 나누기는 그대로다', async () => {
    const store = await storeWithKycs();

    // (createdAt DESC, id DESC). 같은 시각 두 줄은 ID 내림차순이다. limit + 1 판정은 정확히 limit줄이면 null이다.
    const first = await store.listReceivables({ limit: 2 });
    expect(first.items.map((r) => r.receivableId)).toEqual(['rec-3', 'rec-2']);
    expect(first.items.map((r) => r.promoterName)).toEqual(['피켓 공연', null]);
    expect(first.nextCursor).not.toBeNull();
    expect(decodeCursor(first.nextCursor!), 'nextCursor가 마지막으로 돌려준 줄의 커서가 아니다').toBe(`${AT('2026-12-08T03:00:00.000Z').getTime()}:rec-2`);

    const second = await store.listReceivables({ limit: 2, cursor: first.nextCursor! });
    expect(second.items.map((r) => r.receivableId)).toEqual(['rec-1']);
    expect(second.items[0]?.promoterName).toBeNull();
    expect(second.nextCursor).toBeNull();

    // 상태 필터도 이름과 무관하게 같은 줄만 남긴다.
    const closed = await store.listReceivables({ status: ['CLOSED'], limit: 100 });
    expect(closed.items.map((r) => [r.receivableId, r.promoterName])).toEqual([['rec-1', null]]);
    expect(closed.nextCursor).toBeNull();

    const openBilled = await store.listReceivables({ status: ['OPEN', 'BILLED'], limit: 100 });
    expect(openBilled.items.map((r) => [r.receivableId, r.promoterName])).toEqual([
      ['rec-3', '피켓 공연'],
      ['rec-2', null],
    ]);
    expect(openBilled.nextCursor).toBeNull();
  });
});
