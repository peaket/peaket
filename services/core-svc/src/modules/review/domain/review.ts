// 관람 후기·게시물 신고·운영자 조치의 순수 규칙(BUILD_ORDER BAT-585, FR-016·FR-033·FR-070, POL-024·POL-042·POL-044, ADR-0066).
// 저장소·HTTP와 분리해 시험한다. 후기 본문은 NFC, 같은 내용 지문은 NFKC 뒤 공백·문장부호를 지워 만든다.
import { createHash } from 'node:crypto';
import { normalizeReviewImageAlt, type ReviewImageView, type ReviewImageAttach } from './review-image.js';

// 본문은 grapheme(사용자가 보는 글자) 기준 10~1,000자다. 정본: openapi ReviewWrite 설명, d5 §5.16
export const REVIEW_BODY_MIN = 10;
export const REVIEW_BODY_MAX = 1000;
/** 신고의 '자세한 내용' 상한(grapheme 기준) */
export const REVIEW_DETAIL_MAX = 500;
/** 후기 한 건에 붙일 수 있는 사진 수 */
export const REVIEW_IMAGES_MAX = 3;
/** 같은 계정이 하루에 낼 수 있는 신고 수 */
export const REPORT_DAILY_LIMIT = 10;
/** 후기 본문 금칙어. 화면의 즉시 안내와 같은 목록을 서버가 정본으로 가진다(openapi ReviewWrite 설명, d5 §5.16) */
export const REVIEW_BANNED_PHRASES: readonly string[] = ['매크로 대행', '대리 예매', '자동 예매 프로그램 판매'];
/** 임시조치의 최대 기간. 넘으면 422다(POL-044) */
export const TEMP_BLOCK_MAX_DAYS = 30;
/** 법정 통보 처리 기한(공연법 시행령 §3의3 2호 바목): 일반 24시간, 문화체육관광부 고시 10시간 */
export const NOTICE_DEADLINE_MS = { GENERAL: 24 * 60 * 60 * 1000, MINISTRY: 10 * 60 * 60 * 1000 } as const;

export type ReviewStatus = 'VISIBLE' | 'HIDDEN' | 'DELETED';
export type ReviewNotice = 'RIGHTS_TEMP' | 'POLICY';
export type ReviewSort = 'LATEST' | 'RATING_DESC' | 'RATING_ASC';
export type ReportCategory = 'SCALPING' | 'MACRO' | 'ABUSE' | 'RIGHTS' | 'ILLEGAL_FILMING' | 'SPAM' | 'OFF_TOPIC' | 'OTHER';
export type ReportStatus = 'RECEIVED' | 'IN_REVIEW' | 'RESOLVED';
export type ReportOutcome = 'NO_ACTION' | 'TEMP_BLOCKED' | 'BLOCKED';
export type ModerationAction = 'NO_ACTION' | 'TEMP_BLOCK' | 'BLOCK' | 'RELEASE';
export type TakedownReason = 'NOTICE' | 'SAME_CONTENT' | 'SAME_AUTHOR' | 'RIGHTS_TEMP' | 'POLICY' | 'FILMING_HOLD';
export type NoticeKind = 'GENERAL' | 'MINISTRY';

export interface ReviewRecord {
  readonly reviewId: string;
  readonly eventId: string;
  readonly productionId: string;
  readonly accountId: string;
  readonly basisOrderId: string;
  /** 파기한 행(status DELETED)에서만 null(docs/data.md §2 '후기 파기') */
  readonly rating: number | null;
  readonly body: string;
  readonly status: ReviewStatus;
  readonly notice?: ReviewNotice;
  readonly noticeUntilMs?: number;
  /** 파기한 행(status DELETED)에서만 null(docs/data.md §2 '후기 파기') */
  readonly contentFingerprint: string | null;
  readonly authorDisplay: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly edited: boolean;
  /** 처음 지운 시각(DELETED에서만). 파기는 이미 있으면 그대로 둔다(docs/data.md §2 '후기 파기') */
  readonly deletedAtMs?: number;
}

/**
 * 후기 파기(작성자 지우기·회원 탈퇴, 소유자 결정 2026-11-16 OPEN[42], ADR-0278, ADR-0086 ⑧): docs/data.md §2 '후기 파기'의 칸대로 비운 행.
 * 남는 칸은 후기 ID·회차·상태·고침 여부·만든 시각·갱신 시각·지운 시각이다. 계정·주문 참조는 그 후기 ID로 바꿔 끊는다(NOT NULL과 회차·계정 부분 유일 색인을 그대로 둔다).
 * 지운 시각은 처음 지운 시각(이미 있으면 그대로)이다. 메모리 저장소가 쓰고, Drizzle 저장소는 같은 칸을 SQL 한 문장으로 쓴다
 */
export function purgedReview(r: ReviewRecord, nowMs: number): ReviewRecord {
  const { notice: _notice, noticeUntilMs: _noticeUntil, ...rest } = r;
  return {
    ...rest,
    accountId: r.reviewId,
    basisOrderId: r.reviewId,
    rating: null,
    body: '',
    status: 'DELETED',
    contentFingerprint: null,
    authorDisplay: '',
    updatedAtMs: nowMs,
    deletedAtMs: r.deletedAtMs ?? nowMs,
  };
}

export interface ReportRecord {
  readonly reportId: string;
  readonly targetId: string;
  readonly reporterAccountId: string;
  readonly category: ReportCategory;
  readonly detail: string;
  readonly rightsHolder: boolean;
  readonly notifyChannel?: 'APP' | 'EMAIL';
  readonly status: ReportStatus;
  readonly outcome?: ReportOutcome;
  readonly caseId?: string;
  readonly createdAtMs: number;
  readonly resolvedAtMs?: number;
  readonly purgeAtMs: number;
}

/** 같은 공연인지 견주는 값: 공연명, 공연 날짜(KST), 출연자(문화체육관광부 고시 제2026-53호 제3조, POL-024, ADR-0548) */
export interface ShowFacts {
  readonly title: string;
  /** 회차 시작의 KST 날짜(YYYY-MM-DD) */
  readonly date: string;
  /** 출연자 ID. 등록되지 않았으면 빈 배열 */
  readonly performers: readonly string[];
}

const showTitle = (t: string): string => t.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

/** 공연명·공연 날짜·출연자 가운데 하나가 같으면 참 */
export function sameShow(a: ShowFacts, b: ShowFacts): boolean {
  return (showTitle(a.title) !== '' && showTitle(a.title) === showTitle(b.title)) || a.date === b.date || a.performers.some((p) => b.performers.includes(p));
}

export const kstDateOf = (ms: number): string => new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

export interface TakedownRecord {
  readonly takedownId: string;
  readonly noticeId?: string;
  readonly reviewId: string;
  readonly reason: TakedownReason;
  readonly contentFingerprint: string;
  readonly hiddenAtMs: number;
  readonly endsAtMs?: number;
  readonly restoredAtMs?: number;
}

export interface ReviewWriteInput {
  readonly rating: number;
  readonly body: string;
  readonly images?: readonly { imageId: string; alt?: string }[];
}

export interface ReportInput {
  readonly category: ReportCategory;
  readonly detail?: string;
  readonly rightsHolder?: boolean;
  readonly notifyChannel?: 'APP' | 'EMAIL';
}

export interface ModerationInput {
  readonly action: ModerationAction;
  readonly reason: string;
  readonly violation?: ReportCategory;
  readonly endsAtMs?: number;
}

export interface ReviewView {
  readonly reviewId: string;
  readonly eventId: string;
  readonly authorDisplay: string;
  /** 내 가려진 글 목록에서 회차를 찾지 못했으면 없다 */
  readonly attendedStartsAt?: string;
  readonly rating?: number;
  readonly body?: string;
  readonly createdAt: string;
  readonly edited: boolean;
  readonly mine: boolean;
  readonly reportedByMe: boolean;
  readonly images: readonly ReviewImageView[];
  readonly status: ReviewStatus;
  readonly notice?: ReviewNotice;
  readonly noticeUntil?: string;
  readonly permalink: string;
  /** 내 가려진 글 목록에만 싣는다 */
  readonly hiddenReason?: TakedownReason;
  /** 내 가려진 글 목록에만 싣는다 */
  readonly productionTitle?: string;
}

/** 내 가려진 글 하나: 글과 가린 까닭(지금 살아 있는 조치 가운데 마지막 것) */
export interface HiddenReview {
  readonly review: ReviewRecord;
  readonly reason: TakedownReason;
}

export interface ReviewPage {
  readonly items: readonly ReviewView[];
  readonly nextCursor: string | null;
}

/** 한 공연의 모든 회차 후기의 평균 별점과 후기 수 */
export interface ReviewTotals {
  readonly averageRating: number | null;
  readonly count: number;
}

/** 쓰거나 고친 후기의 답(openapi Review.summary) */
export interface WrittenReview extends ReviewView {
  readonly summary?: ReviewTotals;
}

export interface ReviewSummary extends ReviewTotals {
  readonly recent: readonly ReviewView[];
}

export interface EligibilityView {
  readonly eligible: boolean;
  readonly reason?: 'NOT_ENDED' | 'NOT_PURCHASER' | 'EVENT_CANCELLED' | 'ALREADY_WRITTEN';
  readonly myReviewId?: string;
}

/** 잘못된 입력·권한·상태. 받는 층이 Problem으로 바꾼다 */
export class ReviewProblem extends Error {
  constructor(
    readonly type: string,
    readonly status: number,
    readonly title: string,
    readonly extensions: Record<string, unknown> = {},
  ) {
    super(title);
    this.name = 'ReviewProblem';
  }
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
const PUNCT_SPACE = /[\p{P}\p{Z}\p{C}]/gu;
/** 금칙어 대조에서만 지우는 제로폭 문자(ZWSP·ZWNJ·ZWJ·WORD JOINER·BOM). 저장 본문은 그대로 둔다 */
const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/g;

/** NFKC 정규화 뒤 제로폭·연속 공백을 지우고 소문자로 맞춘 본문에서 금칙어 하나를 찾는다(openapi ReviewWrite 설명) */
function bannedPhraseIn(body: string): string | undefined {
  const normalized = body.normalize('NFKC').replace(ZERO_WIDTH, '').replace(/\s+/g, ' ').toLowerCase();
  return REVIEW_BANNED_PHRASES.find((phrase) => normalized.includes(phrase.normalize('NFKC').toLowerCase()));
}
const SEGMENTER = new Intl.Segmenter('ko', { granularity: 'grapheme' });

export function graphemes(text: string): string[] {
  return [...SEGMENTER.segment(text)].map((s) => s.segment);
}

/** NFC 정규화 뒤 제어·양방향 제어 문자를 지운다(POL-042 ③, catalog-review 1.3.3) */
export function normalizeText(raw: string): string {
  return raw.normalize('NFC').replace(CONTROL, '');
}

export function validateReviewWrite(input: ReviewWriteInput): { rating: number; body: string; images?: readonly ReviewImageAttach[] } {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) throw new ReviewProblem('review-invalid', 422, '별점은 1~5점이어야 합니다');
  if (input.images !== undefined && input.images.length > REVIEW_IMAGES_MAX) throw new ReviewProblem('review-invalid', 422, `후기 사진은 ${REVIEW_IMAGES_MAX}장까지 올릴 수 있습니다`);
  const body = normalizeText(input.body);
  const n = graphemes(body).length;
  if (n < REVIEW_BODY_MIN || n > REVIEW_BODY_MAX) throw new ReviewProblem('review-invalid', 422, `후기 본문은 ${REVIEW_BODY_MIN}~${REVIEW_BODY_MAX}자여야 합니다`);
  const banned = bannedPhraseIn(body);
  if (banned) throw new ReviewProblem('review-invalid', 422, `쓸 수 없는 표현이 있습니다: ${banned}`);
  const images = input.images?.map((i) => ({ imageId: i.imageId, alt: normalizeReviewImageAlt(i.alt) }));
  return { rating: input.rating, body, ...(images ? { images } : {}) };
}

export function validateReport(input: ReportInput): { category: ReportCategory; detail: string; rightsHolder: boolean; notifyChannel?: 'APP' | 'EMAIL' } {
  const categories: readonly ReportCategory[] = ['SCALPING', 'MACRO', 'ABUSE', 'RIGHTS', 'ILLEGAL_FILMING', 'SPAM', 'OFF_TOPIC', 'OTHER'];
  if (!categories.includes(input.category)) throw new ReviewProblem('report-invalid', 422, '신고 사유를 골라 주세요');
  const detail = normalizeText(input.detail ?? '');
  if (graphemes(detail).length > REVIEW_DETAIL_MAX) throw new ReviewProblem('report-invalid', 422, `자세한 내용은 ${REVIEW_DETAIL_MAX}자까지 쓸 수 있습니다`);
  const rightsHolder = input.category === 'RIGHTS' ? input.rightsHolder === true : false;
  if (input.category === 'RIGHTS' && input.rightsHolder === undefined) throw new ReviewProblem('report-invalid', 422, '권리를 침해받은 본인인지 골라 주세요');
  if ((rightsHolder || input.category === 'OTHER') && detail.trim() === '') throw new ReviewProblem('report-invalid', 422, '자세한 내용을 적어 주세요');
  if (rightsHolder && input.notifyChannel === undefined) throw new ReviewProblem('report-invalid', 422, '처리 결과를 받을 곳을 골라 주세요');
  return { category: input.category, detail, rightsHolder, ...(input.notifyChannel ? { notifyChannel: input.notifyChannel } : {}) };
}

/** 같은 내용 지문: NFKC 뒤 공백·문장부호·제어 문자를 지우고 소문자로 만든 SHA-256(FR-033 2호 마목, POL-024) */
export function contentFingerprint(body: string): string {
  const normalized = normalizeText(body).normalize('NFKC').replace(PUNCT_SPACE, '').toLowerCase();
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

/** 작성자 표시: 닉네임 첫 grapheme + '**'(POL-042 ④). 닉네임을 모르면 '***' */
export function maskAuthor(nickname: string | undefined): string {
  if (!nickname) return '***';
  const first = graphemes(normalizeText(nickname))[0];
  return first ? `${first}**` : '***';
}

/** 액세스 토큰 최대 15분 + 처리 중이던 쓰기 요청의 여유 1분 [가정](docs/features/identity.md §8 '다시 정리', 소유자 결정 2026-11-16 OPEN[44], ADR-0278) */
export const WITHDRAWAL_RECHECK_DELAY_MS = (15 + 1) * 60_000;

/**
 * 손으로 처리(내부 경로 /purge) 한 번에 처리하는 보류 행 수의 상한 [가정](docs/features/identity.md §8 '손으로 처리', W8-audit2a 다시 보기 N1).
 * 한 계정의 탈퇴 사건은 하나라 보류 행은 같은 사건을 다시 받은 만큼(보통 몇 개)이다. 남은 행이 있으면 409가 날 때까지 다시 부른다
 */
export const MANUAL_PURGE_HELD_LIMIT = 50;

/** 계약의 date-time(시간대 표기 필수). Date.parse만으로는 '2026-11-16'처럼 날짜만 있는 글도 읽혀서 모양을 먼저 본다 */
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * 탈퇴 후기 다시 정리 예약 시각: min(withdrawnAt, nowMs) + 16분(docs/features/identity.md §8 '다시 정리').
 * withdrawnAt이 시계 어긋남으로 미래여도 처리 시각 + 16분을 넘지 않는다.
 * @throws Error withdrawnAt을 읽지 못함(글에 값을 싣지 않는다)
 */
export function withdrawalRecheckAt(withdrawnAtIso: string, nowMs: number): number {
  const withdrawnAtMs = ISO_DATE_TIME.test(withdrawnAtIso) ? Date.parse(withdrawnAtIso) : Number.NaN;
  if (!Number.isFinite(withdrawnAtMs)) throw new Error('탈퇴 시각(withdrawnAt)을 읽지 못했다');
  return Math.min(withdrawnAtMs, nowMs) + WITHDRAWAL_RECHECK_DELAY_MS;
}

export function noticeDeadlineMs(receivedAtMs: number, kind: NoticeKind): number {
  return receivedAtMs + NOTICE_DEADLINE_MS[kind];
}

export interface ModerationEffect {
  /** NO_ACTION이면 바꾸지 않는다 */
  readonly status?: ReviewStatus;
  readonly notice?: ReviewNotice;
  readonly noticeUntilMs?: number;
  readonly takedown?: { reason: TakedownReason; endsAtMs?: number };
  readonly restoreTakedowns: boolean;
  readonly outcome: ReportOutcome;
}

/** 신고 처리 조치의 효과(POL-044 ③). 임시조치는 30일 이내, 노출 차단은 위반 사유가 필수다 */
export function moderationEffect(input: ModerationInput, nowMs: number): ModerationEffect {
  if (input.reason.trim().length === 0) throw new ReviewProblem('moderation-invalid', 422, '조치 사유를 적어 주세요');
  switch (input.action) {
    case 'NO_ACTION':
      return { restoreTakedowns: false, outcome: 'NO_ACTION' };
    case 'TEMP_BLOCK': {
      if (!input.violation) throw new ReviewProblem('moderation-invalid', 422, '위반 사유를 골라 주세요');
      if (input.endsAtMs === undefined || input.endsAtMs <= nowMs) throw new ReviewProblem('moderation-invalid', 422, '임시조치 끝 시각을 골라 주세요');
      if (input.endsAtMs > nowMs + TEMP_BLOCK_MAX_DAYS * 24 * 60 * 60 * 1000) throw new ReviewProblem('moderation-invalid', 422, '임시조치는 30일을 넘을 수 없습니다');
      return { status: 'HIDDEN', notice: 'RIGHTS_TEMP', noticeUntilMs: input.endsAtMs, takedown: { reason: 'RIGHTS_TEMP', endsAtMs: input.endsAtMs }, restoreTakedowns: false, outcome: 'TEMP_BLOCKED' };
    }
    case 'BLOCK':
      if (!input.violation) throw new ReviewProblem('moderation-invalid', 422, '위반 사유를 골라 주세요');
      return { status: 'HIDDEN', notice: 'POLICY', takedown: { reason: 'POLICY' }, restoreTakedowns: false, outcome: 'BLOCKED' };
    case 'RELEASE':
      return { status: 'VISIBLE', restoreTakedowns: true, outcome: 'NO_ACTION' };
  }
}

/** 목록에 보일 모양. 남에게는 가린 후기를 빼고, 신고 처리로 가린 후기는 notice만 보인다(POL-042 ⑦, POL-044 ⑤) */
export function reviewView(r: ReviewRecord, viewerAccountId: string | undefined, reportedByMe: boolean, attendedStartsAt: string, images: readonly ReviewImageView[] = []): ReviewView | undefined {
  const mine = viewerAccountId === r.accountId;
  if (r.status === 'DELETED') return undefined;
  if (r.status === 'HIDDEN') {
    if (r.notice) return { reviewId: r.reviewId, eventId: r.eventId, authorDisplay: r.authorDisplay, attendedStartsAt, createdAt: new Date(r.createdAtMs).toISOString(), edited: r.edited, mine, reportedByMe, images: [], status: 'HIDDEN', notice: r.notice, ...(r.noticeUntilMs ? { noticeUntil: new Date(r.noticeUntilMs).toISOString() } : {}), permalink: `/reviews/${r.reviewId}` };
    if (!mine) return undefined;
  }
  const visible = r.status === 'VISIBLE';
  return {
    reviewId: r.reviewId,
    eventId: r.eventId,
    authorDisplay: r.authorDisplay,
    attendedStartsAt,
    // 별점이 null인 행은 파기한 행(DELETED)뿐이고 위에서 뺐다. null을 화면 모양으로 옮기지 않는다
    ...(r.rating !== null ? { rating: r.rating } : {}),
    body: r.body,
    createdAt: new Date(r.createdAtMs).toISOString(),
    edited: r.edited,
    mine,
    reportedByMe,
    images: visible ? images : [],
    status: r.status,
    permalink: `/reviews/${r.reviewId}`,
  };
}

/** 글쓴이 본인에게 보이는 가려진 글. 본인 글이라 본문과 별점을 싣고, 사진은 가린 동안 싣지 않는다 */
export function hiddenReviewView({ review: r, reason }: HiddenReview, show: { title: string; startsAtMs: number } | undefined): ReviewView {
  return {
    reviewId: r.reviewId,
    eventId: r.eventId,
    authorDisplay: r.authorDisplay,
    ...(show ? { productionTitle: show.title, attendedStartsAt: new Date(show.startsAtMs).toISOString() } : {}),
    ...(r.rating !== null ? { rating: r.rating } : {}),
    body: r.body,
    createdAt: new Date(r.createdAtMs).toISOString(),
    edited: r.edited,
    mine: true,
    reportedByMe: false,
    images: [],
    status: 'HIDDEN',
    hiddenReason: reason,
    ...(r.notice ? { notice: r.notice } : {}),
    ...(r.noticeUntilMs ? { noticeUntil: new Date(r.noticeUntilMs).toISOString() } : {}),
    permalink: `/reviews/${r.reviewId}`,
  };
}

export function summaryOf(items: readonly ReviewRecord[]): ReviewTotals {
  // 파기한 행(별점 null)은 DELETED라 여기 오지 않는다. 별점 없는 행은 세지 않는다
  const visible = items.filter((r): r is ReviewRecord & { rating: number } => r.status === 'VISIBLE' && r.rating !== null);
  if (visible.length === 0) return { averageRating: null, count: 0 };
  const avg = visible.reduce((s, r) => s + r.rating, 0) / visible.length;
  return { averageRating: Math.round(avg * 10) / 10, count: visible.length };
}
