// 관제가 보낸 긴급 공지를 받는 판매자의 알림함과 메일 원장에 넣는다(ADR-0518 결정 2·3·7, docs/features/notify.md §4.17).
// 받는 판매자는 여기서 정한다. 같은 공지가 다시 와도 판매자마다 한 줄·한 통이다.
import type { Clock } from '@peaket/platform';
import type { PartnerInboxSubjects } from '../domain/partner-inbox.js';
import { type PartnerUrgentNoticeStore, type UrgentNotice, type UrgentNoticeAudience, urgentNoticeDelivery } from '../domain/partner-urgent-notice.js';
import { PartnerInboxSubjectMismatch } from './partner-inbox-sources.js';

/** 전체 파트너이거나 회차 하나의 파트너 */
export type UrgentNoticeTarget = { readonly kind: 'ALL' } | { readonly kind: 'EVENT'; readonly eventId: string };

export class PartnerUrgentNotices {
  constructor(private readonly d: { readonly subjects: PartnerInboxSubjects; readonly store: PartnerUrgentNoticeStore; readonly clock: Clock }) {}

  /**
   * 받은 판매자 수를 준다(앞서 받은 판매자도 센다).
   * @throws PartnerInboxSubjectMismatch 없는 회차
   */
  async receive(target: UrgentNoticeTarget, notice: UrgentNotice): Promise<number> {
    return this.d.store.deliver(await this.#audienceOf(target), urgentNoticeDelivery(notice), new Date(this.d.clock.now()));
  }

  async #audienceOf(target: UrgentNoticeTarget): Promise<UrgentNoticeAudience> {
    if (target.kind === 'ALL') return target;
    const round = await this.d.subjects.findRound(target.eventId);
    if (!round) throw new PartnerInboxSubjectMismatch('round');
    return { kind: 'SELLER', promoterId: round.promoterId };
  }
}
