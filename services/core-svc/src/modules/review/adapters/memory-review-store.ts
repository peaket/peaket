// 메모리 후기 저장소(단위 시험). 운영은 adapters/db/drizzle-review-store.ts를 쓴다.
import { randomUUID } from 'node:crypto';
import { IDEMPOTENCY_RETENTION_MS, idempotencyKeyReused } from '@peaket/platform';
import { purgedReview, type ReportRecord, type ReviewRecord, type ReviewSort, type TakedownRecord } from '../domain/review.js';
import { type ReviewImageLocation, reviewImageAttachable, REVIEW_IMAGE_UNATTACHED_TTL_MS, type ReviewImageAttach, type ReviewImageRecord } from '../domain/review-image.js';
import type {
  HeldWithdrawalRow,
  NoticeWithdrawResult,
  ReportSummary,
  ReviewIdempotency,
  ReviewIdempotentInsert,
  ReviewIdempotentLookup,
  ReviewListInput,
  ReviewListResult,
  ReviewStore,
} from '../domain/ports.js';

interface Cursor {
  readonly t: number;
  readonly i: string;
  readonly r: number;
}

// 별점이 null인 행(파기한 행, DELETED)은 목록에 오지 않는다. 0으로 셈하는 것은 타입을 맞추려는 것뿐이다
const ratingOf = (r: ReviewRecord): number => r.rating ?? 0;
const encodeCursor = (r: ReviewRecord): string => Buffer.from(JSON.stringify({ t: r.createdAtMs, i: r.reviewId, r: ratingOf(r) }), 'utf8').toString('base64url');
const decodeCursor = (raw: string | undefined): Cursor | undefined => {
  if (!raw) return undefined;
  try {
    const v: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof v !== 'object' || v === null) return undefined;
    const o = v as Record<string, unknown>;
    if (typeof o.t !== 'number' || typeof o.i !== 'string' || typeof o.r !== 'number') return undefined;
    return { t: o.t, i: o.i, r: o.r };
  } catch {
    return undefined;
  }
};

/**
 * 이전 판이 남긴 두 꼴(docs/data.md §2 '이전 판이 남긴 행 고치기'): 작성자가 지웠는데 별점·지문·계정 ID가 남은 행,
 * 옛 익명화로 참조만 끊긴 살아 있는 후기(account_id = id). Drizzle 저장소의 WHERE와 같은 뜻이다
 */
const ACCOUNTS_WITHDRAWN = 'identity.accounts-withdrawn';

/** 그 행이 실제로 들고 있는 공개 키만 지운다(작은 원본은 240 하나뿐이다) */
const derivativeKeys = (row: ReviewImageRecord): string[] => [...new Set([row.thumbKey, row.viewKey])];

const isLegacyRow = (r: ReviewRecord): boolean =>
  r.status === 'DELETED' ? r.rating !== null || r.contentFingerprint !== null || r.accountId !== r.reviewId : r.accountId === r.reviewId;

const visibleTo = (r: ReviewRecord, viewer: string | undefined): boolean => {
  if (r.status === 'DELETED') return false;
  if (r.status === 'HIDDEN' && r.notice === undefined && r.accountId !== viewer) return false;
  return true;
};

const afterCursor = (r: ReviewRecord, c: Cursor | undefined, sort: ReviewSort): boolean => {
  if (!c) return true;
  if (sort === 'LATEST') return r.createdAtMs < c.t || (r.createdAtMs === c.t && r.reviewId < c.i);
  if (sort === 'RATING_DESC') {
    if (ratingOf(r) !== c.r) return ratingOf(r) < c.r;
    return r.createdAtMs < c.t || (r.createdAtMs === c.t && r.reviewId < c.i);
  }
  if (ratingOf(r) !== c.r) return ratingOf(r) > c.r;
  return r.createdAtMs < c.t || (r.createdAtMs === c.t && r.reviewId < c.i);
};

const compare = (a: ReviewRecord, b: ReviewRecord, sort: ReviewSort): number => {
  if (sort === 'RATING_DESC' && ratingOf(a) !== ratingOf(b)) return ratingOf(b) - ratingOf(a);
  if (sort === 'RATING_ASC' && ratingOf(a) !== ratingOf(b)) return ratingOf(a) - ratingOf(b);
  return b.createdAtMs - a.createdAtMs || b.reviewId.localeCompare(a.reviewId);
};

/** 시험용 보류 사건 한 행(held_event의 칸 가운데 손으로 처리에 쓰는 것) */
export interface MemoryHeldEvent {
  /** held_event.id(uuid, 보류 행 ID). 손으로 처리는 이 차례로 처리하고 응답·운영 줄에 싣는다 */
  id: string;
  topic: string;
  eventKey: string | null;
  businessKey: string;
  msgKey: string | null;
  reprocessedAtMs?: number;
}

export class MemoryReviewStore implements ReviewStore {
  readonly reviews = new Map<string, ReviewRecord>();
  readonly reports = new Map<string, ReportRecord>();
  readonly takedowns = new Map<string, TakedownRecord>();
  readonly hiddenFingerprints = new Set<string>();
  /** 후기 사진(review_image). 키는 imageId */
  readonly images = new Map<string, ReviewImageRecord>();
  /** 올리기 시도(review_image_upload_attempt). 계정당 시간당 한도를 성공 행이 아니라 시도로 센다(구현 리뷰 IR-04) */
  readonly uploadAttempts: { accountId: string; atMs: number }[] = [];
  /** 다시 정리 예약(review_withdrawal_recheck): 계정 ID → 예약 시각·만든 시각(docs/data.md §2 '다시 정리 예약') */
  readonly rechecks = new Map<string, { dueAtMs: number; createdAtMs: number }>();
  /** 시험용 보류 사건(core DB held_event의 대역). 손으로 처리(purgeHeldWithdrawal)가 읽고 다시 처리로 표시한다 */
  readonly heldEvents: MemoryHeldEvent[] = [];

  /** 멱등 기록(idempotency_record의 대역): 계정 × 작업 × 키 → 지문·결과 참조·만든 시각 */
  readonly idempotency = new Map<string, { requestHash: Buffer; resultRef: string; createdAtMs: number }>();

  async insertReview(r: ReviewRecord, images: readonly ReviewImageAttach[] = [], idem?: ReviewIdempotency): Promise<ReviewIdempotentInsert> {
    const prior = idem ? this.#claimed(idem, r.createdAtMs) : undefined;
    if (prior) return { replayedRef: prior };
    const planned = this.#planAttach(r.reviewId, r.accountId, images);
    this.reviews.set(r.reviewId, { ...r });
    this.#applyAttach(r.reviewId, planned, r.createdAtMs);
    if (idem) this.#record(idem, r.reviewId, r.createdAtMs);
    return {};
  }

  async findIdempotentWrite(idem: ReviewIdempotency, nowMs: number): Promise<ReviewIdempotentLookup> {
    const row = this.#fresh(idem, nowMs);
    if (!row) return { kind: 'none' };
    if (!row.requestHash.equals(Buffer.from(idem.requestHash))) return { kind: 'reused' };
    return { kind: 'replay', resultRef: row.resultRef };
  }

  #idemKey(idem: ReviewIdempotency): string {
    return `${idem.accountRef}\n${idem.operation}\n${idem.key}`;
  }

  /** 보관 기간(24시간) 안의 기록. 운영 IdempotencyStore와 같이 created_at <= now - 보관이면 지난 것으로 본다 */
  #fresh(idem: ReviewIdempotency, nowMs: number) {
    const row = this.idempotency.get(this.#idemKey(idem));
    return row && row.createdAtMs > nowMs - IDEMPOTENCY_RETENTION_MS ? row : undefined;
  }

  /** 같은 키가 먼저 기록됐으면 그 결과 참조, 다른 지문이면 422(운영 IdempotencyStore.run과 같은 결과) */
  #claimed(idem: ReviewIdempotency, nowMs: number): string | undefined {
    const row = this.#fresh(idem, nowMs);
    if (!row) return undefined;
    if (!row.requestHash.equals(Buffer.from(idem.requestHash))) throw idempotencyKeyReused();
    return row.resultRef;
  }

  #record(idem: ReviewIdempotency, resultRef: string, nowMs: number): void {
    this.idempotency.set(this.#idemKey(idem), { requestHash: Buffer.from(idem.requestHash), resultRef, createdAtMs: nowMs });
  }

  async findReview(reviewId: string): Promise<ReviewRecord | undefined> {
    const r = this.reviews.get(reviewId);
    return r ? { ...r } : undefined;
  }

  async findReviewByEventAccount(eventId: string, accountId: string): Promise<ReviewRecord | undefined> {
    for (const r of this.reviews.values()) if (r.eventId === eventId && r.accountId === accountId && r.status !== 'DELETED') return { ...r };
    return undefined;
  }

  async updateReview(
    reviewId: string,
    patch: Partial<Pick<ReviewRecord, 'rating' | 'body' | 'status' | 'notice' | 'noticeUntilMs' | 'contentFingerprint' | 'updatedAtMs' | 'edited'>>,
    images?: readonly ReviewImageAttach[],
  ): Promise<readonly string[]> {
    const r = this.reviews.get(reviewId);
    if (!r) return [];
    // 사진을 보내면 먼저 모두 검사한다. 하나라도 틀리면 후기·사진 어느 것도 바꾸지 않는다(한 트랜잭션)
    const planned = images === undefined ? undefined : this.#planAttach(reviewId, r.accountId, images);
    const next = { ...r, ...patch };
    this.reviews.set(reviewId, next);
    if (planned === undefined) return [];
    const keep = new Set(planned.map((p) => p.imageId));
    const removed: string[] = [];
    for (const [id, row] of this.images) {
      if (row.reviewId !== reviewId) continue;
      // 지운 사진은 후기 연결을 끊어 같은 순서(sort)로 새 사진을 붙일 수 있게 한다(구현 리뷰 IR-01)
      this.images.set(id, keep.has(id) ? { ...row, reviewId: null, attachedAtMs: undefined } : { ...row, reviewId: null, attachedAtMs: undefined, status: 'DELETED', deletedAtMs: patch.updatedAtMs ?? Date.now() });
      if (!keep.has(id) && row.status !== 'DELETED') removed.push(...derivativeKeys(row));
    }
    this.#applyAttach(reviewId, planned, patch.updatedAtMs ?? Date.now());
    return removed;
  }

  async softDeleteReview(reviewId: string, nowMs: number): Promise<readonly string[]> {
    const r = this.reviews.get(reviewId);
    if (!r) return [];
    // 작성자 지우기도 탈퇴 파기와 같은 칸을 비운다(docs/data.md §2 '후기 파기', ADR-0086 ⑧)
    this.reviews.set(reviewId, purgedReview(r, nowMs));
    const keys: string[] = [];
    for (const [id, row] of this.images) {
      if (row.reviewId !== reviewId || row.status === 'DELETED') continue;
      this.images.set(id, { ...row, status: 'DELETED', deletedAtMs: nowMs });
      keys.push(...derivativeKeys(row));
    }
    return keys;
  }

  async listReviews(input: ReviewListInput): Promise<ReviewListResult> {
    const c = decodeCursor(input.cursor);
    const all = [...this.reviews.values()]
      .filter((r) => r.productionId === input.productionId && visibleTo(r, input.viewerAccountId) && afterCursor(r, c, input.sort))
      .sort((a, b) => compare(a, b, input.sort));
    const page = all.slice(0, input.limit);
    const last = page[page.length - 1];
    return { items: page.map((r) => ({ ...r })), ...(all.length > input.limit && last ? { nextCursor: encodeCursor(last) } : {}) };
  }

  async hiddenReviewsByAccount(input: { accountId: string; cursor?: string; limit: number }) {
    const c = decodeCursor(input.cursor);
    const all = [...this.reviews.values()].filter((r) => r.accountId === input.accountId && r.status === 'HIDDEN' && afterCursor(r, c, 'LATEST')).sort((a, b) => compare(a, b, 'LATEST'));
    const items = all.slice(0, input.limit).map((r) => {
      const active = [...this.takedowns.values()].filter((t) => t.reviewId === r.reviewId && t.restoredAtMs === undefined).sort((a, b) => b.hiddenAtMs - a.hiddenAtMs || b.takedownId.localeCompare(a.takedownId));
      return { review: { ...r }, reason: active[0]?.reason ?? r.notice ?? ('POLICY' as const) };
    });
    const last = items[items.length - 1];
    return { items, ...(all.length > input.limit && last ? { nextCursor: encodeCursor(last.review) } : {}) };
  }

  async listVisibleByProduction(productionId: string): Promise<readonly ReviewRecord[]> {
    return [...this.reviews.values()].filter((r) => r.productionId === productionId && r.status === 'VISIBLE').map((r) => ({ ...r }));
  }

  async reportedTargetIds(accountId: string, targetIds: readonly string[]): Promise<ReadonlySet<string>> {
    const wanted = new Set(targetIds);
    const out = new Set<string>();
    for (const r of this.reports.values()) if (r.reporterAccountId === accountId && wanted.has(r.targetId)) out.add(r.targetId);
    return out;
  }

  async insertReport(r: ReportRecord, hide?: { takedown: TakedownRecord; status: 'HIDDEN' }, idem?: ReviewIdempotency): Promise<ReviewIdempotentInsert> {
    const prior = idem ? this.#claimed(idem, r.createdAtMs) : undefined;
    if (prior) return { replayedRef: prior };
    // 운영의 content_report_target_reporter_uq와 같은 규칙: 같은 사람이 같은 후기를 두 번 신고하면 유일 위반이다
    if ([...this.reports.values()].some((x) => x.targetId === r.targetId && x.reporterAccountId === r.reporterAccountId)) {
      throw Object.assign(new Error('content_report_target_reporter_uq'), { code: '23505' });
    }
    this.reports.set(r.reportId, { ...r });
    if (hide) {
      this.takedowns.set(hide.takedown.takedownId, { ...hide.takedown });
      const review = this.reviews.get(r.targetId);
      if (review) this.reviews.set(r.targetId, { ...review, status: hide.status });
    }
    if (idem) this.#record(idem, r.reportId, r.createdAtMs);
    return {};
  }

  async findReportByTargetReporter(targetId: string, reporterAccountId: string): Promise<ReportRecord | undefined> {
    for (const r of this.reports.values()) if (r.targetId === targetId && r.reporterAccountId === reporterAccountId) return { ...r };
    return undefined;
  }

  async countReportsByReporterSince(reporterAccountId: string, sinceMs: number): Promise<number> {
    let n = 0;
    for (const r of this.reports.values()) if (r.reporterAccountId === reporterAccountId && r.createdAtMs >= sinceMs) n += 1;
    return n;
  }

  async reportsByTarget(targetId: string): Promise<readonly ReportRecord[]> {
    return [...this.reports.values()].filter((r) => r.targetId === targetId).sort((a, b) => a.createdAtMs - b.createdAtMs).map((r) => ({ ...r }));
  }

  async resolveReports(targetId: string, outcome: ReportRecord['outcome'], nowMs: number): Promise<void> {
    const purgeAtMs = nowMs + 365 * 24 * 60 * 60 * 1000;
    for (const [id, r] of this.reports) if (r.targetId === targetId) this.reports.set(id, { ...r, status: 'RESOLVED', ...(outcome ? { outcome } : {}), resolvedAtMs: nowMs, purgeAtMs });
  }

  async purgeExpiredReports(nowMs: number, limit: number): Promise<number> {
    const due = [...this.reports.entries()]
      .filter(([, r]) => r.status === 'RESOLVED' && r.purgeAtMs <= nowMs)
      .sort((a, b) => a[1].purgeAtMs - b[1].purgeAtMs || a[0].localeCompare(b[0]))
      .slice(0, limit);
    for (const [id] of due) this.reports.delete(id);
    return due.length;
  }

  async purgeTakedowns(nowMs: number, limit: number): Promise<number> {
    const passed = (atMs: number): boolean => {
      const end = new Date(atMs);
      end.setUTCFullYear(end.getUTCFullYear() + 3);
      return end.getTime() <= nowMs;
    };
    const due = [...this.takedowns.values()].filter((t) => {
      if (t.restoredAtMs !== undefined) return passed(Math.max(t.hiddenAtMs, t.restoredAtMs));
      const r = this.reviews.get(t.reviewId);
      return (!r || r.status === 'DELETED') && passed(Math.max(t.hiddenAtMs, r?.deletedAtMs ?? 0));
    });
    for (const t of due.slice(0, limit)) this.takedowns.delete(t.takedownId);
    return Math.min(due.length, limit);
  }

  async applyNoticeTakedown(i: { reviewIds: readonly string[]; noticeId: string; nowMs: number }): Promise<{ applied: number }> {
    let applied = 0;
    for (const reviewId of i.reviewIds) {
      const r = this.reviews.get(reviewId);
      if (!r || r.status === 'DELETED' || r.contentFingerprint === null) continue;
      const fingerprint = r.contentFingerprint;
      const already = [...this.takedowns.values()].some((t) => t.noticeId === i.noticeId && t.reviewId === reviewId && t.restoredAtMs === undefined);
      if (already) continue;
      const takedownId = randomUUID();
      this.reviews.set(reviewId, { ...r, status: 'HIDDEN', notice: undefined, noticeUntilMs: undefined, updatedAtMs: i.nowMs });
      this.takedowns.set(takedownId, { takedownId, noticeId: i.noticeId, reviewId, reason: 'NOTICE', contentFingerprint: fingerprint, hiddenAtMs: i.nowMs });
      this.hiddenFingerprints.add(fingerprint);
      applied += 1;
    }
    return { applied };
  }

  async visibleReviewsByAccount(accountId: string): Promise<readonly ReviewRecord[]> {
    return [...this.reviews.values()].filter((r) => r.accountId === accountId && r.status === 'VISIBLE').map((r) => ({ ...r }));
  }

  async activeNoticesByAuthor(accountId: string): Promise<readonly { noticeId: string; eventId: string }[]> {
    return [...this.takedowns.values()].flatMap((t) => {
      const r = this.reviews.get(t.reviewId);
      return t.reason === 'NOTICE' && t.restoredAtMs === undefined && t.noticeId !== undefined && r?.accountId === accountId ? [{ noticeId: t.noticeId, eventId: r.eventId }] : [];
    });
  }

  async hideSameAuthor(i: { noticeId: string; reviewIds: readonly string[]; nowMs: number }): Promise<number> {
    if (![...this.takedowns.values()].some((t) => t.noticeId === i.noticeId && t.reason === 'NOTICE' && t.restoredAtMs === undefined)) return 0;
    let hidden = 0;
    for (const reviewId of i.reviewIds) {
      const r = this.reviews.get(reviewId);
      if (!r || r.status !== 'VISIBLE' || r.contentFingerprint === null) continue;
      if ([...this.takedowns.values()].some((t) => t.noticeId === i.noticeId && t.reviewId === reviewId)) continue;
      const takedownId = randomUUID();
      this.takedowns.set(takedownId, { takedownId, noticeId: i.noticeId, reviewId, reason: 'SAME_AUTHOR', contentFingerprint: r.contentFingerprint, hiddenAtMs: i.nowMs });
      this.reviews.set(reviewId, { ...r, status: 'HIDDEN', notice: undefined, noticeUntilMs: undefined, updatedAtMs: i.nowMs });
      hidden += 1;
    }
    return hidden;
  }

  /** 그 계정의 후기를 상태와 관계없이 모두 파기 칸대로(바꾼 행 수) */
  #purgeAccount(accountId: string, nowMs: number): number {
    let purged = 0;
    for (const [id, r] of this.reviews) {
      if (r.accountId !== accountId) continue;
      this.reviews.set(id, purgedReview(r, nowMs));
      purged += 1;
    }
    for (const [id, row] of this.images) if (row.accountId === accountId && row.status !== 'DELETED') this.images.set(id, { ...row, status: 'DELETED', deletedAtMs: nowMs });
    return purged;
  }

  async purgeWithdrawnAccount(accountId: string, o: { nowMs: number; recheckAtMs: number }): Promise<number> {
    const purged = this.#purgeAccount(accountId, o.nowMs);
    // 같은 계정 예약이 있으면 늦은 예약 시각을 남긴다(만든 시각은 처음 값)
    const before = this.rechecks.get(accountId);
    this.rechecks.set(accountId, before ? { ...before, dueAtMs: Math.max(before.dueAtMs, o.recheckAtMs) } : { dueAtMs: o.recheckAtMs, createdAtMs: o.nowMs });
    return purged;
  }

  async runDueRechecks(nowMs: number, limit: number): Promise<{ accounts: number; purged: number }> {
    // 예약 시각 차례(docs/data.md §5.1 'ORDER BY due_at'), 예약 시각 정각도 때가 됐다
    const due = [...this.rechecks.entries()]
      .filter(([, v]) => v.dueAtMs <= nowMs)
      .sort((a, b) => a[1].dueAtMs - b[1].dueAtMs || a[0].localeCompare(b[0]))
      .slice(0, limit);
    let purged = 0;
    for (const [accountId] of due) {
      purged += this.#purgeAccount(accountId, nowMs);
      this.rechecks.delete(accountId);
    }
    return { accounts: due.length, purged };
  }

  async oldestOverdueRecheckMs(nowMs: number): Promise<number> {
    let oldest: number | undefined;
    for (const v of this.rechecks.values()) if (oldest === undefined || v.dueAtMs < oldest) oldest = v.dueAtMs;
    return oldest === undefined ? 0 : Math.max(0, nowMs - oldest);
  }

  async purgeHeldWithdrawal(accountId: string, o: { nowMs: number; recheckAtMs: number; limit: number }): Promise<{ purged: number; held: HeldWithdrawalRow[] } | undefined> {
    // 그 계정의 처리 안 한 탈퇴 보류 사건(업무 키 또는 Kafka 키가 그 계정, 글자 크기 무시)을 보류 행 ID 차례로 limit개까지.
    // 거른 뒤에 자른다. ID 차례는 PostgreSQL uuid 차례(소문자 16진 글자 차례)와 같다. eventKey가 없는 행도 처리하고 센다(다시 보기 N1)
    const held = this.heldEvents
      .filter((h) => h.topic === ACCOUNTS_WITHDRAWN && h.reprocessedAtMs === undefined && (h.businessKey.toLowerCase() === accountId || h.msgKey?.toLowerCase() === accountId))
      .sort((a, b) => {
        const x = a.id.toLowerCase();
        const y = b.id.toLowerCase();
        return x < y ? -1 : x > y ? 1 : 0;
      })
      .slice(0, o.limit);
    if (held.length === 0) return undefined;
    // 예약 먼저(늦은 쪽), 파기, 보류 행 다시 처리 표시(Drizzle은 한 트랜잭션)
    const before = this.rechecks.get(accountId);
    this.rechecks.set(accountId, before ? { ...before, dueAtMs: Math.max(before.dueAtMs, o.recheckAtMs) } : { dueAtMs: o.recheckAtMs, createdAtMs: o.nowMs });
    const purged = this.#purgeAccount(accountId, o.nowMs);
    for (const h of held) h.reprocessedAtMs = o.nowMs;
    return { purged, held: held.map((h) => ({ id: h.id, eventKey: h.eventKey })) };
  }

  async countLegacyRows(): Promise<number> {
    return [...this.reviews.values()].filter(isLegacyRow).length;
  }

  async purgeLegacyRows(o: { nowMs: number; limit: number; after?: string }): Promise<{ purged: number; last?: string }> {
    // id 차례(PostgreSQL uuid 차례는 소문자 16진 글자 차례와 같다)로 after보다 큰 이전 판 행을 limit개
    const rows = [...this.reviews.values()]
      .filter((r) => isLegacyRow(r) && (o.after === undefined || r.reviewId > o.after))
      .sort((a, b) => (a.reviewId < b.reviewId ? -1 : a.reviewId > b.reviewId ? 1 : 0))
      .slice(0, o.limit);
    for (const r of rows) {
      this.reviews.set(r.reviewId, purgedReview(r, o.nowMs));
      for (const [id, row] of this.images) if (row.reviewId === r.reviewId && row.status !== 'DELETED') this.images.set(id, { ...row, status: 'DELETED', deletedAtMs: o.nowMs });
    }
    const last = rows[rows.length - 1];
    return last ? { purged: rows.length, last: last.reviewId } : { purged: 0 };
  }

  async insertTakedown(t: TakedownRecord): Promise<void> {
    this.takedowns.set(t.takedownId, { ...t });
  }

  async takedownsByReview(reviewId: string): Promise<readonly TakedownRecord[]> {
    return [...this.takedowns.values()].filter((t) => t.reviewId === reviewId).map((t) => ({ ...t }));
  }

  async takedownsByNotice(noticeId: string): Promise<readonly TakedownRecord[]> {
    return [...this.takedowns.values()].filter((t) => t.noticeId === noticeId).map((t) => ({ ...t }));
  }

  async takedownsByFingerprints(fingerprints: readonly string[]): Promise<readonly TakedownRecord[]> {
    const set = new Set(fingerprints);
    return [...this.takedowns.values()].filter((t) => set.has(t.contentFingerprint)).map((t) => ({ ...t }));
  }

  async restoreTakedowns(reviewId: string, nowMs: number): Promise<void> {
    for (const [id, t] of this.takedowns) if (t.reviewId === reviewId && t.restoredAtMs === undefined) this.takedowns.set(id, { ...t, restoredAtMs: nowMs });
  }

  async addHiddenFingerprint(fingerprint: string, _noticeId: string | undefined, _nowMs: number): Promise<void> {
    this.hiddenFingerprints.add(fingerprint);
  }

  async removeHiddenFingerprint(fingerprint: string): Promise<void> {
    this.hiddenFingerprints.delete(fingerprint);
  }

  async hasHiddenFingerprint(fingerprint: string): Promise<boolean> {
    return this.hiddenFingerprints.has(fingerprint);
  }

  async hasActiveNoticeFingerprint(fingerprint: string): Promise<boolean> {
    return [...this.takedowns.values()].some((t) => t.reason === 'NOTICE' && t.restoredAtMs === undefined && t.contentFingerprint === fingerprint);
  }

  async moderate(reviewId: string, o: { status?: ReviewRecord['status']; notice?: ReviewRecord['notice']; noticeUntilMs?: number; takedown?: TakedownRecord; restoreTakedowns: boolean; removeFingerprint?: string; outcome: ReportRecord['outcome']; nowMs: number }): Promise<void> {
    if (o.status !== undefined) await this.updateReview(reviewId, { status: o.status, notice: o.notice, noticeUntilMs: o.noticeUntilMs, updatedAtMs: o.nowMs });
    if (o.takedown) await this.insertTakedown(o.takedown);
    if (o.restoreTakedowns) await this.restoreTakedowns(reviewId, o.nowMs);
    if (o.removeFingerprint) await this.removeHiddenFingerprint(o.removeFingerprint);
    await this.resolveReports(reviewId, o.outcome, o.nowMs);
  }

  async expireTemporaryBlocks(nowMs: number): Promise<number> {
    let n = 0;
    for (const [id, r] of this.reviews) {
      if (r.notice === 'RIGHTS_TEMP' && r.noticeUntilMs !== undefined && r.noticeUntilMs <= nowMs) {
        this.reviews.set(id, { ...r, status: 'VISIBLE', notice: undefined, noticeUntilMs: undefined, updatedAtMs: nowMs });
        n += 1;
      }
    }
    for (const [id, t] of this.takedowns) {
      if (t.reason === 'RIGHTS_TEMP' && t.restoredAtMs === undefined && t.endsAtMs !== undefined && t.endsAtMs <= nowMs) this.takedowns.set(id, { ...t, restoredAtMs: nowMs });
    }
    return n;
  }

  async imagesByReviews(reviewIds: readonly string[]): Promise<ReadonlyMap<string, readonly ReviewImageRecord[]>> {
    const wanted = new Set(reviewIds);
    const out = new Map<string, ReviewImageRecord[]>();
    for (const id of reviewIds) out.set(id, []);
    for (const row of this.images.values()) {
      if (row.reviewId === null || !wanted.has(row.reviewId)) continue;
      out.get(row.reviewId)!.push({ ...row });
    }
    for (const rows of out.values()) rows.sort((a, b) => a.sort - b.sort || a.imageId.localeCompare(b.imageId));
    return out;
  }

  async imageRowsByAccount(accountId: string): Promise<readonly ReviewImageRecord[]> {
    return [...this.images.values()].filter((r) => r.accountId === accountId).map((r) => ({ ...r }));
  }

  async imageRowsDueForCleanup(nowMs: number, limit: number): Promise<readonly ReviewImageRecord[]> {
    return [...this.images.values()]
      .filter((r) => r.status === 'DELETED' || (r.reviewId === null && r.status === 'READY' && r.createdAtMs <= nowMs - REVIEW_IMAGE_UNATTACHED_TTL_MS))
      .sort((a, b) => a.createdAtMs - b.createdAtMs || a.imageId.localeCompare(b.imageId))
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }

  async insertReviewImage(row: ReviewImageRecord): Promise<void> {
    this.images.set(row.imageId, { ...row });
  }

  async deleteImageRows(imageIds: readonly string[]): Promise<void> {
    for (const id of imageIds) this.images.delete(id);
  }

  /** 지금 후기 상태로 이 사진이 있어야 할 자리. 옮길 것이 없으면 undefined */
  #placeOf(row: ReviewImageRecord): ReviewImageLocation | undefined {
    const status = row.reviewId === null || row.status !== 'READY' ? undefined : this.reviews.get(row.reviewId)?.status;
    if (status !== 'HIDDEN' && status !== 'VISIBLE') return undefined;
    const to = status === 'HIDDEN' ? 'PRIVATE' : 'PUBLIC';
    return (row.location ?? 'PUBLIC') === to ? undefined : to;
  }

  async misplacedImages(limit: number): Promise<readonly string[]> {
    return [...this.images.values()]
      .filter((r) => this.#placeOf(r) !== undefined)
      .sort((a, b) => a.createdAtMs - b.createdAtMs || a.imageId.localeCompare(b.imageId))
      .slice(0, limit)
      .map((r) => r.imageId);
  }

  readonly #moving = new Set<string>();
  async moveImage(imageId: string, move: (row: ReviewImageRecord, to: ReviewImageLocation) => Promise<void>): Promise<boolean> {
    const row = this.images.get(imageId);
    const to = row && this.#placeOf(row);
    if (!row || !to || this.#moving.has(imageId)) return false;
    this.#moving.add(imageId);
    try {
      await move({ ...row }, to);
      this.images.set(imageId, { ...this.images.get(imageId)!, location: to });
      return true;
    } finally {
      this.#moving.delete(imageId);
    }
  }

  async beginImageUpload(accountId: string, nowMs: number, sinceMs: number, limit: number): Promise<boolean> {
    // 메모리 저장소는 한 스레드에서 세고 넣으므로 이 메서드 안에 await가 없으면 동시 호출도 한도 안으로 직렬화된다
    let n = 0;
    for (const attempt of this.uploadAttempts) if (attempt.accountId === accountId && attempt.atMs > sinceMs) n += 1;
    if (n >= limit) return false;
    this.uploadAttempts.push({ accountId, atMs: nowMs });
    return true;
  }

  async deleteUploadAttemptsBefore(beforeMs: number): Promise<number> {
    const before = this.uploadAttempts.length;
    for (let i = this.uploadAttempts.length - 1; i >= 0; i -= 1) if (this.uploadAttempts[i]!.atMs < beforeMs) this.uploadAttempts.splice(i, 1);
    return before - this.uploadAttempts.length;
  }

  #planAttach(reviewId: string, accountId: string, images: readonly ReviewImageAttach[]): { imageId: string; row: ReviewImageRecord; sort: number; alt: string }[] {
    const seen = new Set<string>();
    return images.map((i, sort) => {
      if (seen.has(i.imageId)) throw new Error('review-image-duplicate');
      seen.add(i.imageId);
      const row = this.images.get(i.imageId);
      if (!row || !reviewImageAttachable(row, accountId, reviewId)) throw new Error('review-image-not-attachable');
      return { imageId: i.imageId, row, sort, alt: i.alt ?? '' };
    });
  }

  #applyAttach(reviewId: string, planned: readonly { imageId: string; row: ReviewImageRecord; sort: number; alt: string }[], nowMs: number): void {
    for (const p of planned) {
      this.images.set(p.imageId, { ...p.row, reviewId, altText: p.alt, sort: p.sort, attachedAtMs: p.row.attachedAtMs ?? nowMs });
    }
  }

  /** 시험용: 한 후기의 신고 요약 */
  summaryOfReports(targetId: string): ReportSummary {
    const reports = [...this.reports.values()].filter((r) => r.targetId === targetId);
    const byCategory: Record<string, number> = {};
    for (const r of reports) byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
    return { total: reports.length, byCategory, reports };
  }
}

type Takedowns = Map<string, TakedownRecord>;

const isActive = (t: TakedownRecord): boolean => t.restoredAtMs === undefined;

/** 이 통보가 까닭(reason)으로 건, 아직 살아 있는 조치를 모두 푼다. 푼 조치를 돌려준다 */
function restoreOfNotice(takedowns: Takedowns, noticeId: string, reason: TakedownRecord['reason'], nowMs: number): TakedownRecord[] {
  const targets = [...takedowns].filter(([, t]) => t.noticeId === noticeId && t.reason === reason && isActive(t));
  for (const [id, t] of targets) takedowns.set(id, { ...t, restoredAtMs: nowMs });
  return targets.map(([, t]) => t);
}

const hasActiveNotice = (takedowns: Takedowns, fingerprint: string): boolean =>
  [...takedowns.values()].some((t) => t.reason === 'NOTICE' && isActive(t) && t.contentFingerprint === fingerprint);

/** 같은 내용으로 가린 조치 가운데 다른 통보가 받치지 않는 것을 푼다. 푼 수를 돌려준다 */
function restoreSameContent(takedowns: Takedowns, fingerprints: ReadonlySet<string>, nowMs: number): number {
  let restored = 0;
  for (const [id, t] of takedowns) {
    if (t.reason !== 'SAME_CONTENT' || !isActive(t) || !fingerprints.has(t.contentFingerprint)) continue;
    if (hasActiveNotice(takedowns, t.contentFingerprint)) continue;
    takedowns.set(id, { ...t, restoredAtMs: nowMs });
    restored += 1;
  }
  return restored;
}

/** 살아 있는 조치가 하나도 남지 않은 가린 후기를 다시 보이게 한다. 보이게 했으면 true */
function showIfUncovered(store: MemoryReviewStore, reviewId: string, nowMs: number): boolean {
  if ([...store.takedowns.values()].some((t) => t.reviewId === reviewId && isActive(t))) return false;
  const r = store.reviews.get(reviewId);
  if (!r || r.status !== 'HIDDEN') return false;
  store.reviews.set(reviewId, { ...r, status: 'VISIBLE', notice: undefined, noticeUntilMs: undefined, updatedAtMs: nowMs });
  return true;
}

/**
 * 통보 철회는 NoticeWithdrawStore 포트다. MemoryReviewStore 기본 클래스에 메서드로 두면
 * 시험 대역이 `override` 없이 같은 이름을 정의할 수 없어(tsc noImplicitOverride), prototype에 붙인다.
 */
function withdrawMemoryNotice(this: MemoryReviewStore, noticeId: string, nowMs: number): NoticeWithdrawResult {
  const direct = restoreOfNotice(this.takedowns, noticeId, 'NOTICE', nowMs);
  if (direct.length === 0) return { restored: 0, sameContentRestored: 0, fingerprintsCleared: 0 };
  const fingerprints = new Set(direct.map((t) => t.contentFingerprint));
  const sameContentRestored = restoreSameContent(this.takedowns, fingerprints, nowMs);
  const sameContent = [...this.takedowns.values()].filter((t) => fingerprints.has(t.contentFingerprint) && t.reason === 'SAME_CONTENT' && t.restoredAtMs === nowMs);
  const sameAuthor = restoreOfNotice(this.takedowns, noticeId, 'SAME_AUTHOR', nowMs);
  const affected = new Set([...direct, ...sameContent, ...sameAuthor].map((t) => t.reviewId));
  let restored = 0;
  for (const reviewId of affected) if (showIfUncovered(this, reviewId, nowMs)) restored += 1;
  let fingerprintsCleared = 0;
  for (const fp of fingerprints) if (!hasActiveNotice(this.takedowns, fp) && this.hiddenFingerprints.delete(fp)) fingerprintsCleared += 1;
  return { restored, sameContentRestored, fingerprintsCleared };
}
Object.assign(MemoryReviewStore.prototype, { withdrawNotice: withdrawMemoryNotice });
