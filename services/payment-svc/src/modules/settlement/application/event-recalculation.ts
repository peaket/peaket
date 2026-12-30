// 회차 취소·연기 환급의 정산 보류와 다시 계산(F-07-8 계획 I-03, ADR-0380 결정 1·4·5·6·8, settlement §4.1 '다시 계산'·§4.4·§7·§12, 03 §2.12 T10·T14~T17·T19).
// - 보류 열기(확정 직후, purchase-svc가 부름): 요청 한 행(PENDING)을 쓰고 그 회차의 살아 있는 정산서를 상태별로 다룬다(recalculationActionOf).
//   묶이지 않은 CONFIRMED는 HELD(RECALCULATION), 묶음에 묶인 접수 전 CONFIRMED는 묶음에서 빼고 상계를 되돌린 뒤 HELD(포트원이면 정산건이 남지 않은 것을 먼저 확인한다, ADR-0466), 토스 REQUESTED 예약지급은 취소 뒤 T10,
//   포트원은 수기 정산건 취소 뒤 T10, 지급 건이 진행 중·끝난 정산서는 다시 계산하지 않는다(skipped). 결제사 취소가 실패하면 그 정산서만 다시 하기(retrying)다.
// - 완료(일괄 환불 끝): 대상 정산서마다 한 트랜잭션에 새 판(판 + 1, 옛 판의 고정 수수료율·적용된 조정 합, 바로 NOTIFIED·2영업일)과 옛 판 SUPERSEDED,
//   남은 상계 되돌림, 옛 판 음수 미수금 닫기(남은 금액만큼, 돌려받은 금액은 새 판 조정 합에)를 쓴다. 다시 하기가 남으면 요청은 PENDING에 남는다.
// - 다시 하기(정산 일꾼 30분 tick): PENDING 요청을 다시 돌린다. 완료를 받은 요청이면 취소에 성공한 정산서를 그 자리에서 다시 계산하고, 끝내 안 되면 skipped로 옮겨
//   대기 동안의 환급을 계산 뒤 환급 미수금으로 잡는다(U-R1).
// 결과(recalculated)는 저장소의 새 판에서 다시 세므로, 겹친 두 완료가 같은 답을 준다. 외부 결제사 호출은 트랜잭션 밖이다.
import { uuidv7, type Clock } from '@peaket/platform';
import type { EventCommissionRateSource, PayoutWrite, PortonePlatformTransport, ReverseOffset, SettlementApprovalLog, SettlementPaymentSource, SettlementStore, StatementTransition, TossPayoutTransport } from '../domain/ports.js';
import { isLivePayout, isUnansweredPayout, UNANSWERED_ALERT_MS } from '../domain/payout-liveness.js';
import { recalculationActionOf, type RecalculationAction } from '../domain/recalculation.js';
import {
  calculateEventStatement,
  dateOnly,
  DISPUTE_WINDOW_BUSINESS_DAYS,
  isRecalculatedBy,
  negativeStatementSourceRef,
  payoutAmountOf,
  payoutEvent,
  recalculationView,
  SettlementProblem,
  statementNotifiedEvent,
  type EventRecalculationView,
  type PayoutRecord,
  type RecalculatedStatement,
  type RecalculationKind,
  type SettlementRecalculationRecord,
  type StatementAuditRecord,
  type StatementRecord,
  type StatementStatus,
} from '../domain/settlement.js';
import { bankBusinessDaysAfter } from '../domain/bank-calendar.js';
import { addBusinessDays as addKstBusinessDays } from '../domain/business-calendar.js';
import { alertRequest } from './payout-overlap-check.js';
import { closedPayoutUpdates, closePortoneTransfer } from './portone-transfer-closing.js';
import type { RefundsAfterCalculation } from './refunds-after-calculation.js';

export interface EventRecalculationDeps {
  readonly store: SettlementStore;
  readonly payments: SettlementPaymentSource;
  readonly clock: Clock;
  readonly holidays: ReadonlySet<string>;
  readonly refunds: RefundsAfterCalculation;
  readonly eventCommission?: EventCommissionRateSource | undefined;
  readonly commissionRateBp?: number | undefined;
  readonly tossTransport?: TossPayoutTransport | undefined;
  readonly portone?: PortonePlatformTransport | undefined;
  readonly log?: SettlementApprovalLog | undefined;
  /** 결제사 취소 실패의 구조화 로그(settlement_recalculation_cancel_failed, 정산서 ID·결제사·까닭 종류만) */
  readonly onCancelFailed?: ((o: { statementId: string; pg: string; reason: string }) => void) | undefined;
}

/** 다시 하기 tick의 한 번 상한 [가정] */
export const RECALCULATION_RETRY_LIMIT = 50;
/** 회차 취소로 막힌 토스 지급 건의 접수 여부를 1시간 [가정] 넘게 모름(SEV3, settlement §11, RB-19) */
export const TOSS_UNCONFIRMED_ALERT = 'settlement_toss_payout_unconfirmed';
/** 완료 때 다시 계산할 수 있는 출발 상태(옛 판 감사 T14~T17·T19) */
const RECALCULABLE: readonly StatementStatus[] = ['NOTIFIED', 'DISPUTED', 'CONFIRMED', 'HELD', 'CARRIED_OVER'];

const uniq = (xs: readonly string[]): string[] => [...new Set(xs)];
const without = (xs: readonly string[], id: string): string[] => xs.filter((x) => x !== id);
const errorKind = (e: unknown): string => (e instanceof Error ? (e.name === 'Error' ? 'error' : e.name).slice(0, 60) : 'unknown');

const cancelledPayoutUpdates = (payouts: readonly PayoutRecord[], at: Date): NonNullable<PayoutWrite['payoutUpdates']> =>
  payouts.map((p) => ({ payoutId: p.payoutId, from: ['REQUESTED'], set: { status: 'CANCELED', updatedAt: at } }));

/** 다시 계산하기 전에 보류부터 해야 하는 상태: 결제사에 넘어갔거나 지급이 끝났다 */
const HOLD_FIRST: readonly StatementStatus[] = ['SCHEDULED', 'PAID', 'FAILED'];
const isRecalculable = (s: StatementRecord): boolean => RECALCULABLE.includes(s.status) && !(s.status === 'CONFIRMED' && s.payoutBatchId !== null);

/** 요청 한 건에 쌓이는 정산서 ID 목록 셋(보류함·다시 계산하지 않음·다시 하기) */
class StatementProgress {
  #held: string[];
  #skipped: string[];
  #retry: string[];

  constructor(rec: SettlementRecalculationRecord) {
    this.#held = [...rec.heldStatementIds];
    this.#skipped = [...rec.skippedStatementIds];
    this.#retry = [...rec.retryStatementIds];
  }

  isSkipped(id: string): boolean {
    return this.#skipped.includes(id);
  }

  get needsRetry(): boolean {
    return this.#retry.length > 0;
  }

  /** 다시 하기 목록은 그대로 둔다: 보류 저장까지 끝난 쪽에서만 지운다(건너뜀은 끝난 것이라 addSkipped가 함께 지운다) */
  addHeld(id: string): void {
    this.#held = uniq([...this.#held, id]);
  }

  addSkipped(id: string): void {
    this.#skipped = uniq([...this.#skipped, id]);
    this.clearRetry(id);
  }

  addRetry(id: string): void {
    this.#retry = uniq([...this.#retry, id]);
  }

  clearRetry(id: string): void {
    this.#retry = without(this.#retry, id);
  }

  applyTo(rec: SettlementRecalculationRecord, updatedAt: Date): SettlementRecalculationRecord {
    return { ...rec, heldStatementIds: this.#held, skippedStatementIds: this.#skipped, retryStatementIds: this.#retry, updatedAt };
  }
}

type HoldOutcome = 'HELD' | 'KEPT' | 'SKIPPED' | 'RETRY';

export class EventRecalculations {
  constructor(private readonly d: EventRecalculationDeps) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  #audit(statementId: string, fromStatus: StatementStatus, toStatus: StatementStatus, reason: string, at: Date): StatementAuditRecord {
    return { auditId: uuidv7(this.d.clock), statementId, fromStatus, toStatus, reason, actor: 'system', createdAt: at };
  }

  /** 보류 열기(PUT …/event-recalculations/{requestId}). 같은 요청 ID·같은 본문이면 남은 일만 하고 같은 답, 다른 회차·종류면 409 */
  async open(input: { requestId: string; eventId: string; kind: RecalculationKind; confirmedAt: Date }): Promise<EventRecalculationView> {
    const now = this.#now();
    const fresh: SettlementRecalculationRecord = {
      requestId: input.requestId,
      eventId: input.eventId,
      kind: input.kind,
      state: 'PENDING',
      confirmedAt: input.confirmedAt,
      openedAt: now,
      completedAt: null,
      partial: false,
      heldStatementIds: [],
      skippedStatementIds: [],
      retryStatementIds: [],
      result: null,
      updatedAt: now,
    };
    const { record } = await this.d.store.insertRecalculation(fresh);
    if (record.eventId !== input.eventId || record.kind !== input.kind) throw new SettlementProblem('recalculation-conflict', 409, '같은 요청 ID로 다른 회차·종류의 다시 계산이 있습니다');
    if (record.state === 'DONE') return record.result ?? recalculationView(record);
    const after = await this.#holdPass(record);
    return recalculationView(after);
  }

  /** 완료(POST …/{requestId}/completion). DONE이면 처음 답. 없으면 404 */
  async complete(requestId: string, input: { completedAt: Date; partial?: boolean }): Promise<EventRecalculationView> {
    let rec = await this.d.store.findRecalculation(requestId);
    if (!rec) throw new SettlementProblem('not-found', 404, '찾을 수 없습니다');
    if (rec.state === 'DONE') return rec.result ?? recalculationView(rec);
    if (rec.completedAt === null) {
      // 완료를 받은 것을 먼저 남긴다(이 호출이 중간에 끊겨도 다시 하기 tick이 이어 간다)
      const next: SettlementRecalculationRecord = { ...rec, completedAt: input.completedAt, partial: input.partial ?? false, updatedAt: this.#now() };
      if (await this.d.store.saveRecalculation(next)) rec = next;
      else {
        rec = await this.d.store.findRecalculation(requestId);
        if (!rec) throw new SettlementProblem('not-found', 404, '찾을 수 없습니다');
        if (rec.state === 'DONE') return rec.result ?? recalculationView(rec);
      }
    }
    return this.#finish(rec);
  }

  /** 다시 하기(정산 일꾼 30분 tick). retried = 다시 하기 목록에서 빠진 정산서 수, pending = 아직 PENDING인 요청 수 */
  async retry(limit = RECALCULATION_RETRY_LIMIT): Promise<{ retried: number; pending: number }> {
    let retried = 0;
    let pending = 0;
    for (const rec of await this.d.store.listPendingRecalculations(limit)) {
      const before = rec.retryStatementIds.length;
      const after = rec.completedAt === null ? await this.#holdPass(rec) : await this.#finishRecord(rec);
      retried += Math.max(0, before - after.retryStatementIds.length);
      if (after.state === 'PENDING') pending += 1;
    }
    return { retried, pending };
  }

  /** 보류 열기·다시 하기: 살아 있는 정산서마다 상태별 처리. 이미 한 것은 건너뛴다(멱등) */
  async #holdPass(rec: SettlementRecalculationRecord): Promise<SettlementRecalculationRecord> {
    const progress = new StatementProgress(rec);
    for (const s of await this.d.store.listLiveEventStatements(rec.eventId)) {
      if (isRecalculatedBy(rec, s) || progress.isSkipped(s.statementId)) continue;
      const outcome = await this.#hold(rec, s);
      switch (outcome) {
        case 'HELD':
          progress.addHeld(s.statementId);
          progress.clearRetry(s.statementId);
          break;
        case 'SKIPPED':
          progress.addSkipped(s.statementId);
          await this.d.refunds.settleStatement(s);
          break;
        case 'RETRY':
          progress.addRetry(s.statementId);
          break;
        case 'KEPT':
          progress.clearRetry(s.statementId);
          break;
      }
    }
    return this.#save(progress.applyTo(rec, this.#now()));
  }

  async #save(next: SettlementRecalculationRecord): Promise<SettlementRecalculationRecord> {
    if (await this.d.store.saveRecalculation(next)) return next;
    // 다른 파드가 먼저 끝냈다(DONE은 덮지 않는다)
    return (await this.d.store.findRecalculation(next.requestId)) ?? next;
  }

  async #livePayouts(s: StatementRecord): Promise<PayoutRecord[]> {
    if (s.payoutBatchId === null) return [];
    const rows = (await this.d.store.listPayouts(s.payoutBatchId)).filter((p) => p.statementId === s.statementId);
    const replaced = new Set(rows.map((r) => r.retryOfPayoutId).filter((id): id is string => id !== null));
    return rows.filter((r) => !replaced.has(r.payoutId));
  }

  /** 정산서 하나의 보류 처리 */
  async #hold(rec: SettlementRecalculationRecord, s: StatementRecord): Promise<HoldOutcome> {
    const payouts = await this.#livePayouts(s);
    const action: RecalculationAction = recalculationActionOf({ status: s.status, payoutBatchId: s.payoutBatchId, pg: s.pg, payouts });
    switch (action) {
      case 'KEEP':
        return 'KEPT';
      case 'SKIP':
        return 'SKIPPED';
      case 'HOLD':
      case 'UNBATCH_HOLD':
        if (s.status === 'CONFIRMED') return this.#holdConfirmed(rec, s);
        return (await this.#writeHold(rec, s, [])) ? 'HELD' : 'RETRY';
      case 'CANCEL_TOSS':
        return this.#cancelToss(rec, s, payouts);
      case 'CANCEL_PORTONE':
        return this.#cancelPortone(rec, s, payouts);
    }
  }

  /**
   * 접수 전(CONFIRMED) 정산서의 보류(ADR-0466 결정 3). 답을 모르는 지급은 보낸 결제사에만 묻고, 모르면 아무것도 쓰지 않고 다시 하기에 남긴다.
   * 포트원은 묶였든 아니든, 지급 건이 없거나 취소된 것만 남았든 정산건이 살아 있지 않은 것을 확인한 뒤 뺀다(옛 서버가 흔적 없이 남긴 정산건을 여기서 잡는다).
   * 토스는 접수 여부를 조회할 길이 없어 시간이나 오류 응답으로 닫지 않고, 전송 일꾼이 같은 멱등키로 받은 답을 기다린다
   */
  async #holdConfirmed(rec: SettlementRecalculationRecord, s: StatementRecord): Promise<HoldOutcome> {
    const live = (await this.d.store.listStatementPayouts(s.statementId)).filter(isLivePayout);
    const portone = this.d.portone;
    if (s.pg === 'PORTONE' && portone) {
      // 결제사 지급 ID가 적힌 지급 건이 있으면 이미 접수됐다(다음 tick이 SCHEDULED로 본다)
      if (!live.every(isUnansweredPayout)) return 'RETRY';
      const onFailed = (e: unknown) => this.d.onCancelFailed?.({ statementId: s.statementId, pg: s.pg, reason: errorKind(e) });
      if ((await closePortoneTransfer({ portone, onFailed }, { statementId: s.statementId, intents: live }, this.d.clock.now())) === 'UNKNOWN') return 'RETRY';
      return (await this.#writeHold(rec, s, closedPayoutUpdates(live, this.#now()))) ? 'HELD' : 'RETRY';
    }
    if (live.length > 0) {
      if (s.pg === 'TOSS') await this.#alertUnanswered(s, live);
      return 'RETRY';
    }
    return (await this.#writeHold(rec, s, [])) ? 'HELD' : 'RETRY';
  }

  /** 다시 계산을 막고 있는 토스 지급 건의 답을 만든 지 1시간 [가정] 넘게 모르면 지급 건마다 한 번 사람에게 알린다(RB-19). 정산서는 그대로다 */
  async #alertUnanswered(s: StatementRecord, payouts: readonly PayoutRecord[]): Promise<void> {
    const now = this.#now();
    const overdue = payouts.filter((p) => isUnansweredPayout(p) && now.getTime() - p.createdAt.getTime() >= UNANSWERED_ALERT_MS);
    if (overdue.length === 0) return;
    const keyOf = (p: PayoutRecord) => `toss-unconfirmed:${p.payoutId}`;
    await this.d.store.writePayoutChanges({
      caseRequests: overdue.map((p) => ({
        eventKey: keyOf(p),
        kind: 'PAYOUT_DELAYED',
        sourceId: p.payoutId,
        createdAt: now,
        requestedAt: null,
        detail: `회차 취소로 다시 계산할 정산서 ${s.statementId} · 참조 번호 ${p.refPayoutId}. 토스가 지급 요청을 받았는지 모른다. 상점관리자에서 이 참조 번호를 찾아 RB-19의 순서대로 처리한다.`,
      })),
      alertRequests: overdue.map((p) => alertRequest(TOSS_UNCONFIRMED_ALERT, 'SEV3', p.payoutId, keyOf(p), now)),
    });
  }

  /** 취소한 예약지급을 한 건씩 적는다. 그 사이 웹훅이 옮긴 건(REQUESTED 아님)은 덮지 않고, 그 한 건 때문에 나머지를 잃지도 않는다 */
  async #recordCancelled(payouts: readonly PayoutRecord[]): Promise<void> {
    for (const update of cancelledPayoutUpdates(payouts, this.#now())) await this.d.store.writePayoutChanges({ payoutUpdates: [update] });
  }

  /** T7·T10 보류 한 쓰기: 출발 상태 그대로이고 살아 있는 지급 건이 남지 않을 때만 HELD(RECALCULATION)·감사·PAYOUT_HELD, 묶음 빼기·상계 되돌림·닫는 지급 건을 한 트랜잭션에 */
  async #writeHold(rec: SettlementRecalculationRecord, s: StatementRecord, payoutUpdates: NonNullable<PayoutWrite['payoutUpdates']>): Promise<boolean> {
    const now = this.#now();
    const reverseOffsets = s.status === 'CONFIRMED' && s.payoutBatchId === null ? [] : await this.#reversals(s, now);
    const reversed = reverseOffsets.reduce((n, r) => n + r.amount, 0);
    const offsetAmount = s.offsetAmount - reversed;
    const payoutAmount = payoutAmountOf({ ...s, offsetAmount });
    const audit = this.#audit(s.statementId, s.status, 'HELD', `event-recalculation:${rec.requestId}`, now);
    const held: StatementRecord = { ...s, status: 'HELD', holdReason: 'RECALCULATION', offsetAmount, payoutAmount, payoutBatchId: s.status === 'CONFIRMED' ? null : s.payoutBatchId, updatedAt: now };
    const unbatch = s.status === 'CONFIRMED' && s.payoutBatchId !== null ? { batchId: s.payoutBatchId, amount: s.payoutAmount } : undefined;
    const transition: StatementTransition = {
      statementId: s.statementId,
      from: [s.status],
      to: 'HELD',
      set: { holdReason: 'RECALCULATION', offsetAmount, payoutAmount },
      expect: { offsetAmount: s.offsetAmount, noLivePayout: true, ...(s.status === 'CONFIRMED' && s.payoutBatchId === null ? { unbatched: true } : {}), ...(s.payoutBatchId !== null ? { payoutBatchId: s.payoutBatchId } : {}) },
      ...(unbatch ? { unbatch } : {}),
      ...(reverseOffsets.length > 0 ? { reverseOffsets } : {}),
      updatedAt: now,
      audits: [audit],
      events: [payoutEvent(held, 'PAYOUT_HELD', payoutAmount, now, audit.auditId)],
    };
    return (await this.d.store.writePayoutChanges({ payoutUpdates, transitions: [transition] })).ok;
  }

  async #reversals(s: StatementRecord, at: Date): Promise<ReverseOffset[]> {
    return (await this.d.store.listOffsetMovements(s.statementId)).map((m) => ({ reversalId: uuidv7(this.d.clock), moveId: m.moveId!, receivableId: m.receivableId, amount: m.amount, at }));
  }

  /**
   * 남은 지급 건(REQUESTED)의 토스 예약지급 취소(F-07-7 cancelPayout). 모두 되면 T10, 하나라도 실패하면 취소된 것만 쓰고 다시 하기.
   * 접수 여부를 모르는 조각이 있으면 아무것도 취소하지 않고 기다린다. 취소하는 사이 실패한 조각이 다시 보내졌으면 보류하지 않고 취소한 것만 적는다
   */
  async #cancelToss(rec: SettlementRecalculationRecord, s: StatementRecord, payouts: readonly PayoutRecord[]): Promise<HoldOutcome> {
    const live = payouts.filter((p) => p.status === 'REQUESTED');
    if (!this.d.tossTransport || live.some(isUnansweredPayout)) {
      await this.#alertUnanswered(s, live);
      return 'RETRY';
    }
    const done: PayoutRecord[] = [];
    let failed = false;
    for (const p of live) {
      try {
        await this.d.tossTransport.cancelPayout(s.pgStore, p.pgPayoutId!);
        done.push(p);
      } catch (e) {
        failed = true;
        this.d.onCancelFailed?.({ statementId: s.statementId, pg: s.pg, reason: errorKind(e) });
      }
    }
    if (!failed && (await this.#writeHold(rec, s, cancelledPayoutUpdates(done, this.#now())))) return 'HELD';
    await this.#recordCancelled(done);
    return 'RETRY';
  }

  /** 포트원 수기 정산건 취소(정산서 ID = 수기 정산건 ID). 포트원 지급대행이 꺼진 조립은 취소할 결제사 건이 없어 바로 T10 */
  async #cancelPortone(rec: SettlementRecalculationRecord, s: StatementRecord, payouts: readonly PayoutRecord[]): Promise<HoldOutcome> {
    if (this.d.portone) {
      try {
        await this.d.portone.cancelManualTransfer(s.statementId);
      } catch (e) {
        this.d.onCancelFailed?.({ statementId: s.statementId, pg: s.pg, reason: errorKind(e) });
        return 'RETRY';
      }
    }
    const requested = payouts.filter((p) => p.status === 'REQUESTED');
    return (await this.#writeHold(rec, s, cancelledPayoutUpdates(requested, this.#now()))) ? 'HELD' : 'RETRY';
  }

  async #finish(rec: SettlementRecalculationRecord): Promise<EventRecalculationView> {
    const after = await this.#finishRecord(rec);
    if (after.state === 'DONE') return after.result ?? recalculationView(after);
    return recalculationView(after, await this.#recalculated(after));
  }

  /** 완료를 받은 요청: 정산서마다 다시 계산(필요하면 먼저 보류), 다시 하기가 남지 않으면 DONE */
  async #finishRecord(rec: SettlementRecalculationRecord): Promise<SettlementRecalculationRecord> {
    const progress = new StatementProgress(rec);
    const completedAt = this.#now();
    for (const live of await this.d.store.listLiveEventStatements(rec.eventId)) {
      if (isRecalculatedBy(rec, live) || progress.isSkipped(live.statementId)) continue;
      const s = this.#mustHoldFirst(live) ? await this.#holdBeforeRecalculation(rec, live, progress) : live;
      if (!s || !isRecalculable(s)) continue;
      // 새 판을 만들지 못했고 다른 완료가 먼저 만든 것도 아니면(살아 있는 지급 건이 남음 등) 다시 하기에 남긴다. 조용히 DONE으로 끝내지 않는다
      const replaced = (await this.#recalculate(rec, s, completedAt)) || (await this.d.store.findStatementById(s.statementId))?.status === 'SUPERSEDED';
      if (replaced) progress.clearRetry(s.statementId);
      else progress.addRetry(s.statementId);
    }
    const next = progress.applyTo(rec, this.#now());
    if (progress.needsRetry) return this.#save(next);
    const done: SettlementRecalculationRecord = { ...next, state: 'DONE' };
    const result = recalculationView(done, await this.#recalculated(done));
    return this.#save({ ...done, result });
  }

  /**
   * 결제사에 넘어간(SCHEDULED)·묶음에 묶인 CONFIRMED·지급이 끝난 정산서는 먼저 보류 처리를 한다.
   * 포트원 CONFIRMED는 묶이지 않아도 정산건이 남았는지 먼저 묻는다(ADR-0466)
   */
  #mustHoldFirst(s: StatementRecord): boolean {
    const asksPortone = s.pg === 'PORTONE' && this.d.portone !== undefined;
    return HOLD_FIRST.includes(s.status) || (s.status === 'CONFIRMED' && (s.payoutBatchId !== null || asksPortone));
  }

  /** 보류한 뒤 다시 읽은 정산서. 이번에 다시 계산할 수 없으면 까닭을 progress에 적고 undefined다 */
  async #holdBeforeRecalculation(rec: SettlementRecalculationRecord, s: StatementRecord, progress: StatementProgress): Promise<StatementRecord | undefined> {
    const outcome = await this.#hold(rec, s);
    if (outcome === 'SKIPPED') {
      progress.addSkipped(s.statementId);
      await this.d.refunds.settleStatement(s);
      return undefined;
    }
    if (outcome !== 'HELD') {
      progress.addRetry(s.statementId);
      return undefined;
    }
    progress.addHeld(s.statementId);
    return this.d.store.findStatementById(s.statementId);
  }

  /** 정산서 하나를 다시 계산한다(한 트랜잭션). 다른 완료가 먼저 썼거나 살아 있는 지급 건이 있으면 아무것도 쓰지 않고 false */
  async #recalculate(rec: SettlementRecalculationRecord, old: StatementRecord, now: Date): Promise<boolean> {
    // 회차 정산서만 온다(listLiveEventStatements)
    if (old.eventId === null) return true;
    const [payments, account] = await Promise.all([this.d.payments.listEventPayments(old.eventId, old.pg, old.pgStore), this.d.store.findPayoutAccount(old.promoterId)]);
    const reverseOffsets = await this.#reversals(old, now);
    const supersedeAudit = this.#audit(old.statementId, old.status, 'SUPERSEDED', `recalculated:${rec.requestId}`, now);
    const disputeDueAt = addKstBusinessDays(now, DISPUTE_WINDOW_BUSINESS_DAYS, this.d.holidays);
    // 새 판의 지급일: 옛 지급일이 새 이의 기한 뒤면 그대로, 아니면 이의 기한 다음 영업일 [가정]
    const freshPayoutDate = bankBusinessDaysAfter(disputeDueAt, 1, this.d.holidays);
    const payoutDate = old.payoutDate !== null && old.payoutDate >= freshPayoutDate ? old.payoutDate : freshPayoutDate;
    // 새 판은 옛 판의 고정 수수료율을 쓴다(ADR-0380 결정 6). 0033 이전 판(칸 없음)은 회차 수수료율 원천을 본다
    const commissionRateBp = old.commissionRateBp ?? (this.d.eventCommission ? await this.d.eventCommission.rateBp(old.eventId) : undefined) ?? this.d.commissionRateBp;
    if (commissionRateBp === undefined) throw new SettlementProblem('event-commission-rate-unavailable', 503, '회차 수수료율을 확인할 수 없습니다');
    const statementId = uuidv7(this.d.clock);
    return this.d.store.supersedeStatement({
      old: {
        statementId: old.statementId,
        from: [old.status],
        to: 'SUPERSEDED',
        expect: { offsetAmount: old.offsetAmount, adjustmentAmount: old.adjustmentAmount ?? 0, noLivePayout: true, ...(old.status === 'CONFIRMED' ? { unbatched: true } : {}) },
        ...(reverseOffsets.length > 0 ? { reverseOffsets } : {}),
        updatedAt: now,
        audits: [supersedeAudit],
        events: [],
      },
      negativeSourceRef: negativeStatementSourceRef(old.statementId),
      closedAt: now,
      decide: ({ negative }) => {
        // 옛 판 음수 미수금: 남은 금액만큼 닫고, 이미 돌려받은 금액(금액 − 남은 금액)은 새 판 조정 합에 더한다(ADR-0380 결정 8)
        const recovered = negative ? negative.amount - negative.remaining : 0;
        const { record, sources } = calculateEventStatement({ holidays: this.d.holidays,
          promoterId: old.promoterId,
          eventId: old.eventId!,
          pg: old.pg,
          pgStore: old.pgStore,
          commissionRateBp,
          payments,
          kyc: undefined,
          account,
          now,
          statementId,
          revision: old.revision + 1,
          supersedesId: old.statementId,
          adjustmentAmount: (old.adjustmentAmount ?? 0) + recovered,
          payoutDate,
        });
        const notified: StatementRecord = { ...record, status: 'NOTIFIED', holdReason: null, disputeDueAt, updatedAt: now };
        const notifyAudit = this.#audit(statementId, 'CALCULATED', 'NOTIFIED', `recalculated:${rec.requestId}`, now);
        const audits: StatementAuditRecord[] = negative ? [this.#audit(statementId, 'NOTIFIED', 'NOTIFIED', `negative-recovered:${negative.receivableId}:${recovered}`, now)] : [];
        return {
          record,
          sources,
          notify: { disputeDueAt, audit: notifyAudit, event: statementNotifiedEvent(notified, 'REVISED', now, notifyAudit.auditId) },
          audits,
          ...(negative ? { closeNegative: { receivableId: negative.receivableId, amount: negative.remaining, moveId: uuidv7(this.d.clock), at: now } } : {}),
        };
      },
    });
  }

  /** 그 요청이 만든 새 판(저장소에서 다시 센다. 겹친 두 완료가 같은 답을 준다) */
  async #recalculated(rec: SettlementRecalculationRecord): Promise<RecalculatedStatement[]> {
    const out: RecalculatedStatement[] = [];
    for (const s of await this.d.store.listLiveEventStatements(rec.eventId)) {
      if (!isRecalculatedBy(rec, s) || s.supersedesId === null) continue;
      const negative = await this.d.store.findReceivableBySourceRef(negativeStatementSourceRef(s.supersedesId));
      let negativeClosed: RecalculatedStatement['negativeClosed'] = null;
      if (negative) {
        const closedAmount = (await this.d.store.listReceivableMovesForReceivable(negative.receivableId)).filter((m) => m.kind === 'SUPERSEDED').reduce((n, m) => n + m.amount, 0);
        negativeClosed = { receivableId: negative.receivableId, closedAmount, recoveredCredit: negative.amount - closedAmount };
      }
      out.push({ oldStatementId: s.supersedesId, newStatementId: s.statementId, revision: s.revision, negativeClosed });
    }
    return out.sort((a, b) => a.oldStatementId.localeCompare(b.oldStatementId));
  }

  /** 그 회차에 PENDING 다시 계산이 있고 그 정산서가 그 요청이 만든 새 판이 아니면 그 요청(지급 묶음 판정·재확정이 본다) */
  async pendingFor(s: Pick<StatementRecord, 'eventId' | 'supersedesId' | 'createdAt'>): Promise<SettlementRecalculationRecord | undefined> {
    if (s.eventId === null) return undefined;
    const rec = await this.d.store.findPendingRecalculation(s.eventId);
    return rec && !isRecalculatedBy(rec, s) ? rec : undefined;
  }
}
