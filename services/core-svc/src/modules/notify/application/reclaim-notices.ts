// 양도 회수의 예고와 결과 알림(notify §4.13, ADR-0623). support 모듈이 ops-svc가 보낸 상태를 받을 때마다 부른다.
// 중복 키가 승인 업무 ID와 종류로 정해져 있어 같은 상태를 몇 번 받아도 알림은 한 번이다.
import { type Clock, uuidv7 } from '@peaket/platform';
import { assertVars, type FanNoticeKind, type Vars } from '../domain/fan-notify.js';
import type { NoticeCatalogView } from '../domain/fan-notify-ports.js';
import type { NotificationJob } from '../domain/fan-notify-records.js';
import { notificationInboxRecordForJob } from '../domain/notification-inbox.js';
import type { NotificationIntakeWriter } from '../domain/notification-inbox-ports.js';

export interface ReclaimNoticeState {
  readonly approvalId: string;
  readonly accountId: string;
  readonly eventId: string;
  readonly dueAtMs: number;
  readonly outcome: 'NOT_RECLAIMED' | 'RECLAIMED' | null;
}

export interface ReclaimNoticesDeps {
  readonly writer: NotificationIntakeWriter;
  readonly catalog?: NoticeCatalogView;
  readonly clock: Clock;
}

const CHANNELS = ['EMAIL', 'WEB_PUSH'] as const;
const SEND_WITHIN_MS = 24 * 60 * 60 * 1000;

export class ReclaimNotices {
  /** 이 파드가 이미 적은 예고. ops-svc가 5분마다 같은 상태를 다시 보내므로 공연 이름과 DB를 매번 읽지 않는다 */
  readonly #written = new Set<string>();
  constructor(private readonly d: ReclaimNoticesDeps) {}

  async apply(v: ReclaimNoticeState): Promise<void> {
    const kind: FanNoticeKind = v.outcome ? 'TRANSFER_RECLAIM_RESULT' : 'TRANSFER_RECLAIM_NOTICE';
    const key = `${kind}:${v.approvalId}:${v.accountId}`;
    if (this.#written.has(key)) return;
    const now = new Date(this.d.clock.now());
    // 소명 기한이 지난 예고는 알려도 답할 수 없다
    if (!v.outcome && now.getTime() >= v.dueAtMs) return;

    const catalog = await this.d.catalog?.getBookingNotice(v.eventId, []);
    const vars = assertVars(kind, {
      url: `/my/appeals/${v.approvalId}`,
      ...(catalog ? { productionName: catalog.productionName, eventStartsAt: catalog.eventStartsAt } : {}),
      ...(v.outcome ? { result: v.outcome } : { dueAt: new Date(v.dueAtMs).toISOString() }),
    });
    await this.d.writer.enqueueManyWithInbox(CHANNELS.map((channel) => this.#item({ kind, dedupKey: `${key}:${channel}`, channel, vars, v, now })), now);
    this.#written.add(key);
  }

  #item(i: { kind: FanNoticeKind; dedupKey: string; channel: (typeof CHANNELS)[number]; vars: Vars; v: ReclaimNoticeState; now: Date }) {
    const job: NotificationJob = {
      dedupKey: i.dedupKey,
      kind: i.kind,
      targetId: i.v.approvalId,
      accountId: i.v.accountId,
      channel: i.channel,
      vars: i.vars,
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: i.now,
      leaseUntil: null,
      expiresAt: new Date(i.now.getTime() + SEND_WITHIN_MS),
      createdAt: i.now,
    };
    const inbox = notificationInboxRecordForJob(job, uuidv7(this.d.clock));
    if (!inbox) throw new Error(`알림함에 넣지 않는 종류다: ${i.kind}`);
    return { job, inbox };
  }
}
