// 접속기록 정기 점검 유스케이스(F-07-11·FR-064, ADR-0049, internal-management-plan §4).
// 목록·완료·이상 건 종결은 commander만 한다. 점검 대상 본인의 종결은 403이고,
// 시연 데이터(demoMode)에서만 '자기 점검(시연)'으로 허용한다(open-items 69번).
import { ProblemError, type Clock } from '@peaket/platform';
import { cleanAccessFindingText, isAccessReviewRole, type AccessFindingAction } from '../domain/access-review.js';
import type { ComplianceAudit, ComplianceRecordsStore } from '../domain/ports.js';
import { accessReviewView, isoOf } from './compliance-views.js';

export interface AccessReviewActor {
  readonly accountId: string;
  readonly role: string;
}

export interface AccessReviewsDeps {
  readonly records: ComplianceRecordsStore;
  readonly audit: ComplianceAudit;
  readonly clock: Clock;
  /** 시연 데이터(데모 환경)만 본인 종결을 허용한다. 스테이징·운영은 false다 */
  readonly demoMode: boolean;
}

const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const invalidBody = (detail: string): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다', detail });
const stateConflict = (detail: string): ProblemError => new ProblemError({ type: 'access-review-state-conflict', status: 409, title: '지금 접속기록 점검 상태에서는 할 수 없습니다', detail });
const selfResolution = (): ProblemError => new ProblemError({ type: 'access-finding-self-resolution', status: 403, title: '점검 대상 본인은 종결할 수 없습니다. 다른 commander가 종결합니다' });

const emit = async (audit: ComplianceAudit, input: Parameters<NonNullable<ComplianceAudit['event']>>[0]): Promise<void> => {
  if (audit.event) await audit.event(input);
};

export class AccessReviews {
  constructor(private readonly d: AccessReviewsDeps) {}

  async list(q: { period?: string; cursor?: string; limit: number }): Promise<{ items: unknown[]; nextCursor: string | null }> {
    const all = await this.d.records.listAccessReviews({ ...(q.period ? { period: q.period } : {}) });
    const at = q.cursor ? all.findIndex((r) => r.reviewId === q.cursor) : -1;
    const start = at >= 0 ? at + 1 : 0;
    const page = all.slice(start, start + q.limit);
    const findings = await this.d.records.findingsOfReviews(page.map((r) => r.reviewId));
    const nextCursor = start + page.length < all.length ? (page.at(-1)?.reviewId ?? null) : null;
    return { items: page.map((r) => accessReviewView(r, findings.filter((f) => f.reviewId === r.reviewId))), nextCursor };
  }

  async complete(reviewId: string, actor: AccessReviewActor): Promise<{ reviewId: string; completedAt: string }> {
    if (!isAccessReviewRole(actor.role)) throw selfResolution();
    const review = await this.d.records.findAccessReview(reviewId);
    if (!review) throw notFound();
    if (review.completedAtMs !== undefined) return { reviewId, completedAt: isoOf(review.completedAtMs) };
    const now = this.d.clock.now();
    const next = { ...review, completedAtMs: now, version: review.version + 1, updatedAtMs: now };
    if (!(await this.d.records.saveAccessReview(next, review.version))) throw stateConflict('다른 요청이 먼저 처리했습니다');
    await emit(this.d.audit, { action: 'ACCESS_REVIEW_COMPLETED', recordId: reviewId, actorId: actor.accountId, role: actor.role, atMs: now, detail: { period: review.period } });
    return { reviewId, completedAt: isoOf(now) };
  }

  async resolve(findingId: string, input: { reason: string; action: AccessFindingAction }, actor: AccessReviewActor): Promise<{ findingId: string; closedAt: string; selfReviewDemo: boolean }> {
    const finding = await this.d.records.findAccessFinding(findingId);
    if (!finding) throw notFound();
    if (finding.closedAtMs !== undefined) throw stateConflict('이미 종결한 이상 건입니다');
    const self = finding.subjectAccountId === actor.accountId;
    if (self && !this.d.demoMode) throw selfResolution();
    const reason = cleanAccessFindingText(input.reason);
    if (!reason) throw invalidBody('확인한 사유는 비울 수 없습니다');
    const now = this.d.clock.now();
    const next = {
      ...finding,
      reason,
      action: input.action,
      ...(self ? { selfReviewDemo: true } : {}),
      closedBy: actor.accountId,
      closedAtMs: now,
      version: finding.version + 1,
      updatedAtMs: now,
    };
    if (!(await this.d.records.saveAccessFinding(next, finding.version))) throw stateConflict('다른 요청이 먼저 처리했습니다');
    await emit(this.d.audit, {
      action: 'ACCESS_FINDING_RESOLVED',
      recordId: findingId,
      actorId: actor.accountId,
      role: actor.role,
      atMs: now,
      detail: { rule: finding.rule, action: input.action, selfReviewDemo: next.selfReviewDemo },
    });
    return { findingId, closedAt: isoOf(now), selfReviewDemo: next.selfReviewDemo };
  }
}

