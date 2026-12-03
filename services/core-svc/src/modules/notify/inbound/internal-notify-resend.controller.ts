// F-06-9 CS 다시 보내기의 core-svc 내부 입구(POST /internal/v1/notify/resends, notify §4.10.1, ADR-0389).
// public 관제 API는 ops-svc가 권한·감사·CS 건을 맡고 이 경로를 부른다(내부 토큰, ops-svc 신원만).
// 본문 모양은 public 계약이 아니라 내부 계약이다. 같은 Idempotency-Key는 202 하나다.
import { Body, Controller, Headers, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import { NotificationResends, NotifyResendProblem } from '../application/notification-resends.js';

export const InternalNotifyResendBody = z
  .object({
    deliveryId: z.uuid(),
    reason: z.string().min(1).max(200),
    actorId: z.string().min(1).max(200).optional(),
    actorRole: z.string().min(1).max(64).optional(),
    /** 헤더 Idempotency-Key를 쓸 수 없는 내부 호출의 대안. 있으면 헤더가 이긴다 */
    idempotencyKey: z.string().min(1).max(200).optional(),
  })
  .strict();
export const InternalNotifyResendResponse = z.object({ status: z.literal('PENDING') });

@Controller('internal/v1/notify')
@Roles(['public'])
@UseGuards(InternalTokenGuard)
export class InternalNotifyResendController {
  constructor(private readonly resends: NotificationResends) {}

  @Post('resends')
  @HttpCode(202)
  @ContractRouteSchema({ responses: { 202: InternalNotifyResendResponse } })
  async resend(@Body() body: unknown, @Headers('idempotency-key') idempotencyKey?: string): Promise<z.output<typeof InternalNotifyResendResponse>> {
    const parsed = InternalNotifyResendBody.safeParse(body);
    // ops 어댑터는 core 422만 사유 오류로 옮기고 400은 503으로 닫으므로 422 invalid-reason을 지킨다(목록 제목, PRF-192)
    if (!parsed.success) throw new ProblemError({ type: 'invalid-reason', status: 422, title: '다시 보내는 사유가 올바르지 않습니다', detail: '사유는 1~200자이고 배송·행위자가 필요합니다' });
    try {
      return await this.resends.run({
        ...parsed.data,
        actorId: parsed.data.actorId ?? 'ops-svc',
        actorRole: parsed.data.actorRole ?? 'cs_lead',
        idempotencyKey: idempotencyKey ?? parsed.data.idempotencyKey ?? '',
      });
    } catch (e) {
      throw problemOf(e);
    }
  }
}

function problemOf(e: unknown): unknown {
  if (!(e instanceof NotifyResendProblem)) return e;
  // 일반 이름(forbidden·not-found)은 목록 제목을 쓰고 까닭은 detail에 둔다(PRF-192)
  if (e.code === 'FORBIDDEN') return new ProblemError({ type: 'forbidden', status: 403, title: '권한이 없습니다', detail: 'CS 책임자만 다시 보낼 수 있습니다' });
  if (e.code === 'NOT_FOUND') return new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다', detail: '알림 배송을 찾을 수 없습니다' });
  if (e.code === 'INVALID') return new ProblemError({ type: 'invalid-reason', status: 422, title: '다시 보내는 사유가 올바르지 않습니다' });
  if (e.code === 'RATE_LIMITED') {
    return new ProblemError({ type: 'notification-resend-rate-limited', status: 429, title: '다시 보내기 한도를 넘었습니다', ...(e.retryAfterSeconds !== undefined ? { retryAfterSeconds: e.retryAfterSeconds } : {}) });
  }
  if (e.code === 'UNAVAILABLE') return new ProblemError({ type: 'notify-sender-unavailable', status: 503, title: '알림 발송기를 쓸 수 없습니다', retryAfterSeconds: 5 });
  return new ProblemError({ type: 'notification-resend-not-allowed', status: 409, title: '지금은 다시 보낼 수 없습니다', detail: e.message });
}
