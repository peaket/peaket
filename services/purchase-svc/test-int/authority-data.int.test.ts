// purchase-svc 수사기관 자료 원천 AuthorityDataService 통합 시험(실제 PostgreSQL 18, C-T77 ②④, docs/features/control-tower.md §9·§14 C-T77,
// ADR-0430 결정 2~5, 계획 docs/review/plans/F-03-8-src-a.md §6.3).
// - 짝 시험 묶음(test/authority-store-contract.ts)을 DB 저장소(DrizzleAuthorityOrders)로 돈다. 씨앗은 SQL로 넣는다(주문과 이력 행을 한 트랜잭션에,
//   order_status_has_event 지연 제약).
// - DB에만 있는 purchase_order 칸(홀드 ID·구매 세션 ID·멱등 키·실패 사유 등)의 카나리아가 응답에 없는지 처리기를 DB 저장소로 올려 본다.
// - 시작 파일(start.ts) 조립(W17)은 Valkey·좌석맵·키가 필요한 무거운 시작이라 여기서 보지 않고 -stage에 넘긴다(계획 §6.3·§10 1, '실패 확인' 절).
// 데드라인(57014 → DEADLINE_EXCEEDED)은 업무 SQL을 바꾸지 않고 결정적으로 재현할 길이 없어 넣지 않았다(계획 §6.3, '실패 확인' 절).
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import pgLib from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleAuthorityOrders } from '../src/modules/authority-data/index.js';
import {
  BOOKINGS,
  BUYER_INFO,
  bookingRow,
  buyerRow,
  closeAllServed,
  describeAuthorityStoreContract,
  order,
  type PurchaseSeed,
  requestId,
  serveAuthority,
  uniqueBookingNo,
} from '../test/authority-store-contract.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let pg: PostgresContainer;
let database: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migratePurchase(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'purchase-authority-data-test', max: 4 });
}, 180_000);

afterAll(async () => {
  await closeAllServed();
  await database?.close();
  pg?.stop();
});

afterEach(closeAllServed);

interface DbOnly {
  holdId: string;
  purchaseSessionId: string;
  idempotencyKey: string;
  consentVersion: string;
  failureReason: string | null;
}

/** 메모리 씨앗과 같은 값을 purchase_order에 넣고 이력 행(seq 1)을 같은 트랜잭션에 넣는다. 필수 칸은 따로 채운다 */
async function seedDb(seed: PurchaseSeed, dbOnly: ReadonlyMap<string, DbOnly> = new Map()): Promise<void> {
  const fill = (id: string): DbOnly =>
    dbOnly.get(id) ?? { holdId: randomUUID(), purchaseSessionId: `ps-${randomUUID()}`, idempotencyKey: `idem-${randomUUID()}`, consentVersion: 'v1', failureReason: null };
  const extra = seed.map((o) => fill(o.id));
  const c = new pgLib.Client({ connectionString: pg.url });
  await c.connect();
  try {
    await c.query('begin');
    await c.query(
      `insert into purchase_order (id, account_id, booking_no, event_id, status, amount, created_at, buyer_name, buyer_phone,
                                   event_seq, idempotency_key, consent_version, seat_assignment, hold_id, purchase_session_id, failure_reason)
       select id, account_id, booking_no, event_id, status, amount, created_at, buyer_name, buyer_phone, 1, idem, consent, 'PICK', hold_id, session_id, failure_reason
       from unnest($1::uuid[], $2::uuid[], $3::text[], $4::uuid[], $5::text[], $6::int[], $7::timestamptz[], $8::text[], $9::text[],
                   $10::text[], $11::text[], $12::uuid[], $13::text[], $14::text[])
         as t(id, account_id, booking_no, event_id, status, amount, created_at, buyer_name, buyer_phone, idem, consent, hold_id, session_id, failure_reason)`,
      [
        seed.map((o) => o.id),
        seed.map((o) => o.accountId),
        seed.map((o) => o.bookingNo),
        seed.map((o) => o.eventId),
        seed.map((o) => o.status),
        seed.map((o) => o.amount),
        seed.map((o) => o.createdAt.toISOString()),
        seed.map((o) => o.buyerName),
        seed.map((o) => o.buyerPhone),
        extra.map((x) => x.idempotencyKey),
        extra.map((x) => x.consentVersion),
        extra.map((x) => x.holdId),
        extra.map((x) => x.purchaseSessionId),
        extra.map((x) => x.failureReason),
      ],
    );
    await c.query(
      `insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at)
       select id, 1, null, status, 'T1', 'system:ct77-int', created_at from unnest($1::uuid[], $2::text[], $3::timestamptz[]) as t(id, status, created_at)`,
      [seed.map((o) => o.id), seed.map((o) => o.status), seed.map((o) => o.createdAt.toISOString())],
    );
    await c.query('commit');
  } catch (err) {
    await c.query('rollback').catch(() => {});
    throw err;
  } finally {
    await c.end();
  }
}

describeAuthorityStoreContract('PostgreSQL 저장소', async (seed) => {
  await seedDb(seed);
  return new DrizzleAuthorityOrders(database);
});

describe('C-T77 purchase DB 저장소', () => {
  test('C-T77 ④ purchase 금지 칸(DB에만 있는 칸): 홀드 ID·구매 세션 ID·멱등 키·동의 판·실패 사유의 카나리아가 예매 내역·예매자 칸 응답 어디에도 없다', async () => {
    const A = randomUUID();
    const o = order({ accountId: A, bookingNo: uniqueBookingNo(), status: 'FAILED', buyerName: '대상예매자', buyerPhone: '010-4444-5555' });
    const canary: DbOnly = {
      holdId: randomUUID(),
      purchaseSessionId: `CANARY-PS-${randomUUID().slice(0, 8)}`,
      idempotencyKey: `CANARY-IDEM-${randomUUID().slice(0, 8)}`,
      consentVersion: `CANARY-CV-${randomUUID().slice(0, 8)}`,
      failureReason: `CANARY-FR-${randomUUID().slice(0, 8)}`,
    };
    await seedDb([o], new Map([[o.id, canary]]));
    const s = await serveAuthority(new DrizzleAuthorityOrders(database));

    const bookings = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [A], item: BOOKINGS, cursor: '' });
    expect(bookings).toEqual({ rows: [bookingRow(o)], next_cursor: '' });
    const buyers = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [A], item: BUYER_INFO, cursor: '' });
    expect(buyers).toEqual({ rows: [buyerRow(o)], next_cursor: '' });
    const body = JSON.stringify([bookings, buyers]);
    for (const v of Object.values(canary)) expect(body).not.toContain(v!);
  });
});
