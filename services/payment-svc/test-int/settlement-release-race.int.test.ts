// F-06-3 IR-02 J-T44 ⑧⑨⑩: 지급 묶음 풀기(반려)가 만료·지급 건 넣기·승인·다른 반려·포트원 실행 기록과 겹칠 때의 실제 PostgreSQL 시험(시험 담당, 2026-12-14). 계획 §4.4b L-01~L-09, §4.4c L-10~L-12.
// 정본: docs/features/settlement.md §5.1 '반려와 겹칠 때'·§13 J-T44 ⑧⑨, docs/data.md §5(묶음 행을 먼저 잠그고 상태·지급 건을 다시 본다), ADR-0452 '고침'.
// Docker 엔진이 필요하다(실제 PostgreSQL 18 컨테이너). 진짜는 Settlements·DrizzleSettlementStore·DB이고, 결제사 어댑터는 진짜 수기 어댑터를 감싸 호출만 센다.
// 차례를 만드는 법: 문지기 연결이 묶인 정산서 한 행을 FOR NO KEY UPDATE로 잡으면(지급 건의 외래 키 확인은 막지 않는다) 먼저 시작한 쪽이 묶음을 잡은 채 정산서에서 멈춘다.
// 둘째가 잠금을 기다리거나 끝날 때까지 본 뒤 문지기를 푼다. 둘째가 막히지 않고 끝나는 것은 옛 코드의 모습이라 '끝남'도 기다린다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migratePayment } from '../scripts/migrate.mjs';
import {
  DrizzleSettlementPaymentSource,
  DrizzleSettlementStore,
  ManualPortonePayoutGateway,
  MemoryReauthVerifier,
  type PayoutBatchAuditRecord,
  type PayoutBatchRecord,
  type PayoutSubmitResult,
  Settlements,
  UnavailableTossPayoutGateway,
} from '../src/modules/settlement/index.js';
import { boundBatch, NOW, PAYOUT_DATE, POSTPONED, releaseCases, releasePayout } from '../test/settlement-release-contract.js';
import { noApprovals, noSaleSuspensions } from '../test/settlement-support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const APP_A = 'ir02-release-a';
const APP_B = 'ir02-release-b';
const clock = fakeClock({ now: NOW.getTime() });

/** 진짜 수기 어댑터를 그대로 부르며 횟수만 센다 */
class CountingPortone extends ManualPortonePayoutGateway {
  submits = 0;
  override async submit(): Promise<PayoutSubmitResult> {
    this.submits += 1;
    return super.submit();
  }
}

let container: PostgresContainer | undefined;
let dbA: Database;
let dbB: Database;
let gatekeeper: pg.Client;
let watcher: pg.Client;
let gateway: CountingPortone;

beforeAll(async () => {
  container = await startPostgres();
  await migratePayment(container.url);
  dbA = createDatabase({ url: container.url, profile: 'general', max: 4, applicationName: APP_A });
  dbB = createDatabase({ url: container.url, profile: 'general', max: 4, applicationName: APP_B });
  await ensureOutboxPartitions(dbA, clock);
  gatekeeper = new pg.Client({ connectionString: container.url, application_name: 'ir02-gatekeeper' });
  watcher = new pg.Client({ connectionString: container.url, application_name: 'ir02-watcher' });
  await gatekeeper.connect();
  await watcher.connect();
}, 180_000);

afterAll(async () => {
  await gatekeeper?.end().catch(() => undefined);
  await watcher?.end().catch(() => undefined);
  await dbA?.close().catch(() => undefined);
  await dbB?.close().catch(() => undefined);
  container?.stop();
});

beforeEach(async () => {
  await gatekeeper.query('rollback');
  await watcher.query('truncate table payout_batch_audit, payout, payout_batch, settlement_statement, outbox, settlement_case_request, settlement_alert_request cascade');
  gateway = new CountingPortone();
});

const podOn = (database: Database) => {
  const store = new DrizzleSettlementStore(database, clock);
  const settlements = new Settlements({
    store,
    payments: new DrizzleSettlementPaymentSource(database),
    approvals: noApprovals,
    saleSuspensions: noSaleSuspensions,
    gateways: [gateway, new UnavailableTossPayoutGateway()],
    reauth: new MemoryReauthVerifier(),
    clock,
  });
  return { store, settlements };
};
const expire = (s: Settlements, batchId: string, postponedPayoutDate = POSTPONED) => s.expireBatch(batchId, { approvalId: `system:${batchId}`, postponedPayoutDate });

const waitingOn = async (app: string): Promise<number> =>
  Number((await watcher.query("select count(*)::int as n from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'", [app])).rows[0]!.n);
/** 그 연결이 잠금을 기다리는 것을 본다. ended를 주면 막히지 않고 끝난 것도 받아들인다 */
const untilWaiting = async (app: string, ended: () => boolean = () => false): Promise<'waiting' | 'ended'> => {
  for (let i = 0; i < 1_000; i += 1) {
    if ((await waitingOn(app)) > 0) return 'waiting';
    if (ended()) return 'ended';
    // fixed-wait: 잠금 대기는 알림이 없어 pg_stat_activity를 짧게 되묻는다(한도 안에 안 보이면 실패) F-06-3 IR-02
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`${app} 연결이 잠금을 기다리지 않았다`);
};
const hold = async (statementId: string): Promise<void> => {
  await gatekeeper.query('begin');
  expect((await gatekeeper.query('select id from settlement_statement where id = $1 for no key update', [statementId])).rowCount).toBe(1);
};

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };
const settle = <T>(p: Promise<T>): { outcome: Promise<Outcome<T>>; ended: () => boolean } => {
  let done = false;
  const outcome = p.then((value): Outcome<T> => ({ ok: true, value }), (error: unknown): Outcome<T> => ({ ok: false, error })).finally(() => {
    done = true;
  });
  return { outcome, ended: () => done };
};
/** 오류와 그 원인에서 PostgreSQL 오류 코드를 찾는다 */
const pgCode = (e: unknown): string | undefined => {
  for (let at = e; at instanceof Error; at = at.cause) if ('code' in at && typeof at.code === 'string' && /^[0-9A-Z]{5}$/.test(at.code)) return at.code;
  return undefined;
};
const refused = (type: string): Outcome<never> => ({ ok: false, error: expect.objectContaining({ status: 409, type: expect.stringMatching(new RegExp(`/${type}$`)) }) });

/** 문지기를 세우고 first(A 연결)가 묶음을 잡은 채 멈춘 뒤 second(B 연결)를 겹친다. 둘 다 교착 없이 끝난다 */
const race = async <T, U>(statementId: string, first: () => Promise<T>, second: () => Promise<U>): Promise<[Outcome<T>, Outcome<U>]> => {
  await hold(statementId);
  const a = settle(first());
  await untilWaiting(APP_A);
  const b = settle(second());
  await untilWaiting(APP_B, b.ended);
  await gatekeeper.query('commit');
  const outcomes: [Outcome<T>, Outcome<U>] = [await a.outcome, await b.outcome];
  expect(outcomes.map((o) => (o.ok ? undefined : pgCode(o.error))), '교착(40P01)으로 끝난 쪽이 있다').not.toContain('40P01');
  return outcomes;
};

const facts = async (batchId: string) => ({
  batch: (await watcher.query('select status, approval_id, postponed_payout_date::text as postponed, postponed_promoter_ids as promoters from payout_batch where id = $1', [batchId])).rows,
  statements: (await watcher.query('select status, payout_batch_id, payout_date::text as payout_date from settlement_statement order by id')).rows,
  audits: (await watcher.query('select event from payout_batch_audit where batch_id = $1 order by created_at', [batchId])).rows.map((r) => (r as { event: string }).event),
  payouts: Number((await watcher.query('select count(*)::int as n from payout where batch_id = $1', [batchId])).rows[0]!.n),
  held: Number((await watcher.query("select count(*)::int as n from outbox where convert_from(payload, 'UTF8')::jsonb->>'type' = 'PAYOUT_HELD'")).rows[0]!.n),
});
const twice = <T>(v: T): T[] => [v, v];
const freed = { status: 'CONFIRMED', payout_batch_id: null, payout_date: PAYOUT_DATE };
const released = { batch: [], statements: twice(freed), audits: [], payouts: 0, held: 0 };

/** 승인 쓰기 하나(Settlements.approveBatch가 저장소에 넘기는 값과 같은 모양) */
const approval = (batch: PayoutBatchRecord): [PayoutBatchRecord, PayoutBatchAuditRecord] => {
  const approvalId = randomUUID();
  return [
    { ...batch, status: 'APPROVED', approvalId, updatedAt: NOW },
    { auditId: randomUUID(), batchId: batch.batchId, approvalId, event: 'APPROVED', reason: 'payout-approved', requesterId: randomUUID(), approverId: randomUUID(), amount: batch.totalAmount, currency: 'KRW', createdAt: NOW },
  ];
};

describe('F-06-3 IR-02 묶음 풀기와 만료의 겹침', () => {
  test('F-06-3 IR-02 J-T44 ⑧ L-01 만료가 묶음을 먼저 잡으면 반려는 409이고 만료된 묶음과 감사가 남는다 [ASVS v5.0.0-2.3.4]', async () => {
    const { batch, statements } = await boundBatch(podOn(dbA).store, { status: 'PENDING_APPROVAL' });
    const { batchId } = batch;
    const promoters = statements.map((s) => s.promoterId).sort();
    const [first, second] = await race(statements[0].statementId, () => expire(podOn(dbA).settlements, batchId), () => podOn(dbB).settlements.releasePayoutBatch(batchId));

    expect(first).toEqual({ ok: true, value: { batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: promoters, firstExpiry: true } });
    expect(second).toEqual(refused('payout-batch-not-releasable'));
    expect(await facts(batchId)).toEqual({
      batch: [{ status: 'EXPIRED', approval_id: null, postponed: POSTPONED, promoters }],
      statements: twice({ status: 'CONFIRMED', payout_batch_id: null, payout_date: POSTPONED }),
      audits: ['EXPIRED'],
      payouts: 0,
      held: 2,
    });
    // ops가 다시 물으면 처음 답을 받는다(404가 아니다)
    expect(await expire(podOn(dbB).settlements, batchId, '2026-12-09')).toEqual({ batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: promoters, firstExpiry: false });
  });

  test('F-06-3 IR-02 J-T44 ⑧ L-02 반려가 묶음을 먼저 잡으면 만료는 409이고 아무것도 미뤄지지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const { batch, statements } = await boundBatch(podOn(dbA).store, { status: 'PENDING_APPROVAL' });
    const [first, second] = await race(statements[0].statementId, () => podOn(dbA).settlements.releasePayoutBatch(batch.batchId), () => expire(podOn(dbB).settlements, batch.batchId));

    expect(first).toEqual({ ok: true, value: { released: true } });
    expect(second).toEqual(refused('payout-batch-not-expellable'));
    expect(await facts(batch.batchId)).toEqual(released);
  });

  test('F-06-3 IR-02 J-T44 ⑧ L-06 반려 둘이 겹치면 하나만 풀고 하나는 409다 [ASVS v5.0.0-2.3.4]', async () => {
    const { batch, statements } = await boundBatch(podOn(dbA).store, { status: 'PENDING_APPROVAL' });
    const [first, second] = await race(statements[0].statementId, () => podOn(dbA).settlements.releasePayoutBatch(batch.batchId), () => podOn(dbB).settlements.releasePayoutBatch(batch.batchId));

    expect(first).toEqual({ ok: true, value: { released: true } });
    expect(second).toEqual(refused('payout-batch-not-releasable'));
    expect(await facts(batch.batchId)).toEqual(released);
  });
});

describe('F-06-3 IR-02 묶음 풀기와 지급의 겹침', () => {
  test('F-06-3 IR-02 J-T44 ⑧ L-03 지급 건을 넣는 트랜잭션이 먼저면 반려는 기다렸다가 409이고 지급 건이 지워지지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const approvalId = randomUUID();
    const { batch, statements } = await boundBatch(podOn(dbA).store, { status: 'APPROVED', approvalId });
    const payout = releasePayout(batch, statements[0]);
    // 넣고 아직 커밋하지 않은 지급 건. 외래 키가 묶음 행에 FOR KEY SHARE를 건다
    await gatekeeper.query('begin');
    await gatekeeper.query(
      `insert into payout (id, batch_id, statement_id, seq, amount, ref_payout_id, status, payout_date, auto_retry_count, created_at, updated_at)
       values ($1, $2, $3, 1, $4, $5, 'REQUESTED', $6, 0, $7, $7)`,
      [payout.payoutId, payout.batchId, payout.statementId, payout.amount, payout.refPayoutId, payout.payoutDate, NOW],
    );
    const release = settle(podOn(dbB).settlements.releasePayoutBatch(batch.batchId));
    expect(await untilWaiting(APP_B, release.ended)).toBe('waiting');
    await gatekeeper.query('commit');

    expect(await release.outcome).toEqual(refused('payout-batch-not-releasable'));
    expect(await facts(batch.batchId)).toEqual({
      batch: [{ status: 'APPROVED', approval_id: approvalId, postponed: null, promoters: null }],
      statements: twice({ status: 'CONFIRMED', payout_batch_id: batch.batchId, payout_date: PAYOUT_DATE }),
      audits: [],
      payouts: 1,
      held: 0,
    });
  });

  test('F-06-3 IR-02 J-T44 ⑧ L-04 반려가 묶음을 먼저 잡으면 실행은 결제사를 부르기 전에 실패한다 [ASVS v5.0.0-2.3.4]', async () => {
    const { batch, statements } = await boundBatch(podOn(dbA).store, { status: 'APPROVED', approvalId: randomUUID() });
    const [first, second] = await race(statements[0].statementId, () => podOn(dbA).settlements.releasePayoutBatch(batch.batchId), () => podOn(dbB).settlements.executeBatch(batch.batchId));

    expect(first).toEqual({ ok: true, value: { released: true } });
    expect(second.ok).toBe(false);
    expect(gateway.submits).toBe(0);
    expect(await facts(batch.batchId)).toEqual(released);
  });

  test('F-06-3 IR-02 J-T44 ⑧ L-05 반려가 묶음을 먼저 잡으면 승인은 지고 승인 감사도 남지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const { batch, statements } = await boundBatch(podOn(dbA).store, { status: 'PENDING_APPROVAL' });
    const [first, second] = await race(statements[0].statementId, () => podOn(dbA).store.releasePayoutBatch(batch.batchId), () => podOn(dbB).store.approvePayoutBatchAtomically(...approval(batch)));

    expect([first, second]).toEqual([{ ok: true, value: true }, { ok: true, value: false }]);
    expect(await facts(batch.batchId)).toEqual(released);
  });
});

describe('F-06-3 IR-02 만료와 승인·실행의 겹침', () => {
  test('F-06-3 IR-02 J-T44 ⑨ L-08 승인이 먼저 묶음을 잡으면 만료는 기다렸다가 409이고 정산서를 미루지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const { batch } = await boundBatch(podOn(dbA).store, { status: 'PENDING_APPROVAL' });
    const approvalId = randomUUID();
    await gatekeeper.query('begin');
    await gatekeeper.query("update payout_batch set status = 'APPROVED', approval_id = $2 where id = $1 and status = 'PENDING_APPROVAL' and approval_id is null", [batch.batchId, approvalId]);
    const late = settle(expire(podOn(dbB).settlements, batch.batchId));
    expect(await untilWaiting(APP_B, late.ended)).toBe('waiting');
    await gatekeeper.query('commit');

    expect(await late.outcome).toEqual(refused('payout-batch-not-expellable'));
    expect(await facts(batch.batchId)).toEqual({
      batch: [{ status: 'APPROVED', approval_id: approvalId, postponed: null, promoters: null }],
      statements: twice({ status: 'CONFIRMED', payout_batch_id: batch.batchId, payout_date: PAYOUT_DATE }),
      audits: [],
      payouts: 0,
      held: 0,
    });
  });

  test('F-06-3 IR-02 J-T44 ⑨ L-08 승인 ID가 이미 적힌 묶음은 상태가 승인 대기여도 만료와 다른 승인이 모두 바꾸지 못한다 [ASVS v5.0.0-2.3.4]', async () => {
    // 승인은 상태와 approval_id를 함께 바꾸므로 위 시험에서는 두 조건이 서로를 가린다. 빈 approval_id 조건(docs/data.md §5)만 따로 본다
    const approvalId = randomUUID();
    const { batch } = await boundBatch(podOn(dbA).store, { status: 'PENDING_APPROVAL', approvalId });
    const before = await facts(batch.batchId);

    await expect(expire(podOn(dbA).settlements, batch.batchId)).rejects.toMatchObject({ status: 409, type: expect.stringMatching(/\/payout-batch-not-expellable$/) });
    expect(await podOn(dbB).store.approvePayoutBatchAtomically(...approval(batch))).toBe(false);
    expect(await facts(batch.batchId)).toEqual(before);
    expect(before).toMatchObject({ batch: [{ status: 'PENDING_APPROVAL', approval_id: approvalId, postponed: null }], audits: [], held: 0 });
  });

  test('F-06-3 IR-02 J-T44 ⑨ L-09 만료가 먼저 묶음을 잡으면 승인은 지고 실행은 409이며 결제사를 부르지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const { batch, statements } = await boundBatch(podOn(dbA).store, { status: 'PENDING_APPROVAL' });
    const [first, second] = await race(statements[0].statementId, () => expire(podOn(dbA).settlements, batch.batchId), () => podOn(dbB).store.approvePayoutBatchAtomically(...approval(batch)));

    expect(first).toEqual({ ok: true, value: expect.objectContaining({ status: 'EXPIRED', firstExpiry: true }) });
    expect(second).toEqual({ ok: true, value: false });
    await expect(podOn(dbB).settlements.executeBatch(batch.batchId)).rejects.toMatchObject({ status: 409, type: expect.stringMatching(/\/payout-batch-not-approved$/) });
    expect(gateway.submits).toBe(0);
    expect(await facts(batch.batchId)).toMatchObject({ batch: [{ status: 'EXPIRED', approval_id: null }], audits: ['EXPIRED'], payouts: 0, held: 2 });
  });
});

describe('F-06-3 IR-02 포트원 실행 기록의 겹침', () => {
  const BULK = 'bulk-ir02';
  /** 적힌 일괄 지급 ID와 거절이 남긴 흔적 */
  const recorded = async (batchId: string) => ({
    bulk: (await watcher.query('select status, portone_bulk_payout_id as id from payout_batch where id = $1', [batchId])).rows,
    cases: (await watcher.query('select event_key, kind, source_id, detail from settlement_case_request order by event_key')).rows,
    alerts: (await watcher.query('select event_key, kind, severity, source_id from settlement_alert_request order by event_key')).rows,
  });
  const traceOf = (batchId: string, bulkPayoutId: string, because: string) => {
    const target = `${batchId}:${bulkPayoutId}`;
    const key = `portone-execution-refused:${target}`;
    return {
      cases: [{ event_key: key, kind: 'PORTONE_LEDGER_MISMATCH', source_id: target, detail: expect.stringContaining(because) }],
      alerts: [{ event_key: key, kind: 'settlement_portone_withdrawal_unmatched', severity: 'SEV2', source_id: target }],
    };
  };

  test('F-06-3 IR-02 J-T44 ⑩ L-10 반려가 묶음을 먼저 잡으면 실행 기록은 성공이 아니라 409이고 CS 건과 SEV2가 하나씩 남는다 [ASVS v5.0.0-2.3.4, v5.0.0-16.5.3]', async () => {
    const { batch, statements } = await boundBatch(podOn(dbA).store, { status: 'APPROVED', approvalId: randomUUID() });
    const { batchId } = batch;
    const [first, second] = await race(statements[0].statementId, () => podOn(dbA).settlements.releasePayoutBatch(batchId), () => podOn(dbB).settlements.recordPortoneExecution(batchId, BULK));

    expect(first).toEqual({ ok: true, value: { released: true } });
    expect(second).toEqual(refused('payout-batch-not-approved'));
    expect(await facts(batchId)).toEqual(released);
    expect(await recorded(batchId)).toEqual({ bulk: [], ...traceOf(batchId, BULK, '묶음 없음') });
    // 되풀이해도 하나다
    await expect(podOn(dbA).settlements.recordPortoneExecution(batchId, BULK)).rejects.toMatchObject({ status: 409 });
    expect(await recorded(batchId)).toEqual({ bulk: [], ...traceOf(batchId, BULK, '묶음 없음') });
  });

  test.each(['PREPARED', 'PENDING_APPROVAL', 'EXPIRED', 'COMPLETED', 'PARTIAL_FAILED'] as const)('F-06-3 IR-02 J-T44 ⑩ L-10 실제 PostgreSQL: %s 묶음에는 적지 못하고 흔적이 남는다', async (status) => {
    const { batch } = await boundBatch(podOn(dbA).store, { status });
    const { batchId } = batch;
    await expect(podOn(dbA).settlements.recordPortoneExecution(batchId, BULK)).rejects.toMatchObject({ status: 409, slug: 'payout-batch-not-approved' });
    expect(await recorded(batchId)).toEqual({ bulk: [{ status, id: null }], ...traceOf(batchId, BULK, status) });
  });

  test('F-06-3 IR-02 J-T44 ⑩ L-11 실행 기록이 먼저면 반려는 기다렸다가 409이고 적힌 ID와 정산서 결속이 남는다 [ASVS v5.0.0-2.3.4]', async () => {
    const approvalId = randomUUID();
    const { batch } = await boundBatch(podOn(dbA).store, { status: 'APPROVED', approvalId });
    const { batchId } = batch;
    await gatekeeper.query('begin');
    expect((await gatekeeper.query("update payout_batch set status = 'SUBMITTED', portone_bulk_payout_id = $2 where id = $1 and status = 'APPROVED' and portone_bulk_payout_id is null", [batchId, BULK])).rowCount).toBe(1);
    const release = settle(podOn(dbB).settlements.releasePayoutBatch(batchId));
    expect(await untilWaiting(APP_B, release.ended)).toBe('waiting');
    await gatekeeper.query('commit');

    expect(await release.outcome).toEqual(refused('payout-batch-not-releasable'));
    expect(await facts(batchId)).toEqual({
      batch: [{ status: 'SUBMITTED', approval_id: approvalId, postponed: null, promoters: null }],
      statements: twice({ status: 'CONFIRMED', payout_batch_id: batchId, payout_date: PAYOUT_DATE }),
      audits: [],
      payouts: 0,
      held: 0,
    });
    expect(await recorded(batchId)).toEqual({ bulk: [{ status: 'SUBMITTED', id: BULK }], cases: [], alerts: [] });
  });

  test('F-06-3 IR-02 J-T44 ⑩ L-12 서로 다른 일괄 지급 ID의 기록 둘이 겹치면 하나만 적히고 진 쪽은 409와 흔적을 남긴다 [ASVS v5.0.0-2.3.4]', async () => {
    const { batch } = await boundBatch(podOn(dbA).store, { status: 'APPROVED', approvalId: randomUUID() });
    const { batchId } = batch;
    await gatekeeper.query('begin');
    expect((await gatekeeper.query('select id from payout_batch where id = $1 for update', [batchId])).rowCount).toBe(1);
    const ids = ['bulk-a', 'bulk-b'] as const;
    const both = [settle(podOn(dbA).settlements.recordPortoneExecution(batchId, ids[0])), settle(podOn(dbB).settlements.recordPortoneExecution(batchId, ids[1]))] as const;
    expect([await untilWaiting(APP_A, both[0].ended), await untilWaiting(APP_B, both[1].ended)]).toEqual(['waiting', 'waiting']);
    await gatekeeper.query('commit');
    const outcomes = [await both[0].outcome, await both[1].outcome];

    const won = outcomes.findIndex((o) => o.ok);
    const [winner, loser] = won === 0 ? ids : [ids[1], ids[0]];
    expect(outcomes[won]).toEqual({ ok: true, value: expect.objectContaining({ batchId, status: 'SUBMITTED', portoneBulkPayoutId: winner }) });
    expect(outcomes[won === 0 ? 1 : 0]).toEqual(refused('settlement-state-conflict'));
    expect(await recorded(batchId)).toEqual({ bulk: [{ status: 'SUBMITTED', id: winner }], ...traceOf(batchId, loser, winner) });
  });
});

describe('F-06-3 IR-02 묶음 풀기(실제 PostgreSQL)', () => {
  test.each(releaseCases)('F-06-3 IR-02 J-T44 ⑧ L-07 실제 PostgreSQL: $name', async ({ run }) => {
    await run(podOn(dbA).store);
  });
});
