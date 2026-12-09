// 지급 묶음 2인 승인·실행 유스케이스(BUILD_ORDER BAT-610 잔여, FR-062, POL-038·039).
import { ProblemError, uuidv7, type Clock } from '@peaket/platform';
import type { AuditChain, AuditRecord } from '../../audit/audit.js';
import type { ApprovalReauthVerifier, PayoutApprovalStore, PayoutPaymentClient, ReceivablePageView, SettlementPaymentClient } from '../domain/ports.js';
import type { ApprovalFailureCases } from '../../cases/index.js';
import {
  approvalDueAt,
  nextBusinessDayOf,
  payoutApprovalFacts,
  payoutApprovalView,
  PayoutApprovalProblem,
  settlementApprovalBriefView,
  statementDisputeView,
  type SettlementApprovalBriefView,
  type StatementDisputeView,
  type PayoutApprovalFacts,
  type PayoutApprovalRecord,
  type PayoutApprovalView,
  type PayoutBatchView,
} from '../domain/payout-approval.js';

export interface PayoutApprovalDeps {
  readonly store: PayoutApprovalStore;
  readonly payments: PayoutPaymentClient;
  readonly reauth: ApprovalReauthVerifier;
  readonly clock: Clock;
  /** 상태 저장과 같은 트랜잭션에 쓰지 못하는 감사(수기 포트원 실행)에 쓴다 */
  readonly audit?: AuditChain;
  /** payment-svc 정산서 이의 기각(F-07-5). 없으면 503 */
  readonly settlements?: SettlementPaymentClient;
  /** 실행 실패 때 CS '승인 업무 실행 실패' 건을 열고(기한은 이 승인의 기한) 다시 실행이 성공하면 닫는다(F-06-2 ADR-0364 결정 6) */
  readonly failureCases?: ApprovalFailureCases;
}

const auditRecord = (recordType: string, recordId: string, payload: Record<string, unknown>, nowMs: number): AuditRecord => ({ recordType, recordId, payload, nowMs });
/** 지급 승인 감사에 원본 대조용 고정 값(묶음·결제사·금액·요청자) */
const payoutBase = (r: PayoutApprovalRecord): Record<string, unknown> => ({
  batchId: r.batchId,
  pg: r.pg,
  pgStore: r.pgStore,
  payoutDate: r.payoutDate,
  amount: r.amount,
  statementCount: r.statementCount,
  requesterId: r.requesterId,
});

export interface OpsActor {
  accountId: string;
  sessionId: string;
  role: string;
}

/** 15시 만료가 쓰는 알림 포트(ApprovalNotifier와 같은 모양, F-06-3 S1b의 dedupeKey 포함) */
type PayoutExpiryNotifier = {
  send(i: {
    approvalId: string;
    event: 'EXPIRED' | 'ESCALATED' | 'WITHDRAWN' | 'PAYOUT_POSTPONED';
    recipient: { kind: 'ACCOUNT'; accountId: string } | { kind: 'ROLE'; role: 'cs_lead' | 'commander' } | { kind: 'PARTNER'; promoterId: string };
    payoutDate?: string;
    dedupeKey?: string;
  }): Promise<void>;
};

/** 15시 만료가 쓰는 운영 경보 포트 */
type PayoutExpiryAlerts = {
  open(i: {
    approvalId?: string;
    kind: 'APPROVAL_ESCALATED' | 'settlement_batch_unapproved';
    recipient: { kind: 'ACCOUNT'; accountId: string } | { kind: 'ROLE'; role: 'cs_lead' | 'commander' } | { kind: 'PARTNER'; promoterId: string };
    pg?: 'TOSS' | 'PORTONE';
    payoutDate?: string;
  }): Promise<void>;
};

const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof PayoutApprovalProblem) throw new ProblemError({ type: e.type, status: e.status, title: e.title });
    throw e;
  }
};

export class PayoutApprovals {
  constructor(private readonly d: PayoutApprovalDeps) {}

  async request(input: { pg: 'TOSS' | 'PORTONE'; pgStore?: 'STANDARD' | 'ESCROW' | undefined; payoutDate: string; portoneBalance?: { amount: number; observedAt: string } | undefined; reasonText?: string }, actor: OpsActor): Promise<{ batch: PayoutBatchView; approval: PayoutApprovalView }> {
    return guard(async () => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.payoutDate)) throw new PayoutApprovalProblem('invalid-query', 422, '지급일이 맞지 않습니다');
      if (input.reasonText !== undefined && input.reasonText.trim() === '') throw new PayoutApprovalProblem('invalid-query', 422, '요청 사유가 필요합니다');
      if (input.pg === 'TOSS' && !input.pgStore) throw new PayoutApprovalProblem('invalid-query', 422, '토스페이먼츠는 결제 상점이 필요합니다');
      if (input.pg === 'PORTONE' && !input.portoneBalance) throw new PayoutApprovalProblem('invalid-query', 422, '포트원 지급대행 계좌 잔액이 필요합니다');
      const batch = await this.d.payments.createBatch({
        pg: input.pg,
        pgStore: input.pgStore ?? 'STANDARD',
        payoutDate: input.payoutDate,
        ...(input.portoneBalance ? { portoneBalance: input.portoneBalance } : {}),
        actor: actor.accountId,
      });
      const now = new Date(this.d.clock.now());
      const record: PayoutApprovalRecord = {
        approvalId: uuidv7(this.d.clock),
        batchId: batch.batchId,
        pg: batch.pg,
        pgStore: batch.pgStore,
        payoutDate: batch.payoutDate,
        amount: batch.totalAmount,
        statementCount: batch.statementCount,
        payeeDigest: batch.payeeDigest ?? null,
        status: 'PENDING_APPROVAL',
        requesterId: actor.accountId,
        requesterRole: actor.role,
        approverId: null,
        reasonText: input.reasonText?.trim() || '지급 묶음 승인 요청',
        failure: null,
        createdAt: now,
        updatedAt: now,
        approvedAt: null,
        executedAt: null,
        version: 1,
      };
      await this.d.store.insert(
        record,
        auditRecord(
          'PAYOUT_APPROVAL_REQUESTED',
          record.approvalId,
          { ...payoutBase(record), reasonText: record.reasonText, status: record.status },
          record.createdAt.getTime(),
        ),
      );
      return { batch: { ...batch, approvalId: record.approvalId }, approval: payoutApprovalView(record, actor) };
    });
  }

  async list(filter: { status?: readonly string[] | undefined; awaitingMyApproval?: boolean | undefined; requestedByMe?: boolean | undefined; limit: number }, actor: OpsActor): Promise<{ items: PayoutApprovalView[]; nextCursor: null }> {
    const rows = await this.d.store.list({
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.requestedByMe ? { requesterId: actor.accountId } : {}),
      ...(filter.awaitingMyApproval ? { awaitingApprover: actor.accountId } : {}),
      limit: filter.limit,
    });
    return { items: rows.map((r) => payoutApprovalView(r, actor)), nextCursor: null };
  }

  async get(approvalId: string, actor: OpsActor): Promise<PayoutApprovalView> {
    const r = await this.d.store.find(approvalId);
    if (!r) throw notFound();
    if (r.requesterId !== actor.accountId && actor.role !== 'commander' && actor.role !== 'cs_lead') throw notFound();
    return payoutApprovalView(r, actor);
  }

  /** payment-svc가 부르는 내부 사실 조회(서비스 사이 토큰 가드 뒤). 없으면 undefined(404). */
  async facts(approvalId: string): Promise<PayoutApprovalFacts | undefined> {
    const r = await this.d.store.find(approvalId);
    return r ? payoutApprovalFacts(r) : undefined;
  }

  /** 통합 승인함(지급 + commander 역할 변경)이 종류를 가릴 때 쓴다. 볼 수 없는 승인은 null(없는 것과 같은 404) */
  async findView(approvalId: string, actor: OpsActor): Promise<PayoutApprovalView | null> {
    const r = await this.d.store.find(approvalId);
    if (!r) return null;
    if (r.requesterId !== actor.accountId && actor.role !== 'commander' && actor.role !== 'cs_lead') return null;
    return payoutApprovalView(r, actor);
  }

  async approve(approvalId: string, actor: OpsActor, reauthToken: string | undefined): Promise<PayoutApprovalView> {
    return guard(async () => {
      const r = await this.d.store.find(approvalId);
      if (!r) throw notFound();
      if (r.status !== 'PENDING_APPROVAL' && r.status !== 'FAILED') throw new PayoutApprovalProblem('payout-batch-not-approved', 409, '승인 대기 중인 지급 묶음이 아닙니다');
      // 지급일 전 영업일 15:00 정각부터는 늦은 승인을 받지 않는다(F-06-3, settlement §5.1).
      if (this.d.clock.now() >= approvalDueAt(r.payoutDate).getTime()) throw new PayoutApprovalProblem('approval-expired', 409, '기한이 지난 지급 승인입니다');
      if (r.requesterId === actor.accountId) throw new PayoutApprovalProblem('approval-self-not-allowed', 403, '요청자는 승인할 수 없습니다');
      if (actor.role !== 'commander') throw new PayoutApprovalProblem('approval-role-required', 403, 'commander만 승인할 수 있습니다');
      const verified = await this.d.reauth.verify(reauthToken, { sessionId: actor.sessionId, act: 'APPROVAL' });
      if (verified.accountId !== actor.accountId) throw new PayoutApprovalProblem('reauth-required', 403, '다시 인증해 주세요');
      const nowMs = this.d.clock.now();
      const now = new Date(nowMs);
      const executing: PayoutApprovalRecord = { ...r, status: 'EXECUTING', approverId: actor.accountId, approvedAt: now, updatedAt: now, version: r.version + 1 };
      // EXECUTING 상태와 감사를 같은 트랜잭션에 쓴다. 감사 append가 실패하면 상태도 PENDING_APPROVAL로 남는다(OPSV-01).
      if (!(await this.d.store.save(executing, auditRecord('PAYOUT_BATCH_EXECUTING', executing.approvalId, { ...payoutBase(executing), status: executing.status }, nowMs))))
        throw new PayoutApprovalProblem('payout-approval-conflict', 409, '다른 사람이 먼저 처리했습니다');
      let executed = false;
      try {
        await this.d.payments.approveBatch(r.batchId, r.approvalId, r.payeeDigest ?? undefined);
        await this.d.payments.executeBatch(r.batchId);
        executed = true;
        const doneMs = this.d.clock.now();
        const done: PayoutApprovalRecord = { ...executing, status: 'DONE', executedAt: new Date(doneMs), updatedAt: new Date(doneMs), version: executing.version + 1 };
        // 성공 상태와 감사도 같은 트랜잭션에 쓴다. 이 append가 실패하면 DONE은 롤백되고 EXECUTING이 남는다.
        await this.d.store.save(
          done,
          auditRecord('PAYOUT_BATCH_DONE', done.approvalId, { ...payoutBase(done), status: done.status }, doneMs),
        );
        await this.#caseSucceeded(done.approvalId, doneMs);
        return payoutApprovalView(done, actor);
      } catch (e) {
        // 지급대행이 이미 성공한 뒤의 감사 실패를 FAILED로 바꾸지 않는다(성공을 실패로 보고하지 않는다).
        if (!executed) {
          const failedMs = this.d.clock.now();
          const failed: PayoutApprovalRecord = { ...executing, status: 'FAILED', failure: e instanceof Error ? e.message.slice(0, 500) : 'execute-failed', updatedAt: new Date(failedMs), version: executing.version + 1 };
          await this.d.store.save(
            failed,
            auditRecord('PAYOUT_BATCH_FAILED', failed.approvalId, { ...payoutBase(failed), status: failed.status, failure: failed.failure }, failedMs),
          );
          await this.#caseFailed(failed, failedMs);
        }
        throw e;
      }
    });
  }

  /**
   * 15시 미승인 만료(F-06-3, settlement §5.1). 지급일 전 영업일 15:00이 지난 승인 대기 건을 payment에 만료 요청하고,
   * 성공한 건만 EXPIRED로 바꾸며 파트너 알림·운영 경보를 한 번 낸다. payment가 409로 거절하면 승인은 그대로 두고 failed로 센다.
   */
  async expireDue(nowMs: number, ports: { notifier?: PayoutExpiryNotifier; alerts?: PayoutExpiryAlerts }): Promise<{ expired: number; failed: number }> {
    let expired = 0;
    let failed = 0;
    const handled = new Set<string>();
    // 포트 존재는 한 번만 읽고, 호출은 메서드 수신자를 유지한 채로 한다. 없으면 지급 만료를 건너뛰지 않고 닫힌 실패로 센다(fail-closed).
    const payments = this.d.payments;
    const canExpire = typeof payments.expireBatch === 'function';
    // 포트는 두 칸을 필수로 두지만 옛 payment(롤링 배포)는 빠뜨릴 수 있다. 여기서는 없음까지 받아 빈 목록으로 읽는다(fail-closed).
    type ExpiryAnswer = { batchId: string; status: 'EXPIRED'; postponedPayoutDate: string; promoterIds?: readonly string[]; firstExpiry?: boolean };
    const rows = await this.d.store.list({ status: ['PENDING_APPROVAL'], limit: 10_000 });
    for (const r of rows) {
      if (nowMs < approvalDueAt(r.payoutDate).getTime()) continue;
      handled.add(r.batchId);
      if (!canExpire) {
        failed += 1;
        continue;
      }
      let out: ExpiryAnswer;
      try {
        out = await payments.expireBatch!(r.batchId, { approvalId: r.approvalId, postponedPayoutDate: nextBusinessDayOf(r.payoutDate) });
      } catch {
        failed += 1;
        continue;
      }
      // payment가 EXPIRED를 확인해 주지 못하면 만료로 세지 않는다(거짓 성공 금지, ASVS v5.0.0-16.5.3).
      if (out.status !== 'EXPIRED') {
        failed += 1;
        continue;
      }
      const now = new Date(this.d.clock.now());
      const next: PayoutApprovalRecord = { ...r, status: 'EXPIRED', failure: 'DEADLINE_PASSED', updatedAt: now, version: r.version + 1 };
      if (
        !(await this.d.store.save(
          next,
          auditRecord('PAYOUT_APPROVAL_EXPIRED', next.approvalId, { ...payoutBase(next), status: next.status, closeReason: 'DEADLINE_PASSED', postponedPayoutDate: out.postponedPayoutDate }, nowMs),
        ))
      ) {
        failed += 1;
        continue;
      }
      expired += 1;
      // version 조건부 저장이 이긴 한 번만 알림을 보낸다. 저장이 늦게 성공한 재시도는 firstExpiry가 false여도 저장된 목록으로 보낸다.
      // 화면·알림·감사에는 호출 전 계산 값이 아니라 payment가 확인한 첫 답(이미 만료면 처음 미룬 날짜)을 쓴다.
      await this.#notifyPayoutPostponed(ports.notifier, { approvalId: r.approvalId, batchId: r.batchId, postponedPayoutDate: out.postponedPayoutDate, promoterIds: out.promoterIds });
      try {
        await ports.alerts?.open({ approvalId: r.approvalId, kind: 'settlement_batch_unapproved', pg: r.pg, payoutDate: r.payoutDate, recipient: { kind: 'ROLE', role: 'commander' } });
      } catch {
        // 경보 실패는 만료를 되돌리지 않는다
      }
    }
    // payout_approval 행이 없는 09시 PREPARED 묶음도 15시에 푼다(IR-12).
    try {
      for (const b of await this.d.payments.listBatches({ status: ['PREPARED'], limit: 10_000 })) {
        if (handled.has(b.batchId)) continue;
        if (nowMs < approvalDueAt(b.payoutDate).getTime()) continue;
        if (!canExpire) {
          failed += 1;
          continue;
        }
        let out: ExpiryAnswer;
        try {
          out = await payments.expireBatch!(b.batchId, { approvalId: b.approvalId ?? `system:${b.batchId}`, postponedPayoutDate: nextBusinessDayOf(b.payoutDate) });
        } catch {
          failed += 1;
          continue;
        }
        // PREPARED 갈래도 payment가 EXPIRED를 확인한 묶음만 만료로 센다. 아니면 알림·경보 없이 failed만 올린다.
        if (out.status !== 'EXPIRED') {
          failed += 1;
          continue;
        }
        expired += 1;
        // 승인 행이 없으므로 payment의 원자 전이(firstExpiry)가 유일한 "처음" 표시다. payment가 첫 만료가 아니라고
        // 명시(false)한 응답만 알림·경보를 건너뛴다(settlement §5.1 '한 번'). 칸이 없는 옛 응답은 처음으로 보아
        // 경보를 연다(IR-01, 판매자 목록이 없으면 알림은 0).
        if (out.firstExpiry === false) continue;
        await this.#notifyPayoutPostponed(ports.notifier, { approvalId: b.approvalId ?? b.batchId, batchId: b.batchId, postponedPayoutDate: out.postponedPayoutDate, promoterIds: out.promoterIds });
        try {
          await ports.alerts?.open({ approvalId: b.approvalId, kind: 'settlement_batch_unapproved', pg: b.pg, payoutDate: b.payoutDate, recipient: { kind: 'ROLE', role: 'commander' } });
        } catch {
          // 경보 실패는 만료를 되돌리지 않는다
        }
      }
    } catch {
      // 지급 묶음 목록을 못 읽어도 승인 만료는 이미 처리했다
    }
    return { expired, failed };
  }

  /**
   * 지급 연기 알림(F-06-3 S1b). payment가 확인한 판매자마다 한 번, 정렬·중복 없이 보낸다.
   * 목록이 비었거나 옛 payment 응답에 없으면 보내지 않고(fail-closed), 한 판매자의 실패는 다음 판매자·만료를 막지 않는다.
   */
  async #notifyPayoutPostponed(
    notifier: PayoutExpiryNotifier | undefined,
    i: { approvalId: string; batchId: string; postponedPayoutDate: string; promoterIds: readonly string[] | undefined },
  ): Promise<void> {
    const promoterIds = [...new Set((i.promoterIds ?? []).filter((id) => id !== ''))].sort();
    for (const promoterId of promoterIds) {
      try {
        await notifier?.send({
          approvalId: i.approvalId,
          event: 'PAYOUT_POSTPONED',
          recipient: { kind: 'PARTNER', promoterId },
          payoutDate: i.postponedPayoutDate,
          dedupeKey: `payout-postponed:${i.batchId}:${promoterId}`,
        });
      } catch {
        // 한 판매자 알림 실패는 만료를 되돌리지 않고 다음 판매자에게 계속 보낸다
      }
    }
  }

  async reject(approvalId: string, actor: OpsActor, reason: string): Promise<PayoutApprovalView> {
    return guard(async () => {
      const r = await this.d.store.find(approvalId);
      if (!r) throw notFound();
      if (r.status !== 'PENDING_APPROVAL' && r.status !== 'FAILED') throw new PayoutApprovalProblem('payout-batch-not-approved', 409, '승인 대기 중인 지급 묶음이 아닙니다');
      if (r.requesterId === actor.accountId) throw new PayoutApprovalProblem('approval-self-not-allowed', 403, '요청자는 반려할 수 없습니다');
      if (actor.role !== 'commander') throw new PayoutApprovalProblem('approval-role-required', 403, 'commander만 반려할 수 있습니다');
      if (reason.trim() === '') throw new PayoutApprovalProblem('invalid-body', 400, '요청 본문이 올바르지 않습니다');
      const nowMs = this.d.clock.now();
      const now = new Date(nowMs);
      // 반려하면 payment-svc의 배치·정산서 결속을 풀어 같은 지급일의 새 배치를 만들 수 있게 한다(CONS-V02).
      await this.d.payments.releaseBatch(r.batchId);
      const next: PayoutApprovalRecord = { ...r, status: 'REJECTED', approverId: actor.accountId, reasonText: reason.trim(), updatedAt: now, version: r.version + 1 };
      if (!(await this.d.store.save(next, auditRecord('PAYOUT_APPROVAL_REJECTED', next.approvalId, { ...payoutBase(next), status: next.status, reason: next.reasonText }, nowMs))))
        throw new PayoutApprovalProblem('payout-approval-conflict', 409, '다른 사람이 먼저 처리했습니다');
      return payoutApprovalView(next, actor);
    });
  }

  async #audit(recordType: string, recordId: string, actorRef: string, payload: Record<string, unknown>, nowMs: number): Promise<void> {
    await this.d.audit?.append({ recordType, recordId, payload: { ...payload, actorRef }, nowMs });
  }

  async recordPortoneExecution(batchId: string, bulkPayoutId: string, actor: string): Promise<PayoutBatchView> {
    const batch = await this.d.payments.recordPortoneExecution(batchId, bulkPayoutId);
    // 수기 포트원 일괄 지급 실행은 돈이 나간 기록이다. 실행 배치·금액·행위자·근거를 감사에 남긴다(settlement §5.4)
    await this.#audit('PAYOUT_PORTONE_EXECUTION', batch.batchId, actor, {
      batchId: batch.batchId,
      bulkPayoutId,
      pg: 'PORTONE',
      status: batch.status,
      amount: batch.totalAmount,
      statementCount: batch.statementCount,
      basis: 'PORTONE_CONSOLE',
    }, this.d.clock.now());
    return batch;
  }

  listBatches(filter: { payoutDate?: string | undefined; pg?: string | undefined; pgStore?: string | undefined; status?: readonly string[] | undefined; limit: number }): Promise<PayoutBatchView[]> {
    return this.d.payments.listBatches(filter);
  }

  getBatchDetail(batchId: string) {
    return this.d.payments.getBatchDetail(batchId);
  }

  /** 보증금·이행보증보험 충당(settlement §7). commander가 재인증한 뒤 payment-svc에 넘긴다. */
  async collectGuarantee(
    receivableId: string,
    input: { actor: OpsActor; reason: string; idempotencyKey: string; reauthToken: string | undefined },
  ): Promise<unknown> {
    return guard(async () => {
      if (input.reason.trim() === '') throw new PayoutApprovalProblem('invalid-body', 400, '보증 충당 사유가 필요합니다');
      if (input.actor.role !== 'commander') throw new PayoutApprovalProblem('approval-role-required', 403, 'commander만 보증 충당을 할 수 있습니다');
      const verified = await this.d.reauth.verify(input.reauthToken, { sessionId: input.actor.sessionId, act: 'APPROVAL' });
      if (verified.accountId !== input.actor.accountId) throw new PayoutApprovalProblem('reauth-required', 403, '다시 인증해 주세요');
      const out = (await this.d.payments.collectGuarantee(receivableId, {
        actor: input.actor.accountId,
        sessionId: input.actor.sessionId,
        ...(input.reauthToken ? { reauthToken: input.reauthToken } : {}),
        idempotencyKey: input.idempotencyKey,
        reason: input.reason.trim(),
      })) as { collection?: { amount?: unknown }; receivable?: { promoterId?: unknown } };
      await this.#audit('RECEIVABLE_GUARANTEE_COLLECTED', receivableId, input.actor.accountId, {
        receivableId,
        amount: out.collection?.amount ?? null,
        promoterId: out.receivable?.promoterId ?? null,
        idempotencyKey: input.idempotencyKey,
      }, this.d.clock.now());
      return out;
    });
  }

  async billReceivable(
    receivableId: string,
    input: { actor: OpsActor; reason: string; idempotencyKey: string; reauthToken: string | undefined },
  ): Promise<unknown> {
    return this.#receivableAction('BILLED', receivableId, input);
  }

  async collectReceivable(
    receivableId: string,
    input: { actor: OpsActor; reason: string; idempotencyKey: string; reauthToken: string | undefined; amount: number },
  ): Promise<unknown> {
    return this.#receivableAction('COLLECTED', receivableId, input);
  }

  async writeOffReceivable(
    receivableId: string,
    input: { actor: OpsActor; reason: string; idempotencyKey: string; reauthToken: string | undefined },
  ): Promise<unknown> {
    return this.#receivableAction('WRITE_OFF', receivableId, input);
  }

  async #receivableAction(
    kind: 'BILLED' | 'COLLECTED' | 'WRITE_OFF',
    receivableId: string,
    input: { actor: OpsActor; reason: string; idempotencyKey: string; reauthToken: string | undefined; amount?: number },
  ): Promise<unknown> {
    if (input.reason.trim() === '') throw new PayoutApprovalProblem('invalid-body', 400, '사유가 필요합니다');
    if (input.actor.role !== 'commander') throw new PayoutApprovalProblem('approval-role-required', 403, 'commander만 미수금을 옮길 수 있습니다');
    let verified: { accountId: string; factors: string[] };
    try {
      verified = await this.d.reauth.verify(input.reauthToken, { sessionId: input.actor.sessionId, act: 'APPROVAL' });
    } catch (e) {
      if ((e as { status?: unknown }).status === 503) throw new PayoutApprovalProblem('reauth-unavailable', 503, '재인증을 확인하지 못했습니다');
      throw new PayoutApprovalProblem('reauth-required', 403, '다시 인증해 주세요');
    }
    if (verified.accountId !== input.actor.accountId) throw new PayoutApprovalProblem('reauth-required', 403, '다시 인증해 주세요');
    const base = {
      actor: input.actor.accountId,
      sessionId: input.actor.sessionId,
      ...(input.reauthToken ? { reauthToken: input.reauthToken } : {}),
      idempotencyKey: input.idempotencyKey,
      reason: input.reason.trim(),
    };
    const payments = this.d.payments;
    if ((kind === 'BILLED' && !payments.billReceivable) || (kind === 'COLLECTED' && !payments.collectReceivable) || (kind === 'WRITE_OFF' && !payments.writeOffReceivable)) {
      throw new PayoutApprovalProblem('settlement-unavailable', 503, '정산 서비스를 쓸 수 없습니다');
    }
    const out =
      kind === 'BILLED'
        ? await payments.billReceivable!(receivableId, base)
        : kind === 'COLLECTED'
          ? await payments.collectReceivable!(receivableId, { ...base, amount: input.amount! })
          : await payments.writeOffReceivable!(receivableId, base);
    const result = out as { action?: { amount?: unknown }; amount?: unknown; receivable?: { promoterId?: unknown } };
    await this.#audit(`RECEIVABLE_${kind === 'WRITE_OFF' ? 'WRITTEN_OFF' : kind}`, receivableId, input.actor.accountId, {
      receivableId,
      amount: result.action?.amount ?? result.amount ?? null,
      reason: input.reason.trim(),
      promoterId: result.receivable?.promoterId ?? null,
      idempotencyKey: input.idempotencyKey,
    }, this.d.clock.now());
    return out;
  }

  listStatements(filter: { kind?: string | undefined; status?: string | undefined; pg?: string | undefined; pgStore?: string | undefined; payoutDate?: string | undefined; limit: number }): Promise<unknown[]> {
    return this.d.payments.listStatements(filter);
  }

  /** 미수금 목록(SCR-049 ⑤). limit·cursor·status를 payment에 그대로 넘기고 page를 그대로 돌려준다(F-07-15-cursor) */
  listReceivables(filter: { limit: number; cursor?: string | undefined; status?: readonly string[] | undefined }): Promise<ReceivablePageView | unknown[]> {
    return this.d.payments.listReceivables(filter);
  }

  /** CS '승인 업무 실행 실패' 건 열기(기한은 이 지급 승인의 기한). 건을 못 열어도 승인 응답을 바꾸지 않는다 */
  async #caseFailed(r: PayoutApprovalRecord, nowMs: number): Promise<void> {
    try {
      await this.d.failureCases?.failed({ approvalId: r.approvalId, kind: 'PAYOUT_BATCH', dueAtMs: approvalDueAt(r.payoutDate).getTime() }, nowMs);
    } catch {
      // 건 열기 실패는 승인 결과와 무관하다
    }
  }

  /** 다시 실행이 성공하면 그 건을 시스템이 닫는다 */
  async #caseSucceeded(approvalId: string, nowMs: number): Promise<void> {
    try {
      await this.d.failureCases?.succeeded(approvalId, nowMs);
    } catch {
      // 닫기 실패는 승인 성공을 바꾸지 않는다
    }
  }

  dueAt(payoutDate: string): Date {
    return approvalDueAt(payoutDate);
  }

  /**
   * 정산서 단건 승인 브리프(F-06-3 S3, SCR-046, settlement §4.3·§9). cs_lead·commander만이고, 컨트롤러 역할 가드와 겹치는
   * 응용 가드를 둔다(하나를 빼도 다른 하나가 가린다). payment-svc가 준 원본에서 여덟 칸만 고르고, 빠진 칸·모양 틀림·다른 statementId는
   * 503 settlement-dependency-unavailable로 닫는다(0을 채우지 않는다). 없는 정산서의 404는 그대로 전한다.
   */
  async statementBrief(statementId: string, actor: OpsActor): Promise<SettlementApprovalBriefView> {
    return guard(async () => {
      if (actor.role !== 'cs_lead' && actor.role !== 'commander') throw new PayoutApprovalProblem('approval-role-required', 403, 'cs_lead·commander만 정산서 브리프를 볼 수 있습니다');
      if (!this.d.settlements) throw new PayoutApprovalProblem('settlement-dependency-unavailable', 503, '정산 서비스에 연결하지 못했습니다');
      const raw = await this.d.settlements.getStatementBrief(statementId);
      const brief = settlementApprovalBriefView(raw);
      if (!brief || brief.statementId !== statementId) throw new PayoutApprovalProblem('settlement-dependency-unavailable', 503, '정산서 응답 모양이 맞지 않습니다');
      return brief;
    });
  }

  /**
   * 정산 이의 기각(settlement §4.2 '기각', ADR-0368 결정 6). cs_lead만, 사유 1~2,000자. payment-svc가 열린 이의를 DISMISSED로 닫고
   * 정산서를 NOTIFIED(1영업일)로 돌린다. ops 감사에는 행위자·정산서·사유 길이만 남긴다(사유 원문은 payment에만).
   */
  async dismissStatementDispute(statementId: string, reason: string, actor: OpsActor): Promise<StatementDisputeView> {
    return guard(async () => {
      if (actor.role !== 'cs_lead') throw new PayoutApprovalProblem('approval-role-required', 403, 'cs_lead만 정산 이의를 기각할 수 있습니다');
      const text = reason.trim();
      if (text.length < 1 || reason.length > 2_000) throw new PayoutApprovalProblem('invalid-body', 400, '기각 사유는 1~2,000자입니다');
      if (!this.d.settlements) throw new PayoutApprovalProblem('settlement-dependency-unavailable', 503, '정산 서비스에 연결하지 못했습니다');
      const out = await this.d.settlements.dismissDispute(statementId, { reason: text, actorId: actor.accountId });
      await this.#audit('SETTLEMENT_DISPUTE_DISMISSED', statementId, actor.accountId, { statementId, reasonLength: text.length }, this.d.clock.now());
      // CS 역할에게는 정산서 이의 칸만 넘긴다(결제사·계좌·묶음·결제 ID 없음, 리뷰 RV-03)
      return statementDisputeView(out);
    });
  }
}
