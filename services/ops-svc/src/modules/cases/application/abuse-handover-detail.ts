// 현장 확인 건과 남용 표시 건의 상세 칸(GAT-310, ADR-0532 결정 2, openapi CsCaseDetail.entryReview·abuseHandover·handedOverFrom, R-T56 ②).
import { HANDED_OVER_FROM_MAX, isEntryReviewCase, type AbuseHandoverStore, type GateFlagReviews } from '../domain/abuse-handover.js';
import type { CsCase, CsCaseDetailReader } from '../domain/cs-case.js';
import { isOverrideReviewCase } from '../domain/override-review.js';

export interface EntryReviewDetailDeps {
  readonly store: AbuseHandoverStore;
  readonly reviews?: GateFlagReviews;
  readonly log?: { warn(obj: object, msg: string): void };
}

/** 현장 확인 건은 대조 자료와 넘긴 남용 표시 건, 예외 통과의 사후 검토 건은 대조 자료. ticket-svc를 읽지 못해도 상세는 열린다 */
export class EntryReviewDetail implements CsCaseDetailReader {
  constructor(private readonly d: EntryReviewDetailDeps) {}

  async read(c: CsCase): Promise<Record<string, unknown>> {
    if (isOverrideReviewCase(c)) return { entryReview: await this.#entryReview(c) };
    if (!isEntryReviewCase(c)) return {};
    const [entryReview, abuseCase] = await Promise.all([this.#entryReview(c), this.d.store.handoverOf(c.caseId)]);
    return { entryReview, abuseHandover: abuseCase ? { caseId: abuseCase.caseId, status: abuseCase.status } : null };
  }

  async #entryReview(c: CsCase): Promise<Record<string, unknown>> {
    if (!this.d.reviews) return { state: 'UNAVAILABLE' };
    try {
      const review = await this.d.reviews.get(c.targetRef);
      return review ? { state: 'AVAILABLE', ...review } : { state: 'NOT_FOUND' };
    } catch (err) {
      this.d.log?.warn({ event: 'cs-case-entry-review-unavailable', caseId: c.caseId, err: err instanceof Error ? err.name : 'unknown' }, '현장 확인 건의 대조 자료를 읽지 못했다');
      return { state: 'UNAVAILABLE' };
    }
  }
}

/** 남용 표시 건: 이 표시로 넘어온 현장 확인 건 */
export class HandedOverFromDetail implements CsCaseDetailReader {
  constructor(private readonly store: AbuseHandoverStore) {}

  async read(c: CsCase): Promise<Record<string, unknown>> {
    const from = await this.store.handedOverTo(c.caseId, HANDED_OVER_FROM_MAX);
    return {
      handedOverFrom: from.map((f) => ({ caseId: f.caseId, category: f.category, resultNote: f.resultNote, resolvedAt: f.resolvedAtMs === null ? null : new Date(f.resolvedAtMs).toISOString() })),
    };
  }
}
