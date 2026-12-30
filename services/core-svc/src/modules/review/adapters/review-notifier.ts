// 신고·조치 알림 어댑터. 로그 한 줄을 남기고, 운영은 알림 접수(notify 모듈)로도 넘긴다. 시험은 MemoryReviewNotifier를 쓴다.
import type { ExternalHttpClient } from '@peaket/platform';
import type { ReportRecord, ReviewRecord } from '../domain/review.js';
import type { ReviewCaseSink, ReviewNotifier } from '../domain/ports.js';

type Log = (line: Record<string, unknown>) => void;

export class LogReviewNotifier implements ReviewNotifier {
  constructor(private readonly log: Log = (line) => console.log(JSON.stringify(line))) {}

  async reportReceived(r: ReportRecord): Promise<void> {
    this.log({ kind: 'review-report', reportId: r.reportId, targetId: r.targetId, category: r.category, rightsHolder: r.rightsHolder });
  }

  async reportResolved(r: ReportRecord, outcome: ReportRecord['outcome']): Promise<void> {
    this.log({ kind: 'review-report-resolved', reportId: r.reportId, targetId: r.targetId, outcome });
  }

  async moderationApplied(r: ReviewRecord, action: string, reason: string): Promise<void> {
    this.log({ kind: 'review-moderation', reviewId: r.reviewId, action, reasonLength: reason.length });
  }
}

/** 후기 조치와 신고 결과를 알림 접수(notify 모듈)로 넘기는 길. 모듈 사이는 main 조립에서만 잇는다 */
export interface ReviewModerationIntake {
  reviewModerated(i: { reviewId: string; accountId: string; action: 'HIDDEN' | 'RESTORED'; requestId: string }): Promise<unknown>;
  reviewReportDecided(i: { reportId: string; reporterAccountId: string; outcome: NonNullable<ReportRecord['outcome']>; decidedAtMs: number; rightsHolder: boolean; notifyChannel?: 'APP' | 'EMAIL' }): Promise<unknown>;
}

/**
 * 글쓴이에게 가림·되돌림을 알린다(POL-044 ④, ADR-0548). 신고자·사유 원문·본문은 넘기지 않는다.
 * 최선 노력이다: 알림이 실패해도 이미 한 조치를 되돌리지 않고 경고 줄을 남긴다. 같은 조치를 다시 보내면 중복 키가 하나로 만든다.
 */
export class IntakeReviewNotifier extends LogReviewNotifier {
  #intake: ReviewModerationIntake | undefined;

  attach(intake: ReviewModerationIntake): void {
    this.#intake = intake;
  }

  override async moderationApplied(r: ReviewRecord, action: string, reason: string): Promise<void> {
    await super.moderationApplied(r, action, reason);
    if (action === 'NO_ACTION') return;
    await this.#tell({ kind: 'review-moderation-notice-failed', reviewId: r.reviewId }, (intake) =>
      intake.reviewModerated({ reviewId: r.reviewId, accountId: r.accountId, action: action === 'RELEASE' || action === 'NOTICE_WITHDRAWN' ? 'RESTORED' : 'HIDDEN', requestId: String(r.updatedAtMs) }),
    );
  }

  /** 신고한 사람과 권리 침해 삭제를 요청한 사람에게 결과를 알린다(POL-044, 정보통신망법 §44의2②). 조치 사유는 넘기지 않는다 */
  override async reportResolved(r: ReportRecord, outcome: ReportRecord['outcome']): Promise<void> {
    await super.reportResolved(r, outcome);
    if (!outcome) return;
    await this.#tell({ kind: 'review-report-notice-failed', reportId: r.reportId }, (intake) =>
      intake.reviewReportDecided({ reportId: r.reportId, reporterAccountId: r.reporterAccountId, outcome, decidedAtMs: r.resolvedAtMs ?? r.createdAtMs, rightsHolder: r.rightsHolder, ...(r.notifyChannel ? { notifyChannel: r.notifyChannel } : {}) }),
    );
  }

  /** 알림은 최선 노력이다. 실패해도 이미 한 조치를 되돌리지 않고 경고 줄을 남긴다 */
  async #tell(failure: Record<string, unknown>, send: (intake: ReviewModerationIntake) => Promise<unknown>): Promise<void> {
    if (!this.#intake) return;
    try {
      await send(this.#intake);
    } catch (err) {
      console.warn(JSON.stringify({ ...failure, err: err instanceof Error ? err.name : 'unknown' }));
    }
  }
}

export class MemoryReviewNotifier implements ReviewNotifier {
  readonly received: ReportRecord[] = [];
  readonly resolved: { reportId: string; outcome: ReportRecord['outcome'] }[] = [];
  readonly moderated: { reviewId: string; action: string; reason: string }[] = [];

  async reportReceived(r: ReportRecord): Promise<void> {
    this.received.push({ ...r });
  }

  async reportResolved(r: ReportRecord, outcome: ReportRecord['outcome']): Promise<void> {
    this.resolved.push({ reportId: r.reportId, outcome });
  }

  async moderationApplied(r: ReviewRecord, action: string, reason: string): Promise<void> {
    this.moderated.push({ reviewId: r.reviewId, action, reason });
  }
}

export class LogReviewCaseSink implements ReviewCaseSink {
  constructor(private readonly log: Log = (line) => console.log(JSON.stringify(line))) {}

  async request(input: { kind: 'CONTENT_REPORT' | 'RIGHTS_REQUEST'; targetId: string; dueAtMs: number; reportId?: string; category?: string; createdAtMs?: number }): Promise<void> {
    this.log({ kind: 'review-case-request', caseKind: input.kind, targetId: input.targetId, reportId: input.reportId, category: input.category, dueAt: new Date(input.dueAtMs).toISOString() });
  }
}

export class MemoryReviewCaseSink implements ReviewCaseSink {
  readonly requests: { kind: 'CONTENT_REPORT' | 'RIGHTS_REQUEST'; targetId: string; dueAtMs: number; reportId?: string; category?: string; createdAtMs?: number }[] = [];
  async request(input: { kind: 'CONTENT_REPORT' | 'RIGHTS_REQUEST'; targetId: string; dueAtMs: number; reportId?: string; category?: string; createdAtMs?: number }): Promise<void> {
    this.requests.push({ ...input });
  }
}

/**
 * 신고를 ops-svc 내부 `POST /internal/v1/cs-cases`로 넘긴다(F-07-11 T2 갭 보완).
 * 본문: `{ eventKey, kind, sourceId, category, createdAt, dueBaseAt }`. `eventKey`는 신고 ID로 겹치지 않게 한다.
 * **최선 노력**이다: ops가 답하지 않아도 팬의 신고 접수는 이미 끝났으므로 던지지 않고 경고 로그만 남긴다
 * (던지면 신고가 503이 되고 재시도는 already-reported로 끝나 건이 영영 사라진다).
 */
export class HttpReviewCaseSink implements ReviewCaseSink {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly token?: string,
    private readonly log: Log = (line) => console.warn(JSON.stringify(line)),
  ) {}

  async request(input: { kind: 'CONTENT_REPORT' | 'RIGHTS_REQUEST'; targetId: string; dueAtMs: number; reportId?: string; category?: string; createdAtMs?: number }): Promise<void> {
    const createdAt = new Date(input.createdAtMs ?? Date.now()).toISOString();
    try {
      const res = await this.client.request({
        method: 'POST',
        path: '/internal/v1/cs-cases',
        headers: { 'content-type': 'application/json', ...(this.token ? { 'x-peaket-internal-token': this.token } : {}) },
        body: JSON.stringify({
          eventKey: `review-report:${input.reportId ?? input.targetId}`,
          kind: input.kind,
          sourceId: input.targetId,
          category: input.category ?? '',
          createdAt,
          dueBaseAt: createdAt,
        }),
        timeoutCapMs: 2_000,
      });
      if (res.status !== 202) throw new Error(`status ${res.status}`);
      // ops는 본문이 어긋나면 202 accepted:false로 답한다(건을 만들지 않음). 202만 보고 성공으로 오해하지 않는다
      const body = (await res.json().catch(() => null)) as { accepted?: unknown } | null;
      if (body?.accepted !== true) throw new Error('not accepted');
    } catch (err) {
      this.log({ kind: 'review-case-request-failed', caseKind: input.kind, targetId: input.targetId, err: err instanceof Error ? err.name : 'unknown' });
    }
  }
}
