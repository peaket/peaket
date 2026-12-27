// 접속기록 점검(OPS-275)의 포트: 이상 건 근거·실행 기록·지표 원천·점검자 목록(ADR-0405).
import type { AccessFindingRuleName, EvidenceSummary, PolicyRule } from './detect.js';

/** docs/data.md access_finding_evidence 한 행 */
export interface AccessFindingEvidence extends EvidenceSummary {
  readonly findingId: string;
  readonly rule: AccessFindingRuleName;
  readonly updatedAtMs: number;
}

export interface AccessFindingEvidenceStore {
  /** 없으면 넣고, 있으면 건수가 같거나 클 때만 바꾼다(누적 근거가 줄지 않는다) */
  upsertEvidence(e: AccessFindingEvidence): Promise<void>;
  evidenceOf(findingId: string): Promise<AccessFindingEvidence | undefined>;
  /** 이상 건이 있는가. 근거가 없을 때 '근거 없는 건'과 '없는 건'을 가른다(ADR-0617) */
  findingExists(findingId: string): Promise<boolean>;
}

export type AccessReviewRunner = 'CRONJOB' | 'IN_PROCESS';
export type AccessReviewRunResult = 'SUCCESS' | 'FAILURE' | 'SKIPPED';
export type AccessReviewRunReason = 'NO_REVIEWER' | 'CONFIG_INVALID' | 'ERROR';

/** docs/data.md access_review_run 한 행(하루 탐지 한 번) */
export interface AccessReviewRun {
  readonly runId: string;
  readonly runner: AccessReviewRunner;
  readonly result: AccessReviewRunResult;
  readonly reason?: AccessReviewRunReason;
  readonly period?: string;
  readonly findingsCreated: number;
  readonly findingsSkipped: number;
  /** 설정이 없어 돌리지 않은 규칙 */
  readonly rulesUnconfigured: readonly PolicyRule[];
  readonly startedAtMs: number;
  readonly finishedAtMs: number;
}

export interface AccessReviewRunStore {
  recordRun(run: AccessReviewRun): Promise<void>;
}

/** 살아 있는 ACCESS_REVIEWER 지정이 있는 활성 commander의 계정 ID(identity) */
export interface AccessReviewerDirectory {
  activeReviewers(): Promise<readonly string[]>;
}

/** 긁힐 때 내는 값(docs/observability.md §5 '접속기록 점검 신호') */
export interface AccessReviewSignalSnapshot {
  /** 말일(due_at)이 지났는데 완료되지 않은 점검이 있다 */
  readonly overdue: boolean;
  /** 규칙별 이상 건 수(전체·사후조치가 끝나지 않은 것) */
  readonly findings: readonly { readonly rule: AccessFindingRuleName; readonly total: number; readonly open: number }[];
  /** 실행 결과별 수 */
  readonly runs: Readonly<Record<AccessReviewRunResult, number>>;
  /** 마지막 성공 실행이 끝난 시각. 없으면 null */
  readonly lastSuccessAtMs: number | null;
  /** 접속기록 보존 끝 파기(admin_data_access_purge_run, 0056). 없으면 그 지표를 내지 않는다 */
  readonly purge?: {
    readonly runs: Readonly<Record<'SUCCESS' | 'FAILURE', number>>;
    /** 실제로 지운 행 수 합(드라이런은 0) */
    readonly purged: number;
    /** 마지막 성공 실행(드라이런 포함)이 끝난 시각. 없으면 null */
    readonly lastSuccessAtMs: number | null;
  };
}

export interface AccessReviewSignalSource {
  snapshot(nowMs: number): Promise<AccessReviewSignalSnapshot>;
}
