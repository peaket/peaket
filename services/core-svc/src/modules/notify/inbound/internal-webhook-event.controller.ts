// 받는 층: 다른 서비스·시험이 웹훅 사건을 넣는 내부 경로. outbox 릴레이가 붙기 전의 입구다.
// POST internal/v1/notify/webhook-events 하나뿐이다. 같은 내부 토큰(PEAKET_INTERNAL_TOKEN)을 쓰고,
// 접수만 하고 실제 발송은 워커가 맡으므로 202로 답한다. 응답의 items는 큐에 들어간 배달 조각이다.
// body는 계약 스키마 대신 손으로 확인한다. data가 객체가 아니면 빈 객체로 보고, 사건별 추가 필드는 data 안에 담아 보낸다.
import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import { WebhookDispatcher } from '../application/dispatcher.js';
import type { WebhookEventType } from '../domain/webhook.js';

const DeliverySchema = z
  .object({ deliveryId: z.string(), webhookId: z.string(), eventType: z.string(), status: z.string(), attemptCount: z.number() })
  .passthrough();
const EnqueueResponse = z.object({ accepted: z.number(), items: z.array(DeliverySchema) });

/** 사건 키는 webhook-id 머리로 그대로 나가므로 머리에 안전한 글자만 받는다 */
const EVENT_KEY = /^[A-Za-z0-9._:-]{1,128}$/;

@Controller('internal/v1/notify')
@Roles(['public'])
@UseGuards(InternalTokenGuard)
export class InternalWebhookEventController {
  constructor(private readonly dispatcher: WebhookDispatcher) {}

  @Post('webhook-events')
  @HttpCode(202)
  @ContractRouteSchema({ responses: { 202: EnqueueResponse } })
  async enqueue(@Body() body: { promoterId?: unknown; eventType?: unknown; data?: unknown; eventKey?: unknown }) {
    if (typeof body.promoterId !== 'string' || typeof body.eventType !== 'string' || (body.eventKey !== undefined && !EVENT_KEY.test(String(body.eventKey)))) {
      throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
    }
    const items = await this.dispatcher.enqueue({
      promoterId: body.promoterId,
      eventType: body.eventType as WebhookEventType,
      ...(typeof body.eventKey === 'string' ? { eventKey: body.eventKey } : {}),
      data: (typeof body.data === 'object' && body.data !== null ? body.data : {}) as Record<string, unknown>,
    });
    return { accepted: items.length, items };
  }
}
