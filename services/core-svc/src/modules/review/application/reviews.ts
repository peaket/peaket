// 후기·신고·조치 유스케이스(BUILD_ORDER BAT-585, FR-016·FR-033·FR-070, POL-024·POL-042·POL-044, ADR-0066).
// 자격은 ticket-svc에 묻고, 같은 공연의 후기 모으기·가림·신고 처리·같은 내용 차단은 core DB에서 한다.
import { idempotencyKeyReused, ProblemError, uuidv7, type Clock } from '@peaket/platform';
import {
  contentFingerprint,
  type EligibilityView,
  graphemes,
  MANUAL_PURGE_HELD_LIMIT,
  maskAuthor,
  moderationEffect,
  hiddenReviewView,
  normalizeText,
  type ModerationInput,
  noticeDeadlineMs,
  type NoticeKind,
  type ReportInput,
  type ReportRecord,
  REPORT_DAILY_LIMIT,
  type ReviewPage,
  ReviewProblem,
  type ReviewRecord,
  type ReviewSort,
  type ReviewSummary,
  type ReviewView,
  type WrittenReview,
  type ReviewWriteInput,
  reviewView,
  sameShow,
  summaryOf,
  type TakedownRecord,
  validateReport,
  validateReviewWrite,
  WITHDRAWAL_RECHECK_DELAY_MS,
  withdrawalRecheckAt,
} from '../domain/review.js';
import type {
  FanProfile,
  NoticeWithdrawResult,
  NoticeWithdrawStore,
  ReviewCaseSink,
  ReviewEligibility,
  ReviewEvent,
  ReviewEventDirectory,
  ReviewIdempotency,
  ReviewIdempotentInsert,
  ReviewImageObjects,
  ReviewNotifier,
  ReviewStore,
} from '../domain/ports.js';
import { FanProfileUnavailable, ReviewEligibilityUnavailable } from '../domain/ports.js';
import { reviewImageHiddenKey, reviewImageInline, reviewImageView, type ReviewImageView } from '../domain/review-image.js';
import { placeReviewImages } from './review-images.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 24 * 60 * 60 * 1000;
/** 탈퇴 후기 다시 정리 한 번에 잡는 예약 수 100개 [가정](docs/features/identity.md §8 '다시 정리') */
const WITHDRAWAL_RECHECK_BATCH = 100;

export interface ReviewServiceDeps {
  readonly store: ReviewStore;
  readonly events: ReviewEventDirectory;
  readonly eligibility: ReviewEligibility;
  readonly fanProfile: FanProfile;
  readonly notifier: ReviewNotifier;
  readonly cases: ReviewCaseSink;
  readonly clock: Clock;
  /** 사진 공개 주소 출처와 객체 지우기. 없으면 사진 주소가 경로만 남고 지우기는 건너뛴다 */
  readonly images?: { readonly origin: string; readonly objects: ReviewImageObjects; readonly invalidatePaths?: (paths: string[]) => Promise<unknown> };
  /** 손으로 처리의 운영 줄(review-purge-manual)과 닉네임 조회 실패 줄. 없으면 남기지 않는다(소비자 조립·단위 시험) */
  readonly logger?: { info(o: object, msg?: string): void; warn?(o: object, msg?: string): void };
}

const problem = (e: ReviewProblem): ProblemError => new ProblemError({ type: e.type, status: e.status, title: e.title, extensions: e.extensions });
/** PostgreSQL 유일 인덱스 위반. 동시에 같은 후기·신고를 넣은 쪽을 409로 답한다 */
const isUniqueViolation = (e: unknown): boolean => {
  const code = (e as { code?: unknown; cause?: { code?: unknown } } | undefined)?.code ?? (e as { cause?: { code?: unknown } } | undefined)?.cause?.code;
  return code === '23505';
};
const isImageAttachFailure = (e: unknown): boolean => e instanceof Error && (e.message === 'review-image-not-attachable' || e.message === 'review-image-duplicate');
const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ReviewProblem) throw problem(e);
    throw e;
  }
};

const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const notAuthor = () => new ProblemError({ type: 'review-not-author', status: 403, title: '내 후기만 고칠 수 있습니다' });
const selfReport = () => new ProblemError({ type: 'review-self-report', status: 403, title: '내 후기는 신고할 수 없습니다' });
const alreadyReported = () => new ProblemError({ type: 'already-reported', status: 409, title: '이미 신고한 후기입니다' });
const reportLimited = (retryAfterSeconds: number) => new ProblemError({ type: 'report-limited', status: 429, title: '오늘은 더 신고할 수 없습니다', retryAfterSeconds });
const eligibilityUnavailable = () => new ProblemError({ type: 'review-eligibility-unavailable', status: 503, title: '후기 자격을 잠시 확인할 수 없습니다', retryAfterSeconds: 5 });
const hiddenByHold = () => new ProblemError({ type: 'review-hidden-by-notice', status: 409, title: '가린 후기는 고칠 수 없습니다' });
const eventNotFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const noReports = () => new ProblemError({ type: 'review-no-reports', status: 409, title: '신고가 없는 후기는 이 조치를 할 수 없습니다' });
const notTarget = () => new ProblemError({ type: 'review-not-moderation-target', status: 409, title: '법정 통보 경로로 처리해야 합니다' });
const notHidden = () => new ProblemError({ type: 'review-not-hidden', status: 409, title: '가리지 않은 후기는 해제할 수 없습니다' });
const invalidAccount = () => new ReviewProblem('review-invalid', 422, '계정 ID가 올바르지 않습니다');

/** 살아 있는 후기(VISIBLE·HIDDEN)의 별점·지문. 파기한 행(DELETED)에서만 null이라 여기서 null이면 없는 후기로 본다(review_live_complete_check) */
const live = (r: ReviewRecord): { rating: number; contentFingerprint: string } => {
  if (r.status === 'DELETED' || r.rating === null || r.contentFingerprint === null) throw notFound();
  return { rating: r.rating, contentFingerprint: r.contentFingerprint };
};

/** 이 조치로 다룰 수 있는 후기인지 본다. 법정 통보와 그에 딸린 같은 내용 가림은 신고 처리로 바꾸지 않는다 */
function assertModerationTarget(action: ModerationInput['action'], activeReasons: ReadonlySet<TakedownRecord['reason']>, reportCount: number): void {
  if (action === 'RELEASE') {
    const onlySame = activeReasons.has('SAME_CONTENT') && !activeReasons.has('NOTICE') && !activeReasons.has('FILMING_HOLD') && !activeReasons.has('RIGHTS_TEMP') && !activeReasons.has('POLICY');
    // 통보·같은 내용 가림은 법정 철회 경로만 푼다(F-07-11, openapi 6024행 409)
    if (onlySame || activeReasons.has('NOTICE')) throw notTarget();
    return;
  }
  if ((action === 'NO_ACTION' || action === 'BLOCK') && reportCount === 0) throw noReports();
  if (activeReasons.has('NOTICE') || activeReasons.has('SAME_CONTENT')) throw notTarget();
}

/** 이미 적용된 것과 같은 조치인가 */
function isRepeatedModeration(input: ModerationInput, r: ReviewRecord, reports: readonly ReportRecord[]): boolean {
  if (input.action === 'NO_ACTION') return reports.length > 0 && reports.every((x) => x.status === 'RESOLVED' && x.outcome === 'NO_ACTION');
  if (r.status !== 'HIDDEN') return false;
  if (input.action === 'BLOCK') return r.notice === 'POLICY';
  return input.action === 'TEMP_BLOCK' && r.notice === 'RIGHTS_TEMP' && r.noticeUntilMs === input.endsAtMs;
}

type EventInfo = Omit<ReviewEvent, 'rounds'> & { readonly rounds: ReadonlyMap<string, number> };

export class Reviews {
  constructor(private readonly d: ReviewServiceDeps) {}

  async list(eventId: string, viewerAccountId: string | undefined, sort: ReviewSort, cursor: string | undefined, limit: number): Promise<ReviewPage> {
    return guard(async () => {
      const e = await this.#event(eventId);
      const page = await this.d.store.listReviews({ productionId: e.productionId, sort, ...(cursor ? { cursor } : {}), limit, ...(viewerAccountId ? { viewerAccountId } : {}) });
      const reported = viewerAccountId ? await this.d.store.reportedTargetIds(viewerAccountId, page.items.map((r) => r.reviewId)) : new Set<string>();
      const images = await this.#imagesOf(page.items.map((r) => r.reviewId));
      const items = page.items.flatMap((r) => {
        const view = reviewView(r, viewerAccountId, reported.has(r.reviewId), new Date(e.rounds.get(r.eventId) ?? e.startsAtMs).toISOString(), images.get(r.reviewId) ?? []);
        return view ? [view] : [];
      });
      return { items, nextCursor: page.nextCursor ?? null };
    });
  }

  /** 내 가려진 글(openapi listReviews, POL-024·044). 계정은 부른 세션의 것만 받는다. 신고한 사람과 신고 내용은 싣지 않는다 */
  async listHidden(accountId: string, cursor: string | undefined, limit: number): Promise<ReviewPage> {
    return guard(async () => {
      const page = await this.d.store.hiddenReviewsByAccount({ accountId, ...(cursor ? { cursor } : {}), limit });
      const shows = await this.d.events.showsOf(page.items.map((h) => h.review.eventId));
      const items = page.items.map((h) => hiddenReviewView(h, shows.get(h.review.eventId)));
      return { items, nextCursor: page.nextCursor ?? null };
    });
  }

  async get(reviewId: string, viewerAccountId: string | undefined): Promise<ReviewView> {
    return guard(async () => {
      if (!UUID.test(reviewId)) throw notFound();
      const r = await this.d.store.findReview(reviewId);
      if (!r || r.status === 'DELETED') throw notFound();
      const e = await this.#event(r.eventId);
      const reported = viewerAccountId ? await this.d.store.reportedTargetIds(viewerAccountId, [reviewId]) : new Set<string>();
      const images = await this.#imagesOf([reviewId]);
      // 단건 조회는 남에게 신고 처리 가림의 사유도 숨긴다(목록은 notice 요약만 보인다). 내 후기면 그대로 보인다(F-07-11)
      if (r.status === 'HIDDEN' && r.notice !== undefined && viewerAccountId !== r.accountId) throw notFound();
      const view = reviewView(r, viewerAccountId, reported.has(reviewId), new Date(e.startsAtMs).toISOString(), images.get(reviewId) ?? []);
      if (!view) throw notFound();
      return view;
    });
  }

  async summary(eventId: string): Promise<ReviewSummary> {
    return guard(async () => {
      const e = await this.#event(eventId);
      const all = await this.d.store.listVisibleByProduction(e.productionId);
      const s = summaryOf(all);
      const recent = [...all].sort((a, b) => b.createdAtMs - a.createdAtMs || b.reviewId.localeCompare(a.reviewId)).slice(0, 2);
      const images = await this.#imagesOf(recent.map((r) => r.reviewId));
      return {
        averageRating: s.averageRating,
        count: s.count,
        recent: recent.flatMap((r) => {
          const v = reviewView(r, undefined, false, new Date(e.rounds.get(r.eventId) ?? e.startsAtMs).toISOString(), images.get(r.reviewId) ?? []);
          return v ? [v] : [];
        }),
      };
    });
  }

  async eligibility(eventId: string, accountId: string): Promise<EligibilityView> {
    return guard(async () => {
      const e = await this.#event(eventId);
      const existing = await this.d.store.findReviewByEventAccount(e.eventId, accountId);
      if (existing) return { eligible: false, reason: 'ALREADY_WRITTEN', myReviewId: existing.reviewId };
      if (e.cancelled) return { eligible: false, reason: 'EVENT_CANCELLED' };
      const r = await this.#checkEligibility(accountId, e);
      return r.eligible ? { eligible: true } : { eligible: false, reason: r.reason === 'NOT_ENDED' ? 'NOT_ENDED' : 'NOT_PURCHASER' };
    });
  }

  /**
   * 후기 쓰기. idem(멱등 모듈이 붙인 키)이 있으면 같은 키·같은 본문은 처음 결과를 다시 돌려주고 업무를 다시 돌리지 않는다(ADR-0402 결정 4)
   */
  async create(eventId: string, accountId: string, input: ReviewWriteInput, idem?: ReviewIdempotency): Promise<ReviewView> {
    return guard(async () => {
      const prior = await this.#prior(idem);
      if (prior) return this.#replayReview(prior, accountId);
      const e = await this.#event(eventId);
      const existing = await this.d.store.findReviewByEventAccount(e.eventId, accountId);
      if (existing) {
        // 같은 키의 첫 요청이 그사이 커밋했으면 409가 아니라 그 결과다
        const late = await this.#prior(idem);
        if (late) return this.#replayReview(late, accountId);
        throw new ProblemError({ type: 'review-already-written', status: 409, title: '이 회차의 후기를 이미 썼습니다', extensions: { myReviewId: existing.reviewId } });
      }
      if (e.cancelled) throw new ProblemError({ type: 'review-event-cancelled', status: 403, title: '취소된 회차에는 후기를 쓸 수 없습니다' });
      const eligible = await this.#checkEligibility(accountId, e);
      if (!eligible.eligible) {
        if (eligible.reason === 'NOT_ENDED') throw new ProblemError({ type: 'review-not-ended', status: 403, title: '공연이 끝난 뒤에 후기를 쓸 수 있습니다' });
        throw new ProblemError({ type: 'review-not-purchaser', status: 403, title: '이 회차를 예매한 분만 후기를 쓸 수 있습니다' });
      }
      // 자격 답에 근거 주문이 없으면 저장하지 않는다(빈 UUID로 DB 오류를 내지 않는다)
      if (!eligible.basisOrderId) throw eligibilityUnavailable();
      const { rating, body, images } = validateReviewWrite(input);
      const fingerprint = contentFingerprint(body);
      const hidden = await this.d.store.hasHiddenFingerprint(fingerprint);
      const now = this.d.clock.now();
      const id = uuidv7(this.d.clock);
      const authorDisplay = await this.#authorDisplay(accountId);
      const review: ReviewRecord = {
        reviewId: id,
        eventId: e.eventId,
        productionId: e.productionId,
        accountId,
        basisOrderId: eligible.basisOrderId ?? '',
        rating,
        body,
        status: hidden ? 'HIDDEN' : 'VISIBLE',
        contentFingerprint: fingerprint,
        authorDisplay,
        createdAtMs: now,
        updatedAtMs: now,
        edited: false,
      };
      let written: ReviewIdempotentInsert;
      try {
        written = await this.d.store.insertReview(review, images, idem);
      } catch (e) {
        if (isUniqueViolation(e)) {
          const late = await this.#prior(idem);
          if (late) return this.#replayReview(late, accountId);
          throw new ProblemError({ type: 'review-already-written', status: 409, title: '이 회차의 후기를 이미 썼습니다' });
        }
        if (isImageAttachFailure(e)) throw new ProblemError({ type: 'review-image-invalid', status: 422, title: '사진을 붙일 수 없습니다' });
        throw e;
      }
      if (written.replayedRef) return this.#replayReview(written.replayedRef, accountId);
      if (hidden) {
        await this.d.store.insertTakedown(this.#takedown(id, 'SAME_CONTENT', fingerprint, now));
        await this.#placeImages();
      }
      // 통보로 가려진 글이 있는 사람이 같은 공연에 새로 쓴 후기도 가린다(ADR-0548)
      if (!hidden && (await this.#hideForAuthor(accountId, e.eventId, id, now))) return reviewView((await this.d.store.findReview(id))!, accountId, false, new Date(e.rounds.get(e.eventId) ?? e.startsAtMs).toISOString(), (await this.#imagesOf([id])).get(id) ?? [])!;
      const views = (await this.#imagesOf([id])).get(id) ?? [];
      return reviewView(review, accountId, false, new Date(e.rounds.get(e.eventId) ?? e.startsAtMs).toISOString(), views)!;
    });
  }

  async update(reviewId: string, accountId: string, input: ReviewWriteInput): Promise<ReviewView> {
    return guard(async () => {
      const r = await this.#mine(reviewId, accountId);
      const takedowns = await this.d.store.takedownsByReview(reviewId);
      // 통보·불법 촬영물 확인 중 가림이 살아 있으면 고치지 못한다. 고치면 상태가 VISIBLE로 돌아가 가림을 우회한다(구현 리뷰 IR-07)
      const held = takedowns.some((t) => t.restoredAtMs === undefined && (t.reason === 'NOTICE' || t.reason === 'SAME_AUTHOR' || t.reason === 'FILMING_HOLD'));
      if (r.notice !== undefined || held) throw hiddenByHold();
      const { rating, body, images } = validateReviewWrite(input);
      const fingerprint = contentFingerprint(body);
      const hidden = await this.d.store.hasHiddenFingerprint(fingerprint);
      const now = this.d.clock.now();
      let removed: readonly string[] = [];
      try {
        removed = await this.d.store.updateReview(reviewId, { rating, body, status: hidden ? 'HIDDEN' : 'VISIBLE', notice: undefined, noticeUntilMs: undefined, contentFingerprint: fingerprint, updatedAtMs: now, edited: true }, images);
      } catch (e) {
        if (isImageAttachFailure(e)) throw new ProblemError({ type: 'review-image-invalid', status: 422, title: '사진을 붙일 수 없습니다' });
        throw e;
      }
      await this.#deletePublic(removed);
      const same = takedowns.filter((t) => t.reason === 'SAME_CONTENT' && t.restoredAtMs === undefined);
      if (hidden && same.length === 0) await this.d.store.insertTakedown(this.#takedown(reviewId, 'SAME_CONTENT', fingerprint, now));
      if (!hidden && same.length > 0) await this.d.store.restoreTakedowns(reviewId, now);
      if (!hidden) await this.#hideForAuthor(accountId, r.eventId, reviewId, now);
      await this.#placeImages();
      const updated = (await this.d.store.findReview(reviewId))!;
      const e = await this.#event(updated.eventId);
      const views = (await this.#imagesOf([reviewId])).get(reviewId) ?? [];
      return reviewView(updated, accountId, false, new Date(e.startsAtMs).toISOString(), views)!;
    });
  }

  async delete(reviewId: string, accountId: string): Promise<void> {
    return guard(async () => {
      await this.#mine(reviewId, accountId);
      const removed = await this.d.store.softDeleteReview(reviewId, this.d.clock.now());
      await this.#deletePublic(removed);
    });
  }

  /** 후기 신고. idem은 create와 같다: 재생은 CS 건 요청·알림을 다시 내지 않는다 */
  async report(reviewId: string, reporterAccountId: string, input: ReportInput, idem?: ReviewIdempotency): Promise<{ reportId: string }> {
    return guard(async () => {
      const prior = await this.#prior(idem);
      if (prior) return { reportId: prior };
      if (!UUID.test(reviewId)) throw notFound();
      const r = await this.d.store.findReview(reviewId);
      if (!r || r.status !== 'VISIBLE') {
        // 같은 키의 첫 요청(불법 촬영물 신고)이 그사이 후기를 가렸으면 404가 아니라 그 결과다
        const late = await this.#prior(idem);
        if (late) return { reportId: late };
        throw notFound();
      }
      if (r.accountId === reporterAccountId) throw selfReport();
      const { contentFingerprint: fingerprint } = live(r);
      const v = validateReport(input);
      if (await this.d.store.findReportByTargetReporter(reviewId, reporterAccountId)) {
        const late = await this.#prior(idem);
        if (late) return { reportId: late };
        throw alreadyReported();
      }
      const now = this.d.clock.now();
      const since = now - DAY_MS;
      if ((await this.d.store.countReportsByReporterSince(reporterAccountId, since)) >= REPORT_DAILY_LIMIT) throw reportLimited(Math.max(1, Math.ceil((since + DAY_MS - now) / 1000)));
      const reportId = uuidv7(this.d.clock);
      const report: ReportRecord = {
        reportId,
        targetId: reviewId,
        reporterAccountId,
        category: v.category,
        detail: v.detail,
        rightsHolder: v.rightsHolder,
        ...(v.notifyChannel ? { notifyChannel: v.notifyChannel } : {}),
        status: 'RECEIVED',
        createdAtMs: now,
        purgeAtMs: now + 365 * DAY_MS,
      };
      const hide = v.category === 'ILLEGAL_FILMING' ? { status: 'HIDDEN' as const, takedown: this.#takedown(reviewId, 'FILMING_HOLD', fingerprint, now) } : undefined;
      let written: ReviewIdempotentInsert;
      try {
        written = await this.d.store.insertReport(report, hide, idem);
      } catch (e) {
        if (isUniqueViolation(e)) {
          const late = await this.#prior(idem);
          if (late) return { reportId: late };
          throw alreadyReported();
        }
        throw e;
      }
      if (written.replayedRef) return { reportId: written.replayedRef };
      if (hide) await this.#placeImages();
      const kind = v.rightsHolder ? 'RIGHTS_REQUEST' : 'CONTENT_REPORT';
      const dueAtMs = now + (v.rightsHolder ? DAY_MS : 3 * DAY_MS);
      await this.d.cases.request({ kind, targetId: reviewId, dueAtMs, reportId, category: v.category, createdAtMs: now });
      await this.d.notifier.reportReceived(report);
      return { reportId };
    });
  }

  async moderate(reviewId: string, input: ModerationInput): Promise<{ applied: true }> {
    return guard(async () => {
      if (!UUID.test(reviewId)) throw notFound();
      const r = await this.d.store.findReview(reviewId);
      if (!r || r.status === 'DELETED') throw notFound();
      const now = this.d.clock.now();
      const takedowns = await this.d.store.takedownsByReview(reviewId);
      const activeReasons = new Set(takedowns.filter((t) => t.restoredAtMs === undefined).map((t) => t.reason));
      const reports = await this.d.store.reportsByTarget(reviewId);

      if (input.action === 'RELEASE' && r.status !== 'HIDDEN') {
        // 같은 해제를 다시 보낸 경우(가린 적이 있고 이미 복원됨)만 200이다
        if (takedowns.some((t) => t.restoredAtMs !== undefined)) return { applied: true };
        throw notHidden();
      }
      assertModerationTarget(input.action, activeReasons, reports.length);
      // 같은 조치를 다시 보내면 새 기록 없이 지금 상태를 돌려준다
      if (isRepeatedModeration(input, r, reports)) return { applied: true };

      const effect = moderationEffect(input, now);
      await this.d.store.moderate(reviewId, {
        ...(effect.status !== undefined ? { status: effect.status } : {}),
        ...(effect.notice !== undefined ? { notice: effect.notice } : {}),
        ...(effect.noticeUntilMs !== undefined ? { noticeUntilMs: effect.noticeUntilMs } : {}),
        ...(effect.takedown ? { takedown: this.#takedown(reviewId, effect.takedown.reason, live(r).contentFingerprint, now, effect.takedown.endsAtMs) } : {}),
        restoreTakedowns: effect.restoreTakedowns,
        outcome: effect.outcome,
        nowMs: now,
      });
      // 같은 지문에 다른 통보가 살아 있으면 지문을 지우지 않는다(하나를 풀었다고 같은 내용 차단이 풀리면 안 된다)
      if (effect.restoreTakedowns && !(await this.d.store.hasActiveNoticeFingerprint(live(r).contentFingerprint))) await this.d.store.removeHiddenFingerprint(live(r).contentFingerprint);
      await this.#placeImages();
      const updated = (await this.d.store.findReview(reviewId))!;
      await this.d.notifier.moderationApplied(updated, input.action, input.reason);
      return { applied: true };
    });
  }

  /** 법정 통보(명령 10): 게시물을 가리고 같은 내용 지문을 등록해 앞으로의 같은 내용도 바로 가린다. 기한은 24시간/10시간이다 */
  async applyNoticeTakedown(input: { reviewIds: readonly string[]; noticeId: string; receivedAtMs: number; kind: NoticeKind; reason: string }): Promise<{ noticeId: string; applied: number; skipped: number; deadlineAt: string }> {
    return guard(async () => {
      if (!UUID.test(input.noticeId)) throw new ReviewProblem('notice-invalid', 422, '통보 문서 ID가 올바르지 않습니다');
      const reason = normalizeText(input.reason);
      if (graphemes(reason).length === 0) throw new ReviewProblem('notice-invalid', 422, '통보 사유를 적어 주세요');
      if (graphemes(reason).length > 2000) throw new ReviewProblem('notice-invalid', 422, '통보 사유는 2,000자까지 쓸 수 있습니다');
      const now = this.d.clock.now();
      const deadline = noticeDeadlineMs(input.receivedAtMs, input.kind);
      if (input.reviewIds.length === 0 || input.reviewIds.length > 100) throw new ReviewProblem('notice-invalid', 422, '통보 후기 목록은 1~100개입니다');
      if (new Set(input.reviewIds).size !== input.reviewIds.length) throw new ReviewProblem('notice-invalid', 422, '중복된 후기 ID가 있습니다');
      for (const reviewId of input.reviewIds) if (!UUID.test(reviewId)) throw new ReviewProblem('review-invalid', 422, '후기 ID가 올바르지 않습니다');
      // 후기 갱신·조치 기록·지문 등록을 저장소 한 트랜잭션으로 묶고, 같은 통보·후기는 다시 적용하지 않는다
      const { applied } = await this.d.store.applyNoticeTakedown({ reviewIds: input.reviewIds, noticeId: input.noticeId, nowMs: now });
      await this.#hideAuthorsOtherReviews(input.noticeId, now);
      await this.#placeImages();
      return { noticeId: input.noticeId, applied, skipped: input.reviewIds.length - applied, deadlineAt: new Date(deadline).toISOString() };
    });
  }

  /**
   * 통보받은 게시물의 글쓴이가 쓴 다른 후기 가운데 공연명·공연 날짜·출연자 하나가 같은 것을 가린다(고시 제2026-53호 제3조, POL-024, ADR-0548).
   * 다시 부르면 남은 것만 가리고, 알림과 확인 건은 같은 키라 겹치지 않는다
   */
  async #hideAuthorsOtherReviews(noticeId: string, now: number): Promise<void> {
    const direct = (await this.d.store.takedownsByNotice(noticeId)).filter((t) => t.reason === 'NOTICE' && t.restoredAtMs === undefined);
    const noticed = (await Promise.all(direct.map((t) => this.d.store.findReview(t.reviewId)))).filter((r) => r !== undefined && r.status !== 'DELETED') as ReviewRecord[];
    for (const accountId of new Set(noticed.map((r) => r.accountId))) {
      const own = noticed.filter((r) => r.accountId === accountId);
      const others = await this.d.store.visibleReviewsByAccount(accountId);
      const facts = await this.d.events.showFacts([...own, ...others].map((r) => r.eventId));
      const targets = others.filter((o) => own.some((n) => this.#sameShow(facts, n.eventId, o.eventId)));
      if (targets.length > 0) await this.d.store.hideSameAuthor({ noticeId, reviewIds: targets.map((r) => r.reviewId), nowMs: now });
    }
    for (const t of await this.d.store.takedownsByNotice(noticeId)) {
      if (t.restoredAtMs !== undefined) continue;
      const r = await this.d.store.findReview(t.reviewId);
      if (r && r.status === 'HIDDEN') await this.#noticeHidden(r, noticeId, t.reason === 'SAME_AUTHOR' ? 'NOTICE_SAME_AUTHOR' : 'NOTICE_HIDDEN', now);
    }
  }

  /** 지금 살아 있는 통보가 걸린 글쓴이가 같은 공연에 쓴 후기 하나를 가린다. 가렸으면 참 */
  async #hideForAuthor(accountId: string, eventId: string, reviewId: string, now: number): Promise<boolean> {
    const notices = await this.d.store.activeNoticesByAuthor(accountId);
    if (notices.length === 0) return false;
    const facts = await this.d.events.showFacts([eventId, ...notices.map((n) => n.eventId)]);
    for (const n of notices) {
      if (!this.#sameShow(facts, n.eventId, eventId)) continue;
      if ((await this.d.store.hideSameAuthor({ noticeId: n.noticeId, reviewIds: [reviewId], nowMs: now })) === 0) continue;
      await this.#noticeHidden((await this.d.store.findReview(reviewId))!, n.noticeId, 'NOTICE_SAME_AUTHOR', now);
      await this.#placeImages();
      return true;
    }
    return false;
  }

  #sameShow(facts: Awaited<ReturnType<ReviewEventDirectory['showFacts']>>, a: string, b: string): boolean {
    const x = facts.get(a);
    const y = facts.get(b);
    return a === b || (x !== undefined && y !== undefined && sameShow(x, y));
  }

  /** 글쓴이에게 알리고, 자동으로 가린 다른 후기는 사람이 확인할 건으로 올린다 */
  async #noticeHidden(r: ReviewRecord, noticeId: string, action: 'NOTICE_HIDDEN' | 'NOTICE_SAME_AUTHOR', now: number): Promise<void> {
    await this.d.notifier.moderationApplied(r, action, noticeId);
    if (action === 'NOTICE_SAME_AUTHOR') await this.d.cases.request({ kind: 'CONTENT_REPORT', targetId: r.reviewId, dueAtMs: now + 3 * DAY_MS, reportId: `${noticeId}:${r.reviewId}`, category: 'NOTICE_SAME_AUTHOR', createdAtMs: now });
  }

  /** 법정 통보 철회: 그 통보의 NOTICE와 같은 지문의 SAME_CONTENT를 한 트랜잭션으로 되살린다(C-T22) */
  async withdrawNotice(noticeId: string, reason: string): Promise<NoticeWithdrawResult & { noticeId: string }> {
    return guard(async () => {
      if (!UUID.test(noticeId)) throw new ReviewProblem('notice-invalid', 422, '통보 문서 ID가 올바르지 않습니다');
      const text = normalizeText(reason);
      if (graphemes(text).length === 0) throw new ReviewProblem('notice-invalid', 422, '통보 철회 사유를 적어 주세요');
      if (graphemes(text).length > 2000) throw new ReviewProblem('notice-invalid', 422, '통보 철회 사유는 2,000자까지 쓸 수 있습니다');
      const before = (await this.d.store.takedownsByNotice(noticeId)).filter((t) => t.restoredAtMs === undefined);
      const out = await (this.d.store as ReviewStore & NoticeWithdrawStore).withdrawNotice(noticeId, this.d.clock.now());
      await this.#placeImages();
      for (const t of before) {
        const r = await this.d.store.findReview(t.reviewId);
        if (r?.status === 'VISIBLE') await this.d.notifier.moderationApplied(r, 'NOTICE_WITHDRAWN', text);
      }
      return { noticeId, ...out };
    });
  }

  /** 조치 결과서(C-T22): 통보 하나의 NOTICE와 같은 지문의 SAME_CONTENT를 싣는다(공개 계약 아님) */
  async noticeReport(noticeId: string): Promise<{
    noticeId: string;
    reviews: readonly { reviewId: string; reason: 'NOTICE' | 'SAME_CONTENT' | 'SAME_AUTHOR'; fingerprint: string; hiddenAt: string; restoredAt: string | null }[];
    counts: { notice: number; sameContent: number; sameAuthor: number; restored: number; activeSameContent: number };
  }> {
    return guard(async () => {
      if (!UUID.test(noticeId)) throw new ReviewProblem('not-found', 404, '찾을 수 없습니다');
      const ofNotice = await this.d.store.takedownsByNotice(noticeId);
      const direct = ofNotice.filter((t) => t.reason === 'NOTICE');
      const author = ofNotice.filter((t) => t.reason === 'SAME_AUTHOR');
      if (direct.length === 0) throw new ReviewProblem('not-found', 404, '찾을 수 없습니다');
      const fingerprints = [...new Set(direct.map((t) => t.contentFingerprint))];
      const same = (await this.d.store.takedownsByFingerprints(fingerprints)).filter((t) => t.reason === 'SAME_CONTENT');
      const rows = [...direct, ...same, ...author]
        .map((t) => ({
          reviewId: t.reviewId,
          reason: t.reason as 'NOTICE' | 'SAME_CONTENT' | 'SAME_AUTHOR',
          fingerprint: t.contentFingerprint,
          hiddenAt: new Date(t.hiddenAtMs).toISOString(),
          restoredAt: t.restoredAtMs === undefined ? null : new Date(t.restoredAtMs).toISOString(),
        }))
        .sort((a, b) => (a.hiddenAt === b.hiddenAt ? a.reviewId.localeCompare(b.reviewId) : a.hiddenAt.localeCompare(b.hiddenAt)));
      return {
        noticeId,
        reviews: rows,
        counts: {
          notice: direct.length,
          sameContent: same.length,
          sameAuthor: author.length,
          restored: rows.filter((r) => r.restoredAt !== null).length,
          activeSameContent: same.filter((t) => t.restoredAtMs === undefined).length,
        },
      };
    });
  }

  /** CS 처리함 상세: 신고자 계정은 싣지 않고 사유별 수·신고 내용·후기 본문을 준다 */
  async reportedReview(reviewId: string): Promise<{
    review: { reviewId: string; eventId: string; rating: number; body: string; status: ReviewRecord['status']; notice?: ReviewRecord['notice']; noticeUntil?: string; takedownReason?: string; authorDisplay: string; createdAt: string; edited: boolean; images: readonly ReviewImageView[] };
    summary: { total: number; byCategory: Record<string, number>; reports: readonly { category: string; detail: string; rightsHolder: boolean; notifyChannel?: string; createdAt: string }[] };
  }> {
    return guard(async () => {
      if (!UUID.test(reviewId)) throw notFound();
      const r = await this.d.store.findReview(reviewId);
      if (!r || r.status === 'DELETED') throw notFound();
      const { rating } = live(r);
      const reports = await this.d.store.reportsByTarget(reviewId);
      const takedowns = await this.d.store.takedownsByReview(reviewId);
      const active = takedowns.filter((t) => t.restoredAtMs === undefined);
      const takedownReason = r.notice ?? active.at(-1)?.reason;
      const byCategory: Record<string, number> = {};
      for (const x of reports) byCategory[x.category] = (byCategory[x.category] ?? 0) + 1;
      return {
        review: {
          reviewId: r.reviewId,
          eventId: r.eventId,
          rating,
          body: r.body,
          status: r.status,
          ...(r.notice !== undefined ? { notice: r.notice } : {}),
          ...(r.noticeUntilMs !== undefined ? { noticeUntil: new Date(r.noticeUntilMs).toISOString() } : {}),
          ...(takedownReason !== undefined ? { takedownReason } : {}),
          authorDisplay: r.authorDisplay,
          createdAt: new Date(r.createdAtMs).toISOString(),
          edited: r.edited,
          images: (await this.#imagesOf([reviewId], true)).get(reviewId) ?? [],
        },
        summary: {
          total: reports.length,
          byCategory,
          reports: reports.map((x) => ({ category: x.category, detail: x.detail, rightsHolder: x.rightsHolder, ...(x.notifyChannel ? { notifyChannel: x.notifyChannel } : {}), createdAt: new Date(x.createdAtMs).toISOString() })),
        },
      };
    });
  }

  // 탈퇴 후기 파기와 다시 정리(소유자 결정 2026-11-16 OPEN[42]·[44], ADR-0278, docs/features/identity.md §8 '후기 파기'·'다시 정리').
  // 파기 칸은 docs/data.md §2 '후기 파기'다(본문·별점·내용 지문을 비우고 DELETED, 계정·주문 참조는 후기 ID로). 상태가 DELETED라 목록·요약·상세에서 빠진다.

  /**
   * 손으로 처리(내부 경로 POST /internal/v1/reviews/accounts/{accountId}/purge, 웨이브 끝 보안 리뷰 S1, docs/features/identity.md §8 '손으로 처리').
   * 그 계정의 처리 안 한 탈퇴 보류 사건(held_event)이 있을 때만, 한 트랜잭션에서 보류 행을 ID 차례로 50개(MANUAL_PURGE_HELD_LIMIT)까지 잠금 → 다시 정리 예약(지금 + 16분) → 파기 → 그 행들 다시 처리 표시를 한다.
   * heldEvents·heldEventIds는 처리한 보류 행 전부다(eventKey가 없는 행 포함, W8-audit2a 다시 보기 N1). 남은 행이 있으면 409가 날 때까지 다시 부른다.
   * 커밋한 뒤 운영 줄 review-purge-manual에 요청자·사유·파기 수·처리한 보류 행 수·보류 행마다 { id, eventKey }를 남긴다(계정 ID와, 그 값과 같은 업무 키·Kafka 키 없음).
   * @throws ReviewProblem('review-invalid', 422) 계정 ID가 UUID가 아님
   * @throws ReviewProblem('withdrawal-not-held', 409) 그 계정의 보류된 탈퇴 사건이 없음(아무것도 바꾸지 않는다)
   */
  async purgeHeldWithdrawal(accountId: string, by: { reason: string; requestedBy: string }): Promise<{ purged: number; heldEvents: number; heldEventIds: string[] }> {
    if (!UUID.test(accountId)) throw invalidAccount();
    const nowMs = this.d.clock.now();
    const r = await this.d.store.purgeHeldWithdrawal(accountId.toLowerCase(), { nowMs, recheckAtMs: nowMs + WITHDRAWAL_RECHECK_DELAY_MS, limit: MANUAL_PURGE_HELD_LIMIT });
    if (!r) throw new ReviewProblem('withdrawal-not-held', 409, '이 계정에는 처리하지 않은 탈퇴 보류 사건이 없습니다');
    const held = r.held.map((h) => ({ id: h.id, eventKey: h.eventKey }));
    this.d.logger?.info(
      { kind: 'review-purge-manual', requestedBy: by.requestedBy, reason: by.reason, purged: r.purged, heldEvents: held.length, held },
      '보류된 탈퇴 사건을 손으로 처리했다',
    );
    return { purged: r.purged, heldEvents: held.length, heldEventIds: held.map((h) => h.id) };
  }

  /**
   * 탈퇴 사건 처리: 그 계정 후기를 파기하고, 같은 트랜잭션에 다시 정리 예약(min(withdrawnAt, 지금) + 16분)을 쓴다.
   * 탈퇴 전에 받은 액세스 토큰(최대 15분)으로 그 뒤에 쓴 후기를 예약 시각에 다시 파기하려는 것이다.
   * 예약 셈이 탈퇴 시각을 읽지 못하면 예약을 처리 시각 + 16분으로 하고 파기는 그대로 한다(법정 파기가 빠지지 않게, 웨이브 끝 정확성 리뷰 C1).
   * 그때 결과에 recheckFallback: true를 실어 처리기가 경고 한 줄(값 없음)을 남기게 한다.
   * @throws ReviewProblem('review-invalid', 422) 계정 ID가 UUID가 아님
   */
  async purgeWithdrawn(e: { accountId: string; withdrawnAt: string }): Promise<{ purged: number; recheckFallback?: true }> {
    if (!UUID.test(e.accountId)) throw invalidAccount();
    const nowMs = this.d.clock.now();
    let recheckAtMs: number;
    let fallback = false;
    try {
      recheckAtMs = withdrawalRecheckAt(e.withdrawnAt, nowMs);
    } catch {
      recheckAtMs = nowMs + WITHDRAWAL_RECHECK_DELAY_MS;
      fallback = true;
    }
    const purged = await this.d.store.purgeWithdrawnAccount(e.accountId.toLowerCase(), { nowMs, recheckAtMs });
    return fallback ? { purged, recheckFallback: true } : { purged };
  }

  /** 다시 정리 반복 한 번의 몸통: 때가 된 예약을 limit개(기본 100 [가정])까지 잡아 그 계정을 다시 파기하고 예약을 지운다 */
  async runWithdrawalRechecks(limit: number = WITHDRAWAL_RECHECK_BATCH): Promise<{ accounts: number; purged: number }> {
    return this.d.store.runDueRechecks(this.d.clock.now(), limit);
  }

  /** 가장 오래 밀린 다시 정리 예약이 예약 시각을 넘긴 시간(ms). 없거나 밀리지 않았으면 0 */
  async oldestOverdueRecheckMs(): Promise<number> {
    return this.d.store.oldestOverdueRecheckMs(this.d.clock.now());
  }

  /** 공개 자리의 사진은 주소로 준다. 가린 후기의 사진(비공개 자리)은 관제 상세(forOps)에만 응답에 바로 싣는다(ADR-0582) */
  async #imagesOf(reviewIds: readonly string[], forOps = false): Promise<Map<string, ReviewImageView[]>> {
    const rows = await this.d.store.imagesByReviews(reviewIds);
    const origin = this.d.images?.origin ?? '';
    const out = new Map<string, ReviewImageView[]>();
    for (const [id, list] of rows) {
      const views: ReviewImageView[] = [];
      for (const r of list) {
        if (r.status !== 'READY') continue;
        const view = reviewImageView(r, origin);
        if ((r.location ?? 'PUBLIC') === 'PUBLIC') {
          views.push(view);
          continue;
        }
        if (!forOps) continue;
        const bytes = await this.#hidden(r.viewKey);
        if (bytes) views.push({ ...view, url: reviewImageInline(bytes), thumbnailUrl: reviewImageInline((await this.#hidden(r.thumbKey)) ?? bytes) });
      }
      out.set(id, views);
    }
    return out;
  }

  async #hidden(key: string): Promise<Uint8Array | undefined> {
    try {
      return await this.d.images?.objects.readHidden(reviewImageHiddenKey(key));
    } catch {
      // 사진을 읽지 못해도 후기 글은 보인다
      return undefined;
    }
  }

  /** 가리거나 푼 후기의 사진을 맞는 자리로 옮긴다. 실패해도 요청은 성공이고 정비 일(review-image-place)이 다시 한다 */
  async #placeImages(): Promise<void> {
    const images = this.d.images;
    if (!images) return;
    try {
      await placeReviewImages(this.d.store, images.objects, { ...(images.invalidatePaths ? { invalidatePaths: images.invalidatePaths } : {}), ...(this.d.logger?.warn ? { logger: this.d.logger as { warn(o: object, msg?: string): void } } : {}) });
    } catch (e) {
      this.d.logger?.warn?.({ event: 'review_image_move_failed', error: e instanceof Error ? e.name : 'unknown' }, '옮길 후기 사진을 찾지 못했다(정비 일이 다시 한다)');
    }
  }

  async #deletePublic(keys: readonly string[]): Promise<void> {
    if (!this.d.images || keys.length === 0) return;
    for (const key of keys) {
      try {
        await this.d.images.objects.deletePublic(key);
        await this.d.images.objects.deleteHidden(reviewImageHiddenKey(key));
      } catch {
        // 지우지 못한 객체는 다음 정리 작업이 남은 행으로 다시 본다(요청은 성공으로 둔다)
      }
    }
  }

  async #event(eventId: string): Promise<EventInfo> {
    if (!UUID.test(eventId)) throw eventNotFound();
    const row = await this.d.events.find(eventId.toLowerCase());
    if (!row) throw eventNotFound();
    if (row.saleApprovedAtMs === null || (row.saleReview !== 'APPROVED' && row.saleReview !== 'SUSPENDED')) throw eventNotFound();
    return { ...row, rounds: new Map(row.rounds.map((r) => [r.eventId, r.startsAtMs])) };
  }

  async #checkEligibility(accountId: string, e: EventInfo): Promise<{ eligible: boolean; basisOrderId?: string; reason?: 'NOT_ENDED' | 'NOT_PURCHASER' | 'NO_VALID_TICKET' }> {
    try {
      return await this.d.eligibility.check({ accountId, eventId: e.eventId, eventEndsAtMs: e.endsAtMs });
    } catch (err) {
      if (err instanceof ReviewEligibilityUnavailable) throw eligibilityUnavailable();
      throw err;
    }
  }

  /** 같은 키의 처음 결과 참조. 다른 지문이면 422, 처음 요청(또는 24시간이 지난 키)이면 undefined */
  /**
   * 쓰거나 고친 후기에 지금의 평균과 개수를 붙인다(openapi Review.summary). 후기는 이미 저장됐으므로 셈하지 못해도 쓰기를 실패로 답하지 않고 빼고 준다
   */
  async withTotals(view: ReviewView): Promise<WrittenReview> {
    try {
      const { productionId } = await this.#event(view.eventId);
      return { ...view, summary: summaryOf(await this.d.store.listVisibleByProduction(productionId)) };
    } catch {
      this.d.logger?.warn?.({ reviewId: view.reviewId }, 'review-totals-unavailable');
      return view;
    }
  }

  async #prior(idem: ReviewIdempotency | undefined): Promise<string | undefined> {
    if (!idem) return undefined;
    const found = await this.d.store.findIdempotentWrite(idem, this.d.clock.now());
    if (found.kind === 'reused') throw idempotencyKeyReused();
    return found.kind === 'replay' ? found.resultRef : undefined;
  }

  /**
   * 처음 쓴 후기로 같은 201 본문을 다시 만든다. 그사이 지웠거나 파기돼 다시 만들 자료가 없으면 404다 [가정](ADR-0402 결정 4)
   */
  async #replayReview(reviewId: string, accountId: string): Promise<ReviewView> {
    const r = await this.d.store.findReview(reviewId);
    if (!r || r.status === 'DELETED' || r.accountId !== accountId) throw notFound();
    const e = await this.#event(r.eventId);
    const views = (await this.#imagesOf([reviewId])).get(reviewId) ?? [];
    const view = reviewView(r, accountId, false, new Date(e.rounds.get(r.eventId) ?? e.startsAtMs).toISOString(), views);
    if (!view) throw notFound();
    return view;
  }

  /**
   * 작성자 표시(POL-042 ④): identity 닉네임의 첫 글자와 '**'. 닉네임이 없으면 '***'.
   * identity가 실패하거나 시간을 넘겨도 쓰기는 막지 않고 '***'로 떨어진다(ADR-0402 결정 1). 운영 줄에는 gRPC 상태만 싣는다
   */
  async #authorDisplay(accountId: string): Promise<string> {
    try {
      return maskAuthor(await this.d.fanProfile.nickname(accountId));
    } catch (err) {
      const reason = err instanceof FanProfileUnavailable ? err.reason : 'UNKNOWN';
      const line = { event: 'review-author-nickname-unavailable', reason };
      if (this.d.logger?.warn) this.d.logger.warn(line, '작성자 닉네임을 읽지 못해 ***로 남긴다');
      else this.d.logger?.info(line, '작성자 닉네임을 읽지 못해 ***로 남긴다');
      return maskAuthor(undefined);
    }
  }

  async #mine(reviewId: string, accountId: string): Promise<ReviewRecord> {
    if (!UUID.test(reviewId)) throw notFound();
    const r = await this.d.store.findReview(reviewId);
    if (!r || r.status === 'DELETED') throw notFound();
    if (r.accountId !== accountId) throw notAuthor();
    return r;
  }

  #takedown(reviewId: string, reason: TakedownRecord['reason'], fingerprint: string, nowMs: number, endsAtMs?: number): TakedownRecord {
    return {
      takedownId: uuidv7(this.d.clock),
      reviewId,
      reason,
      contentFingerprint: fingerprint,
      hiddenAtMs: nowMs,
      ...(endsAtMs !== undefined ? { endsAtMs } : {}),
    };
  }
}
