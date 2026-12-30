// 지급 결과 반영·사람의 재요청·끝나지 않은 지급 점검(settlement §5.2·§12, ADR-0369 결정 6·8·12).
import { uuidv7 } from '@peaket/platform';
import { classifyTossFailure } from '../domain/payout-adapters.js';
import { payoutFailureAction, payoutRetryable, retryPayoutDate, submitDeadlineFor } from '../domain/payout-failure.js';
import type { PayoutFactSnapshot, PayoutWrite, StatementTransition } from '../domain/ports.js';
import { type PayoutBatchRecord, payoutEvent, type PayoutRecord, type PgStore, type SettlementCaseRequestRecord, SettlementProblem, type StatementRecord } from '../domain/settlement.js';
import { caseOf } from './case-request.js';
import { batchStatusOf, failedAfterAllAnswered, livePayouts, partlyFailedTransition } from './payout-batch-rules.js';
import type { SettlementDeps } from './settlement-deps.js';
import { errorReason, guard, notFound } from './settlement-problems.js';
import { holidaysOf, statementAudit } from './statement-transitions.js';
import type { TossSellers } from './toss-sellers.js';

const OVERDUE_LIMIT = 100;
const UNFINISHED_PAYOUT: readonly PayoutRecord['status'][] = ['REQUESTED', 'IN_PROGRESS'];

export type PayoutResultsDeps = Pick<SettlementDeps, 'store' | 'clock' | 'log' | 'tossTransport' | 'signals' | 'holidays'>;

export class PayoutResults {
  constructor(
    private readonly d: PayoutResultsDeps,
    private readonly tossSellers: Pick<TossSellers, 'applyTossSellerFact'>,
  ) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  /**
   * 지급 결과 반영(웹훅·미완료 점검의 단건 조회 결과, ADR-0369 결정 6·8). 지급 건 조건부 갱신이 0행이면 아무것도 하지 않는다(applied false).
   * COMPLETED면 그 정산서의 살아 있는 지급 건이 모두 완료일 때 T11·PAYOUT_COMPLETED(금액 = 지급액), FAILED면 실패 갈래를 적고 T12·PAYOUT_FAILED(금액 = 그 지급 건)와
   * 갈래별 처리(점검은 새 순번 재요청, 계좌·모름·셋째 실패는 CS PAYOUT_FAILED, 한도/KYC는 CS SELLER_KYC_REQUIRED)를, 묶음 상태와 함께 한 트랜잭션에 쓴다.
   */
  async applyPayoutFact(fact: { pgPayoutId: string; status: PayoutRecord['status']; errorCode?: string; observedAt: Date }): Promise<{ applied: boolean }> {
    const p = await this.d.store.findPayoutByPgPayoutId(fact.pgPayoutId);
    if (!p || !UNFINISHED_PAYOUT.includes(p.status) || fact.status === p.status || fact.status === 'REQUESTED') return { applied: false };
    const now = this.#now();
    const failureClass = fact.status === 'FAILED' ? classifyTossFailure(fact.errorCode ?? '') : null;
    const statement = await this.d.store.findStatementById(p.statementId);
    const seller = failureClass === 'LIMIT_KYC' && statement ? await this.d.store.findTossSeller(statement.promoterId, statement.pgStore) : undefined;
    const res = await this.d.store.applyPayoutFact({
      payoutId: p.payoutId,
      from: UNFINISHED_PAYOUT,
      set: { status: fact.status, errorCode: fact.status === 'FAILED' ? (fact.errorCode ?? null) : null, failureClass, updatedAt: now },
      decide: (snap) => this.#afterPayoutFact(snap, now, seller?.tossSellerId),
    });
    if (!res) return { applied: false };
    if (failureClass) this.d.signals?.payoutFailed('TOSS', failureClass);
    // 한도/KYC 실패면 그 셀러 상태를 단건 조회로 다시 본다(KYC_REQUIRED면 그 상점 토스 정산서가 다음 묶음에서 보류된다). 실패해도 반영은 그대로다
    if (failureClass === 'LIMIT_KYC' && seller && this.d.tossTransport) {
      try {
        const s = await this.d.tossTransport.getSeller(seller.pgStore, seller.tossSellerId);
        await this.tossSellers.applyTossSellerFact({ pgStore: seller.pgStore, tossSellerId: s.tossSellerId, status: s.status, checkedAt: now });
      } catch (e) {
        this.d.log?.payoutJobFailed?.({ job: 'toss-seller-refresh', pgStore: seller.pgStore, reason: errorReason(e), at: now });
      }
    }
    return { applied: true };
  }

  /** 결과 반영의 같은 트랜잭션 쓰기(저장소가 지급 건을 바꾼 뒤 정산서·묶음 행을 잠근 채 읽은 값으로 부른다) */
  #afterPayoutFact(snap: PayoutFactSnapshot, now: Date, tossSellerId: string | undefined): PayoutWrite {
    const { payout, statement, statementPayouts, batch, batchPayouts } = snap;
    const transitions: StatementTransition[] = [];
    const caseRequests: SettlementCaseRequestRecord[] = [];
    const retries: NonNullable<PayoutWrite['retries']>[number][] = [];
    const batchSet: Partial<Pick<PayoutBatchRecord, 'status' | 'nextSubmitAt' | 'submitDeadlineAt'>> = {};
    let retriedNew: PayoutRecord | undefined;
    if (payout.status === 'COMPLETED') {
      const live = livePayouts(statementPayouts);
      if (live.length > 0 && live.every((p) => p.status === 'COMPLETED')) {
        const audit = statementAudit(this.d.clock, statement.statementId, statement.status, 'PAID', 'payout-completed', 'system', now);
        const paid: StatementRecord = { ...statement, status: 'PAID', updatedAt: now };
        transitions.push({ statementId: statement.statementId, from: ['SCHEDULED'], to: 'PAID', optional: true, updatedAt: now, audits: [audit], events: [payoutEvent(paid, 'PAYOUT_COMPLETED', statement.payoutAmount, now, payout.payoutId)] });
      }
    } else if (payout.status === 'FAILED' && payout.failureClass && !payoutRetryable(statement, payout.batchId)) {
      // 보류·옛 판이 됐거나 다른 묶음으로 간 정산서는 실패만 적는다(ADR-0466 결정 4). 새 순번을 만들면 저장소가 전체를 되돌려 실패 기록까지 잃는다.
      // 아직 그 묶음의 CONFIRMED면(조각 일부만 접수됨) 새 판이 맡지 않으므로 사람에게 알린다
      if (statement.status === 'CONFIRMED' && statement.payoutBatchId === payout.batchId) caseRequests.push(caseOf('PAYOUT_FAILED', payout.payoutId, `payout-failed:${payout.payoutId}`, now));
      // 다른 조각의 답이 모두 왔으면 정산서를 FAILED로 옮겨, 사람이 그 조각을 다시 보낼 수 있게 한다(T20, ADR-0567)
      const lost = failedAfterAllAnswered(statement, payout.batchId, livePayouts(statementPayouts));
      if (lost.length > 0) transitions.push(partlyFailedTransition(this.d.clock, statement, payout.batchId, lost, now));
    } else if (payout.status === 'FAILED' && payout.failureClass) {
      const audit = statementAudit(this.d.clock, statement.statementId, statement.status, 'FAILED', `payout-failed-${payout.failureClass.toLowerCase()}`, 'system', now);
      const failed: StatementRecord = { ...statement, status: 'FAILED', updatedAt: now };
      transitions.push({ statementId: statement.statementId, from: ['SCHEDULED', 'FAILED'], to: 'FAILED', optional: true, updatedAt: now, audits: [audit], events: [payoutEvent(failed, 'PAYOUT_FAILED', payout.amount, now, payout.payoutId)] });
      const action = payoutFailureAction(payout.failureClass, payout.autoRetryCount);
      if (action === 'AUTO_RETRY') {
        const payoutDate = retryPayoutDate(now, holidaysOf(this.d));
        const newPayoutId = uuidv7(this.d.clock);
        retries.push({ oldPayoutId: payout.payoutId, newPayoutId, auditId: uuidv7(this.d.clock), payoutDate, autoRetryCount: payout.autoRetryCount + 1, actor: 'system', reason: 'TRANSIENT', at: now });
        batchSet.nextSubmitAt = now;
        batchSet.submitDeadlineAt = submitDeadlineFor(payoutDate, holidaysOf(this.d));
        retriedNew = { ...payout, payoutId: newPayoutId, pgPayoutId: null, status: 'REQUESTED', retryOfPayoutId: payout.payoutId, failureClass: null };
      } else if (action === 'AWAIT_SELLER' && tossSellerId) {
        caseRequests.push(caseOf('SELLER_KYC_REQUIRED', tossSellerId, `seller-kyc:${tossSellerId}:payout:${payout.payoutId}`, now));
      } else {
        caseRequests.push(caseOf('PAYOUT_FAILED', payout.payoutId, `payout-failed:${payout.payoutId}`, now));
      }
    }
    const status = batchStatusOf(batch.status, livePayouts(retriedNew ? [...batchPayouts, retriedNew] : batchPayouts));
    if (status !== batch.status) batchSet.status = status;
    return {
      ...(retries.length > 0 ? { retries } : {}),
      transitions,
      ...(Object.keys(batchSet).length > 0 ? { batch: { batchId: batch.batchId, set: { ...batchSet, updatedAt: now } } } : {}),
      caseRequests,
    };
  }

  /**
   * 사람의 재요청(ADR-0369 결정 8): 같은 금액·같은 셀러로만 새 순번을 만들고 감사(행위자 = 계정 ID, 사유 = 실패 갈래)를 남긴다. 2인 승인을 다시 받지 않는다.
   * 정산 계좌 변경 보류 중(hold_until > 지금)이면 409 payout-account-change-hold, 예금주 미확인이면 409 payout-account-mismatch,
   * 금액이나 상점을 바꾸면 409 payout-retry-approval-required(다시 계산·새 지급 묶음 승인으로)다.
   */
  async retryPayout(payoutId: string, input: { actorId: string; amount?: number; pgStore?: PgStore }): Promise<PayoutRecord> {
    return guard(async () => {
      if (typeof input?.actorId !== 'string' || input.actorId.trim() === '' || input.actorId.length > 128) throw new SettlementProblem('invalid-query', 400, '재요청 행위자가 필요합니다');
      const p = await this.d.store.findPayout(payoutId);
      if (!p) throw notFound();
      if (p.status !== 'FAILED') throw new SettlementProblem('payout-not-retryable', 409, '실패한 지급 건만 다시 보낼 수 있습니다');
      const s = await this.d.store.findStatementById(p.statementId);
      if (!s) throw notFound();
      if ((input.amount !== undefined && input.amount !== p.amount) || (input.pgStore !== undefined && input.pgStore !== s.pgStore)) {
        throw new SettlementProblem('payout-retry-approval-required', 409, '금액이나 셀러를 바꾼 재요청은 새 지급 묶음 승인이 필요합니다');
      }
      const now = this.#now();
      const account = await this.d.store.findPayoutAccount(s.promoterId);
      if (account && account.holdUntil.getTime() > now.getTime()) throw new SettlementProblem('payout-account-change-hold', 409, '정산 계좌 변경 보류 중이라 지급할 수 없습니다');
      if (account && !account.holderVerified) throw new SettlementProblem('payout-account-mismatch', 409, '예금주가 확인되지 않은 정산 계좌라 지급할 수 없습니다');
      // 쓰는 순간의 상태는 저장소가 정산서를 잠근 뒤 같은 조건으로 다시 본다
      if (!payoutRetryable(s, p.batchId)) throw new SettlementProblem('payout-not-retryable', 409, '보류되거나 새 정산서로 바뀐 지급 건은 다시 보낼 수 없습니다');
      const batch = await this.d.store.findPayoutBatch(p.batchId);
      const toss = batch?.pg === 'TOSS';
      const payoutDate = toss ? retryPayoutDate(now, holidaysOf(this.d)) : p.payoutDate;
      const out = await this.d.store.writePayoutChanges({
        retries: [{ oldPayoutId: p.payoutId, newPayoutId: uuidv7(this.d.clock), auditId: uuidv7(this.d.clock), payoutDate, autoRetryCount: p.autoRetryCount, actor: input.actorId, reason: p.failureClass ?? 'UNKNOWN', at: now }],
        ...(toss ? { batch: { batchId: p.batchId, set: { nextSubmitAt: now, submitDeadlineAt: submitDeadlineFor(payoutDate, holidaysOf(this.d)), updatedAt: now } } } : {}),
      });
      const created = out.retried[0];
      if (!out.ok || !created) throw new SettlementProblem('payout-not-retryable', 409, '실패한 지급 건만 다시 보낼 수 있습니다');
      return created;
    });
  }

  /**
   * 지급일 다음 영업일 12:00 KST가 지난 끝나지 않은 토스 지급 건을 단건 조회해 반영하고, 그래도 끝나지 않았으면 CS PAYOUT_DELAYED(사건 키 payout-overdue:{지급 건 ID})와
   * settlement_payout_overdue_total 1(ADR-0369 결정 12). 같은 건의 다음 점검은 건·지표를 다시 늘리지 않는다
   */
  async checkOverduePayouts(limit = OVERDUE_LIMIT): Promise<{ checked: number; delayed: number }> {
    const transport = this.d.tossTransport;
    if (!transport) return { checked: 0, delayed: 0 };
    const now = this.#now();
    let checked = 0;
    let delayed = 0;
    for (const p of await this.d.store.listOverduePayouts(now, limit, holidaysOf(this.d))) {
      try {
        const batch = await this.d.store.findPayoutBatch(p.batchId);
        const fact = await transport.getPayout(batch?.pgStore ?? 'STANDARD', p.pgPayoutId!);
        checked += 1;
        await this.applyPayoutFact({ pgPayoutId: fact.pgPayoutId, status: fact.status, ...(fact.errorCode ? { errorCode: fact.errorCode } : {}), observedAt: now });
        const latest = await this.d.store.findPayout(p.payoutId);
        if (!latest || !UNFINISHED_PAYOUT.includes(latest.status)) continue;
        const inserted = await this.d.store.insertCaseRequests([caseOf('PAYOUT_DELAYED', p.payoutId, `payout-overdue:${p.payoutId}`, now)]);
        if (inserted <= 0) continue;
        delayed += 1;
        this.d.signals?.payoutOverdue('TOSS');
      } catch (e) {
        this.d.log?.payoutJobFailed?.({ job: 'overdue-payout-check', batchId: p.batchId, reason: errorReason(e), at: now });
      }
    }
    return { checked, delayed };
  }
}
