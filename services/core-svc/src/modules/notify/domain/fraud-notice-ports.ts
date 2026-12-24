// 부정 예매 소명 알림 상태의 저장 포트(notify §4.5, ADR-0558). 구현은 adapters의 메모리·Drizzle이다.
import type { NotificationJob } from './fan-notify-records.js';
import type { FraudNoticeState } from './fraud-notices.js';
import type { NotificationInboxRecord } from './notification-inbox.js';

export interface FraudNoticeWrite {
  readonly items: readonly { job: NotificationJob; inbox: NotificationInboxRecord }[];
  readonly next: FraudNoticeState;
}

export interface FraudNoticeStore {
  /** (계정, 사건) 하나를 차례로 처리한다. plan이 null이면 쓰지 않는다. 쓴 뒤의 상태를 돌려준다 */
  apply(key: { accountId: string; caseId: string }, now: Date, plan: (prev: FraudNoticeState | undefined) => FraudNoticeWrite | null): Promise<FraudNoticeState | undefined>;
  /** 처음 연 때를 한 번만 남긴다. 그런 요청이 없으면 거짓 */
  markViewed(key: { accountId: string; caseId: string }, now: Date): Promise<boolean>;
}
