// 긴급 공지 넣기의 메모리 구현(단위 시험·개발). 판매자 목록·메일 원장·알림함은 MemoryPartnerNoticeStore의 것을 쓴다.
import type { PartnerUrgentNoticeStore, UrgentNoticeAudience, UrgentNoticeDelivery } from '../domain/partner-urgent-notice.js';
import type { MemoryPartnerNoticeStore } from './memory-partner-notice-store.js';

export class MemoryPartnerUrgentNoticeStore implements PartnerUrgentNoticeStore {
  constructor(private readonly notices: MemoryPartnerNoticeStore) {}

  async deliver(audience: UrgentNoticeAudience, { inbox, mail }: UrgentNoticeDelivery, now: Date): Promise<number> {
    const sellers = audience.kind === 'ALL' ? [...this.notices.emails.keys()] : [audience.promoterId];
    for (const promoterId of sellers) {
      this.notices.inbox.insert({ ...inbox, promoterId });
      if (mail) await this.notices.insert({ dedupKey: `${mail.dedupKeyPrefix}${promoterId}`, kind: 'URGENT_NOTICE', promoterId, vars: mail.vars, expiresAt: mail.expiresAt }, now);
    }
    return sellers.length;
  }
}
