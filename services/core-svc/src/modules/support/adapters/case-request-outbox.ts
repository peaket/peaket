// 문의 접수의 CS 처리함 건 요청을 Outbox 행으로 만든다(asyncapi support.cases-requested, CaseRequested).
// 값은 계약 모양 그대로의 JSON 바이트다(queue-svc의 CaseRequested와 같은 방식, Avro 인코더 이전).
// 키는 sourceId(문의 ID)라 같은 문의의 사건은 같은 파티션에 차례로 간다. 본문·제목·계정은 싣지 않는다.
import { CaseRequested } from '@peaket/contracts/asyncapi';
import type { OutboxMessage } from '@peaket/platform';
import type { InquiryCaseRequest } from '../domain/inquiry.js';

export const CASES_REQUESTED_TOPIC = 'support.cases-requested';

export function caseRequestOutbox(e: InquiryCaseRequest): OutboxMessage {
  const value = CaseRequested.parse({
    eventKey: e.eventKey,
    kind: e.kind,
    sourceId: e.sourceId,
    category: e.category,
    followUp: e.followUp,
    hold: false,
    createdAt: new Date(e.createdAtMs).toISOString(),
  });
  return { topic: CASES_REQUESTED_TOPIC, key: e.sourceId, payload: Buffer.from(JSON.stringify(value), 'utf8') };
}
