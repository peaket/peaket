// 규칙 돌려 보기의 계산(docs/features/forensic-replay.md §3.3, FX-T26). 같은 입력으로 지금 규칙과 바꾼 규칙을 차례로 계산한다.
// 후보만 낸다. 끝난 사건과 견주기와 새로 걸린 묶음 고르기는 사건을 아는 ops-svc가 한다.
import { computeClusters, type CandidateCluster, type ClusterInput } from './cluster.js';
import { RULE_VERSION, ruleSetOf, withThresholds, type RuleThresholds } from './rules.js';

export interface RuleTrialOutput {
  eventId: string;
  snapshotVersion: number;
  ruleVersion: string;
  /** 지금 규칙의 결과 지문. 저장된 후보 계산의 지문과 다르면 견줄 수 없다 */
  baseFingerprint: string;
  baseCandidates: CandidateCluster[];
  changedCandidates: CandidateCluster[];
}

export function runRuleTrial(input: ClusterInput, changes: Partial<RuleThresholds>): RuleTrialOutput {
  const base = input.rules ?? ruleSetOf(RULE_VERSION);
  const now = computeClusters({ ...input, rules: base });
  const changed = computeClusters({ ...input, rules: withThresholds(base, changes) });
  return {
    eventId: input.eventId,
    snapshotVersion: input.snapshotVersion,
    ruleVersion: base.version,
    baseFingerprint: now.resultFingerprint,
    baseCandidates: now.clusters.filter((c) => c.candidate),
    changedCandidates: changed.clusters.filter((c) => c.candidate),
  };
}
