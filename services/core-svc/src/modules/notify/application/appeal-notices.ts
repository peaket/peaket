// 양도 회수의 예고·결과(ADR-0623), 예매 제한·그 소명의 결과(ADR-0625), 굿즈 반품 소식(ADR-0628) 알림. 앞의 둘은 support 모듈이 ops-svc가 보낸 상태를 받을 때마다,
// 반품은 main.ts의 1분 반복이 부른다.
// 중복 키가 종류와 대상 ID로 정해져 있어 같은 상태를 몇 번 받아도 알림은 한 번이다.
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

export interface AppealNoticesDeps {
  readonly writer: NotificationIntakeWriter;
  readonly catalog?: NoticeCatalogView;
  readonly clock: Clock;
}

const CHANNELS = ['EMAIL', 'WEB_PUSH'] as const;
const SEND_WITHIN_MS = 24 * 60 * 60 * 1000;

const iso = (ms: number): string => new Date(ms).toISOString();

export class AppealNotices {
  /** 이 파드가 이미 적은 알림. ops-svc가 같은 상태를 되풀이해 보내므로 공연 이름과 DB를 매번 읽지 않는다 */
  readonly #written = new Set<string>();
  constructor(private readonly d: AppealNoticesDeps) {}

  /** 양도 회수의 예고와 결과 */
  async apply(v: ReclaimNoticeState): Promise<void> {
    // 소명 기한이 지난 예고는 알려도 답할 수 없다
    if (!v.outcome && this.d.clock.now() >= v.dueAtMs) return;
    await this.#once(v.outcome ? 'TRANSFER_RECLAIM_RESULT' : 'TRANSFER_RECLAIM_NOTICE', v.approvalId, v.accountId, async () => {
      const catalog = await this.d.catalog?.getBookingNotice(v.eventId, []);
      return {
        url: `/my/appeals/${v.approvalId}`,
        ...(catalog ? { productionName: catalog.productionName, eventStartsAt: catalog.eventStartsAt } : {}),
        ...(v.outcome ? { result: v.outcome } : { dueAt: iso(v.dueAtMs) }),
      };
    });
  }

  /** 예매가 제한됐다 */
  restricted(v: { accountId: string; restrictionId: string; endsAtMs: number | null; appealDueAtMs: number }): Promise<void> {
    return this.#once('BOOKING_RESTRICTED', v.restrictionId, v.accountId, async () => ({
      url: `/my/appeals/${v.restrictionId}`,
      dueAt: iso(v.appealDueAtMs),
      ...(v.endsAtMs === null ? {} : { endsAt: iso(v.endsAtMs) }),
    }));
  }

  /** 예매 제한 소명의 결과가 나왔다. 결과와 사유는 화면에서만 보인다 */
  appealDecided(a: { appealId: string; accountId: string; restrictionId: string }): Promise<void> {
    return this.#once('RESTRICTION_APPEAL_DECIDED', a.appealId, a.accountId, async () => ({ url: `/my/appeals/${a.restrictionId}` }));
  }

  /** 굿즈 반품 소식(ADR-0628). 소식의 대상 ID가 같으면 한 번이다 */
  returnUpdated(u: { targetId: string; orderId: string; accountId: string; result: string }): Promise<void> {
    return this.#once('MERCH_RETURN_UPDATED', `${u.targetId}:${u.result}`, u.accountId, async () => ({ url: `/my/orders/${u.orderId}`, result: u.result }));
  }

  async #once(kind: FanNoticeKind, targetId: string, accountId: string, varsOf: () => Promise<Vars>): Promise<void> {
    const key = `${kind}:${targetId}:${accountId}`;
    if (this.#written.has(key)) return;
    const vars = assertVars(kind, await varsOf());
    const now = new Date(this.d.clock.now());
    await this.d.writer.enqueueManyWithInbox(CHANNELS.map((channel) => this.#item({ dedupKey: `${key}:${channel}`, kind, targetId, accountId, channel, vars }, now)), now);
    this.#written.add(key);
  }

  #item(i: Pick<NotificationJob, 'dedupKey' | 'kind' | 'targetId' | 'accountId' | 'channel' | 'vars'>, now: Date) {
    const job: NotificationJob = { ...i, status: 'PENDING', attempts: 0, nextAttemptAt: now, leaseUntil: null, expiresAt: new Date(now.getTime() + SEND_WITHIN_MS), createdAt: now };
    const inbox = notificationInboxRecordForJob(job, uuidv7(this.d.clock));
    if (!inbox) throw new Error(`알림함에 넣지 않는 종류다: ${i.kind}`);
    return { job, inbox };
  }
}
