// 유스케이스: 이상 건 근거 읽기(OPS-275 ⑯, openapi getOpsComplianceAccessFindingEvidence, ADR-0405 결정 3).
// commander만 본다(접속기록 점검은 commander의 일, control-tower §9 FR-064). 받는 층의 RolesGuard가 먼저 막고 여기서 한 번 더 본다.
import type { AccessFindingEvidence, AccessFindingEvidenceStore } from '../domain/ports.js';

export class AccessReviewProblem extends Error {
  constructor(
    readonly type: string,
    readonly status: number,
    readonly title: string,
  ) {
    super(title);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class AccessFindingEvidenceQuery {
  constructor(private readonly store: AccessFindingEvidenceStore) {}

  async get(actorRole: string | undefined, findingId: string): Promise<AccessFindingEvidence> {
    if (actorRole !== 'commander') throw new AccessReviewProblem('access-review-forbidden', 403, '접속기록 점검은 commander만 볼 수 있습니다');
    // UUID가 아닌 ID는 DB에 묻지 않는다(없는 것과 같다)
    const id = UUID.test(findingId) ? findingId.toLowerCase() : undefined;
    const evidence = id ? await this.store.evidenceOf(id) : undefined;
    if (evidence) return evidence;
    if (id && (await this.store.findingExists(id))) throw new AccessReviewProblem('access-finding-evidence-not-recorded', 404, '자동 탐지 근거가 없는 이상 건입니다');
    throw new AccessReviewProblem('not-found', 404, '찾을 수 없습니다');
  }
}
