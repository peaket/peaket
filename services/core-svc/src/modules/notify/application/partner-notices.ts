// 내부 입구의 파트너 알림 접수. ops-svc가 넘긴 지급 연기(F-06-3-notice)와 purchase-svc가 넘긴 끝나지 않은 매표소 판매(ADR-0690)를 한 행으로 적는다.
// 받는 주소는 여기서 읽지 않는다. 보내는 순간에 워커가 promoter.email에서 읽는다(ADR-0468).
import type { Clock } from '@peaket/platform';
import { boxOfficeUnsettledEntry, merchReturnRequestedEntry, payoutAccountChangedEntry, type PartnerInboxSubjects, payoutPostponedEntry } from '../domain/partner-inbox.js';
import {
  BOX_OFFICE_NOTICE_TTL_MS,
  partnerNoticeExpiresAt,
  type PartnerNoticeStore,
} from '../domain/partner-notice.js';

export class PartnerNoticeProblem extends Error {
  constructor(readonly code: 'INVALID') {
    super('파트너 알림 사건이 올바르지 않습니다');
    this.name = 'PartnerNoticeProblem';
  }
}

export type PartnerNoticeEvent =
  | { readonly type: 'PAYOUT_POSTPONED'; readonly noticeId: string; readonly promoterId: string; readonly payoutDate: string }
  | { readonly type: 'BOX_OFFICE_UNSETTLED'; readonly noticeId: string; readonly promoterId: string; readonly eventId: string };

/** 메일을 보낼 수 있는 기간 [가정]. 지나면 알림함에만 남는다 */
const MAIL_WITHIN_MS = 3 * 24 * 60 * 60 * 1000;

export class PartnerNotices {
  constructor(
    private readonly store: PartnerNoticeStore,
    private readonly clock: Clock,
    private readonly subjects: Pick<PartnerInboxSubjects, 'findRound'>,
  ) {}

  async receive(i: PartnerNoticeEvent): Promise<{ created: number; duplicate: number }> {
    const seller = await this.store.promoterEmail(i.promoterId);
    if (!seller) throw new PartnerNoticeProblem('INVALID');
    const created = await this.#insert(i, new Date(this.clock.now()));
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

  async #insert(i: PartnerNoticeEvent, now: Date): Promise<boolean> {
    const row = { dedupKey: i.noticeId, kind: i.type, promoterId: i.promoterId };
    switch (i.type) {
      case 'PAYOUT_POSTPONED':
        return this.store.insert({ ...row, vars: { payoutDate: i.payoutDate }, expiresAt: partnerNoticeExpiresAt(i.payoutDate) }, now, payoutPostponedEntry({ ...i, receivedAt: now }));
      case 'BOX_OFFICE_UNSETTLED': {
        // 공연 이름과 주인은 보내는 쪽의 값을 믿지 않고 제 표에서 읽는다(ADR-0517 결정 4)
        const round = await this.subjects.findRound(i.eventId);
        if (round?.promoterId !== i.promoterId) throw new PartnerNoticeProblem('INVALID');
        return this.store.insert({ ...row, vars: { eventTitle: round.productionTitle }, expiresAt: new Date(now.getTime() + BOX_OFFICE_NOTICE_TTL_MS) }, now, boxOfficeUnsettledEntry({ noticeId: i.noticeId, round, receivedAt: now }));
      }
    }
  }
}
