// 시험·local용 메모리 저장소: 이상 건 근거와 하루 탐지 실행 기록(OPS-275). 운영은 DrizzleAccessReviewStore다.
import type { AccessFindingEvidence, AccessFindingEvidenceStore, AccessReviewRun, AccessReviewRunStore } from '../domain/ports.js';

export class MemoryAccessReviewStore implements AccessFindingEvidenceStore, AccessReviewRunStore {
  readonly evidence = new Map<string, AccessFindingEvidence>();
  /** 사람이 올려 근거가 없는 이상 건 */
  readonly findingsWithoutEvidence = new Set<string>();
  readonly runs: AccessReviewRun[] = [];

  async upsertEvidence(e: AccessFindingEvidence): Promise<void> {
    const cur = this.evidence.get(e.findingId);
    // DB와 같은 규칙: 건수가 같거나 클 때만 바꾼다
    if (cur && e.accessCount < cur.accessCount) return;
    this.evidence.set(e.findingId, { ...e, accessIds: [...e.accessIds], kstHours: [...e.kstHours], sourceNetworks: [...e.sourceNetworks] });
  }

  async evidenceOf(findingId: string): Promise<AccessFindingEvidence | undefined> {
    return this.evidence.get(findingId);
  }

  async findingExists(findingId: string): Promise<boolean> {
    return this.evidence.has(findingId) || this.findingsWithoutEvidence.has(findingId);
  }

  async recordRun(run: AccessReviewRun): Promise<void> {
    this.runs.push({ ...run, rulesUnconfigured: [...run.rulesUnconfigured] });
  }
}
