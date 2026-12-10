// F07C ③ 실제 PostgreSQL 미수금 목록 키셋 시험(F-07-15-cursor, GAT-130, J-T32, settlement §7·§9).
// DrizzleSettlementStore가 메모리와 같은 (createdAt DESC, id DESC) 키셋·상태 필터·nextCursor를 쓰는지 실제 DB로 본다.
// 구현 전에는 listReceivables가 배열을 주고 nextCursor가 없어 실패한다. Docker 잠금 lane-cs-F-07-15-cursor에서 돌린다.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { migratePayment } from '../scripts/migrate.mjs';
import { DrizzleSettlementStore } from '../src/modules/settlement/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-09T06:00:00.000Z');

let pgc: PostgresContainer;
let db: Database;
let store: DrizzleSettlementStore;

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePayment(pgc.url);
  db = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: 'f0715-receivable-list' });
  store = new DrizzleSettlementStore(db, fakeClock({ now: NOW }));
}, 180_000);

afterAll(async () => {
  await db?.close();
  pgc?.stop();
});

/** 같은 시각 두 줄(t2: ...0005·...0004)이 1쪽·2쪽 경계에 걸친다. UUID는 마지막 한 글자로 순서를 고정한다 */
const ROWS: { id: string; at: string; status: 'OPEN' | 'BILLED' | 'CLOSED' }[] = [
  { id: '0194f065-0000-7000-8000-000000000006', at: '2026-12-09T03:00:00.000Z', status: 'OPEN' },
  { id: '0194f065-0000-7000-8000-000000000005', at: '2026-12-08T03:00:00.000Z', status: 'BILLED' },
  { id: '0194f065-0000-7000-8000-000000000004', at: '2026-12-08T03:00:00.000Z', status: 'OPEN' },
  { id: '0194f065-0000-7000-8000-000000000003', at: '2026-12-07T03:00:00.000Z', status: 'BILLED' },
  { id: '0194f065-0000-7000-8000-000000000002', at: '2026-12-07T03:00:00.000Z', status: 'OPEN' },
  { id: '0194f065-0000-7000-8000-000000000001', at: '2026-12-07T03:00:00.000Z', status: 'CLOSED' },
  { id: '0194f065-0000-7000-8000-000000000000', at: '2026-12-06T03:00:00.000Z', status: 'CLOSED' },
];

const decodeCursor = (cursor: string): string => Buffer.from(cursor, 'base64url').toString('utf8');

beforeAll(async () => {
  const promoterId = '0194f065-0000-7000-8000-0000000000f1';
  for (const r of ROWS) {
    await db.pool.query(
      "insert into partner_receivable (id, promoter_id, pg, cause, source_ref, amount, remaining, status, created_at, updated_at) values ($1, $2, 'TOSS', 'REFUND_AFTER_PAYOUT', $3, 100000, 100000, $4, $5, $5)",
      [r.id, promoterId, `f0715-cursor:${r.id}`, r.status, new Date(r.at)],
    );
  }
}, 180_000);

describe('F07C ③ 실제 PostgreSQL 미수금 목록 키셋', () => {
  test('F07C ③ 같은 발생 시각 경계에서도 2·2·2·1쪽이 중복·누락 없이 끝나고 nextCursor가 마지막 반환 줄의 커서다', async () => {
    const expectedPages = [
      ['0006', '0005'],
      ['0004', '0003'],
      ['0002', '0001'],
      ['0000'],
    ];
    const read: string[] = [];
    let cursor: string | null = null;

    for (const expected of expectedPages) {
      const page = await store.listReceivables({ limit: 2, ...(cursor === null ? {} : { cursor }) });
      expect(page.items.map((r) => r.receivableId.slice(-4)), `${read.length + 1}번째 쪽`).toEqual(expected);
      // 정렬: 같은 쪽 안에서도 (createdAt DESC, id DESC)다.
      for (let i = 1; i < page.items.length; i += 1) {
        const prev = page.items[i - 1]!;
        const curr = page.items[i]!;
        const order = prev.createdAt.getTime() - curr.createdAt.getTime() || (prev.receivableId < curr.receivableId ? -1 : 1);
        expect(order, `${i}번째 줄이 정렬 순서를 어긴다`).toBeGreaterThan(0);
      }
      read.push(...page.items.map((r) => r.receivableId));

      // 마지막 쪽이면 커서를 null로 닫고 멈춘다(끝은 nextCursor null로만 판정한다).
      cursor = page.nextCursor;
      if (cursor === null) {
        expect(expected.length).toBeLessThan(2);
        break;
      }
      expect(cursor).not.toBe('');
      const last = page.items.at(-1);
      expect(last).toBeDefined();
      expect(decodeCursor(cursor), 'nextCursor가 마지막으로 돌려준 줄의 커서가 아니다').toBe(`${last!.createdAt.getTime()}:${last!.receivableId}`);
    }

    expect(read).toEqual(ROWS.map((r) => r.id).sort((a, b) => {
      const at = (id: string) => ROWS.find((r) => r.id === id)!.at;
      return Date.parse(at(b)) - Date.parse(at(a)) || (a < b ? 1 : -1);
    }));
    expect(new Set(read).size).toBe(ROWS.length);
    expect(cursor).toBeNull();
  });

  test('F07C ③ 상태 필터는 OPEN·BILLED만 남기고 정확히 limit줄인 마지막 쪽도 nextCursor null이다', async () => {
    const filtered = await store.listReceivables({ status: ['OPEN', 'BILLED'], limit: 100 });
    expect(filtered.items.map((r) => r.receivableId.slice(-4))).toEqual(['0006', '0005', '0004', '0003', '0002']);
    expect(filtered.nextCursor).toBeNull();

    const closed = await store.listReceivables({ status: ['CLOSED'], limit: 2 });
    expect(closed.items.map((r) => r.receivableId.slice(-4))).toEqual(['0001', '0000']);
    // 정확히 limit줄이어도 더 없으면 null이다(빈 문자열을 주지 않는다).
    expect(closed.nextCursor).toBeNull();

    const empty = await store.listReceivables({ status: ['GUARANTEE'], limit: 100 });
    expect(empty).toEqual({ items: [], nextCursor: null });
  });
});
