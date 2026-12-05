// 공연예술통합전산망 1일 전송 하루 넘김을 CS 처리함 건(KOPIS_REPORT_FAILED)으로 여는 어댑터(F-07-16 G-2).
// 정본: docs/features/transfer-refund.md §7.1·d5 §7.6(기한 없음), docs/review/plans/F-07-16-g2.md §3.
// 같은 날짜·회차는 eventKey와 대상이 같아 ops-svc에서 한 건으로 모이고, 다른 날짜는 다른 건이다.
import { createHash } from 'node:crypto';
import { type Clock, type Database, type OutboxMessage, writeOutbox } from '@peaket/platform';
import { caseRequestOutbox } from '../../support/index.js';
import type { KopisOverdueCases } from '../domain/ports.js';

/** `kopis-report:${reportDate}:${eventId}`의 SHA-256 앞 16바이트를 UUID 꼴로. asyncapi CaseRequested.eventKey format uuid */
export function kopisReportCaseEventKey(reportDate: string, eventId: string): string {
  const h = createHash('sha256').update(`kopis-report:${reportDate}:${eventId}`).digest('hex').slice(0, 32).split('');
  // asyncapi format uuid가 버전 8·variant 10xx를 요구한다(zod uuid 정규식). 같은 입력은 같은 키다
  h[12] = '8';
  h[16] = ((Number.parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8).join('')}-${h.slice(8, 12).join('')}-${h.slice(12, 16).join('')}-${h.slice(16, 20).join('')}-${h.slice(20, 32).join('')}`;
}

/** CS 처리함 건 본문(순수). 날짜·회차 ID만 싣고 계정·결제 정보는 싣지 않는다 */
export function kopisReportCaseRequest(o: { reportDate: string; eventId: string; nowMs: number }): OutboxMessage {
  return caseRequestOutbox({
    eventKey: kopisReportCaseEventKey(o.reportDate, o.eventId),
    kind: 'KOPIS_REPORT_FAILED',
    sourceId: `${o.reportDate}:${o.eventId}`,
    category: 'REPORT_OVERDUE',
    followUp: false,
    createdAtMs: o.nowMs,
  });
}

export class OutboxKopisOverdueCases implements KopisOverdueCases {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  async raise(o: { reportDate: string; eventId: string }): Promise<void> {
    const message = kopisReportCaseRequest({ ...o, nowMs: this.clock.now() });
    await this.database.transaction(async (tx) => {
      await writeOutbox(tx, this.clock, [message]);
    });
  }
}
