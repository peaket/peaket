// 파트너가 권고에 답하기(PUT /v1/partner/events/{eventId}/recommendations/{recommendationId}/response, A-T29, ADR-0705).
// 회차의 소속을 먼저 확인하고, 답은 결정 기록에 남긴다. 누가 답했는지는 결정 기록의 감사에 남는다.
import type { PartnerRecommendation } from '../domain/partner-reports.js';
import type { PartnerEventOwners, PartnerRecommendationBook } from '../domain/ports.js';
import { assertPartnerEvent } from './assert-partner-event.js';

export class AnswerRecommendation {
  constructor(
    private readonly book: Pick<PartnerRecommendationBook, 'answer'>,
    private readonly owners: PartnerEventOwners | undefined,
  ) {}

  async run(i: { eventId: string; recommendationId: string; response: 'ACCEPTED' | 'DECLINED' }, me: { tenantId: string; accountId: string; role: string }): Promise<PartnerRecommendation> {
    await assertPartnerEvent(this.owners, i.eventId, me.tenantId);
    return this.book.answer(i, { accountId: me.accountId, role: me.role });
  }
}
