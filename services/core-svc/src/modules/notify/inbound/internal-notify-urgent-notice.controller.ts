// 파트너 긴급 공지의 내부 입구(POST /internal/v1/notify/partner-urgent-notices, ADR-0518 결정 1).
// ops-svc만 부른다. 게이트웨이 경로에 없고, 내부 토큰이 없거나 틀리면 401이다.
// 정한 칸이 아니거나 꼴이 틀리거나 없는 회차면 422 invalid-notify-event다(받은 값을 오류 글에 싣지 않는다).
// 정본: docs/features/notify.md §4.17, docs/api/guidelines.md §8.1.
import { Body, Controller, Headers, HttpCode, Inject, Optional, Post } from '@nestjs/common';
import { constantTimeEqual, ContractRouteSchema, INTERNAL_TOKEN, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import { PartnerInboxSubjectMismatch } from '../application/partner-inbox-sources.js';
import { PartnerUrgentNotices } from '../application/partner-urgent-notices.js';
import { URGENT_NOTICE_BODY_MAX, URGENT_NOTICE_CHANNELS, URGENT_NOTICE_PHASES, URGENT_NOTICE_TITLE_MAX } from '../domain/partner-urgent-notice.js';

const notice = {
  noticeId: z.uuid(),
  phase: z.enum(URGENT_NOTICE_PHASES),
  // 제목 속 줄바꿈은 받는다. ops-svc가 그대로 저장하므로 거절하면 그 공지가 끝내 전달되지 않는다. 메일 제목에서만 한 줄로 만든다
  title: z.string().min(1).max(URGENT_NOTICE_TITLE_MAX),
  body: z.string().min(1).max(URGENT_NOTICE_BODY_MAX),
  channels: z.array(z.enum(URGENT_NOTICE_CHANNELS)).min(1),
  sentAt: z.iso.datetime({ offset: true }),
};
/** strict라 보낸 사람이 실려 오거나, 회차가 실린 공지가 전체로 오면 받지 않는다 */
export const PartnerUrgentNoticeBody = z.discriminatedUnion('targetKind', [
  z.strictObject({ ...notice, targetKind: z.literal('ALL') }),
  z.strictObject({ ...notice, targetKind: z.literal('EVENT'), eventId: z.uuid() }),
]);
export const PartnerUrgentNoticeResponse = z.object({ recipientCount: z.number().int() });

const invalid = (): ProblemError =>
  new ProblemError({ type: 'invalid-notify-event', status: 422, title: '알림 사건이 올바르지 않습니다', detail: '파트너 긴급 공지의 모양이 올바르지 않습니다' });

@Controller('internal/v1/notify/partner-urgent-notices')
@Roles(['public'])
export class InternalNotifyUrgentNoticeController {
  constructor(
    private readonly notices: PartnerUrgentNotices,
    @Optional() @Inject(INTERNAL_TOKEN) private readonly expected?: string,
  ) {}

  @Post()
  @HttpCode(202)
  @ContractRouteSchema({ responses: { 202: PartnerUrgentNoticeResponse } })
  async receive(@Body() body: unknown, @Headers('x-peaket-internal-token') token: string | undefined): Promise<z.output<typeof PartnerUrgentNoticeResponse>> {
    if (this.expected !== undefined && (typeof token !== 'string' || !constantTimeEqual(token, this.expected))) {
      throw new ProblemError({ type: 'unauthenticated', status: 401, title: '내부 토큰이 필요합니다' });
    }
    const parsed = PartnerUrgentNoticeBody.safeParse(body);
    if (!parsed.success) throw invalid();
    const { noticeId, phase, title, channels, sentAt } = parsed.data;
    const target = parsed.data.targetKind === 'EVENT' ? { kind: 'EVENT' as const, eventId: parsed.data.eventId } : { kind: 'ALL' as const };
    try {
      return { recipientCount: await this.notices.receive(target, { noticeId, phase, title, body: parsed.data.body, channels, sentAt: new Date(sentAt) }) };
    } catch (e) {
      if (e instanceof PartnerInboxSubjectMismatch) throw invalid();
      throw e;
    }
  }
}
