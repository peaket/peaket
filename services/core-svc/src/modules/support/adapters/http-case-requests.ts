// F-06-4 support → ops-svc CS 처리함 건 요청(asyncapi support.cases-requested 모양, R-T32 ④).
// ops의 내부 POST /internal/v1/cs-cases는 Kafka support.cases-requested 소비자와 같은 처리기(ReceiveCaseRequested)를 부른다.
// 조사관(assignee)은 계약의 Kafka 본문에 칸이 없어 이 내부 HTTP로만 싣는다(ops cases.controller 주석과 같은 결정).
// 건을 만들지 못해도 소명 접수는 유지해야 하므로 부르는 쪽(SupportAppeals)이 실패를 잡고 로그만 남긴다.
import { type ExternalHttpClient, ProblemError } from '@peaket/platform';
import type { CaseRequestInput, CaseRequests } from '../domain/ports.js';

const TIMEOUT_MS = 1_000;

const unavailable = () => new ProblemError({ type: 'case-link-unavailable', status: 503, title: 'CS 처리함 건을 만들 수 없습니다' });

export class HttpCaseRequests implements CaseRequests {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly token?: string,
  ) {}

  async request(i: CaseRequestInput): Promise<{ accepted: boolean; caseId?: string }> {
    let res: Response;
    try {
      res = await this.client.request({
        method: 'POST',
        path: '/internal/v1/cs-cases',
        headers: { 'content-type': 'application/json', ...(this.token ? { 'x-peaket-internal-token': this.token } : {}) },
        body: JSON.stringify({
          eventKey: i.eventKey,
          kind: i.kind,
          sourceId: i.sourceId,
          category: i.category,
          createdAt: new Date(i.createdAtMs).toISOString(),
          ...(i.assignee ? { assignee: i.assignee } : {}),
        }),
        timeoutCapMs: TIMEOUT_MS,
      });
    } catch {
      throw unavailable();
    }
    if (res.status !== 202) throw unavailable();
    const body = (await res.json().catch(() => ({}))) as { accepted?: unknown; caseId?: unknown };
    return {
      accepted: body.accepted === true,
      ...(typeof body.caseId === 'string' && body.caseId !== '' ? { caseId: body.caseId } : {}),
    };
  }
}
