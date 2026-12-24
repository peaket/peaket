// FIX-payout-cancel-race J-T46: 지급 실행과 회차 취소의 겹침을 실제 PostgreSQL에서 만드는 무대(시험 담당, 2026-12-14). 계획 §5.1·§5.2.
// 진짜는 Settlements 둘(같은 DB를 보는 두 파드, 연결 풀이 다르다)·DrizzleSettlementStore·포트원 플랫폼과 토스 전송 어댑터다. 결제사와 ops 받기만 로컬 대역 서버다.
// 시각은 두 파드가 함께 쓰는 가짜 시계, 차례는 결제사 대역의 문(gate)·문지기 연결의 행 잠금·저장소 메서드 앞의 문으로만 만든다.
import 'reflect-metadata';
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database, type FakeClock } from '@peaket/platform';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect } from 'vitest';
import { migratePayment } from '../scripts/migrate.mjs';
import { HttpTossPayoutTransport } from '../src/modules/settlement/adapters/http-toss-payout-transport.js';
import { DrizzleSettlementPaymentSource, DrizzleSettlementStore, SettlementDueWorker, Settlements, TossPayoutGateway } from '../src/modules/settlement/index.js';
import type { PayoutBatchRecord, PayoutStatus, Pg, StatementRecord } from '../src/modules/settlement/domain/settlement.js';
import { OpsIntakeFake } from '../test/support/ops-intake-fake.js';
import { PortonePlatformFake } from '../test/support/portone-platform-fake.js';
import { ApprovalRows, batch, buildSettlements, kyc, payout, PORTONE_SECRET, portonePartnerRecord, statement, tossSellerRecord } from '../test/support/settlement-portone-harness.js';
import { startTossPayoutFake, type TossPayoutFake } from '../test/support/toss-payout-fake.js';
import { raceBehind, settle, untilWaiting } from './lock-race.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

/** 2026-11-27(금) 10:00 KST */
export const NOW = Date.parse('2026-11-27T01:00:00.000Z');
export const MINUTE = 60_000;
/** 답을 모르는 정산건을 조회하기까지(settlement §5.3 '보내는 중인 정산건', 10분 [가정]) */
export const UNKNOWN_FOR = 10 * MINUTE;
export const TICK = 30 * MINUTE;
/** 실행하는 날의 다음 영업일. 취소 뒤 새 판의 지급일(이의 기한 2영업일 다음 날, 12-02)은 이보다 늦다 */
export const PAYOUT_DATE = '2026-11-30';
/** 회차 매출 1,000만 원, 수수료 8.5%와 부가세를 뺀 지급액 */
const GROSS = 10_000_000;
export const PAYOUT = 9_065_000;
/** 취소로 400만 원을 돌려준 뒤의 새 판 지급액: 600만 − 51만 − 5만 1천 */
const REFUND = 4_000_000;
export const RECALCULATED = 5_439_000;
const LEGAL = '주식회사 피켓엔터';

export const APP_A = 'cancel-race-a';
export const APP_B = 'cancel-race-b';

export interface World {
  pg: Pg;
  eventId: string;
  promoterId: string;
  batchId: string;
  statementId: string;
  /** 같은 묶음의 다른 회차·다른 판매자 정산서(없으면 undefined) */
  otherId: string | undefined;
  requestId: string;
}

export type Pod = { store: DrizzleSettlementStore; settlements: Settlements };

export class CancelRaceStage {
  readonly portone = new PortonePlatformFake(PORTONE_SECRET);
  readonly ops = new OpsIntakeFake();
  readonly approvals = new ApprovalRows();
  toss!: TossPayoutFake;
  clock!: FakeClock;
  a!: Pod;
  b!: Pod;
  gatekeeper!: pg.Client;
  watcher!: pg.Client;
  #container: PostgresContainer | undefined;
  #dbs: Database[] = [];
  #tossTransport!: HttpTossPayoutTransport;

  async start(): Promise<void> {
    await this.portone.start();
    await this.ops.start();
    const key = randomBytes(32);
    const secretKey = `it_sk_${randomBytes(4).toString('hex')}`;
    this.toss = await startTossPayoutFake({ STANDARD: { secretKey, securityKey: key }, ESCROW: { secretKey: `${secretKey}_esc`, securityKey: key } });
    this.#tossTransport = new HttpTossPayoutTransport({ stores: { STANDARD: { secretKey, securityKeys: [key], webhookSecrets: [key.toString('hex')] }, ESCROW: { secretKey: `${secretKey}_esc`, securityKeys: [key], webhookSecrets: [key.toString('hex')] } } }, { baseUrl: this.toss.url, clock: fakeClock({ now: NOW }) });
    this.#container = await startPostgres();
    const { url } = this.#container;
    await migratePayment(url);
    this.#dbs = [APP_A, APP_B].map((applicationName) => createDatabase({ url, profile: 'general', max: 4, applicationName }));
    await ensureOutboxPartitions(this.#dbs[0]!, fakeClock({ now: NOW }), { daysAhead: 30 });
    this.gatekeeper = new pg.Client({ connectionString: url, application_name: 'cancel-race-gatekeeper' });
    this.watcher = new pg.Client({ connectionString: url, application_name: 'cancel-race-watcher' });
    await this.gatekeeper.connect();
    await this.watcher.connect();
  }

  async stop(): Promise<void> {
    await this.gatekeeper?.end().catch(() => undefined);
    await this.watcher?.end().catch(() => undefined);
    await Promise.allSettled(this.#dbs.map((d) => d.close()));
    this.#container?.stop();
    await this.portone.close();
    await this.ops.close();
    await this.toss?.close();
  }

  /** 시험마다 빈 DB와 새 파드 둘 */
  async reset(): Promise<void> {
    this.portone.reset();
    this.ops.reset();
    this.toss.payouts.clear();
    this.toss.requests.length = 0;
    this.approvals.rows.clear();
    await this.gatekeeper.query('rollback');
    await this.watcher.query(
      `truncate table payout_batch_audit, payout, payout_batch, settlement_statement, settlement_recalculation, partner_receivable, outbox,
       settlement_case_request, settlement_alert_request, portone_partner, portone_ledger_sync, payment_cancel, payment, seller_kyc, payout_account, toss_seller cascade`,
    );
    this.clock = fakeClock({ now: NOW });
    [this.a, this.b] = this.#dbs.map((d) => this.#pod(d)) as [Pod, Pod];
  }

  #pod(database: Database, platform = true): Pod {
    const store = new DrizzleSettlementStore(database, this.clock);
    const { deps } = buildSettlements(store, new DrizzleSettlementPaymentSource(database), { now: NOW, clock: this.clock, ...(platform ? { portone: this.portone } : {}), ops: this.ops, approvals: this.approvals });
    const settlements = new Settlements({
      ...deps,
      eventCommission: { rateBp: async () => 850 },
      tossTransport: this.#tossTransport,
      gateways: [deps.gateways.find((g) => g.pg === 'PORTONE')!, new TossPayoutGateway(this.#tossTransport)],
    });
    return { store, settlements };
  }

  /** 포트원 플랫폼이 꺼진 조립(사람이 콘솔에서 지급)의 파드 둘. 같은 DB를 본다 */
  consolePods(): [Pod, Pod] {
    return this.#dbs.map((d) => this.#pod(d, false)) as [Pod, Pod];
  }

  async q<T extends Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
    return (await this.watcher.query(text, values)).rows as T[];
  }

  advance(ms: number): void {
    this.clock.advance(ms);
  }

  /** 지급 준비가 끝난 판매자(확인·계좌·포트원 파트너·토스 셀러) */
  async partner(): Promise<string> {
    const promoterId = randomUUID();
    const since = new Date(NOW - 30 * 86_400_000);
    const { store } = this.a;
    await store.saveKyc(kyc(promoterId, since, { legalName: LEGAL, representative: '김대표' }));
    await store.savePayoutAccount({ promoterId, bankCode: '88', accountLast4: '8901', version: 1, changedAt: since, holdUntil: since, holderVerified: true, agencySyncPending: false });
    const pp = portonePartnerRecord(promoterId, since);
    await store.savePortonePartner(pp);
    this.portone.partners.set(pp.portonePartnerId, { id: pp.portonePartnerId, name: LEGAL, account: { bank: 'SHINHAN', number: '11012345678901', holder: LEGAL }, defaultContractId: 'c', scheduled: null });
    await store.saveTossSeller(tossSellerRecord(promoterId, 'STANDARD', 'APPROVED', since));
    return promoterId;
  }

  async #payment(eventId: string, pgName: Pg): Promise<string> {
    const id = randomUUID();
    await this.watcher.query(
      `insert into payment (id, order_id, event_id, attempt_id, attempt_no, pg, pg_store, pg_payment_ref, amount, cancelled_amount, status, idempotency_key, authenticated_at, status_changed_at, approved_at)
       values ($1, $2, $3, $4, 1, $5, 'STANDARD', $6, $7, 0, 'APPROVED', $8, $9, $9, $9)`,
      [id, randomUUID(), eventId, randomUUID(), pgName, `ref-${id}`, GROSS, `idem-${id}`, new Date(NOW - 10 * 86_400_000)],
    );
    return id;
  }

  /** 승인된 묶음 하나와 묶인 확정 정산서(회차 매출은 실제 결제 원장 행). other면 다른 회차의 정산서를 하나 더 묶는다 */
  async world(o: { pg: Pg; other?: boolean; status?: 'APPROVED' | 'PENDING_APPROVAL'; payoutDate?: string }): Promise<World> {
    const at = new Date(NOW - 86_400_000);
    const count = o.other ? 2 : 1;
    const payoutDate = o.payoutDate ?? PAYOUT_DATE;
    const b: PayoutBatchRecord = batch({ pg: o.pg, payoutDate, totalAmount: PAYOUT * count, statementCount: count, status: o.status ?? 'APPROVED', at, ...(o.status === 'PENDING_APPROVAL' ? { approvalId: null } : {}) });
    await this.a.store.insertPayoutBatch(b);
    const bound = async (): Promise<StatementRecord> => {
      const eventId = randomUUID();
      const promoterId = await this.partner();
      await this.#payment(eventId, o.pg);
      const s = statement({ promoterId, eventId, pg: o.pg, payoutDate, grossAmount: GROSS, commissionAmount: 850_000, commissionVat: 85_000, payoutAmount: PAYOUT, commissionRateBp: 850, payoutBatchId: b.batchId, at });
      await this.a.store.saveStatement(s);
      return s;
    };
    const s = await bound();
    const other = o.other ? await bound() : undefined;
    return { pg: o.pg, eventId: s.eventId!, promoterId: s.promoterId, batchId: b.batchId, statementId: s.statementId, otherId: other?.statementId, requestId: randomUUID() };
  }

  /** 지급 건 한 행을 바로 심는다(이미 겹친 자료·옛 서버가 넣은 자료). 결제사에 보낸 것이면 대역에도 같은 건을 둔다 */
  async seedPayout(o: { pg: Pg; batchId: string; statementId: string; status: PayoutStatus; pgPayoutId?: string | null; seq?: number; amount?: number; retryOfPayoutId?: string }): Promise<{ payoutId: string; pgPayoutId: string | null }> {
    const amount = o.amount ?? PAYOUT;
    const pgPayoutId = o.pgPayoutId === undefined ? (o.pg === 'PORTONE' ? o.statementId : `FP-${randomUUID()}`) : o.pgPayoutId;
    const p = payout({ batchId: o.batchId, statementId: o.statementId, amount, status: o.status, pgPayoutId, seq: o.seq ?? 1, payoutDate: PAYOUT_DATE, at: new Date(this.clock.now()), ...(o.retryOfPayoutId ? { retryOfPayoutId: o.retryOfPayoutId } : {}) });
    await this.a.store.insertPayouts([p]);
    if (pgPayoutId !== null && o.pg === 'PORTONE') this.portone.transfers.set(pgPayoutId, { id: pgPayoutId, partnerId: 'peaket-seeded', settlementAmount: amount, settlementDate: PAYOUT_DATE, status: 'SCHEDULED' });
    if (pgPayoutId !== null && o.pg === 'TOSS') this.toss.payouts.set(pgPayoutId, { id: pgPayoutId, store: 'STANDARD', refPayoutId: p.refPayoutId, destination: 'seeded', payoutDate: PAYOUT_DATE, amount, status: o.status, errorCode: null, transactionDescription: '정산' });
    return { payoutId: p.payoutId, pgPayoutId };
  }

  /** 답을 모르는 포트원 정산건(보내는 중)을 만든다. arrived면 포트원에는 만들어졌고 답만 잃었다. 마지막으로 보낸 시각을 돌려준다 */
  async loseAnswer(w: World, arrived: boolean): Promise<Date> {
    this.portone.fault('POST /platform/transfers/manual', arrived ? 'reset-after' : 'reset', 1);
    expect(await this.execute(this.a, w).outcome).toEqual({ ok: false, error: expect.objectContaining({ status: 503 }) });
    expect(this.portone.transfers.has(w.statementId)).toBe(arrived);
    return this.sentAt(w);
  }
  /** 토스가 지급을 만들었는데 답만 잃은 실행. 지급 건은 지급 ID가 빈 채 남고 묶음은 다시 보내기를 기다린다 */
  async loseTossAnswer(w: World): Promise<{ payoutId: string; createdAt: Date; key: unknown }> {
    this.toss.inject({ method: 'POST', path: /^\/v2\/payouts$/ }, 'LOST_ANSWER');
    expect(await this.execute(this.a, w).outcome).toEqual({ ok: true, value: expect.objectContaining({ status: 'APPROVED', lastSubmitError: 'NO_RESPONSE' }) });
    expect([...this.toss.payouts.values()].map((p) => p.status)).toEqual(['REQUESTED']);
    const rows = await this.q<{ id: string; created_at: Date; pg_payout_id: string | null }>('select id, created_at, pg_payout_id from payout where statement_id = $1', [w.statementId]);
    expect(rows).toEqual([{ id: expect.any(String), created_at: expect.any(Date), pg_payout_id: null }]);
    return { payoutId: rows[0]!.id, createdAt: rows[0]!.created_at, key: this.toss.calls('POST', /^\/v2\/payouts$/)[0]!.headers['idempotency-key'] };
  }

  /** 보낸 흔적(결제사 지급 ID가 빈 지급 건)의 마지막으로 보낸 시각(ADR-0466 결정 2) */
  async sentAt(w: World): Promise<Date> {
    const rows = await this.q<{ updated_at: Date; pg_payout_id: string | null }>('select updated_at, pg_payout_id from payout where statement_id = $1', [w.statementId]);
    expect(rows, '보낸 흔적이 없다').toEqual([{ updated_at: expect.any(Date), pg_payout_id: null }]);
    return rows[0]!.updated_at;
  }
  /** 그 시각에서 after만큼 지난 때로 시계를 옮긴다 */
  at(from: Date, after: number): void {
    this.clock.advance(from.getTime() + after - this.clock.now());
  }
  portoneCalls() {
    return { create: this.portone.calls('POST /platform/transfers/manual').length, lookup: this.portone.calls('GET /platform/transfers/{id}').length, cancel: this.portone.calls('DELETE /platform/transfers/{id}').length };
  }
  /** 겹침이 건드릴 수 있는 행 모두(아무것도 쓰지 않았는지 볼 때) */
  async rowsOf(w: World) {
    return {
      statements: await this.q('select id, status, hold_reason, payout_batch_id, updated_at from settlement_statement order by id'),
      payouts: await this.q('select id, status, pg_payout_id, updated_at from payout order by id'),
      batch: await this.q('select status, total_amount, statement_count from payout_batch where id = $1', [w.batchId]),
      events: await this.q('select count(*)::int as n from outbox'),
    };
  }
  /** 사람에게 남긴 흔적(대상 = 지급 건 ID) */
  async tracesOf(sourceId: string) {
    return {
      cases: await this.q<{ event_key: string; kind: string; detail: string | null }>('select event_key, kind, detail from settlement_case_request where source_id = $1', [sourceId]),
      alerts: await this.q<{ event_key: string; kind: string; severity: string }>('select event_key, kind, severity from settlement_alert_request where source_id = $1', [sourceId]),
    };
  }

  /** 실행까지 마친 묶음의 정산서에 실패한 지급 건 하나만 남은 상태(사람이 다시 보낼 수 있다) */
  async seedFailed(w: World): Promise<string> {
    await this.q("update settlement_statement set status = 'SCHEDULED' where id = $1", [w.statementId]);
    await this.q("update payout_batch set status = 'SUBMITTED' where id = $1", [w.batchId]);
    return (await this.seedPayout({ pg: w.pg, batchId: w.batchId, statementId: w.statementId, status: 'FAILED' })).payoutId;
  }
  /** 문지기 뒤에 보류(B)가 먼저, 사람의 재요청(A)이 다음으로 줄을 선다. 재요청은 보류가 끝나기 전의 정산서를 읽은 채 기다린다 */
  async holdThenRetry(w: World, payoutId: string) {
    await this.holdStatement(w.statementId);
    return raceBehind(
      { gatekeeper: this.gatekeeper, watcher: this.watcher, appA: APP_B, appB: APP_A },
      () => this.b.settlements.openEventRecalculation({ requestId: w.requestId, eventId: w.eventId, kind: 'CANCEL', confirmedAt: new Date(this.clock.now()) }),
      () => this.a.settlements.retryPayout(payoutId, { actorId: 'operator-1' }),
    );
  }
  async retryAuditsOf(payoutId: string): Promise<number> {
    return (await this.q<{ n: number }>('select count(*)::int as n from payout_retry_audit where payout_id = $1', [payoutId]))[0]!.n;
  }
  async nextSubmitAt(w: World): Promise<Date | null> {
    return (await this.q<{ next_submit_at: Date | null }>('select next_submit_at from payout_batch where id = $1', [w.batchId]))[0]!.next_submit_at;
  }

  execute(pod: Pod, w: World) {
    return settle(pod.settlements.executeBatch(w.batchId));
  }

  /** 회차 취소 확정 직후의 보류 열기 */
  openHold(pod: Pod, w: World) {
    return settle(pod.settlements.openEventRecalculation({ requestId: w.requestId, eventId: w.eventId, kind: 'CANCEL', confirmedAt: new Date(this.clock.now()) }));
  }

  /** 정산 일꾼 30분 tick의 다시 하기 */
  retry(pod: Pod = this.b): Promise<{ retried: number; pending: number }> {
    return pod.settlements.retryEventRecalculations();
  }

  /** 정산 일꾼 한 바퀴 전체(정기 tick) */
  tick(pod: Pod = this.b): Promise<void> {
    return new SettlementDueWorker({ settlements: pod.settlements, leader: { isLeader: () => true }, clock: this.clock }).tick(false);
  }

  /** 일괄 환불(400만 원)이 끝난 뒤의 완료 */
  async complete(w: World, pod: Pod = this.b) {
    const pay = (await this.q<{ id: string }>('select id from payment where event_id = $1', [w.eventId]))[0]!.id;
    const at = new Date(this.clock.now());
    const id = randomUUID();
    await this.watcher.query(
      `insert into payment_cancel (id, payment_id, idempotency_key, attempt, amount, reason, full_cancel, expected_balance, status, created_at, canceled_at)
       values ($1, $2, $3, 0, $4, 'EVENT_CANCELLED', false, $5, 'CANCELED', $6, $6)`,
      [id, pay, `cancel-${id}`, REFUND, GROSS, at],
    );
    await this.watcher.query("update payment set cancelled_amount = $2, status = 'PARTIAL_CANCELED' where id = $1", [pay, REFUND]);
    return pod.settlements.completeEventRecalculation(w.requestId, { completedAt: at });
  }

  /** 그 회차의 판들(판 차례) */
  versions(w: World) {
    return this.q<{ id: string; revision: number; status: string; payout_amount: number; payout_batch_id: string | null; payout_date: string; dispute_due_at: Date | null }>(
      'select id, revision, status, payout_amount::int as payout_amount, payout_batch_id, payout_date::text as payout_date, dispute_due_at from settlement_statement where event_id = $1 order by revision',
      [w.eventId],
    );
  }
  async statementOf(id: string) {
    return (await this.q<{ status: string; hold_reason: string | null; payout_batch_id: string | null }>('select status, hold_reason, payout_batch_id from settlement_statement where id = $1', [id]))[0];
  }
  payoutsOf(statementId: string) {
    return this.q<{ status: string; pg_payout_id: string | null; amount: number }>('select status, pg_payout_id, amount::int as amount from payout where statement_id = $1 order by seq', [statementId]);
  }
  /** 결제사 대역에 살아 있는 건(정산서 ID와 금액). 포트원은 SCHEDULED 정산건, 토스는 실패·취소가 아닌 지급이다 */
  liveAtPg(w: World): { statementId: string; amount: number }[] {
    return w.pg === 'PORTONE'
      ? [...this.portone.transfers.values()].filter((t) => t.status === 'SCHEDULED').map((t) => ({ statementId: t.id, amount: t.settlementAmount }))
      : [...this.toss.payouts.values()].filter((p) => p.status !== 'FAILED' && p.status !== 'CANCELED').map((p) => ({ statementId: p.refPayoutId.slice(0, 36), amount: p.amount }));
  }

  /**
   * 남은 판을 정상 길로 끝까지 지급한다: 이의 기한 뒤 자동 확정 → 지급 묶음 → 승인 → 실행.
   * 옛 판이 결제사에 살아 있으면 이때 같은 회차의 돈이 두 번 나간다.
   */
  async payLatest(w: World): Promise<void> {
    const latest = (await this.versions(w)).at(-1)!;
    if (latest.status !== 'NOTIFIED') return;
    this.advance(latest.dispute_due_at!.getTime() - this.clock.now());
    await this.a.settlements.confirmDueStatements();
    await this.payNewBatch(w.pg, latest.payout_date, this.a);
  }

  /** 그 지급일의 확정 정산서로 새 묶음을 만들어 승인하고 실행한다 */
  async payNewBatch(pgName: Pg, payoutDate: string, pod: Pod): Promise<string> {
    // 포트원 묶음은 이체 원장 잔액을 본다
    this.portone.accountTransfers.push({ id: randomUUID(), type: 'DEPOSIT', withdrawalType: null, payoutId: null, amount: 1, bank: null, accountNumber: null, holderName: null, balance: 1_000_000_000, tradedAt: new Date(this.clock.now()).toISOString() });
    const b = await pod.settlements.createPayoutBatch({
      pg: pgName,
      pgStore: 'STANDARD',
      payoutDate,
      actor: randomUUID(),
      ...(pgName === 'PORTONE' ? { portoneBalance: { amount: 1_000_000_000, observedAt: new Date(this.clock.now()).toISOString() } } : {}),
    });
    await pod.settlements.approveBatch(b.batchId, this.approvals.approve(b, new Date(this.clock.now())));
    await pod.settlements.executeBatch(b.batchId);
    return b.batchId;
  }

  /**
   * 공통 단언(계획 §5.1, settlement §13 J-T46 끝 문장): 그 회차의 살아 있는 지급은 최신 판 하나뿐이고 합이 그 판의 지급액을 넘지 않는다.
   * DB의 지급 건과 결제사 대역의 건을 따로 본다. 둘이 다르게 말하는 것이 이 묶음이 막는 사고다.
   */
  async oneLiveVersion(w: World): Promise<void> {
    const versions = await this.versions(w);
    const latest = versions.at(-1)!;
    const ids = new Set(versions.map((v) => v.id));
    const inDb = await this.q<{ statementId: string; amount: number }>(
      `select p.statement_id as "statementId", p.amount::int as amount from payout p where p.statement_id = any ($1) and p.status not in ('FAILED', 'CANCELED')`,
      [[...ids]],
    );
    const atPg = this.liveAtPg(w).filter((x) => ids.has(x.statementId));
    for (const [where, live] of [['결제사', atPg], ['DB', inDb]] as const) {
      const byRevision = live.map((x) => ({ revision: versions.find((v) => v.id === x.statementId)!.revision, amount: x.amount }));
      expect(byRevision.filter((x) => x.revision !== latest.revision), `${where}에 옛 판의 살아 있는 지급이 있다: ${JSON.stringify(byRevision)}`).toEqual([]);
      expect(live.reduce((n, x) => n + x.amount, 0), `${where}의 살아 있는 지급 합`).toBeLessThanOrEqual(latest.payout_amount);
    }
  }

  /** 문지기가 정산서 행을 잡는다. 지급 건의 외래 키 확인은 막지 않는다 */
  async holdStatement(id: string): Promise<void> {
    await this.gatekeeper.query('begin');
    expect((await this.gatekeeper.query('select id from settlement_statement where id = $1 for no key update', [id])).rowCount).toBe(1);
  }
  async holdBatch(id: string): Promise<void> {
    await this.gatekeeper.query('begin');
    expect((await this.gatekeeper.query('select id from payout_batch where id = $1 for update', [id])).rowCount).toBe(1);
  }
  release(): Promise<unknown> {
    return this.gatekeeper.query('commit');
  }
  untilWaiting(app: string, ended?: () => boolean) {
    return untilWaiting(this.watcher, app, ended);
  }
}
