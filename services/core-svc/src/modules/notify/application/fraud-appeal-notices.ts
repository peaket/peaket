// 부정 예매 소명·조치 알림 적기(notify §4.5 E13, ADR-0558). support 모듈이 화면용 사본(Redis)을 쓰기 전에 부른다.
// 앞 상태를 잠그고 견준 뒤 작업·알림함·앞 상태를 한 트랜잭션에 쓴다. 같은 판을 다시 받으면 아무것도 적지 않고 전달 상태만 돌려준다.
import { type Clock, uuidv7 } from '@peaket/platform';
import { assertVars, isNightKst } from '../domain/fan-notify.js';
import type { NoticeCatalogView, NotificationEventDirectory } from '../domain/fan-notify-ports.js';
import type { FraudNoticeStore } from '../domain/fraud-notice-ports.js';
import type { NotificationDeliveryRecord, NotificationJob } from '../domain/fan-notify-records.js';
import { FRAUD_REQUEST_KINDS, fraudNoticeKey, fraudRequestDeliveryOf, planFraudNotices, type FraudAppealSnapshot, type FraudEventInfo, type FraudNoticePlan, type FraudNoticeState, type FraudRequestDelivery } from '../domain/fraud-notices.js';
import { notificationInboxRecordForJob, type NotificationInboxRecord } from '../domain/notification-inbox.js';

export interface FraudAppealNoticesDeps {
  readonly store: FraudNoticeStore;
  readonly deliveries: { findDelivery(dedupKey: string): Promise<NotificationDeliveryRecord | undefined> };
  readonly events: Pick<NotificationEventDirectory, 'find'>;
  readonly catalog?: NoticeCatalogView;
  readonly clock: Clock;
  /** 이메일이 닿지 않은 소명 요청을 문자로 한 번 더 보낼지. 기본은 끔(비용) */
  readonly sms?: boolean;
}

const SEND_WITHIN_MS = 24 * 60 * 60 * 1000;
const CHANNELS = ['EMAIL', 'WEB_PUSH'] as const;

const HOUR_MS = 60 * 60 * 1000;
/** 이메일을 보냈는데 결과가 오지 않으면 이만큼 기다린 뒤 문자를 보낸다 [가정] */
const UNKNOWN_AFTER_MS = 24 * HOUR_MS;
/** 밤(21시~8시, 한국 시각)에는 문자를 보내지 않고 아침 8시로 미룬다 [가정]. 소명 기한은 전달된 뒤에 흐르므로 늦어도 손해가 없다 */
export function notAtNight(now: Date): Date {
  let at = now.getTime();
  if (!isNightKst(at)) return now;
  at = Math.ceil(at / HOUR_MS) * HOUR_MS;
  while (isNightKst(at)) at += HOUR_MS;
  return new Date(at);
}

export class FraudAppealNotices {
  constructor(private readonly d: FraudAppealNoticesDeps) {}

  async apply(view: FraudAppealSnapshot): Promise<FraudRequestDelivery> {
    const now = new Date(this.d.clock.now());
    const event = await this.#event(view.eventId);
    const state = await this.d.store.apply({ accountId: view.accountId, caseId: view.caseId }, now, (prev) => {
      const planned = planFraudNotices({ prev, view, event, nowMs: now.getTime() });
      return planned && { next: planned.next, items: planned.notices.flatMap((n) => CHANNELS.map((channel) => this.#item(view, n, channel, now))) };
    });
    return this.#delivery(state, view, now);
  }

  viewed(accountId: string, caseId: string): Promise<boolean> {
    return this.d.store.markViewed({ accountId, caseId }, new Date(this.d.clock.now()));
  }

  async #delivery(state: FraudNoticeState | undefined, view: FraudAppealSnapshot, now: Date): Promise<FraudRequestDelivery> {
    if (!state || state.requestVersion === null) return fraudRequestDeliveryOf(state, undefined);
    const kind = FRAUD_REQUEST_KINDS[state.party];
    const key = fraudNoticeKey({ kind, caseId: state.caseId, discriminator: String(state.requestVersion), accountId: state.accountId });
    const [email, sms] = await Promise.all([this.d.deliveries.findDelivery(`${key}:EMAIL`), this.d.deliveries.findDelivery(`${key}:SMS`)]);
    const seen = fraudRequestDeliveryOf(state, email, sms);
    // 화면을 열지 않았고, 이메일이 반송됐거나 하루가 지나도 닿았는지 모른다. 소명을 기다리는 동안에만 문자로 한 번 더 알린다(소유자 결정 2026-12-25 다11)
    const unknown = seen.status === 'PENDING' && email !== undefined && now.getTime() - email.sentAt.getTime() >= UNKNOWN_AFTER_MS;
    if (!this.d.sms || !(seen.status === 'FAILED' || unknown) || sms || view.state !== 'OPEN' || view.actionResult !== null) return seen;
    const vars = { url: `/my/appeals/${state.caseId}`, dueAt: new Date(view.dueAtMs).toISOString() };
    await this.d.store.enqueue({ ...this.#job(view, kind, `${key}:SMS`, 'SMS', vars, now), nextAttemptAt: notAtNight(now) }, now);
    return fraudRequestDeliveryOf(state, email, 'WAITING');
  }

  #item(view: FraudAppealSnapshot, n: FraudNoticePlan, channel: (typeof CHANNELS)[number], now: Date): { job: NotificationJob; inbox: NotificationInboxRecord } {
    const key = fraudNoticeKey({ kind: n.kind, caseId: view.caseId, discriminator: n.discriminator, accountId: view.accountId });
    const job = this.#job(view, n.kind, `${key}:${channel}`, channel, n.vars, now);
    const inbox = notificationInboxRecordForJob(job, uuidv7(this.d.clock));
    if (!inbox) throw new Error(`알림함에 넣지 않는 종류다: ${n.kind}`);
    return { job, inbox };
  }

  #job(view: FraudAppealSnapshot, kind: FraudNoticePlan['kind'], dedupKey: string, channel: NotificationJob['channel'], vars: FraudNoticePlan['vars'], now: Date): NotificationJob {
    return {
      dedupKey,
      kind,
      targetId: view.caseId,
      accountId: view.accountId,
      channel,
      vars: assertVars(kind, vars),
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: now,
      leaseUntil: null,
      expiresAt: new Date(now.getTime() + SEND_WITHIN_MS),
      createdAt: now,
    };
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
