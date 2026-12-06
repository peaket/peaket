// F-06-3 S1a payment 15시 만료의 실제 PostgreSQL 통합 시험(시험 담당, 2026-12-06. 작성만 하고 시험 단계에서는 실행하지 않는다).
// 정본: docs/features/settlement.md §5.1, docs/data.md payout_batch, docs/review/plans/F-06-3-s1a.md §3.4.
// Docker 엔진이 필요하다(vitest.integration.config.mjs, 실제 PostgreSQL 18 컨테이너). 구현 게이트에서 Docker 잠금을 잡고 돌린다.
// 보는 것: 묶음 EXPIRED·postponed_payout_date, 정산서 결속 해제·다음 영업일, 감사 payout-batch-expired, PAYOUT_HELD가
// 한 트랜잭션인지, 다시 만료를 불러도 첫 날짜·감사·사건이 그대로인지, PREPARED 묶음도 같은 길로 풀리는지.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migratePayment } from '../scripts/migrate.mjs';
import {
  DrizzleSettlementPaymentSource,
  DrizzleSettlementStore,
  ManualPortonePayoutGateway,
  MemoryReauthVerifier,
  Settlements,
  UnavailableTossPayoutGateway,
} from '../src/modules/settlement/index.js';
import { noApprovals, noSaleSuspensions } from '../test/settlement-support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = new Date('2026-11-26T00:00:00.000Z');
const PAYOUT_DATE = '2026-12-01';
const POSTPONED = '2026-12-02';

/** F-06-3 S1b 만료 응답의 새 칸(기준 트리에서는 단언 실패가 되게 좁게 읽는다) */
type ExpiryOut = { batchId: string; status: 'EXPIRED'; postponedPayoutDate: string; promoterIds: readonly string[]; firstExpiry: boolean };

let pgc: PostgresContainer;
let db: Database;
let clock: ReturnType<typeof fakeClock>;
let store: DrizzleSettlementStore;
let settlements: Settlements;

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePayment(pgc.url);
  db = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: 'payment-settlement-expiry-it' });
  clock = fakeClock({ now: NOW.getTime() });
  // outbox ID는 가짜 시계의 UUIDv7이라 파티션도 같은 시계로 만들어야 한다(시스템 시계로 만들면 NOW 달 파티션이 없다).
  await ensureOutboxPartitions(db, clock);
  store = new DrizzleSettlementStore(db, clock);
  settlements = new Settlements({
    store,
    payments: new DrizzleSettlementPaymentSource(db),
    approvals: noApprovals,
    saleSuspensions: noSaleSuspensions,
    gateways: [new ManualPortonePayoutGateway(), new UnavailableTossPayoutGateway()],
    reauth: new MemoryReauthVerifier(),
    clock,
  });
}, 180_000);

afterAll(async () => {
  await db?.close();
  pgc?.stop();
});

beforeEach(async () => {
  // 같은 pg·상점·지급일의 열린 묶음은 부분 유일 인덱스가 하나만 허용한다. 시험 사이에 비운다.
  await db.pool.query('truncate table payout_batch_audit, payout, payout_batch, settlement_statement, outbox cascade');
});

const statementRow = async (o: { payoutBatchId: string | null; promoterId?: string; payoutDate?: string; amount?: number }): Promise<string> => {
  const id = randomUUID();
  await db.pool.query(
    `insert into settlement_statement (id, promoter_id, kind, event_id, pg, pg_store, gross_amount, refund_amount, commission_amount, commission_vat, payout_amount, status, payout_date, payout_batch_id, created_at, updated_at)
     values ($1, $2, 'EVENT', $3, 'TOSS', 'STANDARD', $4, 0, 0, 0, $4, 'CONFIRMED', $5, $6, $7, $7)`,
    [id, o.promoterId ?? randomUUID(), randomUUID(), o.amount ?? 1_000_000, o.payoutDate ?? PAYOUT_DATE, o.payoutBatchId, NOW],
  );
  return id;
};

const expire = (batchId: string, postponedPayoutDate = POSTPONED): Promise<ExpiryOut> =>
  settlements.expireBatch(batchId, { approvalId: randomUUID(), postponedPayoutDate }) as Promise<ExpiryOut>;

const batchRow = async (o: { status: 'PREPARED' | 'PENDING_APPROVAL'; payoutDate?: string }): Promise<string> => {
  const id = randomUUID();
  await db.pool.query(
    `insert into payout_batch (id, pg, pg_store, payout_date, total_amount, statement_count, approval_id, status, created_at, updated_at)
     values ($1, 'TOSS', 'STANDARD', $2, $3, $4, null, $5, $6, $6)`,
    [id, o.payoutDate ?? PAYOUT_DATE, 2_000_000, 2, o.status, NOW],
  );
  return id;
};

/** payment 0042: 만료 트랜잭션이 남긴 판매자 목록(nullable jsonb) */
const postponedPromoterIdsOf = async (batchId: string): Promise<string[] | null> =>
  ((await db.pool.query('select postponed_promoter_ids from payout_batch where id = $1', [batchId])).rows[0] as { postponed_promoter_ids: string[] | null } | undefined)?.postponed_promoter_ids ?? null;

const auditsOf = async (batchId: string): Promise<Record<string, unknown>[]> =>
  (
    await db.pool.query(
      `select event, reason, amount, currency, postponed_payout_date::text as postponed_payout_date, created_at from payout_batch_audit where batch_id = $1 order by created_at`,
      [batchId],
    )
  ).rows as Record<string, unknown>[];

/** Outbox payload는 UTF-8 JSON bytea다. 시험은 지급 보류 사건만 센다 */
const payoutHeldOf = async (statementIds: readonly string[]): Promise<{ type: string; statementId: string; amount: number }[]> =>
  (
    await db.pool.query(
      `select (convert_from(payload, 'UTF8')::jsonb)->>'type' as type,
              (convert_from(payload, 'UTF8')::jsonb)->>'statementId' as "statementId",
              ((convert_from(payload, 'UTF8')::jsonb)->>'amount')::int as amount
         from outbox
        where (convert_from(payload, 'UTF8')::jsonb)->>'type' = 'PAYOUT_HELD'
          and (convert_from(payload, 'UTF8')::jsonb)->>'statementId' = any($1::text[])`,
      [statementIds],
    )
  ).rows as { type: string; statementId: string; amount: number }[];

const outboxCount = async (): Promise<number> => Number((await db.pool.query('select count(*)::int as n from outbox')).rows[0]!.n);
const batchAuditCount = async (batchId: string): Promise<number> =>
  Number((await db.pool.query('select count(*)::int as n from payout_batch_audit where batch_id = $1', [batchId])).rows[0]!.n);

describe('F-06-3 S1a 실제 PostgreSQL 15시 만료', () => {
  test('F-06-3 S1a R-T29 ④-4 PENDING_APPROVAL 묶음을 EXPIRED로 바꾸고 정산서 결속을 풀며 PAYOUT_HELD·감사를 한 트랜잭션에 쓴다 [ASVS v5.0.0-2.3.3]', async () => {
    const batchId = await batchRow({ status: 'PENDING_APPROVAL' });
    const promoterId = randomUUID();
    const statements = [
      await statementRow({ payoutBatchId: batchId, promoterId, amount: 1_000_000 }),
      await statementRow({ payoutBatchId: batchId, promoterId, amount: 2_000_000 }),
    ];

    const out = await expire(batchId);

    expect(out).toEqual({ batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: [promoterId], firstExpiry: true });
    expect(await store.findPayoutBatch(batchId)).toMatchObject({ status: 'EXPIRED', postponedPayoutDate: POSTPONED });
    for (const statementId of statements) {
      expect(await store.findStatementById(statementId)).toMatchObject({ status: 'CONFIRMED', payoutBatchId: null, payoutDate: POSTPONED });
    }
    expect(await auditsOf(batchId)).toEqual([
      expect.objectContaining({ event: 'EXPIRED', reason: 'payout-batch-expired', postponed_payout_date: POSTPONED }),
    ]);
    const held = await payoutHeldOf(statements);
    expect(held).toHaveLength(2);
    expect(held.map((e) => e.amount).sort((a, b) => a - b)).toEqual([1_000_000, 2_000_000]);
  });

  test('F-06-3 S1a R-T29 ④-4 다시 만료를 불러도 처음 미룬 날짜·감사·사건이 그대로다', async () => {
    const batchId = await batchRow({ status: 'PENDING_APPROVAL' });
    const promoterId = randomUUID();
    await statementRow({ payoutBatchId: batchId, promoterId });
    const first = await expire(batchId);
    const audits = await batchAuditCount(batchId);
    const outbox = await outboxCount();

    const second = await expire(batchId, '2026-12-09');

    expect(first).toEqual({ batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: [promoterId], firstExpiry: true });
    expect(second).toEqual({ batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: [promoterId], firstExpiry: false });
    expect(await batchAuditCount(batchId)).toBe(audits);
    expect(await outboxCount()).toBe(outbox);
    expect(await store.findPayoutBatch(batchId)).toMatchObject({ status: 'EXPIRED', postponedPayoutDate: POSTPONED });
  });

  test('F-06-3 S1a R-T29 ④-4 PREPARED 묶음도 같은 트랜잭션으로 풀고 확정 정산서 지급일을 다음 영업일로 미룬다', async () => {
    const batchId = await batchRow({ status: 'PREPARED' });
    const promoterId = randomUUID();
    const statementId = await statementRow({ payoutBatchId: null, promoterId });

    const out = await expire(batchId);

    expect(out).toEqual({ batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: [promoterId], firstExpiry: true });
    expect(await store.findPayoutBatch(batchId)).toMatchObject({ status: 'EXPIRED', postponedPayoutDate: POSTPONED });
    expect(await store.findStatementById(statementId)).toMatchObject({ status: 'CONFIRMED', payoutBatchId: null, payoutDate: POSTPONED });
    expect(await auditsOf(batchId)).toEqual([expect.objectContaining({ event: 'EXPIRED', postponed_payout_date: POSTPONED })]);
    expect(await payoutHeldOf([statementId])).toHaveLength(1);
  });
});

describe('F-06-3 S1b 실제 PostgreSQL 판매자별 지급 연기', () => {
  test('F-06-3 S1b R-T29 ④-4 실제 PostgreSQL에서 만료가 postponed_promoter_ids를 날짜·감사·PAYOUT_HELD와 같은 트랜잭션에 쓴다', async () => {
    const batchId = await batchRow({ status: 'PENDING_APPROVAL' });
    const promoterA = randomUUID();
    const promoterB = randomUUID();
    const statements = [
      await statementRow({ payoutBatchId: batchId, promoterId: promoterA, amount: 1_000_000 }),
      await statementRow({ payoutBatchId: batchId, promoterId: promoterA, amount: 2_000_000 }),
      await statementRow({ payoutBatchId: batchId, promoterId: promoterB, amount: 3_000_000 }),
    ];

    const out = await expire(batchId);

    const expected = [promoterA, promoterB].sort();
    expect(out).toEqual({ batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: expected, firstExpiry: true });
    expect(await postponedPromoterIdsOf(batchId)).toEqual(expected);
    expect(await store.findPayoutBatch(batchId)).toMatchObject({ status: 'EXPIRED', postponedPayoutDate: POSTPONED });
    expect(await auditsOf(batchId)).toEqual([expect.objectContaining({ event: 'EXPIRED', postponed_payout_date: POSTPONED })]);
    expect(await payoutHeldOf(statements)).toHaveLength(3);
  });

  test('F-06-3 S1b R-T29 ④-4 실제 PostgreSQL에서 재호출이 처음 판매자 목록을 준다', async () => {
    const batchId = await batchRow({ status: 'PENDING_APPROVAL' });
    const promoterA = randomUUID();
    const promoterB = randomUUID();
    await statementRow({ payoutBatchId: batchId, promoterId: promoterA });
    await statementRow({ payoutBatchId: batchId, promoterId: promoterB });
    const first = await expire(batchId);
    const audits = await batchAuditCount(batchId);
    const outbox = await outboxCount();

    const second = await expire(batchId, '2026-12-09');

    const expected = [promoterA, promoterB].sort();
    expect(first).toEqual({ batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: expected, firstExpiry: true });
    expect(second).toEqual({ batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: expected, firstExpiry: false });
    expect(await postponedPromoterIdsOf(batchId)).toEqual(expected);
    expect(await batchAuditCount(batchId)).toBe(audits);
    expect(await outboxCount()).toBe(outbox);
  });

  test('F-06-3 S1b R-T29 ④-4 실제 PostgreSQL에서 PREPARED 묶음도 결속 전 확정 정산서의 판매자를 남긴다', async () => {
    const batchId = await batchRow({ status: 'PREPARED' });
    const promoterA = randomUUID();
    const promoterB = randomUUID();
    await statementRow({ payoutBatchId: null, promoterId: promoterA });
    await statementRow({ payoutBatchId: null, promoterId: promoterB });

    const out = await expire(batchId);

    const expected = [promoterA, promoterB].sort();
    expect(out).toEqual({ batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: expected, firstExpiry: true });
    expect(await postponedPromoterIdsOf(batchId)).toEqual(expected);
    expect(await store.findPayoutBatch(batchId)).toMatchObject({ status: 'EXPIRED', postponedPayoutDate: POSTPONED });
  });
});
