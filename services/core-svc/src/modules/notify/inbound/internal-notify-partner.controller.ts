// F-06-3-notice 파트너 알림 내부 입구(POST /internal/v1/notify/partner-events).
// ops-svc(지급 연기)와 payment-svc(정산 계좌 변경, ADR-0682), purchase-svc(끝나지 않은 매표소 판매, ADR-0690)만 부른다. 게이트웨이 경로에 없고, 내부 토큰이 없거나 틀리면 401이다.
// 본문은 종류마다 정한 칸만 받고 모양·날짜·열쇠가 어긋나거나 없는 판매자면
// 422 invalid-notify-event다(받은 값을 오류 글에 싣지 않는다).
// 정본: docs/features/notify.md §4.16, docs/api/guidelines.md §8.1, ADR-0468.
import { Body, Controller, Headers, HttpCode, Inject, Optional, Post } from '@nestjs/common';
import { constantTimeEqual, ContractRouteSchema, INTERNAL_TOKEN, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import { PartnerNoticeProblem, PartnerNotices } from '../application/partner-notices.js';
import { boxOfficeNoticeKeyOf, isPartnerNoticeIdFor, isPartnerPayoutDate } from '../domain/partner-notice.js';

const PayoutAccountChanged = z
  .object({
    noticeId: z.string().regex(/^payout-account-changed:[0-9a-f-]{36}$/),
    type: z.literal('PAYOUT_ACCOUNT_CHANGED'),
    promoterId: z.uuid(),
    changedAt: z.iso.datetime({ offset: true }),
    holdUntil: z.iso.datetime({ offset: true }),
  })
  .strict();
const PayoutPostponed = z.object({ noticeId: z.string().min(1).max(200), type: z.literal('PAYOUT_POSTPONED'), promoterId: z.uuid(), payoutDate: z.string() }).strict();
const BoxOfficeUnsettled = z.object({ noticeId: z.string().min(1).max(200), type: z.literal('BOX_OFFICE_UNSETTLED'), promoterId: z.uuid(), eventId: z.uuid() }).strict();
export const PartnerNoticeEventBody = z.discriminatedUnion('type', [PayoutPostponed, BoxOfficeUnsettled, PayoutAccountChanged]);

/** 값이 서로 맞는가: 날짜가 실제 있고, 중복 열쇠가 그 판매자의 것이다 */
function isConsistent(e: z.output<typeof PartnerNoticeEventBody>): boolean {
  // 계좌 변경의 열쇠는 변경 기록 ID라 모양으로 이미 가렸다
  if (e.type === 'PAYOUT_ACCOUNT_CHANGED') return true;
  if (e.type === 'BOX_OFFICE_UNSETTLED') return e.noticeId === boxOfficeNoticeKeyOf(e.eventId, e.promoterId);
  return isPartnerPayoutDate(e.payoutDate) && isPartnerNoticeIdFor(e.noticeId, e.promoterId);
}
export const PartnerNoticeEventResponse = z.object({ created: z.number().int(), duplicate: z.number().int() });

const invalid = (): ProblemError =>
  new ProblemError({ type: 'invalid-notify-event', status: 422, title: '알림 사건이 올바르지 않습니다', detail: '파트너 알림 사건 모양이 올바르지 않습니다' });

@Controller('internal/v1/notify/partner-events')
@Roles(['public'])
export class InternalNotifyPartnerController {
  constructor(
    private readonly notices: PartnerNotices,
    @Optional() @Inject(INTERNAL_TOKEN) private readonly expected?: string,
  ) {}

  @Post()
  @HttpCode(202)
  @ContractRouteSchema({ responses: { 202: PartnerNoticeEventResponse } })
  async receive(@Body() body: unknown, @Headers('x-peaket-internal-token') token: string | undefined): Promise<z.output<typeof PartnerNoticeEventResponse>> {
    if (this.expected !== undefined && (typeof token !== 'string' || !constantTimeEqual(token, this.expected))) {
      throw new ProblemError({ type: 'unauthenticated', status: 401, title: '내부 토큰이 필요합니다' });
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw invalid();
    const parsed = PartnerNoticeEventBody.safeParse(body);
    if (!parsed.success) throw invalid();
    const data = parsed.data;
    if (!isConsistent(data)) throw invalid();
    try {
      if (data.type === 'PAYOUT_ACCOUNT_CHANGED') return await this.notices.payoutAccountChanged({ ...data, changedAt: new Date(data.changedAt), holdUntil: new Date(data.holdUntil) });
      return await this.notices.receive(data);
    } catch (e) {
      if (e instanceof PartnerNoticeProblem) throw invalid();
      throw e;
    }
  }
}
