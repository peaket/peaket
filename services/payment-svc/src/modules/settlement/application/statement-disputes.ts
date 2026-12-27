// 파트너 이의: 받기·CS 건 열기·기각(settlement §4.2, ADR-0368 결정 5·6, ADR-0525 결정 5). 이의 인정은 수기 조정 적용(statement-adjustments.ts)으로만 한다.
import { uuidv7 } from '@peaket/platform';
import { addBusinessDays as addKstBusinessDays } from '../domain/business-calendar.js';
import {
  disputeKeyReused,
  type DisputeRecord,
  RENOTIFY_WINDOW_BUSINESS_DAYS,
  SettlementProblem,
  statementEvent,
  statementNotifiedEvent,
  type StatementRecord,
  type StatementView,
  statementView,
  validateDispute,
} from '../domain/settlement.js';
import { CASE_RETRY_LIMIT, type OpsIntake } from './ops-intake.js';
import type { SettlementDeps } from './settlement-deps.js';
import { guard, notFound, stateConflict } from './settlement-problems.js';
import { SETTLEMENT_ID, holidaysOf, statementAudit } from './statement-transitions.js';

const DISMISSAL_REASON_MAX = 2_000;

export type StatementDisputesDeps = Pick<SettlementDeps, 'store' | 'clock' | 'log' | 'caseNotice' | 'holidays'>;

export class StatementDisputes {
  constructor(
    private readonly d: StatementDisputesDeps,
    private readonly opsIntake: Pick<OpsIntake, 'deliver'>,
  ) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  /**
   * 파트너 이의(T3, settlement §4.2 '이의 받기'). NOTIFIED이고 기한 전(기한 1밀리초 전까지)일 때만 받는다.
   * 이의 행·DISPUTED·감사·STATEMENT_DISPUTED를 한 트랜잭션에 쓰고, 커밋 뒤 CS 처리함 건을 연다(실패해도 이의는 남는다).
   * 남의 정산서 ID는 없는 ID와 같은 404이고 인가 실패 보안 로그를 남긴다(J-T10).
   * 같은 멱등 키로 다시 온 같은 이의는 새로 접수하지 않고 처음 이의를 돌려준다. 거절된 요청의 키는 남지 않는다(ADR-0525 결정 5).
   */
  async dispute(promoterId: string, accountId: string, statementId: string, body: { reasonCode: string; detail?: string | undefined }, idempotencyKey?: string): Promise<{ disputeId: string; statement: StatementView }> {
    return guard(async () => {
      validateDispute(body.reasonCode, body.detail);
      const s = await this.d.store.findStatement(promoterId, statementId);
      if (!s) {
        if (await this.d.store.findStatementById(statementId)) this.d.log?.authzDenied?.({ partnerId: promoterId, accountId, statementId, action: 'dispute', at: this.#now() });
        throw notFound();
      }
      const replayed = await this.#replayedDispute(accountId, statementId, body, idempotencyKey);
      if (replayed) return { disputeId: replayed.disputeId, statement: statementView(s) };
      const now = this.#now();
      if (s.status !== 'NOTIFIED') throw new SettlementProblem('settlement-not-disputable', 409, '지금은 이의를 낼 수 없는 정산서입니다');
      // 기한 시각부터 닫힌다(기한 1밀리초 전 이의는 받는다). 자동 확정은 기한 시각부터 한다(같은 시각에 둘 다 되지 않는다)
      if (s.disputeDueAt && now.getTime() >= s.disputeDueAt.getTime()) throw new SettlementProblem('settlement-dispute-window-closed', 409, '이의 기간이 끝났습니다');
      const dispute: DisputeRecord = {
        disputeId: uuidv7(this.d.clock),
        statementId,
        reasonCode: body.reasonCode as DisputeRecord['reasonCode'],
        detail: body.detail ?? '',
        submittedBy: accountId,
        submittedAt: now,
        result: null,
        resolvedAt: null,
        idempotencyKey: idempotencyKey ?? null,
      };
      const audit = statementAudit(this.d.clock, statementId, 'NOTIFIED', 'DISPUTED', `dispute-${dispute.reasonCode.toLowerCase()}`, accountId, now);
      const next: StatementRecord = { ...s, status: 'DISPUTED', updatedAt: now };
      const ok = await this.d.store.transitionStatement({
        statementId,
        from: ['NOTIFIED'],
        to: 'DISPUTED',
        ...(s.disputeDueAt ? { expect: { disputeDueAfter: now } } : {}),
        updatedAt: now,
        audits: [audit],
        events: [statementEvent(next, 'STATEMENT_DISPUTED', now, audit.auditId)],
        insertDispute: dispute,
      });
      if (!ok) {
        // 같은 요청이 함께 와 먼저 접수됐으면 그 답을 준다
        const raced = await this.#replayedDispute(accountId, statementId, body, idempotencyKey);
        if (raced) return { disputeId: raced.disputeId, statement: statementView(next) };
        throw stateConflict();
      }
      await this.#openDisputeCase(dispute);
      return { disputeId: dispute.disputeId, statement: statementView(next) };
    });
  }

  /** 같은 키로 이미 접수한 이의. 다른 정산서나 다른 내용에 쓴 키면 422다 */
  async #replayedDispute(accountId: string, statementId: string, body: { reasonCode: string; detail?: string | undefined }, idempotencyKey: string | undefined): Promise<DisputeRecord | undefined> {
    if (idempotencyKey === undefined) return undefined;
    const first = await this.d.store.findDisputeByKey(accountId, idempotencyKey);
    if (!first) return undefined;
    if (first.statementId !== statementId || first.reasonCode !== body.reasonCode || first.detail !== (body.detail ?? '')) throw disputeKeyReused();
    return first;
  }

  /** CS 처리함 '정산 이의' 건을 연다. 열면 case_requested_at을 채우고, 못 열면 로그만 남긴다(정산 일꾼이 다시 보낸다) */
  async #openDisputeCase(d: DisputeRecord): Promise<boolean> {
    const notice = this.d.caseNotice;
    if (!notice) return false;
    // ops 거절(202 accepted:false·400·422)은 세고 3번째에 영구 실패로 둔다(F-07-7 계획 §5.1 (파) (마)). 일시 실패는 세지 않는다
    if (!(await this.opsIntake.deliver('dispute', 'cs-case', d.disputeId, d.disputeId, 'STATEMENT_DISPUTE', () => notice.openDispute({ disputeId: d.disputeId, statementId: d.statementId, createdAt: d.submittedAt })))) {
      this.d.log?.caseNoticeFailed?.({ disputeId: d.disputeId, statementId: d.statementId, at: this.#now() });
      return false;
    }
    // 이의는 이미 커밋됐다. 표시 쓰기가 실패해도 응답을 바꾸지 않고 다음 점검이 다시 보낸다(ops는 eventKey로 한 건으로 모은다, 리뷰 RV-05)
    try {
      await this.d.store.markDisputeCaseRequested(d.disputeId, this.#now());
    } catch {
      this.d.log?.caseNoticeFailed?.({ disputeId: d.disputeId, statementId: d.statementId, at: this.#now(), reason: 'mark-failed' });
      return false;
    }
    return true;
  }

  /** 건을 열지 못한 열린 이의를 다시 보낸다(정산 일꾼 30분마다, ADR-0368 결정 5). 한 건 실패가 나머지를 멈추지 않는다. 연 수를 돌려준다 */
  async retryDisputeCases(limit = CASE_RETRY_LIMIT): Promise<{ opened: number; pending: number }> {
    const pending = await this.d.store.listDisputesAwaitingCase(limit);
    let opened = 0;
    for (const d of pending) {
      try {
        if (await this.#openDisputeCase(d)) opened += 1;
      } catch {
        this.d.log?.caseNoticeFailed?.({ disputeId: d.disputeId, statementId: d.statementId, at: this.#now() });
      }
    }
    return { opened, pending: pending.length };
  }

  /**
   * 이의 기각(T4, ADR-0368 결정 6). 열린 이의를 DISMISSED·사유·처리자·시각으로 닫고 정산서를 NOTIFIED(처리 시각 + 1영업일)로 돌리며
   * STATEMENT_NOTIFIED(판본 그대로)를 다시 쓴다. DISPUTED가 아니면 409다. 이의 인정(ADJUSTED)은 수기 조정 적용으로만 한다.
   */
  async dismissDispute(statementId: string, input: { reason: string; actorId: string }): Promise<StatementView> {
    return guard(async () => {
      const reason = input.reason.trim();
      if (reason.length < 1 || input.reason.length > DISMISSAL_REASON_MAX) throw new SettlementProblem('invalid-body', 400, '기각 사유는 1~2,000자입니다');
      if (!SETTLEMENT_ID.test(input.actorId)) throw new SettlementProblem('invalid-body', 400, '처리자가 맞지 않습니다');
      const s = await this.d.store.findStatementById(statementId);
      if (!s) throw notFound();
      if (s.status !== 'DISPUTED') throw new SettlementProblem('settlement-not-disputed', 409, '이의 중인 정산서가 아닙니다');
      const open = (await this.d.store.listDisputes(statementId)).filter((d) => d.result === null);
      const target = open[0];
      if (!target) throw new SettlementProblem('settlement-dispute-not-open', 409, '열린 이의가 없습니다');
      const now = this.#now();
      const disputeDueAt = addKstBusinessDays(now, RENOTIFY_WINDOW_BUSINESS_DAYS, holidaysOf(this.d));
      const audit = statementAudit(this.d.clock, statementId, 'DISPUTED', 'NOTIFIED', 'dispute-dismissed', input.actorId, now);
      const next: StatementRecord = { ...s, status: 'NOTIFIED', holdReason: null, disputeDueAt, updatedAt: now };
      const ok = await this.d.store.transitionStatement({
        statementId,
        from: ['DISPUTED'],
        to: 'NOTIFIED',
        set: { holdReason: null, disputeDueAt },
        updatedAt: now,
        audits: [audit],
        events: [statementNotifiedEvent(next, 'DISPUTE_DISMISSED', now, audit.auditId)],
        resolveDispute: { disputeId: target.disputeId, result: 'DISMISSED', resolvedBy: input.actorId, resolutionNote: reason, resolvedAt: now },
      });
      if (!ok) throw stateConflict();
      return statementView(next);
    });
  }

  /**
   * @deprecated 옛 이의 결과 입력. 내부 경로(…/disputes/{disputeId}/resolution)는 없앴다(ADR-0368 결정 6).
   * ADJUSTED는 수기 조정 적용으로만 되므로 늘 409이고, DISMISSED는 기각(dismissDispute)과 같은 조건부 전이를 쓴다.
   */
  async resolveDispute(statementId: string, disputeId: string, result: 'ADJUSTED' | 'DISMISSED', actor: string): Promise<StatementView> {
    return guard(async () => {
      if (result === 'ADJUSTED') throw new SettlementProblem('settlement-dispute-adjustment-required', 409, '이의 인정은 수기 조정을 적용할 때만 됩니다');
      const s = await this.d.store.findStatementById(statementId);
      if (!s) throw notFound();
      if (s.status !== 'DISPUTED') throw new SettlementProblem('settlement-not-disputed', 409, '이의 중인 정산서가 아닙니다');
      const dispute = (await this.d.store.listDisputes(statementId)).find((d) => d.disputeId === disputeId);
      if (!dispute) throw notFound();
      if (dispute.result !== null) throw new SettlementProblem('settlement-dispute-already-resolved', 409, '이미 결과가 입력된 이의입니다');
      const now = this.#now();
      const disputeDueAt = addKstBusinessDays(now, RENOTIFY_WINDOW_BUSINESS_DAYS, holidaysOf(this.d));
      const audit = statementAudit(this.d.clock, statementId, 'DISPUTED', 'NOTIFIED', 'dispute-dismissed', actor, now);
      const next: StatementRecord = { ...s, status: 'NOTIFIED', holdReason: null, disputeDueAt, updatedAt: now };
      const ok = await this.d.store.transitionStatement({
        statementId,
        from: ['DISPUTED'],
        to: 'NOTIFIED',
        set: { holdReason: null, disputeDueAt },
        updatedAt: now,
        audits: [audit],
        events: [statementNotifiedEvent(next, 'DISPUTE_DISMISSED', now, audit.auditId)],
        resolveDispute: { disputeId, result: 'DISMISSED', resolvedBy: SETTLEMENT_ID.test(actor) ? actor : null, resolutionNote: null, resolvedAt: now },
      });
      if (!ok) throw stateConflict();
      return statementView(next);
    });
  }
}
