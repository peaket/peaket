// 회차 취소·연기 판정 알림의 내부 입구(POST /internal/v1/notify/event-cancellation-decisions, ADR-0517 결정 3).
// ops-svc만 부른다. 게이트웨이 경로에 없고, 내부 토큰이 없거나 틀리면 401이다.
// 정한 칸이 아니거나 꼴이 틀리거나 회차의 판매자가 다르면 422 invalid-notify-event다(받은 값을 오류 글에 싣지 않는다).
// 정본: docs/features/notify.md §4.17, docs/api/guidelines.md §8.1.
import { Body, Controller, Headers, HttpCode, Inject, Optional, Post } from '@nestjs/common';
import { constantTimeEqual, ContractRouteSchema, INTERNAL_TOKEN, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import { PartnerInboxSources, PartnerInboxSubjectMismatch } from '../application/partner-inbox-sources.js';
import { type EventFault, WebhookSources } from '../application/webhook-sources.js';
import type { EventCancellationOutcome } from '../domain/partner-inbox.js';

const request = { requestId: z.uuid(), eventId: z.uuid(), promoterId: z.uuid() };
/** 확정에만 싣는 귀책 갈래와 확정 시각(파트너 웹훅, ADR-0564). 이 칸 전의 ops-svc는 보내지 않으며, 그때는 알림만 넣는다 */
const confirmed = { result: z.literal('CONFIRMED'), fault: z.enum(['ORGANIZER', 'FORCE_MAJEURE', 'CONTENT_CHANGE']).optional(), confirmedAt: z.iso.datetime({ offset: true }).optional() };
/** 결과마다 있어야 하는 칸이 다르다. strict라 내부 판정 사유가 실려 오면 받지 않는다 */
export const EventCancellationDecisionBody = z.union([
  z.strictObject({ ...request, kind: z.enum(['CANCEL', 'POSTPONE']), result: z.literal('REJECTED'), reason: z.string().min(1) }),
  z.strictObject({ ...request, kind: z.literal('CANCEL'), ...confirmed }),
  z.strictObject({ ...request, kind: z.literal('POSTPONE'), ...confirmed, newStartsAt: z.iso.datetime({ offset: true }) }),
]);
export const EventCancellationDecisionResponse = z.object({ created: z.number().int(), duplicate: z.number().int() });

function outcomeOf(b: z.output<typeof EventCancellationDecisionBody>): EventCancellationOutcome {
  if (b.result === 'REJECTED') return { requestKind: b.kind, result: b.result, reason: b.reason };
  return b.kind === 'POSTPONE' ? { requestKind: b.kind, result: b.result, newStartsAt: new Date(b.newStartsAt) } : { requestKind: b.kind, result: b.result };
}

const invalid = (): ProblemError =>
  new ProblemError({ type: 'invalid-notify-event', status: 422, title: '알림 사건이 올바르지 않습니다', detail: '회차 취소 판정 알림의 모양이 올바르지 않습니다' });

@Controller('internal/v1/notify/event-cancellation-decisions')
@Roles(['public'])
export class InternalNotifyEventCancellationController {
  constructor(
    private readonly sources: PartnerInboxSources,
    private readonly webhooks: WebhookSources,
    @Optional() @Inject(INTERNAL_TOKEN) private readonly expected?: string,
  ) {}

  @Post()
  @HttpCode(202)
  @ContractRouteSchema({ responses: { 202: EventCancellationDecisionResponse } })
  async receive(@Body() body: unknown, @Headers('x-peaket-internal-token') token: string | undefined): Promise<z.output<typeof EventCancellationDecisionResponse>> {
    if (this.expected !== undefined && (typeof token !== 'string' || !constantTimeEqual(token, this.expected))) {
      throw new ProblemError({ type: 'unauthenticated', status: 401, title: '내부 토큰이 필요합니다' });
    }
    const parsed = EventCancellationDecisionBody.safeParse(body);
    if (!parsed.success) throw invalid();
    const { requestId, eventId, promoterId } = parsed.data;
    try {
      const done = await this.sources.eventCancellationDecided({ requestId, eventId, promoterId, outcome: outcomeOf(parsed.data) });
      // 알림함이 회차의 판매자를 확인한 뒤다. 실패하면 ops-svc가 다시 보내고, 같은 요청은 한 번만 간다
      if (parsed.data.result === 'CONFIRMED') await this.#webhook(parsed.data);
      return done;
    } catch (e) {
      if (e instanceof PartnerInboxSubjectMismatch) throw invalid();
      throw e;
    }
  }

  async #webhook(b: Extract<z.output<typeof EventCancellationDecisionBody>, { result: 'CONFIRMED' }>): Promise<void> {
    if (b.fault === undefined || b.confirmedAt === undefined) return;
    const common = { requestId: b.requestId, eventId: b.eventId, promoterId: b.promoterId, fault: b.fault satisfies EventFault, confirmedAt: new Date(b.confirmedAt) };
    if (b.kind === 'CANCEL') return this.webhooks.eventCancellationConfirmed({ ...common, kind: 'CANCEL' });
    // 연기의 환급 신청은 바뀐 공연 시작까지다(docs/features/transfer-refund.md §5 '연기와 신청 창')
    const newStartsAt = new Date(b.newStartsAt);
    await this.webhooks.eventCancellationConfirmed({ ...common, kind: 'POSTPONE', newStartsAt, refundRequestDeadline: newStartsAt });
  }
}
