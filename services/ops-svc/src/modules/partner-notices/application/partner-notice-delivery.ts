// 저장한 긴급 공지를 core-svc로 넘기는 고리(ADR-0518 결정 1·8, docs/features/notify.md §4.17).
// 접수는 이 일을 부르지도 기다리지도 않는다. 고리가 공지의 상태로 보낼 것을 고르므로, 옛 판의 파드나 죽은 파드가 남긴 공지도 이어 보낸다.
// 자리를 잡고(다음 볼 시각) → DB 연결을 놓고 → 보내고 → 답을 받은 뒤 '전달됨'을 적는다. 답을 잃어 다시 보내도 core-svc가 판매자마다 한 줄로 만든다.
import type { PartnerNoticeRecord } from '../domain/partner-notice.js';
import { type PartnerNoticeSender, type PartnerNoticeStore, PartnerNoticeRejected } from '../domain/ports.js';

/** 다시 보내는 간격 [가정]. 호출 한도(http-core-partner-notices.ts)보다 길어야 보내는 중인 공지를 다른 파드가 잡지 않는다 */
const RETRY_MS = 15_000;
/** 한 바퀴에 잡는 수 [가정] */
const BATCH = 20;
/** 4xx(401 제외)로 거절된 공지는 이만큼 [가정] 미룬다 */
const REJECTED_RETRY_MS = 600_000;
/** 보낸 뒤 이만큼 [가정] 지나도 넘기지 못하면 오류 로그를 남긴다 */
const OVERDUE_MS = 60_000;
/** 보낸 뒤 이만큼 [가정] 지나면 보내지 않고 끝낸다 */
const VALID_MS = 24 * 60 * 60 * 1000;

export interface PartnerNoticeDeliveryDeps {
  readonly store: PartnerNoticeStore;
  readonly sender: PartnerNoticeSender;
  readonly now: () => number;
  /** 지표 ops_partner_notice_delivery_failures_total(넘기지 못할 때마다 하나) */
  readonly failures?: { inc(): void };
  readonly log?: { warn(obj: object, msg: string): void; error(obj: object, msg: string): void };
}

const nameOf = (err: unknown): string => (err instanceof Error ? err.name : 'unknown');
/** 401은 토큰 교체가 어긋난 것이라 곧 풀린다. 나머지 4xx는 사람이 고쳐야 하는 계약 결함이다 */
const isContractDefect = (err: unknown): boolean => err instanceof PartnerNoticeRejected && err.status !== 401;

export class PartnerNoticeDelivery {
  constructor(private readonly d: PartnerNoticeDeliveryDeps) {}

  /** 고리 한 바퀴. 던지지 않는다(저장소 실패는 경고 뒤 다음 바퀴) */
  async round(): Promise<void> {
    let due: readonly PartnerNoticeRecord[];
    try {
      due = await this.d.store.claimUndelivered(this.d.now(), BATCH, RETRY_MS);
    } catch (err) {
      this.d.log?.warn({ event: 'partner-notice-claim-failed', err: nameOf(err) }, 'partner-notice-claim-failed: 넘길 긴급 공지를 읽지 못했다(다음 바퀴)');
      return;
    }
    // 함께 보내 한 바퀴가 호출 한도 안에 끝나게 한다. 차례로 보내면 답이 없는 공지 하나가 다른 공지를 막고, 잡아 둔 시간도 넘긴다
    await Promise.all(due.map((n) => (this.d.now() - n.sentAtMs >= VALID_MS ? this.#expire(n) : this.#send(n))));
  }

  async #send(n: PartnerNoticeRecord): Promise<void> {
    let recipientCount: number;
    try {
      recipientCount = await this.d.sender.send(n);
    } catch (err) {
      await this.#failed(n, err);
      return;
    }
    await this.#write('partner-notice-mark-failed', '전달됨을 적지 못했다(다시 보낸다)', n, () => this.d.store.markDelivered(n.noticeId, recipientCount));
  }

  async #failed(n: PartnerNoticeRecord, err: unknown): Promise<void> {
    this.d.failures?.inc();
    const nowMs = this.d.now();
    const fields = { noticeId: n.noticeId, err: nameOf(err), ...(err instanceof PartnerNoticeRejected ? { status: err.status } : {}) };
    if (nowMs - n.sentAtMs >= OVERDUE_MS) {
      this.d.log?.error({ event: 'partner-notice-overdue', ...fields }, 'partner-notice-overdue: 보낸 지 1분이 지나도 긴급 공지를 core-svc로 넘기지 못했다');
    } else {
      this.d.log?.warn({ event: 'partner-notice-delivery-failed', ...fields }, 'partner-notice-delivery-failed: 긴급 공지를 넘기지 못했다(다시 보낸다)');
    }
    if (isContractDefect(err)) await this.#write('partner-notice-defer-failed', '다음 볼 시각을 미루지 못했다(15초 뒤 다시 보낸다)', n, () => this.d.store.deferDelivery(n.noticeId, nowMs + REJECTED_RETRY_MS));
  }

  async #expire(n: PartnerNoticeRecord): Promise<void> {
    await this.#write('partner-notice-expire-failed', '전달되지 않음을 적지 못했다(다음 바퀴)', n, async () => {
      await this.d.store.markNotDelivered(n.noticeId);
      this.d.log?.error({ event: 'partner-notice-not-delivered', noticeId: n.noticeId }, 'partner-notice-not-delivered: 24시간 안에 긴급 공지를 넘기지 못해 전달되지 않음으로 끝냈다');
    });
  }

  /** 상태를 적는다. 실패하면 경고만 남긴다(행이 PENDING으로 남아 다음 바퀴가 잇는다) */
  async #write(event: string, msg: string, n: PartnerNoticeRecord, write: () => Promise<void>): Promise<void> {
    try {
      await write();
    } catch (err) {
      this.d.log?.warn({ event, noticeId: n.noticeId, err: nameOf(err) }, `${event}: ${msg}`);
    }
  }
}
