// F-04-15 support 닫힌 대역. 실제 대상(예매 제한·양도 회수·ops 내부·주문 확인)이 없을 때 쓴다.
import { ProblemError } from '@peaket/platform';
import type { AppealKind } from '../domain/appeal.js';
import type { AppealTargets, CaseRequestInput, CaseRequests, FraudCaseAppeals, InquiryOrders, InquiryReplyNotifier, MerchInquiryOrders } from '../domain/ports.js';

export class UnavailableFraudCaseAppeals implements FraudCaseAppeals {
  async submit(_i?: unknown): Promise<never> {
    throw new ProblemError({ type: 'investigation-link-unavailable', status: 503, title: '조사 사건 연결을 쓸 수 없습니다' });
  }
}

export class UnavailableAppealTargets implements AppealTargets {
  async submit(_i: { appealId: string; kind: AppealKind; targetId: string; accountId: string; submittedAt: string }): Promise<{ result: 'UNAVAILABLE' }> {
    return { result: 'UNAVAILABLE' };
  }
}

/** CS 건 생산자가 조립되기 전(local·ci 단위 시험). 소명 접수는 그대로이고 건만 만들지 않는다 */
export class UnavailableCaseRequests implements CaseRequests {
  async request(_i: CaseRequestInput): Promise<{ accepted: false }> {
    return { accepted: false };
  }
}

/** purchase-svc 내부 주문 조회가 붙기 전. 관련 주문을 붙인 접수는 503으로 닫는다(ASVS 16.5.3). */
export class UnavailableInquiryOrders implements InquiryOrders {
  async resolve(_accountId: string, _orderRef: string): Promise<never> {
    throw new ProblemError({ type: 'order-lookup-unavailable', status: 503, title: '관련 주문을 확인할 수 없습니다' });
  }

  async resolveMany(_accountId: string, _orderRefs: readonly string[]): Promise<never> {
    throw new ProblemError({ type: 'order-lookup-unavailable', status: 503, title: '관련 주문을 확인할 수 없습니다' });
  }
}

/**
 * 굿즈 주문 확인이 붙기 전(메모리 단위 시험). 티켓 주문 확인을 막지 않도록 던지지 않고 '없음'으로 답한다.
 * 운영 database 조립은 DrizzleMerchInquiryOrders를 늘 끼운다.
 */
export class UnavailableMerchInquiryOrders implements MerchInquiryOrders {
  async resolve(_accountId: string, _orderRef: string): Promise<null> {
    return null;
  }

  async resolveMany(_accountId: string, _orderRefs: readonly string[]): Promise<Map<string, { summary: string }>> {
    return new Map();
  }
}

/** notify 조립 전(단위 시험·닫힌 조립)의 답변 알림. 답변은 저장했는데 알림만 조용히 빠지지 않게 던진다. */
export class UnavailableInquiryReplyNotifier implements InquiryReplyNotifier {
  async notify(_i?: unknown): Promise<never> {
    throw new Error('문의 답변 알림이 연결되지 않았습니다(notify 모듈 NotificationIntake)');
  }
}
