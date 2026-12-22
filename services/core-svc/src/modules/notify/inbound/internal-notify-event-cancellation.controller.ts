// 회차 취소·연기 판정 알림의 내부 입구(POST /internal/v1/notify/event-cancellation-decisions, ADR-0517 결정 3).
// ops-svc만 부른다. 게이트웨이 경로에 없고, 내부 토큰이 없거나 틀리면 401이다.
// 정한 칸이 아니거나 꼴이 틀리거나 회차의 판매자가 다르면 422 invalid-notify-event다(받은 값을 오류 글에 싣지 않는다).
// 정본: docs/features/notify.md §4.17, docs/api/guidelines.md §8.1.
import { Body, Controller, Headers, HttpCode, Inject, Optional, Post } from '@nestjs/common';
import { constantTimeEqual, ContractRouteSchema, INTERNAL_TOKEN, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import { PartnerInboxSources, PartnerInboxSubjectMismatch } from '../application/partner-inbox-sources.js';
import type { EventCancellationOutcome } from '../domain/partner-inbox.js';

const request = { requestId: z.uuid(), eventId: z.uuid(), promoterId: z.uuid() };
/** 결과마다 있어야 하는 칸이 다르다. strict라 내부 판정 사유·귀책이 실려 오면 받지 않는다 */
export const EventCancellationDecisionBody = z.union([
  z.strictObject({ ...request, kind: z.enum(['CANCEL', 'POSTPONE']), result: z.literal('REJECTED'), reason: z.string().min(1) }),
  z.strictObject({ ...request, kind: z.literal('CANCEL'), result: z.literal('CONFIRMED') }),
  z.strictObject({ ...request, kind: z.literal('POSTPONE'), result: z.literal('CONFIRMED'), newStartsAt: z.iso.datetime({ offset: true }) }),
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
      return await this.sources.eventCancellationDecided({ requestId, eventId, promoterId, outcome: outcomeOf(parsed.data) });
    } catch (e) {
      if (e instanceof PartnerInboxSubjectMismatch) throw invalid();
      throw e;
    }
  }
}
