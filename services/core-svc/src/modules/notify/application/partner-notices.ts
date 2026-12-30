// F-06-3-notice 내부 입구의 파트너 알림 접수. ops-svc가 넘긴 지급 연기를 한 행으로 적는다.
// 받는 주소는 여기서 읽지 않는다. 보내는 순간에 워커가 promoter.email에서 읽는다(ADR-0468).
import type { Clock } from '@peaket/platform';
import { merchReturnRequestedEntry, payoutAccountChangedEntry, payoutPostponedEntry } from '../domain/partner-inbox.js';
import {
  partnerNoticeExpiresAt,
  type PartnerNoticeKind,
  type PartnerNoticeStore,
} from '../domain/partner-notice.js';

export class PartnerNoticeProblem extends Error {
  constructor(readonly code: 'INVALID') {
    super('파트너 알림 사건이 올바르지 않습니다');
    this.name = 'PartnerNoticeProblem';
  }
}

export interface PartnerNoticeEvent {
  readonly noticeId: string;
  readonly type: string;
  readonly promoterId: string;
  readonly payoutDate: string;
}

/** 메일을 보낼 수 있는 기간 [가정]. 지나면 알림함에만 남는다 */
const MAIL_WITHIN_MS = 3 * 24 * 60 * 60 * 1000;

export class PartnerNotices {
  constructor(
    private readonly store: PartnerNoticeStore,
    private readonly clock: Clock,
  ) {}

  async receive(i: PartnerNoticeEvent): Promise<{ created: number; duplicate: number }> {
    if (i.type !== 'PAYOUT_POSTPONED') throw new PartnerNoticeProblem('INVALID');
    const seller = await this.store.promoterEmail(i.promoterId);
    if (!seller) throw new PartnerNoticeProblem('INVALID');
    const now = new Date(this.clock.now());
    const created = await this.store.insert(
      {
        dedupKey: i.noticeId,
        kind: i.type as PartnerNoticeKind,
        promoterId: i.promoterId,
        vars: { payoutDate: i.payoutDate },
        expiresAt: partnerNoticeExpiresAt(i.payoutDate),
      },
      now,
      payoutPostponedEntry({ promoterId: i.promoterId, noticeId: i.noticeId, payoutDate: i.payoutDate, receivedAt: now }),
    );
    return created ? { created: 1, duplicate: 0 } : { created: 0, duplicate: 1 };
  }

  /** 정산 계좌가 바뀌었다(POL-039, ADR-0682). 보류가 끝나기 전에 알아챌 수 있게 바로 보낸다 */
  async payoutAccountChanged(i: { noticeId: string; promoterId: string; changedAt: Date; holdUntil: Date }): Promise<{ created: number; duplicate: number }> {
    if (!(await this.store.promoterEmail(i.promoterId))) throw new PartnerNoticeProblem('INVALID');
    const now = new Date(this.clock.now());
    const created = await this.store.insert(
      { dedupKey: i.noticeId, kind: 'PAYOUT_ACCOUNT_CHANGED', promoterId: i.promoterId, vars: { changedAt: i.changedAt.toISOString(), holdUntil: i.holdUntil.toISOString() }, expiresAt: new Date(now.getTime() + MAIL_WITHIN_MS) },
      now,
      payoutAccountChangedEntry(i),
    );
    return created ? { created: 1, duplicate: 0 } : { created: 0, duplicate: 1 };
  }

  /** 상품의 반품 요청이 들어왔다. 같은 주문의 같은 요청은 한 번이다 */
  async merchReturnRequested(r: { orderId: string; orderNumber: string; promoterId: string; requestedAt: Date }): Promise<void> {
    const noticeId = `merch-return:${r.orderId}:${r.requestedAt.getTime()}`;
    const now = new Date(this.clock.now());
    await this.store.insert(
      { dedupKey: noticeId, kind: 'MERCH_RETURN_REQUESTED', promoterId: r.promoterId, vars: { orderNumber: r.orderNumber }, expiresAt: new Date(now.getTime() + MAIL_WITHIN_MS) },
      now,
      merchReturnRequestedEntry({ ...r, noticeId }),
    );
  }
}
