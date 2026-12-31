// 규칙 돌려 보기의 감사 기록(docs/features/forensic-replay.md §6.4). 계정 목록은 넣지 않는다.
import type { CaseAuditRecord } from '../domain/ports.js';
import type { RuleTrialRecord } from '../domain/rule-trial.js';

type TrialAuditKind = 'FRAUD_RULE_TRIAL_STARTED' | 'FRAUD_RULE_TRIAL_FINISHED' | 'FRAUD_RULE_TRIAL_VERDICT';

export function trialAudit(recordType: TrialAuditKind, t: RuleTrialRecord, nowMs: number, extra: Record<string, unknown>): CaseAuditRecord {
  return {
    recordType,
    recordId: t.trialId,
    payload: { trialId: t.trialId, eventId: t.eventId, snapshotVersion: t.snapshotVersion, ruleVersion: t.ruleVersion, changes: t.changes, ...extra },
    nowMs,
  };
}
