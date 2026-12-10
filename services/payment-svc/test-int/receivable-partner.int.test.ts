// F07P ③ 실제 PostgreSQL 미수금 목록도 seller_kyc를 왼쪽 조인해 파트너 이름을 붙이는지 본다
// (F-07-15-partner, settlement §7·§9, data.md partner_receivable·seller_kyc).
// 이름의 원천은 판매 승인 때 core가 payment에 복사한 seller_kyc.legal_name이고(계획 §0.2),
// seller_kyc.promoter_id가 기본 키라 왼쪽 조인이 줄을 늘리지 않는다. 이름이 없으면 null이다.
// 구현 전에는 조인이 없어 promoterName이 undefined다. Docker 잠금 lane-cs-F-07-15-partner에서 돌린다.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { migratePayment } from '../scripts/migrate.mjs';
import { DrizzleSettlementStore } from '../src/modules/settlement/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-09T06:00:00.000Z');

let pgc: PostgresContainer;
let db: Database;
let store: DrizzleSettlementStore;

/** 세 파트너: 이름 있음·빈 이름·seller_kyc 행 없음(판매자 확인 전). 나머지 두 줄은 쪽 경계용이다 */
const P = {
  named: '0194f065-0000-7000-8000-0000000000a1',
  blank: '0194f065-0000-7000-8000-0000000000b2',
  missing: '0194f065-0000-7000-8000-0000000000c3',
  extra: '0194f065-0000-7000-8000-0000000000d4',
} as const;

const ID = {
  extraNew: '0194f065-0000-7000-8000-000000000106',
  named: '0194f065-0000-7000-8000-000000000101',
  blank: '0194f065-0000-7000-8000-000000000102',
  missing: '0194f065-0000-7000-8000-000000000103',
  extraOld: '0194f065-0000-7000-8000-000000000105',
} as const;

const ROWS = [
  { id: ID.extraNew, promoterId: P.extra, at: '2026-12-06T03:00:00.000Z', status: 'OPEN' as const },
  { id: ID.named, promoterId: P.named, at: '2026-12-05T03:00:00.000Z', status: 'OPEN' as const },
  { id: ID.blank, promoterId: P.blank, at: '2026-12-04T03:00:00.000Z', status: 'BILLED' as const },
  { id: ID.missing, promoterId: P.missing, at: '2026-12-03T03:00:00.000Z', status: 'OPEN' as const },
  { id: ID.extraOld, promoterId: P.extra, at: '2026-12-02T03:00:00.000Z', status: 'CLOSED' as const },
];

const AT = (iso: string): Date => new Date(iso);

/** 커서는 `${createdAt ms}:${receivableId}` base64url이다(domain/receivable-cursor.ts) */
const decodeCursor = (cursor: string): string => Buffer.from(cursor, 'base64url').toString('utf8');

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePayment(pgc.url);
  db = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: 'f0715-receivable-partner' });
  store = new DrizzleSettlementStore(db, fakeClock({ now: NOW }));
}, 180_000);

afterAll(async () => {
  await db?.close();
  pgc?.stop();
});

beforeAll(async () => {
  // 판매 승인 때 core가 써 준 사본. blank는 빈 문자열, missing은 행이 없다.
  await db.pool.query(
    `insert into seller_kyc (promoter_id, status, business_verified, representative_verified, legal_name, representative, verified_at, source, updated_at)
     values ($1, 'VERIFIED', true, true, $2, null, $3, 'MANUAL', $3),
            ($4, 'VERIFIED', true, true, $5, null, $3, 'MANUAL', $3)`,
    [P.named, '피켓 공연', AT('2026-11-01T00:00:00.000Z'), P.blank, ''],
  );
  for (const r of ROWS) {
    await db.pool.query(
      `insert into partner_receivable (id, promoter_id, pg, cause, source_ref, amount, remaining, status, created_at, updated_at)
       values ($1, $2, 'TOSS', 'REFUND_AFTER_PAYOUT', $3, 100000, 100000, $4, $5, $5)`,
      [r.id, r.promoterId, `f0715-partner:${r.id}`, r.status, AT(r.at)],
    );
  }
}, 180_000);

describe('F07P ③ 실제 PostgreSQL 미수금 목록의 파트너 이름', () => {
  test('F07P ③ 왼쪽 조인이 이름을 붙이고 seller_kyc가 없거나 빈 이름이면 null이며 줄을 늘리지 않는다', async () => {
    const page = await store.listReceivables({ limit: 100 });

    // 조인은 고른 칸만 더한다. 다섯 줄이 그대로 다섯 줄이고 ID가 겹치지 않는다.
    expect(page.items).toHaveLength(ROWS.length);
    expect(new Set(page.items.map((r) => r.receivableId)).size).toBe(ROWS.length);

    // 세 파트너의 미수금은 각 1줄이고 이름 있음·빈 이름·행 없음이 이름/null로 드러난다.
    const three = page.items.filter((r) => [P.named, P.blank, P.missing].some((promoterId) => promoterId === r.promoterId));
    expect(three.map((r) => [r.receivableId, r.promoterName])).toEqual([
      [ID.named, '피켓 공연'],
      [ID.blank, null],
      [ID.missing, null],
    ]);
    expect(page.items.find((r) => r.receivableId === ID.blank)?.promoterName).toBeNull();
    expect(page.items.find((r) => r.receivableId === ID.missing)?.promoterName).toBeNull();
  });

  test('F07P ③ 이름을 붙여도 limit·커서·정렬·상태 경계는 그대로다', async () => {
    const first = await store.listReceivables({ limit: 2 });
    expect(first.items.map((r) => r.receivableId)).toEqual([ID.extraNew, ID.named]);
    expect(first.items.map((r) => r.promoterName)).toEqual([null, '피켓 공연']);
    expect(first.nextCursor).not.toBeNull();
    expect(decodeCursor(first.nextCursor!), 'nextCursor가 마지막으로 돌려준 줄의 커서가 아니다').toBe(`${AT('2026-12-05T03:00:00.000Z').getTime()}:${ID.named}`);

    const second = await store.listReceivables({ limit: 2, cursor: first.nextCursor! });
    expect(second.items.map((r) => r.receivableId)).toEqual([ID.blank, ID.missing]);
    expect(second.items.map((r) => r.promoterName)).toEqual([null, null]);
    expect(second.nextCursor).not.toBeNull();

    const last = await store.listReceivables({ limit: 2, cursor: second.nextCursor! });
    expect(last.items.map((r) => r.receivableId)).toEqual([ID.extraOld]);
    expect(last.nextCursor).toBeNull();

    // 상태 필터는 이름과 무관하게 같은 줄만 남긴다.
    const open = await store.listReceivables({ status: ['OPEN'], limit: 100 });
    expect(open.items.map((r) => r.receivableId)).toEqual([ID.extraNew, ID.named, ID.missing]);
    expect(open.nextCursor).toBeNull();

    const openBilled = await store.listReceivables({ status: ['OPEN', 'BILLED'], limit: 100 });
    expect(openBilled.items.map((r) => r.receivableId)).toEqual([ID.extraNew, ID.named, ID.blank, ID.missing]);

    // 정확히 limit줄이고 더 없으면 nextCursor null이다(빈 문자열을 주지 않는다).
    const closed = await store.listReceivables({ status: ['CLOSED'], limit: 1 });
    expect(closed.items.map((r) => r.receivableId)).toEqual([ID.extraOld]);
    expect(closed.nextCursor).toBeNull();
  });
});
