// 팬이 낸 소명·이의·받은 사람 진술을 사건에 잇는다(F-04-13, R-T32).
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import { ProblemError } from '@peaket/platform';
import { appealNoticeOf, requestedHolders } from '../domain/appeal-notice.js';
import { receiveAppeal, receiveObjection } from '../domain/fraud-action.js';
import { activeMembers, type FraudCaseRecord } from '../domain/investigation.js';
import { allPriorityGrants, lastActionResultRows, lastActionTargets } from './action-copies.js';
import { writeActionCopies } from './fraud-action-copy-writer.js';
import type { FraudActionsDeps } from './fraud-action-deps.js';
import { domainRule } from './fraud-action-rules.js';
import type { CaseChange } from './fraud-case-changes.js';

export class FraudAppealIntake {
  constructor(
    private readonly d: Pick<FraudActionsDeps, 'store' | 'appealAccounts' | 'tickets' | 'notifier' | 'copies' | 'abuse' | 'restrictionRows' | 'now'>,
  ) {}

  async receiveObjection(
    caseId: string,
    body: { appealId: string; accountId: string; party: 'PAYER' | 'HOLDER'; submittedAt: string },
  ): Promise<{ result: string; caseId: string; assigneeId: string }> {
    const nowMs = Date.parse(body.submittedAt);
    if (!Number.isFinite(nowMs)) throw new ProblemError({ type: 'invalid-time', detail: '접수 시각이 올바르지 않습니다' });
    const c = await this.d.store.getCase(caseId);
    if (!c) throw new ProblemError({ type: 'not-found', detail: '사건을 찾을 수 없습니다' });
    await this.#linkAppealAccount(body.appealId, body.accountId, c.caseId);
    // core support가 CS 처리함 APPEAL 건에 조사관(assignee)을 싣는다(R-T32 ④). 사건과 함께 돌려준다
    const target = { caseId: c.caseId, assigneeId: c.assigneeId };
    if (body.party === 'HOLDER') await this.#assertHolderMayState(c, body.accountId);
    else {
      // 조치 전 소명(R-T32 ①③)을 먼저 본다. 조치 뒤의 글은 아래 이의 접수로 넘긴다
      const appeal = domainRule(() => receiveAppeal({ case: c, accountId: body.accountId, appealId: body.appealId, nowMs }));
      if (appeal.result === 'INVALID') throw new ProblemError({ type: 'fraud-case-state', detail: '소명을 접수할 수 없습니다' });
      if (appeal.result !== 'NOT_APPEAL') {
        await this.#saveIntake(caseId, c, appeal, body.accountId);
        await this.#syncAppealCopy(appeal.next, body.accountId, body.party, nowMs);
        return { result: appeal.result, ...target };
      }
    }
    const r = domainRule(() => receiveObjection({ case: c, accountId: body.accountId, party: body.party, appealId: body.appealId, nowMs }));
    if (r.result === 'INVALID') throw new ProblemError({ type: 'fraud-case-state', detail: '이의를 접수할 수 없습니다' });
    await this.#saveIntake(caseId, c, r, body.accountId);
    if (r.result === 'ACCEPTED' || r.result === 'HOLDER_STATEMENT') await this.#syncAppealCopy(r.next, body.accountId, body.party, nowMs);
    return { result: r.result, ...target };
  }

  /**
   * 사유 FRAUD 예매 제한에 낸 소명(RESTRICTION)을 그 제한의 사건에 잇는다(R-T32 ⑥). 대상 계정이 다르면 없는 것과 같이 404다.
   * 사유 ABUSE 제한은 사건이 없어 남용 제한 쪽이 받고 결과만 준다(처리자·사건 ID 없음, ADR-0422 결정 4)
   */
  async receiveRestrictionAppeal(restrictionId: string, body: { appealId: string; accountId: string; submittedAt: string }): Promise<{ result: string; caseId?: string; assigneeId?: string }> {
    const abuse = await this.d.abuse?.abuseRestrictionOf(restrictionId);
    if (abuse) return this.d.abuse!.receiveAppeal(abuse, body);
    const target = await this.d.restrictionRows?.caseOfRestriction?.(restrictionId);
    if (!target || target.accountId !== body.accountId) throw new ProblemError({ type: 'not-found', detail: '소명 대상을 찾을 수 없습니다' });
    return this.receiveObjection(target.caseId, { ...body, party: 'PAYER' });
  }

  /** 소명 ID → 계정 링크를 접수보다 먼저 적는다(ops 0058, ADR-0415). 적지 못하면 접수하지 않고 503이다(부르는 쪽이 다시 낸다) */
  async #linkAppealAccount(appealId: string, accountId: string, caseId: string): Promise<void> {
    if (!this.d.appealAccounts) return;
    try {
      await this.d.appealAccounts.linkAppealAccount({ appealId, accountId, nowMs: this.d.now(), source: { kind: 'FRAUD_CASE', ref: caseId } });
    } catch {
      throw new ProblemError({ type: 'dependency-unavailable', detail: '소명 계정 기록을 남기지 못했습니다' });
    }
  }

  /**
   * 받은 사람도 결제자와 같은 기한 안에, 조치 전에 사정을 알릴 수 있다(forensic-replay §6.7.5 '받은 사람의 진술'). 안내가 전달되기 전에는 기한이 흐르지 않는다(ADR-0558)
   */
  async #assertHolderMayState(c: FraudCaseRecord, accountId: string): Promise<void> {
    if (c.status === 'CLEARED' || c.status === 'REVERSED') throw new ProblemError({ type: 'fraud-case-state', detail: '이 사건 상태에서는 받은 사람 진술을 받을 수 없습니다' });
    const asked = requestedHolders(c).get(accountId);
    const dueAtMs = asked?.dueAtMs ?? c.appealDueAtMs;
    const running = !asked || ['DELIVERED', 'ANSWERED'].includes(appealNoticeOf(c, accountId).status);
    if (running && dueAtMs !== null && this.d.now() >= dueAtMs) throw new ProblemError({ type: 'fraud-case-state', detail: '소명 기한이 지났습니다' });
    if (activeMembers(c).some((m) => m.accountId === accountId)) throw new ProblemError({ type: 'fraud-case-state', detail: '사건 계정은 받은 사람 진술을 낼 수 없습니다' });
    const tickets = await this.d.tickets?.listForAction({ eventId: c.eventId, payerAccountIds: activeMembers(c).map((m) => m.accountId) });
    if (!asked && !tickets?.some((t) => t.holderAccountId === accountId)) throw new ProblemError({ type: 'fraud-case-state', detail: '이 사건의 받은 사람이 아닙니다' });
  }

  /** 접수한 소명·이의를 사건에 쓰고, 기한이 지난 글이면 그 결과를 알린다 */
  async #saveIntake(caseId: string, c: FraudCaseRecord, intake: CaseChange & { readonly result: string }, accountId: string): Promise<void> {
    if (intake.next.version !== c.version) {
      const out = await this.d.store.updateCase(intake.next, c.version, intake.events, {});
      if (!out.ok) throw new ProblemError({ type: 'precondition-failed', detail: '다른 곳에서 먼저 고쳤습니다' });
    }
    if (intake.result === 'EXPIRED') await this.d.notifier.objectionDecided({ eventId: c.eventId, caseId, accountId, decision: 'REJECTED', reason: '기한 경과', restrictionLifted: false });
  }

  /** 소명 접수·이의 접수 뒤 팬 화면 사본(sup:far)을 새 상태·판으로 다시 쓴다. 실패는 접수를 막지 않는다 */
  async #syncAppealCopy(c: FraudCaseRecord, accountId: string, party: 'PAYER' | 'HOLDER', nowMs: number): Promise<void> {
    if (!this.d.copies) return;
    const tickets = this.d.tickets ? await this.d.tickets.listForAction({ eventId: c.eventId, payerAccountIds: activeMembers(c).map((m) => m.accountId) }).catch(() => []) : [];
    const targets = lastActionTargets(c);
    try {
      await writeActionCopies(this.d, { c, version: c.version, accounts: party === 'HOLDER' ? [] : [accountId], targets: tickets.length > 0 ? tickets : targets, results: lastActionResultRows(c), priority: allPriorityGrants(c) });
    } catch {
      // 사본 실패는 접수 결과를 바꾸지 않는다(다음 정비가 다시 쓴다)
    }
  }
}
