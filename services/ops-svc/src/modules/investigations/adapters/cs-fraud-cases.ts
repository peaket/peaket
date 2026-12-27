// 조사 모듈과 CS 처리함(cases 모듈)을 잇는다: 되팔이 신고 건 확인과 이의 보상 건 열기(POL-046 ⑦, ADR-0619).
import type { CsCaseStore, ReceiveCaseRequested } from '../../cases/index.js';
import type { FraudCompensationCases, FraudInquiryReports } from '../domain/ports.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 신고가 접수된 문의 건의 유형. 문의 본문과 신고자는 읽지 않는다(ADR-0173) */
export class CsFraudInquiryReports implements FraudInquiryReports {
  constructor(private readonly cases: Pick<CsCaseStore, 'find'>) {}

  async publicPost(i: { reportCaseId: string; eventId: string }): Promise<{ inquiryType: string } | null> {
    if (!UUID.test(i.reportCaseId)) return null;
    const found = await this.cases.find(i.reportCaseId.toLowerCase());
    return found?.kind === 'INQUIRY' ? { inquiryType: found.category } : null;
  }
}

const REASON_TEXT = {
  NO_SEAT: '같은 좌석과 같은 등급의 남은 좌석이 없어 우선 구매를 줄 수 없습니다.',
  ENTRY_STARTED: '입장이 시작돼 우선 구매를 줄 수 없습니다.',
} as const;

/** 표마다 건 하나. 같은 사건·같은 표를 다시 열어도 처음 건을 돌려준다 */
export class CsFraudCompensationCases implements FraudCompensationCases {
  constructor(
    private readonly receive: () => Pick<ReceiveCaseRequested, 'handle'>,
    private readonly now: () => number,
  ) {}

  async open(i: Parameters<FraudCompensationCases['open']>[0]): Promise<{ caseId: string }> {
    const nowMs = this.now();
    const out = await this.receive().handle(
      {
        eventKey: `fraud-objection-compensation:${i.caseId}:${i.ticketId}`,
        kind: 'FRAUD_OBJECTION_COMPENSATION',
        sourceId: i.ticketId,
        category: i.reason,
        createdAt: new Date(nowMs).toISOString(),
        detail: `부정 예매 사건 ${i.caseId}에서 취소한 표의 이의가 인정됐습니다. ${REASON_TEXT[i.reason]} 이 표의 보상을 정해 주세요.`,
      },
      nowMs,
    );
    if (!out.case) throw new Error('이의 보상 건이 열리지 않았다');
    return { caseId: out.case.caseId };
  }
}
