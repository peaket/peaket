// 현장 확인 건을 남용 표시로 넘기기(GAT-310, ADR-0532 결정 3~6, openapi createOpsCaseAbuseFlagHandover, R-T56 ③~⑧).
// 넘기기는 예매를 제한하지 않는다. 확인 승인 업무를 만들 뿐이고 제한은 넘긴 사람이 아닌 cs_lead의 승인이 건다.
import { ProblemError } from '@peaket/platform';
import { weekendOnlyCalendar, type BusinessCalendar } from '../domain/business-calendar.js';
import { deadlinesOf } from '../domain/case-deadlines.js';
import type { CsActor, CsCase, CsCaseSignals, CsCaseStore } from '../domain/cs-case.js';
import {
  ENTRY_SUSPECT_CATEGORY,
  HANDOVER_REASON_MAX,
  isEntryReviewCase,
  newCaseId,
  type AbuseConfirmations,
  type AbuseHandoverStore,
  type GateFlagReview,
  type GateFlagReviews,
} from '../domain/abuse-handover.js';
import { caseUpdateAudit, isCsRole, parseIfMatch, type CsCases, type CsCaseView } from './cs-cases.js';

const CONFIRMATION_ENDED_NOTE = '확인 기한이 지나 새 남용 표시 건으로 이어짐(시스템이 닫음)';
const ALREADY_RESTRICTED_NOTE = '이미 예매 제한 중이라 확인 요청을 만들지 않음';

export interface AbuseHandoverDeps {
  readonly cases: CsCases;
  readonly store: CsCaseStore & AbuseHandoverStore;
  readonly clock: { now(): number };
  readonly calendar?: BusinessCalendar;
  readonly signals?: CsCaseSignals;
  /** 없으면 넘기기가 503이다 */
  readonly reviews?: GateFlagReviews;
  /** 시작 조립이 늦게 꽂으므로 부를 때 읽는다. 없으면 503이다 */
  readonly confirmations: () => AbuseConfirmations | undefined;
}

export interface HandoverResult {
  readonly case: CsCaseView;
  readonly abuseFlag: { readonly caseId: string; readonly status: CsCase['status'] };
}

const problem = (type: string, status: number, title: string, detail?: string): ProblemError => new ProblemError({ type, status, title, ...(detail ? { detail } : {}) });
const notApplicable = (detail: string): ProblemError => problem('case-action-not-applicable', 409, '이 건 종류에는 이 처리가 없습니다', detail);
const stale = (): ProblemError => problem('precondition-failed', 412, '다른 곳에서 이 건을 먼저 고쳤습니다');

export class AbuseHandover {
  constructor(private readonly d: AbuseHandoverDeps) {}

  async handle(actor: CsActor, caseId: string, ifMatch: string | undefined, rawReason: string): Promise<{ result: HandoverResult; version: number }> {
    // 경로 역할(RolesGuard)이 먼저 막는다. 여기는 다른 조립에서 부를 때의 두 번째 확인이다
    if (!isCsRole(actor.role)) throw problem('case-update-not-allowed', 403, '이 건을 고칠 수 있는 역할이 아닙니다');
    const reason = rawReason.trim();
    if (reason === '' || [...reason].length > HANDOVER_REASON_MAX) throw problem('invalid-body', 400, '넘기는 까닭은 1~1,000자입니다');
    const flagged = await this.d.cases.visible(actor, caseId);
    if (!isEntryReviewCase(flagged)) throw notApplicable("현장 확인 결과가 '부정 의심'·'판단 불가'인 건만 넘깁니다");

    // 두 번 누름·끊긴 응답 뒤 다시 보내기: 처음 결과를 그대로 답한다(판을 보지 않는다)
    const before = await this.d.store.handoverOf(flagged.caseId);
    if (before) return this.#answer(flagged, before);
    if (flagged.status === 'RESOLVED') throw problem('case-already-resolved', 409, '이미 해결한 건입니다');
    const version = parseIfMatch(ifMatch);
    if (version === null) throw problem('precondition-required', 428, '고칠 판(If-Match)을 보내 주세요');
    if (version !== flagged.version) throw stale();

    const confirmations = this.d.confirmations();
    if (!confirmations) throw problem('approval-link-unavailable', 503, '승인 업무 연결을 사용할 수 없습니다');
    const accountId = (await this.#review(flagged.targetRef))?.accountId;
    if (!accountId) throw notApplicable('이 표의 계정을 찾지 못해 남용 표시로 넘길 수 없습니다');

    const nowMs = this.d.clock.now();
    await this.#closeEndedFlag(confirmations, accountId, nowMs);
    const restricted = await confirmations.restricted(accountId, nowMs);
    // 맡은 사람이 없던 건은 넘긴 사람을 담당으로 남긴다(감사 체인은 해시만 저장해 되읽을 수 없다)
    const resolved: CsCase = { ...flagged, status: 'RESOLVED', assignee: flagged.assignee ?? actor.accountId.toLowerCase(), resultNote: `남용 표시로 넘김: ${reason}`, resolvedAtMs: nowMs, updatedAtMs: nowMs, version: flagged.version + 1 };
    const due = deadlinesOf({ kind: 'ABUSE_FLAG', category: ENTRY_SUSPECT_CATEGORY, baseMs: nowMs }, this.d.calendar ?? weekendOnlyCalendar);
    const written = await this.d.store.handOver({
      resolved,
      expectedVersion: flagged.version,
      open: { caseId: newCaseId(), kind: 'ABUSE_FLAG', targetRef: accountId, category: ENTRY_SUSPECT_CATEGORY, progressDueAtMs: due.progressDueMs, resultDueAtMs: due.resultDueMs, nowMs },
      audit: (abuseCase) => caseUpdateAudit(flagged, resolved, actor, nowMs, { action: 'ABUSE_FLAG_HANDOVER', abuseFlagCaseId: abuseCase.caseId }),
      inTx: async (tx, abuseCase) => {
        if (restricted) return;
        await confirmations.requestIn(tx, {
          abuseCaseId: abuseCase.caseId,
          accountId,
          requestedBy: actor.accountId,
          requesterRole: actor.role,
          reasonText: `현장 확인 건에서 넘김: ${reason}`,
          nowMs,
        });
      },
    });
    if (!written) return this.#lostRace(flagged.caseId);

    this.d.signals?.request('ABUSE_FLAG', written.opened ? 'opened' : 'existing');
    await this.d.cases.releaseAlerts(resolved, nowMs);
    // 이미 제한 중인 계정의 새 표시는 확인할 것이 없어 시스템이 닫는다(ADR-0422 결정 4)
    const closed = restricted && written.opened ? await this.d.cases.resolveAsSystem(written.abuseCase.caseId, ALREADY_RESTRICTED_NOTE, nowMs) : undefined;
    return this.#answer(resolved, closed ?? written.abuseCase);
  }

  async #review(flagId: string): Promise<GateFlagReview | undefined> {
    try {
      if (!this.d.reviews) throw new Error('대조 자료 연결이 조립되지 않았다');
      return await this.d.reviews.get(flagId);
    } catch {
      throw problem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다', '입장·키 기록을 읽지 못해 넘기지 않았습니다');
    }
  }

  /** 승인 업무가 끝났는데 열려 있는 옛 표시에 이으면 확인할 승인 업무가 없다. 닫고 새로 연다(ADR-0532 결정 6) */
  async #closeEndedFlag(confirmations: AbuseConfirmations, accountId: string, nowMs: number): Promise<void> {
    const open = await this.d.store.findOpen('ABUSE_FLAG', accountId);
    if (open && (await confirmations.closed(open.caseId, nowMs))) await this.d.cases.resolveAsSystem(open.caseId, CONFIRMATION_ENDED_NOTE, nowMs);
  }

  /** 판을 겨루다 졌다: 이긴 쪽도 넘기기였으면 그 결과로 답하고, 다른 갱신이었으면 412다 */
  async #lostRace(caseId: string): Promise<{ result: HandoverResult; version: number }> {
    const [now, abuseCase] = await Promise.all([this.d.store.find(caseId), this.d.store.handoverOf(caseId)]);
    if (!now || !abuseCase) throw stale();
    return this.#answer(now, abuseCase);
  }

  #answer(c: CsCase, abuseCase: CsCase): { result: HandoverResult; version: number } {
    return { result: { case: this.d.cases.view(c, this.d.clock.now()), abuseFlag: { caseId: abuseCase.caseId, status: abuseCase.status } }, version: c.version };
  }
}
