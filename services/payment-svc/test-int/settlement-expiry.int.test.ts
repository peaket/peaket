// F-06-3 S1a payment 15시 만료의 실제 PostgreSQL 통합 시험(시험 담당, 2026-12-06. 작성만 하고 시험 단계에서는 실행하지 않는다).
// S1c(시험 담당, 2026-12-08)가 P-01~P-06(동시 만료 한 번·09시 묶음 사슬·지급 건 409·옛 EXPIRED 행·0041/0042 칸)을 더했다.
// 정본: docs/features/settlement.md §5.1, docs/data.md payout_batch, docs/review/plans/F-06-3-s1a.md §3.4, docs/review/plans/F-06-3-s1c.md §3.3.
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
import { noApprovals, noSaleSuspensions, seedTossSellers } from '../test/settlement-support.js';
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
  // S1c P-03은 판매자 확인·토스 셀러 표도 쓴다(09시 묶음 준비가 읽는다).
  await db.pool.query('truncate table payout_batch_audit, payout, payout_batch, settlement_statement, outbox, seller_kyc, toss_seller cascade');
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

/** 두 호출이 모두 들어와야 열리는 장벽(고정 대기 없음). 열리지 않으면 시험 제한 시간에 걸려 실패한다 */
const barrierOf = (parties: number) => {
  let arrived = 0;
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return async (): Promise<void> => {
    arrived += 1;
    if (arrived === parties) open();
    await opened;
  };
};

/**
 * 만료 원자 쓰기만 장벽 뒤로 미루는 실제 저장소. 두 파드가 같은 묶음을 읽고 판정한 뒤 함께 쓰게 할 뿐이고,
 * 판정·조건부 UPDATE는 실제 Settlements·DrizzleSettlementStore가 한다(업무 로직을 흉내 내지 않는다).
 */
class BarrierSettlementStore extends DrizzleSettlementStore {
  constructor(
    database: Database,
    storeClock: ReturnType<typeof fakeClock>,
    private readonly gate: () => Promise<void>,
  ) {
    super(database, storeClock);
  }
  override async expirePayoutBatchAtomically(...args: Parameters<DrizzleSettlementStore['expirePayoutBatchAtomically']>): Promise<boolean> {
    await this.gate();
    return super.expirePayoutBatchAtomically(...args);
  }
}

/** 같은 DB를 보는 두 파드. 만료 쓰기는 두 호출이 모두 들어온 뒤에 시작한다 */
const racingPods = (): [Settlements, Settlements] => {
  const gate = barrierOf(2);
  const make = () =>
    new Settlements({
      store: new BarrierSettlementStore(db, clock, gate),
      payments: new DrizzleSettlementPaymentSource(db),
      approvals: noApprovals,
      saleSuspensions: noSaleSuspensions,
      gateways: [new ManualPortonePayoutGateway(), new UnavailableTossPayoutGateway()],
      reauth: new MemoryReauthVerifier(),
      clock,
    });
  return [make(), make()];
};

const payoutDateOf = async (statementId: string): Promise<{ payout_date: string; payout_batch_id: string | null }> =>
  (await db.pool.query('select payout_date::text as payout_date, payout_batch_id from settlement_statement where id = $1', [statementId])).rows[0] as { payout_date: string; payout_batch_id: string | null };
const batchPostponedOf = async (batchId: string): Promise<{ status: string; postponed_payout_date: string | null; postponed_promoter_ids: string[] | null }> =>
  (await db.pool.query('select status, postponed_payout_date::text as postponed_payout_date, postponed_promoter_ids from payout_batch where id = $1', [batchId])).rows[0] as {
    status: string;
    postponed_payout_date: string | null;
    postponed_promoter_ids: string[] | null;
  };

/** 두 파드의 동시 만료 뒤 공통 기대(settlement §5.1: 처음은 한 번, 다시 부른 쪽도 처음 답, 감사·PAYOUT_HELD 한 번) */
const expectExpiredOnce = async (o: { batchId: string; results: ExpiryOut[]; statements: readonly string[]; promoterIds: readonly string[] }) => {
  const { batchId, results, statements, promoterIds } = o;
  expect(results.map((r) => r.firstExpiry).sort()).toEqual([false, true]);
  const winner = results.find((r) => r.firstExpiry)!;
  // 두 호출은 서로 다른 날짜를 냈다. 진 쪽도 이긴 쪽이 저장한 날짜·목록을 받는다
  for (const r of results) expect(r).toEqual({ batchId, status: 'EXPIRED', postponedPayoutDate: winner.postponedPayoutDate, promoterIds: [...promoterIds].sort(), firstExpiry: r.firstExpiry });
  expect(await batchPostponedOf(batchId)).toEqual({ status: 'EXPIRED', postponed_payout_date: winner.postponedPayoutDate, postponed_promoter_ids: [...promoterIds].sort() });
  expect(await auditsOf(batchId)).toEqual([expect.objectContaining({ event: 'EXPIRED', reason: 'payout-batch-expired', postponed_payout_date: winner.postponedPayoutDate })]);
  expect((await payoutHeldOf(statements)).map((e) => e.statementId).sort()).toEqual([...statements].sort());
  for (const statementId of statements) expect(await payoutDateOf(statementId)).toEqual({ payout_date: winner.postponedPayoutDate, payout_batch_id: null });
};

describe('F-06-3 S1c 실제 PostgreSQL 동시 만료', () => {
  test('F-06-3 S1c R-T29 ④-3 실제 PostgreSQL에서 같은 PREPARED 묶음을 두 번 함께 만료해도 처음은 한 번이다 [ASVS v5.0.0-2.3.4]', async () => {
    const batchId = await batchRow({ status: 'PREPARED' });
    const promoterA = randomUUID();
    const promoterB = randomUUID();
    const statements = [await statementRow({ payoutBatchId: null, promoterId: promoterA }), await statementRow({ payoutBatchId: null, promoterId: promoterB })];
    const [podA, podB] = racingPods();

    const results = (await Promise.all([
      podA.expireBatch(batchId, { approvalId: `system:${batchId}`, postponedPayoutDate: POSTPONED }),
      podB.expireBatch(batchId, { approvalId: `system:${batchId}`, postponedPayoutDate: '2026-12-03' }),
    ])) as ExpiryOut[];

    await expectExpiredOnce({ batchId, results, statements, promoterIds: [promoterA, promoterB] });
  });

  test('F-06-3 S1c R-T29 ④-3 실제 PostgreSQL에서 같은 PENDING_APPROVAL 묶음을 두 번 함께 만료해도 처음은 한 번이다 [ASVS v5.0.0-2.3.4]', async () => {
    const batchId = await batchRow({ status: 'PENDING_APPROVAL' });
    const promoterA = randomUUID();
    const promoterB = randomUUID();
    // 묶인 정산서 둘(판매자 A)과 묶음을 만든 뒤 확정된 같은 지급일 미결속 정산서(판매자 B, S1b RV-03 모양)
    const statements = [
      await statementRow({ payoutBatchId: batchId, promoterId: promoterA, amount: 1_000_000 }),
      await statementRow({ payoutBatchId: batchId, promoterId: promoterA, amount: 2_000_000 }),
      await statementRow({ payoutBatchId: null, promoterId: promoterB, amount: 3_000_000 }),
    ];
    const [podA, podB] = racingPods();

    const results = (await Promise.all([
      podA.expireBatch(batchId, { approvalId: randomUUID(), postponedPayoutDate: POSTPONED }),
      podB.expireBatch(batchId, { approvalId: randomUUID(), postponedPayoutDate: '2026-12-03' }),
    ])) as ExpiryOut[];

    await expectExpiredOnce({ batchId, results, statements, promoterIds: [promoterA, promoterB] });
    expect(Number((await db.pool.query('select count(*)::int as n from settlement_statement where payout_batch_id is not null')).rows[0]!.n)).toBe(0);
  });
});

describe('F-06-3 S1c 실제 PostgreSQL 다음 영업일 09시 묶음', () => {
  test('F-06-3 S1c R-T29 ④-5 실제 PostgreSQL에서 15시에 푼 09시 묶음의 정산서는 다음 영업일 09시 묶음에 들어간다', async () => {
    // 지급일 P(금)의 확정 정산서 둘. 다음 은행 영업일 P'는 월요일이다(공휴일은 [가정]대로 보지 않는다)
    const P = '2026-12-04';
    const NEXT = '2026-12-07';
    const promoters = [randomUUID(), randomUUID()];
    for (const promoterId of promoters) {
      await settlements.recordKyc(promoterId, 'VERIFIED');
      await seedTossSellers(store, promoterId, 'APPROVED');
    }
    const statements = [
      await statementRow({ payoutBatchId: null, promoterId: promoters[0]!, payoutDate: P, amount: 1_000_000 }),
      await statementRow({ payoutBatchId: null, promoterId: promoters[1]!, payoutDate: P, amount: 2_000_000 }),
    ];
    const batchesOn = async (payoutDate: string) =>
      (await db.pool.query('select id, status, total_amount::text as total, statement_count from payout_batch where payout_date = $1 order by created_at', [payoutDate])).rows as {
        id: string;
        status: string;
        total: string;
        statement_count: number;
      }[];

    // 09시: 묶지 않은 PREPARED 묶음이 생긴다
    expect(await settlements.prepareTossBatches(P)).toEqual({ prepared: 1 });
    const [prepared] = await batchesOn(P);
    expect(prepared).toMatchObject({ status: 'PREPARED', total: '3000000', statement_count: 2 });

    // 15시: 승인 없이 풀린다. 정산서는 미결속 그대로 지급일만 P'로 간다
    const out = (await settlements.expireBatch(prepared!.id, { approvalId: `system:${prepared!.id}`, postponedPayoutDate: NEXT })) as ExpiryOut;
    expect(out).toEqual({ batchId: prepared!.id, status: 'EXPIRED', postponedPayoutDate: NEXT, promoterIds: [...promoters].sort(), firstExpiry: true });
    for (const statementId of statements) expect(await payoutDateOf(statementId)).toEqual({ payout_date: NEXT, payout_batch_id: null });

    // 옛 지급일 P로 다시 준비해도 잡을 정산서가 없다(같은 정산서가 두 날짜의 묶음에 잡히지 않는다)
    expect(await settlements.prepareTossBatches(P)).toEqual({ prepared: 0 });
    // 다음 영업일 09시: 새 PREPARED 묶음이 같은 두 정산서의 건수·합계로 생긴다
    expect(await settlements.prepareTossBatches(NEXT)).toEqual({ prepared: 1 });
    const next = await batchesOn(NEXT);
    expect(next).toEqual([{ id: expect.any(String), status: 'PREPARED', total: '3000000', statement_count: 2 }]);
    expect(next[0]!.id).not.toBe(prepared!.id);
    expect((await batchesOn(P)).map((b) => ({ id: b.id, status: b.status }))).toEqual([{ id: prepared!.id, status: 'EXPIRED' }]);
    // 열린 묶음(PREPARED·PENDING_APPROVAL·APPROVED·SUBMITTED)은 새 묶음 하나뿐이고 정산서를 결속한 묶음은 없다
    expect(
      (await db.pool.query("select id from payout_batch where status in ('PREPARED', 'PENDING_APPROVAL', 'APPROVED', 'SUBMITTED')")).rows.map((r: { id: string }) => r.id),
    ).toEqual([next[0]!.id]);
    expect(Number((await db.pool.query('select count(*)::int as n from settlement_statement where payout_batch_id is not null')).rows[0]!.n)).toBe(0);
  });
});

describe('F-06-3 S1c 실제 PostgreSQL 만료 답', () => {
  test('F-06-3 S1c R-T29 ④-4 실제 PostgreSQL에서 지급 건이 있는 묶음은 409 payout-batch-not-expellable이고 아무것도 바꾸지 않는다 [ASVS v5.0.0-2.3.3]', async () => {
    const batchId = await batchRow({ status: 'PENDING_APPROVAL' });
    const statementId = await statementRow({ payoutBatchId: batchId, amount: 1_000_000 });
    await db.pool.query(
      `insert into payout (id, batch_id, statement_id, seq, amount, ref_payout_id, status, payout_date, auto_retry_count, created_at, updated_at)
       values ($1, $2, $3, 1, 1000000, $4, 'REQUESTED', $5, 0, $6, $6)`,
      [randomUUID(), batchId, statementId, `${statementId}-1`, PAYOUT_DATE, NOW],
    );
    const outbox = await outboxCount();

    await expect(expire(batchId)).rejects.toMatchObject({ status: 409, type: expect.stringMatching(/payout-batch-not-expellable$/) });

    expect(await batchPostponedOf(batchId)).toEqual({ status: 'PENDING_APPROVAL', postponed_payout_date: null, postponed_promoter_ids: null });
    expect(await payoutDateOf(statementId)).toEqual({ payout_date: PAYOUT_DATE, payout_batch_id: batchId });
    expect(await batchAuditCount(batchId)).toBe(0);
    expect(await outboxCount()).toBe(outbox);
  });

  test('F-06-3 S1c R-T29 ④-4 실제 PostgreSQL에서 응용 확인 뒤 지급 건이 생기면 만료 트랜잭션 안 확인이 409로 되돌린다 [ASVS v5.0.0-2.3.3]', async () => {
    // RV-02: 응용의 지급 건 확인(listPayouts)을 지난 뒤, 만료 원자 쓰기 직전에 다른 연결이 그 묶음의 지급 건을 만든 경합.
    // 판정은 실제 저장소의 트랜잭션(묶음 조건부 UPDATE → 지급 건 조회 → 409 던짐 → 되돌림)이 한다
    const batchId = await batchRow({ status: 'PENDING_APPROVAL' });
    const statementId = await statementRow({ payoutBatchId: batchId, amount: 1_000_000 });
    const outbox = await outboxCount();
    let inserted = 0;
    class PayoutAppearsStore extends DrizzleSettlementStore {
      override async expirePayoutBatchAtomically(...args: Parameters<DrizzleSettlementStore['expirePayoutBatchAtomically']>): Promise<boolean> {
        await db.pool.query(
          `insert into payout (id, batch_id, statement_id, seq, amount, ref_payout_id, status, payout_date, auto_retry_count, created_at, updated_at)
           values ($1, $2, $3, 1, 1000000, $4, 'REQUESTED', $5, 0, $6, $6)`,
          [randomUUID(), batchId, statementId, `${statementId}-1`, PAYOUT_DATE, NOW],
        );
        inserted += 1;
        return super.expirePayoutBatchAtomically(...args);
      }
    }
    const racing = new Settlements({
      store: new PayoutAppearsStore(db, clock),
      payments: new DrizzleSettlementPaymentSource(db),
      approvals: noApprovals,
      saleSuspensions: noSaleSuspensions,
      gateways: [new ManualPortonePayoutGateway(), new UnavailableTossPayoutGateway()],
      reauth: new MemoryReauthVerifier(),
      clock,
    });

    await expect(racing.expireBatch(batchId, { approvalId: randomUUID(), postponedPayoutDate: POSTPONED })).rejects.toMatchObject({
      status: 409,
      type: expect.stringMatching(/payout-batch-not-expellable$/),
    });

    // 응용 확인은 지났고(지급 건은 원자 쓰기 직전에 한 번 생겼다) 트랜잭션이 이미 바꾼 묶음 상태까지 되돌렸다
    expect(inserted).toBe(1);
    expect(await batchPostponedOf(batchId)).toEqual({ status: 'PENDING_APPROVAL', postponed_payout_date: null, postponed_promoter_ids: null });
    expect(await payoutDateOf(statementId)).toEqual({ payout_date: PAYOUT_DATE, payout_batch_id: batchId });
    expect(await batchAuditCount(batchId)).toBe(0);
    expect(await outboxCount()).toBe(outbox);
  });

  test('F-06-3 S1c R-T29 ④-4 실제 PostgreSQL에서 판매자 목록이 없는 옛 EXPIRED 묶음을 다시 불러도 빈 목록과 처음 날짜를 준다', async () => {
    // S1a 시절 행: EXPIRED·postponed_payout_date 있음·postponed_promoter_ids null(0042 이전)
    const batchId = randomUUID();
    await db.pool.query(
      `insert into payout_batch (id, pg, pg_store, payout_date, total_amount, statement_count, approval_id, status, postponed_payout_date, postponed_promoter_ids, created_at, updated_at)
       values ($1, 'TOSS', 'STANDARD', $2, 2000000, 2, null, 'EXPIRED', $3, null, $4, $4)`,
      [batchId, PAYOUT_DATE, POSTPONED, NOW],
    );
    const outbox = await outboxCount();

    const out = await expire(batchId, '2026-12-09');

    expect(out).toEqual({ batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: [], firstExpiry: false });
    expect(await batchPostponedOf(batchId)).toEqual({ status: 'EXPIRED', postponed_payout_date: POSTPONED, postponed_promoter_ids: null });
    expect(await batchAuditCount(batchId)).toBe(0);
    expect(await outboxCount()).toBe(outbox);
  });

  test('F-06-3 S1c R-T29 ④-4 실제 PostgreSQL에 0041·0042가 적용되어 만료 칸이 nullable로 있다', async () => {
    const columns = (
      await db.pool.query(
        `select table_name, column_name, data_type, is_nullable
           from information_schema.columns
          where table_schema = 'public'
            and ((table_name = 'payout_batch' and column_name in ('postponed_payout_date', 'postponed_promoter_ids'))
              or (table_name = 'payout_batch_audit' and column_name = 'postponed_payout_date'))
          order by table_name, column_name`,
      )
    ).rows;
    expect(columns).toEqual([
      { table_name: 'payout_batch', column_name: 'postponed_payout_date', data_type: 'date', is_nullable: 'YES' },
      { table_name: 'payout_batch', column_name: 'postponed_promoter_ids', data_type: 'jsonb', is_nullable: 'YES' },
      { table_name: 'payout_batch_audit', column_name: 'postponed_payout_date', data_type: 'date', is_nullable: 'YES' },
    ]);
    // 공용 실행기(@peaket/platform/migrations)의 적용 기록 표에 두 파일이 있다
    const applied = (await db.pool.query("select name from peaket_migration where name like '0041\\_%' or name like '0042\\_%' order by name")).rows.map((r: { name: string }) => r.name);
    expect(applied).toEqual(['0041_f06_3_payout_batch_postponed.sql', '0042_f06_3_payout_batch_postponed_promoters.sql']);
  });
});
