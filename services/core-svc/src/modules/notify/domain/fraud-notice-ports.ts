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
  /** 작업 하나를 더 적는다(소명 요청의 문자). 같은 키가 이미 있으면 아무것도 하지 않는다. 알림함에는 이미 있어 넣지 않는다 */
  enqueue(job: NotificationJob, now: Date): Promise<void>;
  /** 처음 연 때를 한 번만 남긴다. 그런 요청이 없으면 거짓 */
  markViewed(key: { accountId: string; caseId: string }, now: Date): Promise<boolean>;
}
