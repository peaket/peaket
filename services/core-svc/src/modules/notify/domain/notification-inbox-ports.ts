// 알림함 저장 포트(docs/features/notify.md §4.11, ADR-0390).
// 읽기·읽음 표시는 core_app, 넣기는 발송기(core_notify)가 맡는다(정본 docs/data.md §2 ⑥).
import type { NotificationInboxCursor, NotificationInboxListQuery, NotificationInboxRecord } from './notification-inbox.js';
import type { EnqueueResult } from './fan-notify-ports.js';
import type { NotificationJob } from './fan-notify-records.js';

/** 팬 경로(core_app)가 쓰는 읽기·읽음 표시 포트 */
export interface NotificationInboxReader {
  /** 최근 순(created_at DESC, id ASC). limit+1까지 돌려주면 호출자가 다음 커서를 정한다 */
  list(accountId: string, query: NotificationInboxListQuery): Promise<NotificationInboxRecord[]>;
  countUnread(accountId: string): Promise<number>;
  /** 내 계정 행만 읽음으로 바꾼다. 없거나 남의 행이면 false. 이미 읽었으면 읽은 시각을 그대로 둔다 */
  markRead(accountId: string, notificationId: string, now: Date): Promise<boolean>;
  /** 내 계정의 안 읽은 행을 모두 읽음으로 바꾸고 바꾼 수를 돌려준다. 이미 읽은 행의 시각은 그대로 둔다 */
  markAllRead(accountId: string, now: Date): Promise<number>;
  /** CS 다시 보내기가 vars를 다시 만들 때 쓴다. 남의 계정·없는 항목은 undefined */
  find?(accountId: string, logicalKey: string): Promise<NotificationInboxRecord | undefined>;
}

/** 발송기(core_notify)가 쓰는 넣기 포트 */
export interface NotificationInboxWriter {
  /**
   * 논리 알림 하나를 넣는다. (account_id, logical_key)가 겹치면 아무것도 하지 않는다.
   * 운영 조립에서는 core_notify 연결로 만든 저장소만 이 메서드를 쓸 수 있다(core_app에는 INSERT 권한이 없다).
   */
  insert(record: NotificationInboxRecord): Promise<{ created: boolean }>;
}

export interface NotificationInboxStore extends NotificationInboxReader, NotificationInboxWriter {}

/**
 * 알림 intake가 대표 작업을 적을 때 같은 트랜잭션에서 알림함 한 행을 함께 넣는 포트.
 * 운영은 core_notify 연결, local·ci는 메모리 저장소로 조립한다. core_app 연결로는 만들지 않는다(정본 §2 ⑥).
 */
export interface NotificationIntakeWriter {
  enqueueWithInbox(job: NotificationJob, inbox: NotificationInboxRecord, now: Date): Promise<EnqueueResult>;
  /** 한 사건의 작업 여러 개와 알림함 행을 한 트랜잭션에 적는다. 중간에 실패하면 하나도 남기지 않는다 */
  enqueueManyWithInbox(items: readonly { job: NotificationJob; inbox: NotificationInboxRecord }[], now: Date): Promise<EnqueueResult[]>;
}

export type { NotificationInboxCursor, NotificationInboxListQuery, NotificationInboxRecord };
