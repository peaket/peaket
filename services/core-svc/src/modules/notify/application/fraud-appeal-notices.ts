// 부정 예매 소명·조치 알림 적기(notify §4.5 E13, ADR-0558). support 모듈이 화면용 사본(Redis)을 쓰기 전에 부른다.
// 앞 상태를 잠그고 견준 뒤 작업·알림함·앞 상태를 한 트랜잭션에 쓴다. 같은 판을 다시 받으면 아무것도 적지 않고 전달 상태만 돌려준다.
import { type Clock, uuidv7 } from '@peaket/platform';
import { assertVars } from '../domain/fan-notify.js';
import type { NoticeCatalogView, NotificationEventDirectory } from '../domain/fan-notify-ports.js';
import type { NotificationDeliveryRecord, NotificationJob } from '../domain/fan-notify-records.js';
import { FRAUD_REQUEST_KINDS, fraudNoticeKey, fraudRequestDeliveryOf, planFraudNotices, type FraudAppealSnapshot, type FraudEventInfo, type FraudNoticePlan, type FraudNoticeState, type FraudRequestDelivery } from '../domain/fraud-notices.js';
import { notificationInboxRecordForJob, type NotificationInboxRecord } from '../domain/notification-inbox.js';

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

export interface FraudAppealNoticesDeps {
  readonly store: FraudNoticeStore;
  readonly deliveries: { findDelivery(dedupKey: string): Promise<NotificationDeliveryRecord | undefined> };
  readonly events: Pick<NotificationEventDirectory, 'find'>;
  readonly catalog?: NoticeCatalogView;
  readonly clock: Clock;
}

const SEND_WITHIN_MS = 24 * 60 * 60 * 1000;
const CHANNELS = ['EMAIL', 'WEB_PUSH'] as const;

export class FraudAppealNotices {
  constructor(private readonly d: FraudAppealNoticesDeps) {}

  async apply(view: FraudAppealSnapshot): Promise<FraudRequestDelivery> {
    const now = new Date(this.d.clock.now());
    const event = await this.#event(view.eventId);
    const state = await this.d.store.apply({ accountId: view.accountId, caseId: view.caseId }, now, (prev) => {
      const planned = planFraudNotices({ prev, view, event, nowMs: now.getTime() });
      return planned && { next: planned.next, items: planned.notices.flatMap((n) => CHANNELS.map((channel) => this.#item(view, n, channel, now))) };
    });
    return this.#delivery(state);
  }

  viewed(accountId: string, caseId: string): Promise<boolean> {
    return this.d.store.markViewed({ accountId, caseId }, new Date(this.d.clock.now()));
  }

  async #delivery(state: FraudNoticeState | undefined): Promise<FraudRequestDelivery> {
    if (!state || state.requestVersion === null) return fraudRequestDeliveryOf(state, undefined);
    const key = fraudNoticeKey({ kind: FRAUD_REQUEST_KINDS[state.party], caseId: state.caseId, discriminator: String(state.requestVersion), accountId: state.accountId });
    return fraudRequestDeliveryOf(state, await this.d.deliveries.findDelivery(`${key}:EMAIL`));
  }

  #item(view: FraudAppealSnapshot, n: FraudNoticePlan, channel: (typeof CHANNELS)[number], now: Date): { job: NotificationJob; inbox: NotificationInboxRecord } {
    const job: NotificationJob = {
      dedupKey: `${fraudNoticeKey({ kind: n.kind, caseId: view.caseId, discriminator: n.discriminator, accountId: view.accountId })}:${channel}`,
      kind: n.kind,
      targetId: view.caseId,
      accountId: view.accountId,
      channel,
      vars: assertVars(n.kind, n.vars),
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: now,
      leaseUntil: null,
      expiresAt: new Date(now.getTime() + SEND_WITHIN_MS),
      createdAt: now,
    };
    const inbox = notificationInboxRecordForJob(job, uuidv7(this.d.clock));
    if (!inbox) throw new Error(`알림함에 넣지 않는 종류다: ${n.kind}`);
    return { job, inbox };
  }

  /** 공연 이름을 읽지 못하면 던진다. 사본을 보낸 쪽이 같은 판을 다시 보낸다. 회차가 없으면 이름 없이 알린다 */
  async #event(eventId: string): Promise<FraudEventInfo | undefined> {
    const event = await this.d.events.find(eventId);
    if (!event) return undefined;
    const catalog = await this.d.catalog?.getBookingNotice(eventId, []);
    if (!catalog) return undefined;
    return { productionName: catalog.productionName, eventStartsAt: catalog.eventStartsAt, entryOpensAtMs: (event.entryOpensAt ?? event.startsAt).getTime() };
  }
}
