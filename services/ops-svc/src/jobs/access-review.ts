// 접속기록 하루 탐지 작업(F-06-5 OPS-275, FR-064, internal-management-plan §4.1~§4.3, ADR-0405).
// - 이번 달(KST) access_review 한 행을 만들거나 기존 행을 쓴다. window_from은 직전 점검의 window_to(없으면 그달 1일 00:00 KST),
//   window_to는 지금, due_at은 그달 말일 23:59:59 KST다.
// - 점검자는 identity의 살아 있는 ACCESS_REVIEWER 지정(활성 commander)에서 달마다 돌려 고른다(ADR-0405 결정 4).
//   점검자 목록 어댑터가 없는 시험·local만 옛 환경 값 PEAKET_ACCESS_REVIEW_REVIEWER를 쓴다. 고를 사람이 없으면 아무 행도 만들지 않는다.
// - admin_data_access에서 BULK_DOWNLOAD·REPEAT_DOWNLOAD와, 설정이 있으면 OFF_HOURS(근무 일정 밖)·OUTSIDE_IP(허용 IP 밖)를 찾는다.
//   조사 화면 행(FRAUD_CASE)에서는 OUT_OF_SCOPE·INV_CASE_VOLUME·INV_EXPORT_VOLUME을 찾는다(ADR-0578).
//   같은 점검·규칙·대상은 그달에 한 번만 만들고(0051 유일 색인), 근거(access_finding_evidence)는 날마다 누적 값으로 갱신한다.
// - 실행마다 access_review_run(SUCCESS·FAILURE·SKIPPED)을 남긴다. 지표는 상시 ops-svc 파드가 이 기록을 읽어 낸다.
// - 배포는 CronJob(deploy/jobs/access-review.yaml)이 일회 진입점 jobs/access-review-sweep.ts를 부른다.
//   PEAKET_ACCESS_REVIEW_RUNNER가 cronjob이 아니면(local·ci) main이 하루 1회 타이머로 켠다.
import { randomUUID } from 'node:crypto';
import type { PlatformLogger } from '@peaket/platform';
import {
  REPEAT_DOWNLOAD_WINDOW_MS,
  detectDownloadFindings,
  detectInvestigationFindings,
  detectPolicyFindings,
  pickReviewer,
  unconfiguredRules,
  type AccessFindingEvidenceStore,
  type AccessReviewPolicy,
  type AccessReviewRun,
  type AccessReviewRunReason,
  type AccessReviewRunResult,
  type AccessReviewRunStore,
  type AccessReviewRunner,
  type AccessReviewerDirectory,
  type DetectedFinding,
  type PolicyRule,
} from '../modules/access-review/index.js';
import { kstDate, type AdminDataAccessStore } from '../modules/audit/index.js';
import type { AccessReviewRecord } from '../modules/compliance/domain/access-review.js';
import type { AccessReviewStore } from '../modules/compliance/domain/ports.js';

const HOUR_MS = 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * HOUR_MS;

export const ACCESS_REVIEW_SWEEP_INTERVAL_MS = 24 * HOUR_MS;
export const ACCESS_REVIEW_SWEEP_FIRST_DELAY_MS = 60 * 1000;
export { BULK_DOWNLOAD_THRESHOLD, REPEAT_DOWNLOAD_COUNT, REPEAT_DOWNLOAD_WINDOW_MS, detectDownloadFindings, stableFilterKey } from '../modules/access-review/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AccessReviewSweepDeps {
  /** `admin_data_access` 읽기 면. 점검 구간의 행을 준다 */
  readonly access: Pick<AdminDataAccessStore, 'between'>;
  /** `access_review`·`access_finding` 저장소 */
  readonly records: Pick<AccessReviewStore, 'insertAccessReview' | 'listAccessReviews' | 'findingsOfReview' | 'insertAccessFinding' | 'advanceAccessReviewWindow'>;
  /** 살아 있는 ACCESS_REVIEWER 지정(identity). 있으면 reviewerId를 쓰지 않는다 */
  readonly reviewers?: AccessReviewerDirectory;
  /** 점검자 목록이 없는 시험·local의 고정 점검자(PEAKET_ACCESS_REVIEW_REVIEWER) */
  readonly reviewerId?: string | undefined;
  /** 근무 일정·허용 IP. 없거나 값이 빈 규칙은 돌리지 않는다 */
  readonly policy?: AccessReviewPolicy;
  /** 이상 건 근거(access_finding_evidence). 없으면 근거를 남기지 않는다 */
  readonly evidence?: AccessFindingEvidenceStore;
  /** 실행 기록(access_review_run). 없으면 남기지 않는다 */
  readonly runs?: AccessReviewRunStore;
  readonly runner?: AccessReviewRunner;
  readonly logger: PlatformLogger;
  readonly intervalMs?: number;
  /** 앱 안 타이머의 첫 실행까지(기본 1분) */
  readonly firstDelayMs?: number;
}

export interface AccessReviewSweepRun {
  readonly result: AccessReviewRunResult;
  readonly period: string | null;
  readonly reviewId: string | null;
  readonly createdReview: boolean;
  readonly findingsCreated: number;
  readonly findingsSkipped: number;
  readonly rulesUnconfigured: readonly PolicyRule[];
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

class NoReviewer extends Error {}

export class AccessReviewSweepJob {
  #timer: ReturnType<typeof setInterval> | undefined;
  #first: ReturnType<typeof setTimeout> | undefined;
  #warnedNoReviewer = false;

  constructor(private readonly d: AccessReviewSweepDeps) {}

  /** 시작 1분 뒤 한 번, 그 뒤로 하루마다 돈다(첫 실행을 하루 미루면 그동안 26시간 무성공 경보가 난다) */
  start(): void {
    if (this.#timer) return;
    const tick = () => void this.runOnce(Date.now()).catch((err: unknown) => this.d.logger.warn({ err }, '접속기록 하루 탐지 작업 실패'));
    this.#first = setTimeout(tick, this.d.firstDelayMs ?? ACCESS_REVIEW_SWEEP_FIRST_DELAY_MS);
    this.#first.unref?.();
    this.#timer = setInterval(tick, this.d.intervalMs ?? ACCESS_REVIEW_SWEEP_INTERVAL_MS);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#first) clearTimeout(this.#first);
    if (this.#timer) clearInterval(this.#timer);
    this.#first = undefined;
    this.#timer = undefined;
  }

  /**
   * 한 바퀴. 점검자가 없으면 아무 것도 만들지 않고 SKIPPED다. 실패하면 FAILURE를 남기고 오류를 다시 던진다.
   * 실행 기록 쓰기 자체의 실패는 탐지 결과를 되돌리지 않는다(경고만 남기고, 26시간 무성공 경보가 잡는다).
   */
  async runOnce(nowMs: number): Promise<AccessReviewSweepRun> {
    const rulesUnconfigured = unconfiguredRules(this.d.policy);
    let out: AccessReviewSweepRun;
    try {
      out = await this.#sweep(nowMs, rulesUnconfigured);
    } catch (err) {
      if (err instanceof NoReviewer) {
        out = { result: 'SKIPPED', period: null, reviewId: null, createdReview: false, findingsCreated: 0, findingsSkipped: 0, rulesUnconfigured };
        await this.#record(nowMs, out, 'NO_REVIEWER');
        return out;
      }
      await this.#record(nowMs, { result: 'FAILURE', period: null, reviewId: null, createdReview: false, findingsCreated: 0, findingsSkipped: 0, rulesUnconfigured }, 'ERROR');
      throw err;
    }
    await this.#record(nowMs, out);
    return out;
  }

  async #sweep(nowMs: number, rulesUnconfigured: readonly PolicyRule[]): Promise<AccessReviewSweepRun> {
    const period = `${kstDate(nowMs).slice(0, 7)}`;
    const { review, created: createdReview } = await this.#reviewOf(period, nowMs);
    // 하루 탐지는 이번 점검 구간의 시작부터 지금까지 읽는다(근거가 누적 값이 된다).
    // 경계를 걸친 REPEAT_DOWNLOAD를 놓치지 않게 24시간 앞부터 읽되, finding은 세 번째 행이 window_from 이후일 때만 만든다.
    const rows = await this.d.access.between(review.windowFromMs - REPEAT_DOWNLOAD_WINDOW_MS, Math.max(review.windowToMs, nowMs));
    const detected: DetectedFinding[] = [
      ...detectDownloadFindings(rows, { windowFromMs: review.windowFromMs }),
      ...detectInvestigationFindings(rows, { windowFromMs: review.windowFromMs }),
      ...detectPolicyFindings(rows, { windowFromMs: review.windowFromMs, schedule: this.d.policy?.schedule ?? null, networks: this.d.policy?.networks ?? null }),
    ];
    const existing = await this.d.records.findingsOfReview(review.reviewId);
    let findingsCreated = 0;
    let findingsSkipped = 0;
    for (const finding of detected) {
      // 같은 점검·규칙·대상이면 그 달에는 한 번만 만든다. 매일 같은 접근을 다시 세어 중복을 쌓지 않는다(근거만 갱신).
      const same = existing.find((f) => f.rule === finding.rule && f.subjectAccountId === finding.subjectAccountId);
      let findingId = same?.findingId;
      if (findingId) {
        findingsSkipped++;
      } else {
        findingId = randomUUID();
        await this.d.records.insertAccessFinding({
          findingId,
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
      await this.d.evidence?.upsertEvidence({ findingId, rule: finding.rule, ...finding.evidence, updatedAtMs: nowMs });
    }
    // 다음 실행·다음 달 점검은 이번에 읽은 끝부터 본다(같은 구간을 다시 훑어 중복 finding을 만들지 않는다).
    await this.d.records.advanceAccessReviewWindow(review.reviewId, nowMs);
    return { result: 'SUCCESS', period, reviewId: review.reviewId, createdReview, findingsCreated, findingsSkipped, rulesUnconfigured };
  }

  async #reviewerOf(period: string): Promise<string> {
    const picked = this.d.reviewers ? pickReviewer(await this.d.reviewers.activeReviewers(), period) : this.d.reviewerId?.trim();
    if (!picked || !UUID.test(picked)) {
      this.#warnNoReviewer();
      throw new NoReviewer();
    }
    return picked;
  }

  async #reviewOf(period: string, nowMs: number): Promise<{ review: AccessReviewRecord; created: boolean }> {
    const current = (await this.d.records.listAccessReviews({ period }))[0];
    if (current) return { review: current, created: false };

    const reviewerId = await this.#reviewerOf(period);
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

  async #record(nowMs: number, out: AccessReviewSweepRun, reason?: AccessReviewRunReason): Promise<void> {
    if (!this.d.runs) return;
    const run: AccessReviewRun = {
      runId: randomUUID(),
      runner: this.d.runner ?? 'IN_PROCESS',
      result: out.result,
      ...(reason ? { reason } : {}),
      ...(out.period ? { period: out.period } : {}),
      findingsCreated: out.findingsCreated,
      findingsSkipped: out.findingsSkipped,
      rulesUnconfigured: out.rulesUnconfigured,
      // 한 바퀴의 기준 시각(작업 시계)으로 남긴다. 실제 걸린 시간은 로그·CronJob 기록이 본다
      startedAtMs: nowMs,
      finishedAtMs: nowMs,
    };
    try {
      await this.d.runs.recordRun(run);
    } catch (err) {
      this.d.logger.warn({ err }, '접속기록 하루 탐지 실행 기록을 남기지 못했다');
    }
  }

  #warnNoReviewer(): void {
    if (this.#warnedNoReviewer) return;
    this.#warnedNoReviewer = true;
    this.d.logger.warn(
      { env: 'PEAKET_ACCESS_REVIEW_REVIEWER' },
      this.d.reviewers
        ? '살아 있는 ACCESS_REVIEWER 지정(활성 commander)이 없어 접속기록 점검·이상 건을 만들지 않는다'
        : 'PEAKET_ACCESS_REVIEW_REVIEWER가 없거나 UUID가 아니라 접속기록 점검·이상 건을 만들지 않는다',
    );
  }
}

/** 그달의 1일 00:00 KST와 말일 23:59:59 KST(시험·확인용) */
export function accessReviewPeriodBounds(period: string): { readonly periodStartMs: number; readonly dueAtMs: number } {
  return { periodStartMs: kstMonthStartMs(period), dueAtMs: kstMonthDueAtMs(period) };
}
