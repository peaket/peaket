// 승인된 지급 묶음 보내기: 실행·자동 전송·마감 미루기·포트원 실행 기록(settlement §5, ADR-0369 결정 7·14, ADR-0452 결정 11, ADR-0466, ADR-0567, ADR-0568).
// 지급 건을 먼저 적고 결제사를 부른 뒤 답을 적는 차례가 이중 지급을 막는다. 그래서 이 흐름의 단계는 모두 이 파일에 함께 둔다.
import { uuidv7 } from '@peaket/platform';
import { splitTossPayoutAmount, TOSS_PAYOUT_DATE_ERRORS, type TossPayoutRequestGroup, tossPayoutRequests } from '../domain/payout-adapters.js';
import { nextBankBusinessDay } from '../domain/bank-calendar.js';
import { payoutRetryable, retryPayoutDate, submitBackoffMs, submitDeadlineFor } from '../domain/payout-failure.js';
import { isLivePayout, isUnansweredPayout } from '../domain/payout-liveness.js';
import type { PayoutGateway, PayoutSubmitResult, PortonePlatformTransport, StatementTransition, TossSendResult } from '../domain/ports.js';
import {
  type PayoutBatchRecord,
  payoutBatchView,
  payoutEvent,
  type PayoutRecord,
  type PgStore,
  type SettlementCaseRequestRecord,
  SettlementProblem,
  type StatementRecord,
  type StatementStatus,
} from '../domain/settlement.js';
import { caseOf } from './case-request.js';
import { assertPayeeDigest, batchStatusOf, failedAfterAllAnswered, isUnsent, livePayouts, partlyFailedTransition, sum, suspendedEventIds } from './payout-batch-rules.js';
import { payoutOverlapNotice } from './payout-overlap-check.js';
import { PORTONE_ALERT } from './portone-payouts.js';
import type { SettlementDeps } from './settlement-deps.js';
import { errorReason, guard, notFound, stateConflict } from './settlement-problems.js';
import { holidaysOf, statementAudit } from './statement-transitions.js';

/** 한 번에 보내는 지급 묶음 수 */
const SUBMIT_LIMIT = 20;

/** 포트원 일괄 지급 ID 상한 [가정]. 거절 사건 키가 ops의 상한 200자(EVENT_KEY_MAX) 안에 들게 정했다. 실제 길이는 계약 때 확인한다(settlement §5.3) */
const BULK_PAYOUT_ID_MAX = 100;
const PORTONE_EXECUTION_REFUSED_TITLE = '실행을 기록하지 못했습니다. 콘솔에서 이미 지급했다면 다시 지급하지 말고 CS 처리함의 포트원 원장 불일치 건을 확인해 주세요';

/** 묶음 전송을 잡아 두는 시간(잡은 파드가 멈추면 이 뒤 다른 파드가 다시 본다) [가정] */
const SUBMIT_CLAIM_MS = 5 * 60 * 1_000;

/** 자동 전송이 이만큼 막혀 있으면 사람에게 알린다 [가정] */
const SUBMIT_STUCK_MS = 60 * 60_000;

/**
 * 승인된 묶음의 지급 건을 보내도 되는가(ADR-0567). 묶음 합계가 아니라 정산서마다 본다: 접수된 뒤 보류된 정산서는 지급 건이 취소돼 합계에서 빠지므로,
 * 합계로 견주면 같은 묶음의 다른 정산서를 다시 보낼 수 없다. 승인한 금액이 그대로인지는 부르는 쪽이 정산서 합계로 이미 봤다.
 * 보낼 건이 남은 정산서는 지급을 기다리는 상태여야 하고, 살아 있는 지급 건의 합이 그 정산서의 지급액과 같아야 한다
 */
const sendable = (batchId: string, statements: readonly StatementRecord[], payouts: readonly PayoutRecord[]): boolean => {
  const live = livePayouts(payouts);
  const known = new Set(statements.map((s) => s.statementId));
  if (live.some((p) => isUnsent(p) && !known.has(p.statementId))) return false;
  return statements.every((s) => {
    const mine = live.filter((p) => p.statementId === s.statementId);
    if (mine.length === 0) return true;
    const waiting = s.status === 'CONFIRMED' || payoutRetryable(s, batchId);
    if (!waiting && s.status !== 'PAID') return !mine.some(isUnsent);
    return sum(mine) === s.payoutAmount;
  });
};
type TossSendGroup = NonNullable<PayoutSubmitResult['groups']>[number];

/** 결제사를 부르지 않고 거절할 요청(상점 설정 없음·셀러 미등록) */
const refusedBeforeSend = (gateway: PayoutGateway, pgStore: PgStore, requests: readonly TossPayoutRequestGroup[], sellerIds: Readonly<Record<string, string>>): TossSendGroup[] =>
  requests.flatMap((r) => {
    const missing = r.payouts.find((p) => !sellerIds[p.payoutId]);
    const code = gateway.canSend?.(pgStore) === false ? 'PAYOUT_STORE_UNCONFIGURED' : missing ? 'SELLER_NOT_REGISTERED' : undefined;
    return code === undefined ? [] : [{ idempotencyKey: r.idempotencyKey, refPayoutIds: r.payouts.map((p) => p.refPayoutId), result: { kind: 'REJECTED', code } as TossSendResult }];
  });

/** 요청 묶음들의 답을 모은 값. accepted의 키는 우리 참조 번호(refPayoutId)이고, 코드는 처음 나온 것 하나다 */
interface TossAnswers {
  readonly accepted: ReadonlyMap<string, { pgPayoutId: string; status: PayoutRecord['status'] }>;
  /** 응답 없음·처리 중 */
  readonly waitCode: string | undefined;
  readonly rejectedCode: string | undefined;
}
const tossAnswersOf = (groups: readonly TossSendGroup[]): TossAnswers => {
  const accepted = new Map<string, { pgPayoutId: string; status: PayoutRecord['status'] }>();
  let waitCode: string | undefined;
  let rejectedCode: string | undefined;
  for (const g of groups) {
    const r: TossSendResult = g.result;
    if (r.kind === 'ACCEPTED') for (const p of r.payouts) accepted.set(p.refPayoutId, { pgPayoutId: p.pgPayoutId, status: p.status });
    else if (r.kind === 'REJECTED') rejectedCode ??= r.code;
    else waitCode ??= r.kind;
  }
  return { accepted, waitCode, rejectedCode };
};

export type PayoutSubmissionDeps = Pick<SettlementDeps, 'store' | 'saleSuspensions' | 'pgBalance' | 'gateways' | 'clock' | 'log' | 'portone' | 'holidays' | 'payoutOnsale'>;

export class PayoutSubmission {
  constructor(private readonly d: PayoutSubmissionDeps) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  /**
   * 포트원 콘솔에서 실행한 일괄 지급 ID를 적는다(settlement §5.3 '실행 기록을 적지 못할 때', ADR-0452 결정 11).
   * 이 요청은 돈이 이미 나갔다는 말이다. 적지 못했는데 성공으로 답하지 않고, 거절할 때는 사람이 볼 흔적을 먼저 남긴다.
   */
  async recordPortoneExecution(batchId: string, bulkPayoutId: string): Promise<ReturnType<typeof payoutBatchView>> {
    return guard(async () => {
      const id = bulkPayoutId.trim();
      if (id === '' || id.length > BULK_PAYOUT_ID_MAX) throw new SettlementProblem('invalid-query', 400, `일괄 지급 ID는 1~${BULK_PAYOUT_ID_MAX}자입니다`);
      const b = await this.d.store.findPayoutBatch(batchId);
      if (!b) return this.#refusePortoneExecution(batchId, id, undefined);
      if (b.pg !== 'PORTONE') throw new SettlementProblem('payout-batch-not-portone', 409, '포트원 지급 묶음이 아닙니다');
      // 같은 ID의 되풀이는 묶음 상태와 상관없이 지금 묶음을 그대로 준다
      if (b.portoneBulkPayoutId === id) return payoutBatchView(b);
      const now = this.#now();
      if (await this.d.store.recordPortoneExecution(batchId, id, now)) return payoutBatchView({ ...b, portoneBulkPayoutId: id, status: 'SUBMITTED', updatedAt: now });
      // 읽은 뒤에 반려·만료·다른 기록이 먼저 썼을 수 있다. 다시 읽어 같은 ID의 겹친 요청이면 처음 답을 준다
      const current = await this.d.store.findPayoutBatch(batchId);
      if (current?.portoneBulkPayoutId === id) return payoutBatchView(current);
      return this.#refusePortoneExecution(batchId, id, current);
    });
  }

  /**
   * 실행 기록 거절: CS '포트원 원장 불일치' 건과 SEV2를 한 트랜잭션에 쓴 뒤 409를 던진다. 쓰지 못하면 그 오류가 그대로 나가(5xx) 다시 부르게 한다.
   * 대상은 두 ID를 이은 값이다. 묶음 ID만이면 이미 열린 잔액 차이 건(portone-balance)에 묻혀 본문의 할 일이 사라진다.
   */
  async #refusePortoneExecution(batchId: string, bulkPayoutId: string, current: PayoutBatchRecord | undefined): Promise<never> {
    const recorded = current?.portoneBulkPayoutId ?? null;
    const because = !current ? '묶음 없음' : recorded !== null ? `이미 적힌 ID ${recorded}` : current.status;
    const target = `${batchId}:${bulkPayoutId}`;
    const eventKey = `portone-execution-refused:${target}`;
    const now = this.#now();
    const out = await this.d.store.writePayoutChanges({
      caseRequests: [
        {
          ...caseOf('PORTONE_LEDGER_MISMATCH', target, eventKey, now),
          detail: `실행 기록 거절: 묶음 ${batchId}, 일괄 지급 ID ${bulkPayoutId}, 까닭 ${because}. 콘솔 출금을 확인할 때까지 다음 포트원 묶음을 승인하지 않는다`,
        },
      ],
      alertRequests: [{ eventKey, kind: PORTONE_ALERT.withdrawalUnmatched, severity: 'SEV2', sourceId: target, createdAt: now, requestedAt: null, refusedCount: 0, failedAt: null, lastRefusal: null }],
    });
    if (!out.ok) throw new Error('포트원 실행 기록 거절의 흔적을 쓰지 못했다');
    throw new SettlementProblem(recorded !== null ? 'settlement-state-conflict' : 'payout-batch-not-approved', 409, PORTONE_EXECUTION_REFUSED_TITLE);
  }

  async #assertNoSaleSuspension(statements: readonly StatementRecord[]): Promise<void> {
    const suspended = await suspendedEventIds(this.d.saleSuspensions, statements);
    if (suspended.size > 0) throw new SettlementProblem('payout-sale-suspended', 409, '판매 중지된 공연의 정산서가 있어 지급할 수 없습니다');
  }

  /**
   * 승인된 묶음 실행(operator, 내부 실행 경로). 토스는 결과 넷을 던지지 않고 묶음 보기로 돌려준다(lastSubmitError·nextSubmitAt·submitDeadlineAt, ADR-0369 결정 7).
   * 접수된 지급 건에 결제사 지급 ID를 저장하고, 조각이 모두 접수된 정산서만 T9(CONFIRMED → SCHEDULED)·PAYOUT_SCHEDULED를 같은 트랜잭션에 쓴다(결정 6).
   */
  async executeBatch(batchId: string): Promise<ReturnType<typeof payoutBatchView>> {
    return guard(async () => {
      const b = await this.d.store.findPayoutBatch(batchId);
      if (!b) throw notFound();
      if (b.status !== 'APPROVED') throw new SettlementProblem('payout-batch-not-approved', 409, '승인된 지급 묶음이 아닙니다');
      // 승인 기록을 거치지 않고 APPROVED가 된 묶음은 실행하지 않는다(승인 ID가 없으면 승인 근거가 없다).
      if (!b.approvalId) throw new SettlementProblem('payout-batch-not-approved', 409, '승인 업무 ID가 없는 지급 묶음입니다');
      return payoutBatchView((await this.#deferForOnsale(b, this.#now())) ?? (await this.#submitBatch(b, { checkPayeeDigest: true })));
    });
  }

  /**
   * 대형·중형 온세일 창 안이면 아직 시작하지 않은 묶음의 전송을 창이 끝날 때로 미룬다(settlement §5.1 '온세일 때 미루기'). 전송 일꾼이 그때 보낸다.
   * 이미 지급 건을 적은 묶음은 끝까지 보낸다. 미루면 자동 전송 마감을 넘길 때도 미루지 않는다: 지급일이 하루 밀린다
   */
  async #deferForOnsale(b: PayoutBatchRecord, now: Date): Promise<PayoutBatchRecord | undefined> {
    const until = await this.d.payoutOnsale?.endsAt(now);
    if (!until || until.getTime() >= submitDeadlineFor(b.payoutDate, holidaysOf(this.d)).getTime()) return undefined;
    if ((await this.d.store.listPayouts(b.batchId)).length > 0) return undefined;
    if (!(await this.d.store.claimBatchSubmit(b.batchId, b.nextSubmitAt, until))) throw stateConflict();
    return { ...b, nextSubmitAt: until };
  }

  /**
   * 다음 전송 시각이 지난 묶음을 보낸다(전송 일꾼 1분마다, ADR-0369 결정 7). 다시 보내는 토스 묶음과 온세일이라 미룬 묶음이다. 묶음마다 next_submit_at 조건부 잡기로 한 파드만 보내고,
   * 자동 전송 마감(지급일 전 영업일 22:00 KST)이 된 승인 묶음은 보내지 않고 지급일을 다음 은행 영업일로 미룬다.
   */
  async submitDueBatches(limit = SUBMIT_LIMIT): Promise<{ submitted: number; postponed: number }> {
    const now = this.#now();
    let submitted = 0;
    let postponed = 0;
    for (const b of await this.d.store.listDueSubmitBatches(now, limit)) {
      const claim = new Date(now.getTime() + SUBMIT_CLAIM_MS);
      if (!(await this.d.store.claimBatchSubmit(b.batchId, b.nextSubmitAt, claim))) continue;
      const claimed: PayoutBatchRecord = { ...b, nextSubmitAt: claim };
      try {
        // 처음 실행이 지급 건만 적고 죽은 묶음은 마감 칸이 비어 있다. 지급일로 센 마감을 똑같이 지킨다(ADR-0466)
        if (b.status === 'APPROVED' && now.getTime() >= (b.submitDeadlineAt ?? submitDeadlineFor(b.payoutDate, holidaysOf(this.d))).getTime()) {
          await this.#postpone(claimed, now);
          postponed += 1;
          continue;
        }
        if (b.status === 'APPROVED' && (await this.#deferForOnsale(claimed, now))) continue;
        // 자동 전송도 실행이라 승인 때의 지급 대상 지문을 다시 본다(settlement §5.1 '지급 대상 지문'). 다르면 409로 멈추고 아래에서 기록한다
        await this.#submitBatch(claimed, { checkPayeeDigest: true });
        submitted += 1;
      } catch (e) {
        // 한 묶음의 실패가 나머지를 멈추지 않는다. 잡은 시각(5분 [가정]) 뒤 다시 본다
        this.d.log?.payoutJobFailed?.({ job: 'submit-payout-batch', batchId: b.batchId, reason: errorReason(e), at: now });
        if (e instanceof SettlementProblem && e.status === 409) await this.#reportStuck(b, now);
      }
    }
    return { submitted, postponed };
  }

  /** 자동 전송이 같은 409로 1시간 넘게 막혔으면 CS PAYOUT_DELAYED를 묶음·지급일마다 한 번 연다(로그만 남으면 아무도 모른다, ADR-0567). 던지지 않는다 */
  async #reportStuck(b: PayoutBatchRecord, now: Date): Promise<void> {
    try {
      const unsent = livePayouts(await this.d.store.listPayouts(b.batchId)).filter(isUnsent);
      if (!unsent.some((p) => now.getTime() - p.createdAt.getTime() >= SUBMIT_STUCK_MS)) return;
      await this.d.store.writePayoutChanges({ caseRequests: [caseOf('PAYOUT_DELAYED', b.batchId, `payout-stuck:${b.batchId}:${b.payoutDate}`, now)] });
    } catch (e) {
      this.d.log?.payoutJobFailed?.({ job: 'submit-payout-batch', batchId: b.batchId, reason: errorReason(e), at: now });
    }
  }

  /**
   * checkPayeeDigest: 실행 직전에 지급 대상 지문을 다시 본다(F-06-3, settlement §5.1 '지급 대상 지문'). 합계 대조(같은 절 '승인 시점 고정')를 먼저 하고
   * 지문은 그 뒤에 본다. 지문은 합계·건수가 같은 바꿔치기를 잡으려고 더한 것이라, 합계가 달라진 묶음은 원인을 바로 말하는 amount-mismatch로 멈춘다(CONS-02).
   */
  async #submitBatch(b: PayoutBatchRecord, options: { checkPayeeDigest?: boolean } = {}): Promise<PayoutBatchRecord> {
    const boundStatements = await this.d.store.listStatementsByBatch(b.batchId);
    if (boundStatements.length === 0) throw new SettlementProblem('payout-batch-empty', 409, '지급할 확정 정산서가 없습니다');
    // 승인 뒤 판매가 중지됐을 수 있다. 결제사에 요청하기 직전에 다시 확인하고, 하나라도 중지면 멈춘다(ADR-0123).
    await this.#assertNoSaleSuspension(boundStatements);
    const gateway = this.d.gateways.find((g) => g.pg === b.pg);
    if (!gateway) throw new SettlementProblem('payout-gateway-unavailable', 503, '지급대행을 아직 시작할 수 없습니다');
    const now = this.#now();
    const boundTotal = boundStatements.reduce((total, s) => total + s.payoutAmount, 0);
    if (boundTotal !== b.totalAmount) throw new SettlementProblem('payout-batch-amount-mismatch', 409, '승인한 지급 금액과 정산서 합계가 다릅니다');
    if (options.checkPayeeDigest) await assertPayeeDigest(this.d.store, b);
    // 포트원 플랫폼이 켜진 갈래(PortonePlatformPayoutGateway는 전송을 들고 있다, F-07-7 I-07)
    if (b.pg === 'PORTONE' && this.d.portone && 'transport' in gateway) return this.#submitPortonePlatform(b, this.d.portone, boundStatements, now);
    const payouts = await this.#startPayouts(b, boundStatements, now);
    const live = livePayouts(payouts);
    if (b.pg === 'TOSS' ? !sendable(b.batchId, boundStatements, payouts) : sum(live) !== b.totalAmount) throw new SettlementProblem('payout-batch-amount-mismatch', 409, '승인한 지급 금액과 정산서 합계가 다릅니다');
    if (b.pg !== 'TOSS') return this.#submitManual(b, await gateway.submit({ batch: b, payouts }), boundStatements, now);
    return this.#submitToss(b, gateway, live, boundStatements, now);
  }

  /**
   * 결제사를 부르기 전에 지급 건을 적는다(ADR-0466 결정 1). 그 묶음의 지급 건 전부를 돌려준다.
   * 지급 건이 한 행도 없는 CONFIRMED 정산서가 있을 때만 적는다: 다시 보내기를 이어 보내는 묶음은 이미 SUBMITTED이고 모두 지급 건이 있다
   */
  async #startPayouts(b: PayoutBatchRecord, boundStatements: readonly StatementRecord[], now: Date): Promise<readonly PayoutRecord[]> {
    const existing = await this.d.store.listPayouts(b.batchId);
    const paid = new Set(existing.map((p) => p.statementId));
    const missing = boundStatements.filter((s) => s.status === 'CONFIRMED' && !paid.has(s.statementId));
    if (missing.length === 0) return existing;
    const out = await this.d.store.startPayouts({
      batchId: b.batchId,
      expectTotal: b.totalAmount,
      // 이 실행이 죽어도 전송 일꾼이 같은 멱등키로 이어 보낸다. 실행이 끝나면 덮는다
      ...(b.pg === 'TOSS' ? { nextSubmitAt: new Date(now.getTime() + SUBMIT_CLAIM_MS) } : {}),
      payouts: missing.flatMap((s) => this.#firstPayouts(b, s, now)),
      statements: missing.map((s) => ({ statementId: s.statementId, payoutAmount: s.payoutAmount })),
    });
    if (!out.ok) throw stateConflict();
    return out.payouts;
  }

  /**
   * 정산서 하나의 첫 지급 건. 토스는 한 지급 건이 10억 원 미만이어야 해(settlement §5.2, J-T4) 지급액을 조각내고 순번은 정산서마다 1부터 센다.
   * 포트원은 수기 정산건 하나라 한 건을 그대로 쓴다
   */
  #firstPayouts(b: PayoutBatchRecord, s: StatementRecord, now: Date): PayoutRecord[] {
    const amounts = b.pg === 'TOSS' ? splitTossPayoutAmount(s.payoutAmount) : [s.payoutAmount];
    return amounts.map((amount, i) => ({
      payoutId: uuidv7(this.d.clock),
      batchId: b.batchId,
      statementId: s.statementId,
      seq: i + 1,
      amount,
      refPayoutId: `${s.statementId}-${i + 1}`,
      pgPayoutId: null,
      status: 'REQUESTED',
      errorCode: null,
      pgTransferId: null,
      transferCheck: null,
      transferCheckedAt: null,
      payoutDate: b.payoutDate,
      failureClass: null,
      retryOfPayoutId: null,
      autoRetryCount: 0,
      createdAt: now,
      updatedAt: now,
    }));
  }

  /**
   * 포트원 플랫폼이 켜진 실행(F-07-7 I-07, ADR-0370 결정 7, ADR-0466): 지급 건을 먼저 적고, 정산서마다 수기 정산건(아이디 = 정산서 ID)을 만든 답이 오면
   * 결제사 지급 ID(= 수기 정산건 ID)·T9(CONFIRMED → SCHEDULED)·PAYOUT_SCHEDULED를 한 쓰기에 둔다. 같은 아이디가 이미 있고 금액·정산일이 같으면 만들지 않고 이어 쓰며,
   * 다르면 502로 멈춘다(지급 건은 보내는 중으로 남는다). 이미 접수된 정산서는 건너뛴다(앞선 시도가 쓴 것). 모두 쓰면 묶음을 SUBMITTED로 둔다
   */
  async #submitPortonePlatform(b: PayoutBatchRecord, transport: PortonePlatformTransport, boundStatements: readonly StatementRecord[], now: Date): Promise<PayoutBatchRecord> {
    const confirmed = boundStatements.filter((s) => s.status === 'CONFIRMED');
    // 등록이 하나라도 빠졌으면 아무것도 적기 전에 멈춘다
    const partnerIds = new Map<string, string>();
    for (const { promoterId } of confirmed) {
      if (partnerIds.has(promoterId)) continue;
      const partner = await this.d.store.findPortonePartner(promoterId);
      if (!partner) throw new SettlementProblem('payout-gateway-unavailable', 503, '포트원 파트너 등록이 없는 정산서가 있어 실행할 수 없습니다');
      partnerIds.set(promoterId, partner.portonePartnerId);
    }
    const payouts = await this.#startPayouts(b, confirmed, now);
    for (const s of confirmed) {
      const payout = payouts.find((p) => p.statementId === s.statementId && isUnansweredPayout(p));
      if (payout) await this.#sendPortoneTransfer(b, transport, s, partnerIds.get(s.promoterId)!, payout);
    }
    return this.#finishSubmit(b.batchId, 'SUBMITTED', now);
  }

  /** 보내는 중인 지급 건 하나를 잡고(다른 실행·닫는 쪽과 하나만 이긴다) 트랜잭션 밖에서 정산건을 만든 뒤 답을 적는다 */
  async #sendPortoneTransfer(b: PayoutBatchRecord, transport: PortonePlatformTransport, s: StatementRecord, partnerId: string, payout: PayoutRecord): Promise<void> {
    // 잡은 시각이 마지막으로 보낸 시각이고 10분 [가정]을 여기서부터 센다. 정산건마다 시계를 새로 읽고, 읽은 값보다 늘 크게 한다
    const claimedAt = new Date(Math.max(this.d.clock.now(), payout.updatedAt.getTime() + 1));
    const claimed = await this.d.store.writePayoutChanges({ payoutUpdates: [{ payoutId: payout.payoutId, expect: { unsent: true, updatedAt: payout.updatedAt }, set: { updatedAt: claimedAt } }] });
    if (!claimed.ok) throw stateConflict();
    try {
      await transport.createManualTransfer({ transferId: s.statementId, partnerId, amount: s.payoutAmount, settlementDate: b.payoutDate });
    } catch (e) {
      const kind = typeof e === 'object' && e !== null && 'kind' in e ? (e as { kind: unknown }).kind : undefined;
      if (kind === 'REJECTED') throw new SettlementProblem('portone-transfer-conflict', 502, '포트원 수기 정산건이 정산서와 맞지 않습니다');
      throw new SettlementProblem('payout-gateway-unavailable', 503, '포트원 수기 정산건을 만들지 못했습니다');
    }
    const now = this.#now();
    const audit = statementAudit(this.d.clock, s.statementId, s.status, 'SCHEDULED', 'portone-transfer-created', 'system', now);
    const scheduled: StatementRecord = { ...s, status: 'SCHEDULED', updatedAt: now };
    const answered = await this.d.store.writePayoutChanges({
      payoutUpdates: [{ payoutId: payout.payoutId, expect: { unsent: true, updatedAt: claimedAt }, set: { pgPayoutId: s.statementId, updatedAt: now } }],
      transitions: [{ statementId: s.statementId, from: ['CONFIRMED'], to: 'SCHEDULED', expect: { payoutBatchId: b.batchId }, updatedAt: now, audits: [audit], events: [payoutEvent(scheduled, 'PAYOUT_SCHEDULED', s.payoutAmount, now, audit.auditId)] }],
    });
    if (!answered.ok) await this.#settleLateTransfer(transport, s.statementId, payout);
  }

  /**
   * 정산건을 만든 답이 왔는데 답 쓰기에 졌다(ADR-0466 결정 5). 다른 실행이 같은 정산건을 적었으면 성공이고, 나머지는 409다.
   * 지급 건이 닫혔거나 반려가 지웠고 그 정산서의 살아 있는 지급 건이 어느 묶음에도 없을 때만 방금 만든 정산건을 취소한다. 취소하지 못하면 사람에게 알린다
   */
  async #settleLateTransfer(transport: PortonePlatformTransport, statementId: string, payout: PayoutRecord): Promise<void> {
    const current = await this.d.store.findPayout(payout.payoutId);
    if (current?.pgPayoutId === statementId) return;
    const closed = current === undefined || current.status === 'CANCELED';
    if (!closed || (await this.d.store.listStatementPayouts(statementId)).some(isLivePayout)) throw stateConflict();
    try {
      await transport.cancelManualTransfer(statementId);
    } catch (e) {
      const at = this.#now();
      this.d.log?.payoutJobFailed?.({ job: 'portone-late-transfer-cancel', batchId: payout.batchId, reason: errorReason(e), at });
      await this.d.store.writePayoutChanges(payoutOverlapNotice({ payoutId: payout.payoutId, payoutStatus: 'CANCELED', pg: 'PORTONE', statementId, cancelled: false, at }));
    }
    throw stateConflict();
  }

  /**
   * 실행의 끝 쓰기. 실행을 시작할 때 읽은 묶음을 통째로 저장하면 그 사이에 적힌 일괄 지급 ID가 지워져 콘솔에서 한 번 더 지급할 수 있다.
   * 그래서 상태와 시각만 조건부로 바꾸고 다시 읽은 묶음을 준다. 그 사이에 끝난(COMPLETED·PARTIAL_FAILED) 묶음은 되돌리지 않는다(ADR-0452 결정 11).
   */
  async #finishSubmit(batchId: string, status: 'SUBMITTED' | 'COMPLETED', now: Date): Promise<PayoutBatchRecord> {
    const out = await this.d.store.writePayoutChanges({ batch: { batchId, expectStatus: ['APPROVED', 'SUBMITTED'], set: { status, nextSubmitAt: null, updatedAt: now } } });
    const current = await this.d.store.findPayoutBatch(batchId);
    if (!current || (!out.ok && current.status !== 'COMPLETED' && current.status !== 'PARTIAL_FAILED')) throw stateConflict();
    return current;
  }

  /** 포트원(콘솔 수기 실행): 실행 기록만 남기고 묶인 정산서를 SCHEDULED로 옮긴다(LCH-120 몫의 결과 반영은 F-07-7) */
  async #submitManual(b: PayoutBatchRecord, result: { status: 'SUBMITTED' | 'COMPLETED' | 'PENDING' }, boundStatements: readonly StatementRecord[], now: Date): Promise<PayoutBatchRecord> {
    const nextStatus = result.status === 'COMPLETED' ? 'COMPLETED' : 'SUBMITTED';
    const next = await this.#finishSubmit(b.batchId, nextStatus, now);
    const target: StatementStatus = nextStatus === 'COMPLETED' ? 'PAID' : 'SCHEDULED';
    for (const s of boundStatements) {
      if (s.status === target) continue;
      await this.d.store.transitionStatement({
        statementId: s.statementId,
        from: ['SCHEDULED', 'CONFIRMED'],
        to: target,
        // 그 사이 이 묶음에서 빠진 정산서는 건드리지 않는다
        expect: { payoutBatchId: b.batchId },
        updatedAt: now,
        audits: [statementAudit(this.d.clock, s.statementId, s.status, target, `payout-${nextStatus.toLowerCase()}`, 'system', now)],
        events: [],
      });
    }
    return next;
  }

  /** 다음 시도 시각만 남기고 보내지 않는다(응답 없음·잔액 모자람·잔액 원천 실패) */
  async #scheduleRetry(b: PayoutBatchRecord, attempts: number, code: string, deadline: Date, now: Date, cases: readonly SettlementCaseRequestRecord[] = []): Promise<PayoutBatchRecord> {
    const set = { submitAttempts: attempts, nextSubmitAt: new Date(now.getTime() + submitBackoffMs(attempts)), lastSubmitError: code, submitDeadlineAt: deadline, updatedAt: now };
    const out = await this.d.store.writePayoutChanges({ batch: { batchId: b.batchId, set }, caseRequests: cases });
    if (!out.ok) throw stateConflict();
    return { ...b, ...set };
  }

  async #tossSellerIds(payouts: readonly PayoutRecord[], statements: readonly StatementRecord[], pgStore: PgStore): Promise<Record<string, string>> {
    const promoterOf = new Map(statements.map((s) => [s.statementId, s.promoterId]));
    const sellerOf = new Map<string, string | undefined>();
    const out: Record<string, string> = {};
    for (const p of payouts) {
      const promoterId = promoterOf.get(p.statementId);
      if (!promoterId) continue;
      if (!sellerOf.has(promoterId)) sellerOf.set(promoterId, (await this.d.store.findTossSeller(promoterId, pgStore))?.tossSellerId);
      const id = sellerOf.get(promoterId);
      if (id) out[p.payoutId] = id;
    }
    return out;
  }

  async #submitToss(b: PayoutBatchRecord, gateway: PayoutGateway, live: readonly PayoutRecord[], boundStatements: readonly StatementRecord[], now: Date): Promise<PayoutBatchRecord> {
    const unsent = live.filter(isUnsent);
    const attempts = b.submitAttempts + 1;
    // 자동 전송 마감: 처음 실행 때 지급일 전 영업일 22:00 KST [가정]. 지난 마감(사람이 다시 실행)은 지금 지급일로 다시 잡는다
    const deadline = b.submitDeadlineAt !== null && b.submitDeadlineAt.getTime() > now.getTime() ? b.submitDeadlineAt : submitDeadlineFor(b.payoutDate, holidaysOf(this.d));
    if (unsent.length === 0) {
      const status = batchStatusOf(b.status, live);
      const set = { status, nextSubmitAt: null, submitDeadlineAt: deadline, updatedAt: now };
      const out = await this.d.store.writePayoutChanges({ batch: { batchId: b.batchId, set } });
      if (!out.ok) throw stateConflict();
      return { ...b, ...set };
    }
    const blocked = await this.#tossBalanceBlock(b, unsent);
    if (blocked === 'NO_RESPONSE') return this.#scheduleRetry(b, attempts, blocked, deadline, now);
    if (blocked === 'BALANCE_SHORT') return this.#scheduleRetry(b, attempts, blocked, deadline, now, [caseOf('PAYOUT_DELAYED', b.batchId, `payout-balance:${b.batchId}`, now)]);
    const sellerIds = await this.#tossSellerIds(unsent, boundStatements, b.pgStore);
    // 결제사를 부르지 않고 거절할 요청은 멱등키를 적기 전에 거른다. 적으면 고친 뒤에도 옛 키와 지급일에 묶인다(ADR-0568)
    const requests = this.#requestsOf(unsent, b.payoutDate, now);
    const refused = refusedBeforeSend(gateway, b.pgStore, requests, sellerIds);
    const refusedRefs = new Set(refused.flatMap((g) => g.refPayoutIds));
    let pending = await this.#freezeRequests(unsent, requests.filter((r) => !refusedRefs.has(r.payouts[0]!.refPayoutId)), now);
    const sending = pending.filter((p) => !refusedRefs.has(p.refPayoutId));
    const first: PayoutSubmitResult = sending.length === 0 ? { status: 'PENDING', groups: [] } : await gateway.submit({ batch: b, payouts: sending, tossSellerIds: sellerIds, now });
    // 묶음별 결과가 없는 실행 기록 어댑터는 묶음 전체의 결과만 반영한다(포트원과 같다)
    if (!first.groups) return this.#submitManual(b, first, boundStatements, now);
    let groups = [...first.groups, ...refused];
    let batchDate = b.payoutDate;
    let dateRetryUsed = b.dateRetryUsed;
    let payoutDates: ReadonlyMap<string, string> = new Map();
    // 예약 날짜 오류는 지급일을 다음 은행 영업일로 바꿔 새 키로 곧바로 한 번 다시 보낸다(settlement §12 날짜 오류 행)
    const dateRejected = groups.filter((g) => g.result.kind === 'REJECTED' && TOSS_PAYOUT_DATE_ERRORS.has(g.result.code));
    if (dateRejected.length > 0 && !dateRetryUsed) {
      const refs = new Set(dateRejected.flatMap((g) => g.refPayoutIds));
      const resent = await this.#resendOnNewDate(b, gateway, pending.filter((p) => refs.has(p.refPayoutId)), sellerIds, now);
      batchDate = resent.batchDate;
      dateRetryUsed = true;
      payoutDates = new Map(resent.moved.map((p) => [p.payoutId, p.payoutDate]));
      pending = pending.map((p) => resent.moved.find((o) => o.payoutId === p.payoutId) ?? p);
      groups = [...groups.filter((g) => !dateRejected.includes(g)), ...resent.groups];
    }
    const { accepted, waitCode, rejectedCode } = tossAnswersOf(groups);
    const after = live.map((p) => {
      const a = accepted.get(p.refPayoutId);
      const date = payoutDates.get(p.payoutId) ?? p.payoutDate;
      return a && p.pgPayoutId === null ? { ...p, pgPayoutId: a.pgPayoutId, status: a.status, payoutDate: date } : { ...p, payoutDate: date };
    });
    const touched = new Set(pending.filter((p) => accepted.has(p.refPayoutId)).map((p) => p.statementId));
    const transitions = this.#acceptedTransitions(b.batchId, boundStatements.filter((s) => touched.has(s.statementId)), after, now);
    const remaining = after.filter(isUnsent);
    const cases: SettlementCaseRequestRecord[] = [];
    // 접수 답이 바로 실패인 지급 건은 뒤에 올 결과가 없으므로 여기서 사람에게 알린다
    for (const p of pending) if (accepted.get(p.refPayoutId)?.status === 'FAILED') cases.push(caseOf('PAYOUT_FAILED', p.payoutId, `payout-failed:${p.payoutId}`, now));
    // 오류 응답은 키를 바꾸지 않고 사람에게(CS PAYOUT_ERROR, 대상 = 묶음). 결제사 오류 원문은 넣지 않는다
    if (rejectedCode) cases.push(caseOf('PAYOUT_ERROR', b.batchId, `payout-error:${b.batchId}:${attempts}`, now));
    const set =
      remaining.length === 0
        ? { status: batchStatusOf(b.status, after), nextSubmitAt: null, lastSubmitError: null, submitAttempts: attempts, submitDeadlineAt: deadline, dateRetryUsed, updatedAt: now }
        : {
            submitAttempts: attempts,
            // 응답 없음·처리 중은 같은 키로 1분에서 두 배씩·30분 상한 간격, 오류 응답만 남았으면 자동으로 다시 보내지 않는다
            nextSubmitAt: waitCode ? new Date(now.getTime() + submitBackoffMs(attempts)) : null,
            lastSubmitError: rejectedCode ?? waitCode ?? null,
            submitDeadlineAt: deadline,
            dateRetryUsed,
            updatedAt: now,
          };
    const out = await this.d.store.writePayoutChanges({
      payoutUpdates: pending.filter((p) => accepted.has(p.refPayoutId)).map((p) => ({ payoutId: p.payoutId, from: ['REQUESTED'], set: { pgPayoutId: accepted.get(p.refPayoutId)!.pgPayoutId, status: accepted.get(p.refPayoutId)!.status, updatedAt: now } })),
      transitions,
      batch: { batchId: b.batchId, set },
      caseRequests: cases,
    });
    if (!out.ok) throw stateConflict();
    return { ...b, payoutDate: batchDate, ...set };
  }

  /** 요청 직전 잔액: 지급 가능 − 이 묶음 밖의 끝나지 않은 예약지급 < 보낼 금액이면 보내지 않는다(settlement §5.1, ADR-0369 결정 7). 보내도 되면 undefined다 */
  async #tossBalanceBlock(b: PayoutBatchRecord, unsent: readonly PayoutRecord[]): Promise<'NO_RESPONSE' | 'BALANCE_SHORT' | undefined> {
    if (!this.d.pgBalance) return undefined;
    let balance: { availableAmount: number; pendingAmount: number } | undefined;
    try {
      balance = await this.d.pgBalance.available({ pg: 'TOSS', pgStore: b.pgStore });
    } catch {
      return 'NO_RESPONSE';
    }
    if (!balance) return undefined;
    const reserved = await this.d.store.sumUnfinishedTossPayouts(b.pgStore, b.batchId);
    return balance.availableAmount - reserved < sum(unsent) ? 'BALANCE_SHORT' : undefined;
  }

  /**
   * 예약 날짜 오류로 거절된 지급 건을 다음 은행 영업일과 새 멱등키로 적은 뒤 한 번 다시 보낸다(settlement §12 날짜 오류 행).
   * 날짜 오류는 결제사가 이 멱등키로 만든 지급이 없다는 답이다. 그래서 이때만 새 지급일·새 멱등키로 바꾼다(ADR-0568).
   * 오래 답을 모르던 요청은 지급일이 이미 지났을 수 있어 지금 예약할 수 있는 첫 날보다 이르지 않게 한다
   */
  async #resendOnNewDate(b: PayoutBatchRecord, gateway: PayoutGateway, rejected: readonly PayoutRecord[], sellerIds: Record<string, string>, now: Date): Promise<{ batchDate: string; moved: readonly PayoutRecord[]; groups: readonly TossSendGroup[] }> {
    const dateAfter = (p: PayoutRecord): string => [nextBankBusinessDay(p.payoutDate, holidaysOf(this.d)), retryPayoutDate(now, holidaysOf(this.d))].sort().at(-1)!;
    const requests = tossPayoutRequests(rejected.map((p) => ({ ...p, payoutDate: dateAfter(p), sendKey: null, sentAt: null })), b.payoutDate, now)!;
    const moved = requests.flatMap((r) => r.payouts.map((p) => ({ ...p, sendKey: r.idempotencyKey, sentAt: now })));
    const batchDate = [b.payoutDate, ...moved.map((p) => p.payoutDate)].sort().at(-1)!;
    const saved = await this.d.store.writePayoutChanges({
      payoutUpdates: moved.map((p) => ({
        payoutId: p.payoutId,
        from: ['REQUESTED'],
        expect: { unsent: true, sendKey: rejected.find((o) => o.payoutId === p.payoutId)!.sendKey ?? null },
        set: { payoutDate: p.payoutDate, sendKey: p.sendKey, sentAt: now, updatedAt: now },
      })),
      batch: { batchId: b.batchId, set: { payoutDate: batchDate, dateRetryUsed: true, updatedAt: now } },
    });
    if (!saved.ok) throw stateConflict();
    const again = await gateway.submit({ batch: { ...b, payoutDate: batchDate }, payouts: moved, tossSellerIds: sellerIds, now });
    return { batchDate, moved, groups: again.groups ?? [] };
  }

  /** 접수된 조각이 있는 정산서의 전이. 조각이 모두 접수된(그리고 실패가 남지 않은) 정산서만 T9(CONFIRMED → SCHEDULED)·T13(FAILED → SCHEDULED)와 PAYOUT_SCHEDULED(금액 = 지급액) */
  #acceptedTransitions(batchId: string, statements: readonly StatementRecord[], payouts: readonly PayoutRecord[], now: Date): StatementTransition[] {
    const transitions: StatementTransition[] = [];
    for (const s of statements) {
      const mine = payouts.filter((p) => p.statementId === s.statementId);
      const lost = failedAfterAllAnswered(s, batchId, mine);
      if (lost.length > 0) transitions.push(partlyFailedTransition(this.d.clock, s, batchId, lost, now));
      if (mine.length === 0 || mine.some((p) => p.pgPayoutId === null || p.status === 'FAILED')) continue;
      const audit = statementAudit(this.d.clock, s.statementId, s.status, 'SCHEDULED', 'payout-accepted', 'system', now);
      const scheduled: StatementRecord = { ...s, status: 'SCHEDULED', updatedAt: now };
      transitions.push({ statementId: s.statementId, from: ['CONFIRMED', 'FAILED'], to: 'SCHEDULED', expect: { payoutBatchId: batchId }, optional: true, updatedAt: now, audits: [audit], events: [payoutEvent(scheduled, 'PAYOUT_SCHEDULED', s.payoutAmount, now, audit.auditId)] });
    }
    return transitions;
  }

  /** 보낼 지급 건을 요청으로 나눈다. 답을 모르는 요청을 처음 보낸 그대로 다시 만들 수 없으면 보내지 않고 409다(ADR-0568) */
  #requestsOf(pending: readonly PayoutRecord[], fallbackDate: string, now: Date): TossPayoutRequestGroup[] {
    const requests = tossPayoutRequests(pending, fallbackDate, now);
    if (requests === undefined) throw new SettlementProblem('payout-not-retryable', 409, '답을 모르는 지급 요청을 처음 보낸 그대로 다시 보낼 수 없습니다. 결제사 관리자 화면에서 참조 번호를 확인해 주세요');
    return requests;
  }

  /**
   * 결제사를 부르기 전에 보낼 요청의 멱등키와 시각을 지급 건에 적는다(ADR-0568). 이미 적힌 지급 건은 그대로 두므로, 답을 모르는 요청은 늘 처음 보낸 그대로 다시 나간다.
   * 그 사이 다른 실행이 먼저 적었으면 보내지 않고 409다
   */
  async #freezeRequests(pending: readonly PayoutRecord[], requests: readonly TossPayoutRequestGroup[], now: Date): Promise<PayoutRecord[]> {
    const fresh = requests.filter((r) => r.sentAt === undefined).flatMap((r) => r.payouts.map((p) => ({ ...p, sendKey: r.idempotencyKey, sentAt: now, updatedAt: now })));
    if (fresh.length === 0) return [...pending];
    const out = await this.d.store.writePayoutChanges({
      payoutUpdates: fresh.map((p) => ({ payoutId: p.payoutId, expect: { unsent: true, sendKey: null }, set: { sendKey: p.sendKey, sentAt: now, updatedAt: now } })),
    });
    if (!out.ok) throw stateConflict();
    return pending.map((p) => fresh.find((o) => o.payoutId === p.payoutId) ?? p);
  }

  /**
   * 자동 전송 마감을 넘긴 묶음(ADR-0369 결정 7·14 ①): 보내지 않고 지급일을 다음 은행 영업일로 미룬다. 묶인 CONFIRMED 정산서마다 지급일·같은 상태 감사(payout-postponed)·
   * PAYOUT_HELD를, 묶음에 CS PAYOUT_DELAYED(대상 = 묶음)를 한 트랜잭션에 쓴다. 그 뒤 자동 전송은 없고 operator가 다시 실행한다.
   * 한 번이라도 보낸 지급 건은 지급일을 그대로 둔다. 다시 실행하면 처음과 같은 요청이 나가, 먼저 접수됐으면 그 답을 받고 아니면 날짜 오류 뒤 새 지급일로 간다(ADR-0568).
   */
  async #postpone(b: PayoutBatchRecord, now: Date): Promise<void> {
    const newDate = nextBankBusinessDay(b.payoutDate, holidaysOf(this.d));
    const payouts = livePayouts(await this.d.store.listPayouts(b.batchId)).filter((p) => p.pgPayoutId === null && p.status === 'REQUESTED');
    const transitions: StatementTransition[] = [];
    for (const s of await this.d.store.listStatementsByBatch(b.batchId)) {
      if (s.status !== 'CONFIRMED') continue;
      const audit = statementAudit(this.d.clock, s.statementId, 'CONFIRMED', 'CONFIRMED', 'payout-postponed', 'system', now);
      const next: StatementRecord = { ...s, payoutDate: newDate, updatedAt: now };
      transitions.push({ statementId: s.statementId, from: ['CONFIRMED'], to: 'CONFIRMED', set: { payoutDate: newDate }, expect: { payoutBatchId: b.batchId }, optional: true, updatedAt: now, audits: [audit], events: [{ ...payoutEvent(next, 'PAYOUT_HELD', s.payoutAmount, now, audit.auditId), postponedTo: newDate }] });
    }
    const out = await this.d.store.writePayoutChanges({
      payoutUpdates: payouts.filter((p) => !p.sendKey).map((p) => ({ payoutId: p.payoutId, from: ['REQUESTED'], expect: { sendKey: null }, set: { payoutDate: nextBankBusinessDay(p.payoutDate, holidaysOf(this.d)), updatedAt: now } })),
      transitions,
      batch: { batchId: b.batchId, expectStatus: ['APPROVED'], set: { payoutDate: newDate, nextSubmitAt: null, submitDeadlineAt: submitDeadlineFor(newDate, holidaysOf(this.d)), dateRetryUsed: false, updatedAt: now } },
      caseRequests: [caseOf('PAYOUT_DELAYED', b.batchId, `payout-deadline:${b.batchId}:${b.payoutDate}`, now)],
    });
    if (!out.ok) throw stateConflict();
  }
}
