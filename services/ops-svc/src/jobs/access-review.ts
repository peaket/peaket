// 접속기록 하루 탐지 작업(F-06-5 OPS-275, FR-064, internal-management-plan §4.1~§4.3).
// - 이번 달(KST) access_review 한 행을 만들거나 기존 행을 쓴다. window_from은 직전 점검의 window_to(없으면 그달 1일 00:00 KST),
//   window_to는 지금, due_at은 그달 말일 23:59:59 KST다.
// - admin_data_access의 DOWNLOAD 행에서 BULK_DOWNLOAD(한 번에 1만 건 이상)와
//   REPEAT_DOWNLOAD(같은 관리 계정·회차·대상 종류·거른 조건이 24시간 안 3회 이상)를 찾아 access_finding을 만든다.
//   같은 점검·규칙·대상·탐지일(KST)이 이미 있으면 다시 넣지 않는다. reason은 비워 둔다(사람이 점검에서 채운다).
// - PEAKET_ACCESS_REVIEW_REVIEWER가 없거나 UUID가 아니면 아무 것도 만들지 않고 경고만 남긴다(운영 전 지정, T4).
// - 배포 CronJob은 만들지 않는다. main이 하루 1회 setInterval로 켜고 종료 때 끈다(T4에서 CronJob으로 옮긴다).
import { randomUUID } from 'node:crypto';
import type { PlatformLogger } from '@peaket/platform';
import { kstDate, type AdminDataAccessRow, type AdminDataAccessStore } from '../modules/audit/index.js';
import type { AccessFindingRule, AccessReviewRecord } from '../modules/compliance/domain/access-review.js';
import type { AccessReviewStore } from '../modules/compliance/domain/ports.js';

const HOUR_MS = 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * HOUR_MS;

export const ACCESS_REVIEW_SWEEP_INTERVAL_MS = 24 * HOUR_MS;
export const BULK_DOWNLOAD_THRESHOLD = 10_000;
export const REPEAT_DOWNLOAD_COUNT = 3;
export const REPEAT_DOWNLOAD_WINDOW_MS = 24 * HOUR_MS;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DetectedDownloadRule = Extract<AccessFindingRule, 'BULK_DOWNLOAD' | 'REPEAT_DOWNLOAD'>;

export interface DetectedDownloadFinding {
  readonly rule: DetectedDownloadRule;
  readonly subjectAccountId: string;
}

export interface AccessReviewSweepDeps {
  /** `admin_data_access` 읽기 면. 점검 구간의 행을 준다 */
  readonly access: Pick<AdminDataAccessStore, 'between'>;
  /** `access_review`·`access_finding` 저장소 */
  readonly records: Pick<AccessReviewStore, 'insertAccessReview' | 'listAccessReviews' | 'findingsOfReview' | 'insertAccessFinding' | 'advanceAccessReviewWindow'>;
  /** 개인정보 보호책임자가 지정한 commander(PEAKET_ACCESS_REVIEW_REVIEWER). 없으면 아무 것도 만들지 않는다 */
  readonly reviewerId: string | undefined;
  readonly logger: PlatformLogger;
  readonly intervalMs?: number;
}

export interface AccessReviewSweepRun {
  readonly period: string | null;
  readonly reviewId: string | null;
  readonly createdReview: boolean;
  readonly findingsCreated: number;
  readonly findingsSkipped: number;
}

/** 그달 1일 00:00 KST */
function kstMonthStartMs(period: string): number {
  const [year, month] = period.split('-').map(Number) as [number, number];
  return Date.UTC(year, month - 1, 1) - KST_OFFSET_MS;
}

/** 그달 말일 23:59:59 KST */
function kstMonthDueAtMs(period: string): number {
  const [year, month] = period.split('-').map(Number) as [number, number];
  return Date.UTC(year, month, 1) - KST_OFFSET_MS - 1_000;
}

const stableValue = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(stableValue);
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map((k) => [k, stableValue((v as Record<string, unknown>)[k])]));
  return v;
};

/** 같은 거른 조건인지 가르는 키. JSONB가 키 순서를 바꿔도 같은 값이 된다 */
export function stableFilterKey(filter: Record<string, unknown>): string {
  return JSON.stringify(stableValue(filter));
}

/**
 * 점검 구간의 DOWNLOAD 행에서 규칙별 대상 관리 계정을 찾는다.
 * BULK_DOWNLOAD는 행 하나의 targetCount가 1만 이상, REPEAT_DOWNLOAD는 같은 조합이 24시간 안 3회 이상이다.
 */
export function detectDownloadFindings(
  rows: readonly AdminDataAccessRow[],
  o: { readonly windowFromMs?: number } = {},
): readonly DetectedDownloadFinding[] {
  const bulk = new Set<string>();
  const groups = new Map<string, { adminAccountId: string; times: number[] }>();
  for (const row of rows) {
    if (row.action !== 'DOWNLOAD') continue;
    // BULK는 그 행 자체가 이번 점검 구간에 들어야 한다. REPEAT는 24시간 앞을 더 읽어 경계를 걸친 묶음을 세되,
    // 세 번째(묶음을 완성한) 행이 이번 구간에 들어야 finding을 만든다.
    const inWindow = o.windowFromMs === undefined || row.occurredAtMs >= o.windowFromMs;
    if (inWindow && row.targetCount >= BULK_DOWNLOAD_THRESHOLD) bulk.add(row.adminAccountId);
    const key = `${row.adminAccountId}\u0000${row.eventId ?? ''}\u0000${row.targetKind}\u0000${stableFilterKey(row.filter)}`;
    const group = groups.get(key) ?? { adminAccountId: row.adminAccountId, times: [] };
    group.times.push(row.occurredAtMs);
    groups.set(key, group);
  }
  const repeat = new Set<string>();
  for (const group of groups.values()) {
    group.times.sort((a, b) => a - b);
    for (let i = 0; i + REPEAT_DOWNLOAD_COUNT - 1 < group.times.length; i++) {
      const first = group.times[i]!;
      const last = group.times[i + REPEAT_DOWNLOAD_COUNT - 1]!;
      if (last - first <= REPEAT_DOWNLOAD_WINDOW_MS && (o.windowFromMs === undefined || last >= o.windowFromMs)) {
        repeat.add(group.adminAccountId);
        break;
      }
    }
  }
  const out: DetectedDownloadFinding[] = [];
  for (const subjectAccountId of [...bulk].sort()) out.push({ rule: 'BULK_DOWNLOAD', subjectAccountId });
  for (const subjectAccountId of [...repeat].sort()) out.push({ rule: 'REPEAT_DOWNLOAD', subjectAccountId });
  return out;
}

export class AccessReviewSweepJob {
  #timer: ReturnType<typeof setInterval> | undefined;
  #warnedNoReviewer = false;

  constructor(private readonly d: AccessReviewSweepDeps) {}

  start(): void {
    if (this.#timer) return;
    this.#warnNoReviewer();
    this.#timer = setInterval(() => {
      void this.runOnce(Date.now()).catch((err: unknown) => this.d.logger.warn({ err }, '접속기록 하루 탐지 작업 실패'));
    }, this.d.intervalMs ?? ACCESS_REVIEW_SWEEP_INTERVAL_MS);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** 한 바퀴. reviewer가 없거나 잘못이면 아무 것도 만들지 않고 0건을 돌려준다 */
  async runOnce(nowMs: number): Promise<AccessReviewSweepRun> {
    const reviewerId = this.d.reviewerId?.trim();
    if (!reviewerId || !UUID.test(reviewerId)) {
      this.#warnNoReviewer();
      return { period: null, reviewId: null, createdReview: false, findingsCreated: 0, findingsSkipped: 0 };
    }

    const period = `${kstDate(nowMs).slice(0, 7)}`;
    const { review, created: createdReview } = await this.#reviewOf(period, reviewerId, nowMs);
    // 하루 탐지는 이번 점검 구간의 시작부터 지금까지 읽는다. 점검 행의 window_to는 만들 때의 시각으로 남는다
    // 경계를 걸친 REPEAT_DOWNLOAD를 놓치지 않게 24시간 앞부터 읽되, finding은 세 번째 행이 window_from 이후일 때만 만든다.
    const rows = await this.d.access.between(review.windowFromMs - REPEAT_DOWNLOAD_WINDOW_MS, Math.max(review.windowToMs, nowMs));
    const detected = detectDownloadFindings(rows, { windowFromMs: review.windowFromMs });
    const existing = await this.d.records.findingsOfReview(review.reviewId);
    let findingsCreated = 0;
    let findingsSkipped = 0;
    for (const finding of detected) {
      // 같은 점검·규칙·대상이면 그 달에는 한 번만 만든다. 매일 같은 내려받기를 다시 세어 중복을 쌓지 않는다.
      const duplicate = existing.some((f) => f.rule === finding.rule && f.subjectAccountId === finding.subjectAccountId);
      if (duplicate) {
        findingsSkipped++;
        continue;
      }
      await this.d.records.insertAccessFinding({
        findingId: randomUUID(),
        reviewId: review.reviewId,
        rule: finding.rule,
        subjectAccountId: finding.subjectAccountId,
        detectedAtMs: nowMs,
        selfReviewDemo: false,
        version: 1,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
      findingsCreated++;
    }
    // 다음 실행·다음 달 점검은 이번에 읽은 끝부터 본다(같은 구간을 다시 훑어 중복 finding을 만들지 않는다).
    await this.d.records.advanceAccessReviewWindow(review.reviewId, nowMs);
    return { period, reviewId: review.reviewId, createdReview, findingsCreated, findingsSkipped };
  }

  async #reviewOf(period: string, reviewerId: string, nowMs: number): Promise<{ review: AccessReviewRecord; created: boolean }> {
    const current = (await this.d.records.listAccessReviews({ period }))[0];
    if (current) return { review: current, created: false };

    const previous = (await this.d.records.listAccessReviews({})).find((r) => r.period < period);
    const candidate: AccessReviewRecord = {
      reviewId: randomUUID(),
      period,
      windowFromMs: previous?.windowToMs ?? kstMonthStartMs(period),
      windowToMs: nowMs,
      reviewerId,
      dueAtMs: kstMonthDueAtMs(period),
      version: 1,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    try {
      await this.d.records.insertAccessReview(candidate);
      return { review: candidate, created: true };
    } catch (err) {
      // 다른 파드가 같은 달 행을 먼저 넣었을 수 있다. 있으면 그 행을 쓴다.
      const raced = (await this.d.records.listAccessReviews({ period }))[0];
      if (raced) return { review: raced, created: false };
      throw err;
    }
  }

  #warnNoReviewer(): void {
    if (this.#warnedNoReviewer) return;
    this.#warnedNoReviewer = true;
    this.d.logger.warn(
      { env: 'PEAKET_ACCESS_REVIEW_REVIEWER' },
      'PEAKET_ACCESS_REVIEW_REVIEWER가 없거나 UUID가 아니라 접속기록 점검·이상 건을 만들지 않는다',
    );
  }
}

/** 그달의 1일 00:00 KST와 말일 23:59:59 KST(시험·확인용) */
export function accessReviewPeriodBounds(period: string): { readonly periodStartMs: number; readonly dueAtMs: number } {
  return { periodStartMs: kstMonthStartMs(period), dueAtMs: kstMonthDueAtMs(period) };
}
