// 지급 묶음 만들기: 보류 판정·미수금 상계·잔액 확인·operator 확인 요청·09시 토스 묶음(settlement §5.1·§6·§7, ADR-0369 결정 4·6·13).
import { ProblemError, uuidv7 } from '@peaket/platform';
import type { ReceivableUpdate, StatementTransition, StatementUpdate } from '../domain/ports.js';
import {
  type HoldReason,
  payoutAmountOf,
  type PayoutBatchRecord,
  payoutBatchView,
  payoutEvent,
  type Pg,
  type PgStore,
  ReceivableBalanceConflict,
  receivableClosedEvent,
  type ReceivableMoveRecord,
  type ReceivableRecord,
  type SettlementEventValue,
  SettlementProblem,
  statementEvent,
  type StatementRecord,
} from '../domain/settlement.js';
import { isBatchableTossSeller, tossPayoutStoresOf } from '../domain/toss-seller.js';
import { caseOf } from './case-request.js';
import type { EventRecalculations } from './event-recalculation.js';
import { payeeDigestFor, suspendedEventIds } from './payout-batch-rules.js';
import { portoneLedgerBalance } from './portone-payouts.js';
import type { SettlementDeps } from './settlement-deps.js';
import { errorReason, stateConflict } from './settlement-problems.js';
import { statementAudit } from './statement-transitions.js';

/** 09시 묶음의 503 실패를 이 수만큼 겪으면 CS PAYOUT_DELAYED(ADR-0369 결정 13) */
const PREPARE_FAILURE_CASE_AT = 3;
const LIVE_BATCH_STATUSES = ['PREPARED', 'PENDING_APPROVAL', 'APPROVED', 'SUBMITTED'] as const;

/** 지급 묶음이 미수금 남은 금액 겹침으로 다시 판정하는 최대 횟수 [가정] */
const BATCH_RECEIVABLE_RETRIES = 3;

export type PayoutBatchingDeps = Pick<SettlementDeps, 'store' | 'saleSuspensions' | 'pgBalance' | 'clock' | 'log' | 'signals' | 'portone' | 'tossTransport'>;

/** 토스에서 본 지급 가능 잔액을 묶음에 남긴다. 승인자가 묶을 때의 잔액을 본다(ADR-0651 결정 3). 잔액을 묻지 않았으면 남길 것이 없다 */
const tossBalanceSeen = (available: number | undefined, now: Date): Partial<Pick<PayoutBatchRecord, 'pgBalanceKrw' | 'pgBalanceSource' | 'pgBalanceObservedAt'>> =>
  available === undefined ? {} : { pgBalanceKrw: available, pgBalanceSource: 'PG_API', pgBalanceObservedAt: now };

export class PayoutBatching {
  /** 09시 토스 묶음의 상점·지급일별 503 실패 수(셋째에 CS PAYOUT_DELAYED, ADR-0369 결정 13). 리더 파드 메모리다 */
  readonly #prepareFailures = new Map<string, number>();

  constructor(
    private readonly d: PayoutBatchingDeps,
    /** 다시 계산 대기 확인. 의존을 처음 쓸 때 만들도록 함수로 받는다 */
    private readonly recalculations: () => Pick<EventRecalculations, 'pendingFor'>,
  ) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  /** 지급 묶음 때의 보류(T7). 출발 CONFIRMED·묶음에 붙지 않은 정산서만이고 감사와 PAYOUT_HELD(금액 = 지급액)를 함께 쓴다(ADR-0369 결정 6) */
  #holdUpdate(s: StatementRecord, reason: HoldReason, now: Date): StatementUpdate {
    const audit = statementAudit(this.d.clock, s.statementId, s.status, 'HELD', `hold-${reason.toLowerCase()}`, 'system', now);
    const held: StatementRecord = { ...s, status: 'HELD', holdReason: reason, updatedAt: now };
    return {
      statementId: s.statementId,
      status: 'HELD',
      holdReason: reason,
      offsetAmount: s.offsetAmount,
      payoutAmount: s.payoutAmount,
      updatedAt: now,
      from: ['CONFIRMED'],
      audits: [audit],
      events: [payoutEvent(held, 'PAYOUT_HELD', s.payoutAmount, now, audit.auditId)],
    };
  }

  /** 묶음 없이 보류만 저장할 때(모두 보류·잔액 부족)의 조건부 전이 */
  static #holdTransition(u: StatementUpdate): StatementTransition {
    return { statementId: u.statementId, from: u.from ?? ['CONFIRMED'], to: 'HELD', set: { holdReason: u.holdReason }, expect: { unbatched: true }, updatedAt: u.updatedAt, audits: u.audits ?? [], events: u.events ?? [] };
  }

  /**
   * 지급 묶음 판정(ADR-0369 결정 4·6·13): 확정 정산서를 읽어 판매 중지·KYC(토스는 그 상점 셀러도)·계좌 보류·예금주를 보고 보류를 정하고,
   * 남은 정산서의 미수금 상계를 셈하고 잔액(토스는 끝나지 않은 예약지급을 더해)을 견준다. 모두 보류·잔액 부족이면 보류를 저장하고,
   * 묶음 요청(request)은 409를 던지고 09시 묶음(prepare)은 undefined를 돌려준다. 판매 중지·잔액 원천이 답하지 않으면 503을 던진다(상태를 바꾸기 전).
   */
  async #judgeBatch(
    input: { pg: Pg; pgStore: PgStore; payoutDate: string; portoneBalance?: { amount: number; observedAt: string } | undefined },
    now: Date,
    mode: 'request' | 'prepare',
  ): Promise<
    | {
        included: StatementRecord[];
        holdUpdates: StatementUpdate[];
        offsetUpdates: StatementUpdate[];
        receivableUpdates: ReceivableUpdate[];
        receivableMoves: ReceivableMoveRecord[];
        closedEvents: SettlementEventValue[];
        totalAmount: number;
        /** 포트원 이체 원장으로 계산한 지급대행 계좌 잔액(F-07-7 I-15 (a)). 포트원 플랫폼이 꺼졌거나 원장이 비면 undefined */
        tossAvailable?: number; portoneLedger?: number;
      }
    | undefined
  > {
    const confirmed = await this.d.store.listConfirmed(input.pg, input.pgStore, input.payoutDate);
    // 판매 중지된 공연의 회차 정산서는 결제사와 관계없이 이번 묶음에서 뺀다(ADR-0123, settlement §6).
    // core가 답하지 않으면 묶음을 만들지 않는다(503). 상태를 바꾸기 전에 확인한다.
    const suspended = await suspendedEventIds(this.d.saleSuspensions, confirmed);
    const included: StatementRecord[] = [];
    const holdUpdates: StatementUpdate[] = [];
    const heldReasons: HoldReason[] = [];
    for (const s of confirmed) {
      const reason = await this.#batchHoldReason(s, input, suspended, now);
      if (reason === undefined) {
        included.push(s);
      } else {
        heldReasons.push(reason);
        holdUpdates.push(this.#holdUpdate(s, reason, now));
      }
    }
    if (included.length === 0) {
      // 모두 보류됐어도 보류를 조건부로 저장한 뒤 409다(BAT-625 RV-04, ADR-0368 결정 11). 다른 전이가 먼저 썼으면 409 settlement-state-conflict
      if (holdUpdates.length > 0 && !(await this.d.store.transitionStatements(holdUpdates.map((u) => PayoutBatching.#holdTransition(u))))) throw stateConflict();
      if (mode === 'prepare') return undefined;
      throw PayoutBatching.#nothingToBatchProblem(heldReasons);
    }
    // 미수금 상계(settlement §7): 같은 파트너의 열린 미수금을 지급액에서 먼저 뺀다.
    // 지급 뒤 환불·이의·감액은 그 결제사 정산서에서, 배상금 미리 지급(COMPENSATION_ADVANCE)은 결제사와 무관하게 상계한다(M1-F2).
    // 한 배치 안에서는 미수금 잔액을 로컬 맵으로 차감해 같은 미수금이 두 정산서에서 두 번 소진되지 않게 한다(A1V-01).
    const { includedAfterOffset, offsetUpdates, receivableUpdates, receivableMoves, closedEvents } = await this.#offsetReceivables(included, input.pg, now);
    if (includedAfterOffset.length === 0) {
      if (mode === 'prepare') return undefined;
      throw new SettlementProblem('payout-batch-empty', 409, '상계 뒤 지급할 정산서가 없습니다');
    }
    const totalAmount = includedAfterOffset.reduce((total, s) => total + s.payoutAmount, 0);
    if (input.pg === 'PORTONE' && !input.portoneBalance) throw new SettlementProblem('payout-balance-required', 422, '포트원 지급대행 계좌 잔액이 필요합니다');
    const { available, portoneLedger, tossAvailable } = await this.#availableBalance(input, now);
    if (available !== undefined && available < totalAmount) {
      // 잔액이 모자라면 묶음을 만들지 않고 그 정산서를 HELD·BALANCE로 남긴다(settlement §6, J-T13). 상계는 아직 적용하지 않는다. 미수금은 다음 묶음에서 다시 본다.
      // 같은 요청에서 다른 사유로 빠진 정산서의 보류도 함께 저장한다(모두 보류된 묶음과 같은 규칙, ADR-0368 결정 11)
      const holds = [...holdUpdates.map((u) => PayoutBatching.#holdTransition(u)), ...included.map((s) => PayoutBatching.#holdTransition(this.#holdUpdate(s, 'BALANCE', now)))];
      if (!(await this.d.store.transitionStatements(holds))) throw stateConflict();
      if (mode === 'prepare') return undefined;
      throw new SettlementProblem('payout-balance-insufficient', 409, '결제사 잔액이 모자라 지급일을 미룹니다');
    }
    return { included: includedAfterOffset, holdUpdates, offsetUpdates, receivableUpdates, receivableMoves, closedEvents, totalAmount, ...(portoneLedger === undefined ? {} : { portoneLedger }), ...(tossAvailable === undefined ? {} : { tossAvailable }) };
  }

  /** 확정 정산서 하나를 이번 지급 묶음에서 빼야 하는 보류 사유. 묶을 수 있으면 undefined */
  async #batchHoldReason(s: StatementRecord, input: { pg: Pg; pgStore: PgStore }, suspended: { has(eventId: string): boolean }, now: Date): Promise<HoldReason | undefined> {
    // 회차 취소·연기 다시 계산 대기(PENDING) 회차의 확정 정산서는 묶지 않고 HELD(RECALCULATION)로 둔다(ADR-0380 결정 4)
    if (await this.recalculations().pendingFor(s)) return 'RECALCULATION';
    if (s.eventId !== null && suspended.has(s.eventId)) return 'SALE_SUSPENDED';
    const kyc = await this.d.store.findKyc(s.promoterId);
    // 토스 정산서는 PEAKET 판매자 확인에 더해 그 상점 토스 셀러가 묶을 수 있는 상태여야 한다(셀러 없음도 보류). 포트원은 토스 셀러와 무관하다(ADR-0369 결정 4)
    const sellerOk = input.pg === 'PORTONE' || isBatchableTossSeller((await this.d.store.findTossSeller(s.promoterId, input.pgStore))?.status);
    if (!(kyc?.status === 'VERIFIED' && kyc.businessVerified && kyc.representativeVerified && sellerOk)) return 'KYC';
    const account = await this.d.store.findPayoutAccount(s.promoterId);
    // 결제사 수정 대기(agency_sync_pending)는 보류가 끝나도 지급하지 않는다(F-07-7 ADR-0370 결정 5)
    if (account && (account.holdUntil.getTime() > now.getTime() || account.agencySyncPending === true)) return 'ACCOUNT_CHANGE';
    if (account && !account.holderVerified) return 'ACCOUNT_MISMATCH';
    return undefined;
  }

  /** 모두 보류됐거나 확정 정산서가 없을 때의 409. 사유가 섞이면 아래 차례가 먼저다(다시 계산 대기는 모두 그 사유일 때만) */
  static #nothingToBatchProblem(heldReasons: HoldReason[]): SettlementProblem {
    if (heldReasons.length > 0 && heldReasons.every((r) => r === 'RECALCULATION')) return new SettlementProblem('statement-recalculation-pending', 409, '회차 취소 다시 계산을 기다리는 정산서입니다');
    if (heldReasons.includes('SALE_SUSPENDED')) return new SettlementProblem('payout-sale-suspended', 409, '판매 중지된 공연의 정산서라 지급할 수 없습니다');
    if (heldReasons.includes('KYC')) return new SettlementProblem('payout-kyc-required', 409, 'KYC 확인이 끝나지 않아 지급할 수 없습니다');
    if (heldReasons.includes('ACCOUNT_CHANGE')) return new SettlementProblem('payout-account-change-hold', 409, '정산 계좌 변경 보류 중이라 지급할 수 없습니다');
    if (heldReasons.includes('ACCOUNT_MISMATCH')) return new SettlementProblem('payout-account-mismatch', 409, '예금주가 확인되지 않은 정산 계좌라 지급할 수 없습니다');
    return new SettlementProblem('payout-batch-empty', 409, '지급할 확정 정산서가 없습니다');
  }

  /** 열린 미수금을 정산서 지급액에서 빼는 셈(저장하지 않는다). 지급액이 0이 된 정산서는 CARRIED_OVER가 되어 includedAfterOffset에서 빠진다 */
  async #offsetReceivables(
    included: StatementRecord[],
    pg: Pg,
    now: Date,
  ): Promise<{ includedAfterOffset: StatementRecord[]; offsetUpdates: StatementUpdate[]; receivableUpdates: ReceivableUpdate[]; receivableMoves: ReceivableMoveRecord[]; closedEvents: SettlementEventValue[] }> {
    const includedAfterOffset: StatementRecord[] = [];
    const offsetUpdates: StatementUpdate[] = [];
    const receivableMoves: ReceivableMoveRecord[] = [];
    const receivableRemaining = new Map<string, { remaining: number; status: ReceivableRecord['status']; amount: number; closedBy?: StatementRecord }>();
    for (const s of included) {
      let remaining = s.payoutAmount;
      let offset = 0;
      for (const r of await this.d.store.listOpenReceivables(s.promoterId, pg)) {
        if (remaining <= 0) break;
        const tracked = receivableRemaining.get(r.receivableId);
        const available = tracked?.remaining ?? r.remaining;
        if (available <= 0) continue;
        const take = Math.min(available, remaining);
        if (take <= 0) continue;
        const nextRemaining = available - take;
        receivableRemaining.set(r.receivableId, { remaining: nextRemaining, status: nextRemaining === 0 ? 'CLOSED' : 'OPEN', amount: r.amount, ...(nextRemaining === 0 ? { closedBy: s } : {}) });
        // 이동 ID를 정해 넣는다(다시 계산의 상계 되돌림이 이 ID를 가리킨다, F-07-8)
        receivableMoves.push({ moveId: uuidv7(this.d.clock), receivableId: r.receivableId, statementId: s.statementId, amount: take, kind: 'OFFSET', movedAt: now });
        offset += take;
        remaining -= take;
      }
      if (offset > 0) {
        // 지급액 식 하나(RV-02): 상계를 더한 칸으로 다시 센다(상계는 지급액까지만이라 remaining과 같다)
        const offsetAmount = s.offsetAmount + offset;
        const payoutAfter = payoutAmountOf({ ...s, offsetAmount });
        const next: StatementRecord = { ...s, offsetAmount, payoutAmount: payoutAfter, status: payoutAfter > 0 ? s.status : 'CARRIED_OVER', updatedAt: now };
        const carried = next.status === 'CARRIED_OVER' ? statementAudit(this.d.clock, s.statementId, s.status, 'CARRIED_OVER', 'offset-exhausted', 'system', now) : undefined;
        offsetUpdates.push({
          statementId: s.statementId,
          status: next.status,
          holdReason: next.holdReason,
          offsetAmount: next.offsetAmount,
          payoutAmount: next.payoutAmount,
          updatedAt: now,
          from: ['CONFIRMED'],
          ...(carried ? { audits: [carried], events: [statementEvent(next, 'STATEMENT_CARRIED_OVER', now, carried.auditId)] } : {}),
        });
        if (payoutAfter > 0) includedAfterOffset.push(next);
      } else {
        includedAfterOffset.push(s);
      }
    }
    const receivableUpdates: ReceivableUpdate[] = [];
    const closedEvents: SettlementEventValue[] = [];
    for (const [receivableId, u] of receivableRemaining) {
      receivableUpdates.push({ receivableId, remaining: u.remaining, status: u.status, updatedAt: now });
      // 상계로 남은 금액이 0이 된 미수금마다 RECEIVABLE_CLOSED(금액 = 그 미수금 금액, ADR-0369 결정 6)
      if (u.status === 'CLOSED' && u.closedBy) closedEvents.push(receivableClosedEvent(u.closedBy, { receivableId, amount: u.amount }, now));
    }
    return { includedAfterOffset, offsetUpdates, receivableUpdates, receivableMoves, closedEvents };
  }

  /** 지급 묶음 총액과 견줄 결제사 잔액. 견줄 원천이 없으면 available은 undefined. 잔액 원천이 답하지 않으면 503을 던진다 */
  async #availableBalance(
    input: { pg: Pg; pgStore: PgStore; portoneBalance?: { amount: number; observedAt: string } | undefined },
    now: Date,
  ): Promise<{ available: number | undefined; portoneLedger: number | undefined; tossAvailable: number | undefined }> {
    let tossBalance: { availableAmount: number; pendingAmount: number } | undefined;
    if (input.pg === 'TOSS' && this.d.pgBalance) {
      try {
        tossBalance = await this.d.pgBalance.available({ pg: 'TOSS', pgStore: input.pgStore });
      } catch {
        // 잔액을 읽지 못하면 지급 묶음을 만들지 않는다(settlement §5.1). 정산서 상태도 바꾸지 않는다.
        throw new SettlementProblem('pg-balance-unavailable', 503, '결제사 잔액을 확인할 수 없습니다');
      }
    }
    // 포트원은 operator 입력값과 이체 원장 계산값 가운데 작은 값으로 판정한다(F-07-7 I-15 (a), ADR-0370 결정 8 ③). 원장을 읽지 못하면 묶음을 만들지 않는다
    let portoneLedger: number | undefined;
    if (input.pg === 'PORTONE' && this.d.portone) {
      try {
        portoneLedger = await portoneLedgerBalance(this.d.portone, now);
      } catch {
        throw new SettlementProblem('pg-balance-unavailable', 503, '결제사 잔액을 확인할 수 없습니다');
      }
    }
    // 토스는 결제사에 이미 예약된 끝나지 않은 지급을 더해 견준다(settlement §5.1·§6, ADR-0369 결정 7)
    const reserved = input.pg === 'TOSS' && tossBalance ? await this.d.store.sumUnfinishedTossPayouts(input.pgStore) : 0;
    const operatorBalance = input.portoneBalance?.amount;
    const portoneAvailable = operatorBalance === undefined ? undefined : portoneLedger === undefined ? operatorBalance : Math.min(operatorBalance, portoneLedger);
    const available = input.pg === 'PORTONE' ? portoneAvailable : tossBalance === undefined ? undefined : tossBalance.availableAmount - reserved;
    return { available, portoneLedger, tossAvailable: tossBalance?.availableAmount };
  }

  #newBatch(input: { pg: Pg; pgStore: PgStore; payoutDate: string; portoneBalance?: { amount: number; observedAt: string } | undefined; actor: string }, o: { totalAmount: number; statementCount: number; status: PayoutBatchRecord['status'] }, now: Date): PayoutBatchRecord {
    return {
      batchId: uuidv7(this.d.clock),
      pg: input.pg,
      pgStore: input.pgStore,
      payoutDate: input.payoutDate,
      totalAmount: o.totalAmount,
      statementCount: o.statementCount,
      approvalId: null,
      portoneBulkPayoutId: null,
      pgBalanceKrw: input.portoneBalance?.amount ?? null,
      pgBalanceSource: input.pg === 'PORTONE' ? 'OPERATOR_CONSOLE' : null,
      pgBalanceObservedAt: input.portoneBalance ? new Date(input.portoneBalance.observedAt) : null,
      pgBalanceObservedBy: input.pg === 'PORTONE' ? input.actor : null,
      pgBalanceLedgerKrw: null,
      status: o.status,
      payeeDigest: null,
      submitAttempts: 0,
      nextSubmitAt: null,
      submitDeadlineAt: null,
      lastSubmitError: null,
      dateRetryUsed: false,
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * operator 확인 요청의 지급 묶음(ADR-0369 결정 13). 같은 결제사·상점·지급일의 09시 PREPARED 묶음이 있으면 새로 만들지 않고 그 ID로
   * 그때의 확정 정산서를 다시 판정해 묶은 뒤 PENDING_APPROVAL로 바꾼다(겹친 두 요청은 하나만 이긴다). 묶을 때 정산서는 CONFIRMED 그대로다(결정 14 ①).
   */
  async createPayoutBatch(input: { pg: Pg; pgStore: PgStore; payoutDate: string; portoneBalance?: { amount: number; observedAt: string } | undefined; actor: string }): Promise<ReturnType<typeof payoutBatchView>> {
    // 같은 미수금을 겹친 다른 묶음·다시 계산이 먼저 썼으면(남은 금액이 읽은 값과 다름) 아무것도 쓰지 않았으므로 다시 판정한다(F-07-8 F-20·F-25, 세 번 [가정])
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.#createPayoutBatchOnce(input);
      } catch (e) {
        if (!(e instanceof ReceivableBalanceConflict) || attempt >= BATCH_RECEIVABLE_RETRIES) throw e instanceof SettlementProblem ? new ProblemError({ type: e.type, status: e.status, title: e.title }) : e;
      }
    }
  }

  async #createPayoutBatchOnce(input: { pg: Pg; pgStore: PgStore; payoutDate: string; portoneBalance?: { amount: number; observedAt: string } | undefined; actor: string }): Promise<ReturnType<typeof payoutBatchView>> {
    {
      const now = this.#now();
      const existing = await this.d.store.listPayoutBatches({ pg: input.pg, pgStore: input.pgStore, payoutDate: input.payoutDate, status: [...LIVE_BATCH_STATUSES], limit: 2 });
      if (existing.some((b) => b.status !== 'PREPARED')) throw new SettlementProblem('payout-batch-exists', 409, '이미 지급 묶음이 있습니다');
      const prepared = existing.find((b) => b.status === 'PREPARED');
      const j = await this.#judgeBatch(input, now, 'request');
      if (!j) throw new SettlementProblem('payout-batch-empty', 409, '지급할 확정 정산서가 없습니다');
      const payeeDigest = await payeeDigestFor(this.d.store, j.included);
      const fresh: PayoutBatchRecord = { ...this.#newBatch(input, { totalAmount: j.totalAmount, statementCount: j.included.length, status: 'PENDING_APPROVAL' }, now), payeeDigest, ...(j.portoneLedger === undefined ? {} : { pgBalanceLedgerKrw: j.portoneLedger }), ...tossBalanceSeen(j.tossAvailable, now) };
      const batch: PayoutBatchRecord = prepared
        ? { ...fresh, batchId: prepared.batchId, createdAt: prepared.createdAt, submitAttempts: prepared.submitAttempts, nextSubmitAt: prepared.nextSubmitAt, submitDeadlineAt: prepared.submitDeadlineAt, lastSubmitError: prepared.lastSubmitError, dateRetryUsed: prepared.dateRetryUsed }
        : fresh;
      await this.d.store.createPayoutBatchAtomically({
        batch,
        statementIds: j.included.map((s) => s.statementId),
        statementUpdates: [...j.holdUpdates, ...j.offsetUpdates],
        receivableUpdates: j.receivableUpdates,
        receivableMoves: j.receivableMoves,
        events: j.closedEvents,
        ...(prepared ? { promotePrepared: true } : {}),
      });
      // operator 입력값과 원장 계산값이 다르면 CS PORTONE_LEDGER_MISMATCH(대상 = 묶음)와 차이 게이지(F-07-7 I-15 (a))
      if (j.portoneLedger !== undefined && input.portoneBalance) {
        const diff = input.portoneBalance.amount - j.portoneLedger;
        this.d.signals?.portoneBalanceDiff?.(diff);
        if (diff !== 0) await this.d.store.insertCaseRequests([caseOf('PORTONE_LEDGER_MISMATCH', batch.batchId, `portone-balance:${batch.batchId}`, now)]);
      }
      return payoutBatchView(batch);
    }
  }

  /**
   * 09시 토스 지급 묶음 자동 만들기(ADR-0369 결정 13, settlement §5.1). 상점마다 판정만 해서 PREPARED 묶음(정산서 묶지 않음·상계 쓰지 않음)을 보류 저장과 한 트랜잭션에 넣는다.
   * 같은 결제사·상점·지급일의 살아 있는 묶음이 있으면 건너뛴다. 확정 정산서가 없거나 모두 보류·잔액 부족이면 묶음이 없다(보류는 저장한다).
   */
  async prepareTossBatches(payoutDate: string): Promise<{ prepared: number }> {
    const r = await this.runTossBatchPreparation(payoutDate);
    return { prepared: r.prepared };
  }

  /** 정산 일꾼이 부르는 09시 묶음. 판매 중지·잔액 원천 503 등으로 실패한 상점을 돌려주고, 같은 상점·지급일의 셋째 실패에 CS PAYOUT_DELAYED(대상 TOSS:{상점}:{지급일})를 남긴다 */
  async runTossBatchPreparation(payoutDate: string): Promise<{ prepared: number; failedStores: PgStore[] }> {
    let prepared = 0;
    const failedStores: PgStore[] = [];
    for (const pgStore of tossPayoutStoresOf(this.d.tossTransport)) {
      const key = `TOSS:${pgStore}:${payoutDate}`;
      try {
        if (await this.#prepareStore(pgStore, payoutDate)) prepared += 1;
        this.#prepareFailures.delete(key);
      } catch (e) {
        const count = (this.#prepareFailures.get(key) ?? 0) + 1;
        this.#prepareFailures.set(key, count);
        failedStores.push(pgStore);
        const now = this.#now();
        this.d.log?.payoutJobFailed?.({ job: 'prepare-toss-batch', pgStore, reason: errorReason(e), at: now });
        if (count >= PREPARE_FAILURE_CASE_AT) await this.d.store.insertCaseRequests([caseOf('PAYOUT_DELAYED', key, key, now)]);
      }
    }
    return { prepared, failedStores };
  }

  async #prepareStore(pgStore: PgStore, payoutDate: string): Promise<boolean> {
    const live = await this.d.store.listPayoutBatches({ pg: 'TOSS', pgStore, payoutDate, status: [...LIVE_BATCH_STATUSES], limit: 1 });
    if (live.length > 0) return false;
    const now = this.#now();
    const input = { pg: 'TOSS' as const, pgStore, payoutDate, actor: 'system' };
    const j = await this.#judgeBatch(input, now, 'prepare');
    if (!j) return false;
    const batch = { ...this.#newBatch(input, { totalAmount: j.totalAmount, statementCount: j.included.length, status: 'PREPARED' }, now), payeeDigest: await payeeDigestFor(this.d.store, j.included), ...tossBalanceSeen(j.tossAvailable, now) };
    try {
      // 묶지 않고 상계하지 않는다. 보류만 같은 트랜잭션에 쓴다
      await this.d.store.createPayoutBatchAtomically({ batch, statementIds: [], statementUpdates: j.holdUpdates, receivableUpdates: [], receivableMoves: [] });
    } catch (e) {
      if (e instanceof SettlementProblem && e.type === 'payout-batch-exists') return false;
      throw e;
    }
    return true;
  }
}
