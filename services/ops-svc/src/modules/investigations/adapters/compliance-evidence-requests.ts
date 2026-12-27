// 증거 묶음의 기관 제출과 법정 자료 요청(compliance 모듈)을 잇는다(forensic-replay §6.7.7, control-tower §9, ADR-0619).
import type { DataItemKind, DataRequests } from '../../compliance/index.js';
import type { DataRequestScope } from '../domain/fraud-evidence.js';
import { problem } from '../domain/investigation.js';
import type { EvidenceDataRequests } from '../domain/ports.js';

/** 조사 기록으로 채울 수 있는 항목. 구매자 정보와 회원 정보는 운영 DB에서 뽑는 자료 추출만 만든다 */
const ITEM: Readonly<Partial<Record<DataItemKind, DataRequestScope['items'][number]>>> = { BOOKINGS: 'PURCHASE', ACCESS_LOGS: 'ACCESS_LOG', POSTS: 'POST' };

export class ComplianceEvidenceRequests implements EvidenceDataRequests {
  constructor(
    private readonly requests: () => Pick<DataRequests, 'evidenceScope' | 'attachEvidence'>,
    private readonly now: () => number,
  ) {}

  async approvedScope(i: { dataRequestId: string; eventId: string }): Promise<DataRequestScope | null> {
    const answer = await this.requests()
      .evidenceScope(i.dataRequestId)
      .catch(() => {
        throw problem('dependency-unavailable', 503, '기관 요청의 대상자를 확인하지 못했습니다');
      });
    if (answer.kind === 'NOT_FOUND') return null;
    if (answer.kind === 'NOT_APPROVED') throw problem('data-request-not-approved', 409, `증거 묶음으로 내기로 승인한 기관 요청이 아닙니다(지금 ${answer.status})`);
    const { request, period } = answer;
    const items = answer.dataItems.map((k) => ITEM[k]);
    // 일부 항목이 빠진 파일을 붙이면 요청이 끝난 것이 되어 나머지를 낼 수 없다
    if (items.some((x) => x === undefined)) throw problem('data-request-scope-invalid', 422, '구매자 정보나 회원 정보가 든 요청은 증거 묶음으로 낼 수 없습니다');
    // 통신사실확인자료(CDR)의 법원 허가와 통신이용자정보의 영장은 그 자료에만 미친다. 연결 값·행동 요약까지 여는 것은 자료 제출(REPORT)의 영장뿐이다
    const warrant = request.kind === 'REPORT' && request.checklist.courtWarrantAttached;
    return {
      dataRequestId: request.requestId,
      // 자료 요청에는 회차 칸이 없다. 같은 회차인지는 대상자가 이 회차의 사건 계정과 겹치는지로 본다(EvidenceBundles.export)
      eventId: i.eventId,
      status: 'APPROVED',
      warrant,
      legalBasis: warrant ? 'WARRANT' : request.kind === 'REPORT' && request.requester === 'AGENCY' ? 'PERFORMANCE_ACT' : 'OTHER',
      items: items as DataRequestScope['items'],
      fromMs: period.fromMs ?? 0,
      // 요청의 끝은 그 시각을 넣지 않고, 조사 범위의 끝은 넣는다
      toMs: period.toMs !== undefined ? period.toMs - 1 : this.now(),
      accountIds: answer.accountIds,
    };
  }

  async attachSubmission(i: Parameters<EvidenceDataRequests['attachSubmission']>[0]): Promise<{ documentId: string; status: string }> {
    if (i.document.mediaType !== 'text/csv') throw problem('dependency-unavailable', 503, '제출 파일 형식이 올바르지 않습니다');
    const { documentId } = await this.requests().attachEvidence(i.dataRequestId, { bytes: i.document.bytes, mediaType: 'text/csv' });
    return { documentId, status: 'EXTRACTED' };
  }
}
