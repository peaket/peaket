// 규칙 돌려 보기의 저장소와 계산기 포트(ADR-0701).
import type { CaseAuditRecord, IdempotentWrite } from './ports.js';
import type { RuleThresholdChanges, RuleThresholds, RuleTrialClusterRecord, RuleTrialCounts, RuleTrialFailure, RuleTrialRecord, RuleTrialVerdict, TrialCandidate } from './rule-trial.js';

/** 이 회차에서 다른 시험이 돌고 있다. DB의 부분 고유 색인과 메모리 판이 같은 이름을 쓴다 */
export class RuleTrialInProgressError extends Error {}

export interface RuleTrialStore {
  /** 행·감사 기록·멱등 기록을 한 트랜잭션에 쓴다. 도는 시험이 있으면 RuleTrialInProgressError */
  create(t: RuleTrialRecord, o: { audit: CaseAuditRecord; idem?: IdempotentWrite; result: unknown }): Promise<{ replayed: boolean; result?: unknown }>;
  get(trialId: string): Promise<RuleTrialRecord | null>;
  /** 새것부터. 커서는 앞 쪽의 마지막 시험 번호다 */
  list(q: { eventId: string; cursor?: string; limit: number }): Promise<{ items: RuleTrialRecord[]; nextCursor: string | null }>;
  countSince(accountId: string, sinceMs: number): Promise<number>;
  hasRunning(eventId: string): Promise<boolean>;
  /** 기다리는 시험 하나를 잡는다. 어느 파드에서든 이미 도는 것이 있으면 null이다 */
  claim(nowMs: number): Promise<RuleTrialRecord | null>;
  /** 이 시각이나 그 전에 잡았는데 아직 끝나지 않은 시험 */
  claimedBefore(ms: number): Promise<RuleTrialRecord[]>;
  finish(trialId: string, r: { counts: RuleTrialCounts; rows: readonly Omit<RuleTrialClusterRecord, 'trialId' | 'createdCaseId' | 'verdict' | 'verdictAtMs'>[] }, nowMs: number, audit: CaseAuditRecord): Promise<void>;
  fail(trialId: string, reason: RuleTrialFailure, nowMs: number, audit: CaseAuditRecord): Promise<void>;
  clusters(trialId: string): Promise<RuleTrialClusterRecord[]>;
  getCluster(rowId: string): Promise<RuleTrialClusterRecord | null>;
  /** 확인 결과와 시험의 수를 함께 고친다 */
  setVerdict(i: { trialId: string; rowId: string; verdict: RuleTrialVerdict; actorId: string; nowMs: number; audit: CaseAuditRecord }): Promise<RuleTrialClusterRecord | null>;
}

export interface RuleTrialRunner {
  /** 배포된 규칙 판의 값 */
  rules(ruleVersion: string): Promise<RuleThresholds>;
  run(i: {
    eventId: string;
    snapshotVersion: number;
    frozenAtMs: number;
    saleStartMs: number;
    limitPerPerson?: number;
    ruleVersion: string;
    changes: RuleThresholdChanges;
  }): Promise<{ baseFingerprint: string; base: readonly TrialCandidate[]; changed: readonly TrialCandidate[] }>;
}
