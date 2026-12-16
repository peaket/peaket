// 받는 층: 결제사 웹훅(openapi POST /v1/webhooks/toss·/v1/webhooks/portone, docs/features/payment.md §5 '웹훅 받기의 첫 구현', BUILD_ORDER HOT-150).
// 인증이 없는 경로다(앞단 gw-partner, 신원 머리를 보지 않는다). 서명 검증과 본문 읽기는 어댑터가 원문 바이트를 UTF-8로 되돌린 글로 한다.
// 응답 본문은 쓰지 않는다. 400은 이름 없는 Problem(about:blank)이고 사유는 로그에만 남긴다(떠보기를 돕지 않게). 413은 @BodyLimit으로 플랫폼 본문 해석기가 읽기 전에 낸다.
import { BadRequestException, Controller, HttpCode, Inject, Optional, Post, Req } from '@nestjs/common';
import { BodyLimit, ProblemError, rawBodyOf, Roles } from '@peaket/platform';
import { ReceivePaymentWebhook } from '../application/receive-payment-webhook.js';
import { WEBHOOK_MAX_BODY_BYTES, type WebhookRoute } from '../domain/webhook-receipt.js';

type HttpRequest = Parameters<typeof rawBodyOf>[0];

/** 저장 실패의 Retry-After 1초 [가정] */
const STORE_RETRY_AFTER_SECONDS = 1;
/** 정산(토스 지급·셀러) 웹훅 수신기. 운영 계약·키가 없으면 비어 있고 결제 웹훅 경로가 그대로 받는다. */
export const SETTLEMENT_WEBHOOK_RECEIVER = Symbol.for('peaket.payment.settlement-webhook-receiver');

type SettlementWebhookReceiver = {
  receive(headers: Record<string, string | string[] | undefined>, rawBody: Buffer): Promise<'ACCEPTED' | 'REJECTED' | 'IGNORED' | 'STORE_FAILED'>;
};

/**
 * 토스 경로로 온 본문이 정산(지급·셀러) 사건인지 eventType만 보고 가른다.
 * 서명 확인 전에 JSON을 들여다보지만, 이 값은 '어느 수신기가 처리할지'만 정하고 인증으로 쓰지 않는다.
 * 실제 서명 검증은 넘겨받은 수신기(ReceiveSettlementWebhook)가 한다. 모양이 깨졌으면 undefined라 결제 웹훅 처리로 간다.
 */
const settlementEventOf = (rawBody: Buffer): string | undefined => {
  try {
    const body = JSON.parse(rawBody.toString('utf8')) as { eventType?: unknown; type?: unknown };
    const event = typeof body.eventType === 'string' ? body.eventType : typeof body.type === 'string' ? body.type : undefined;
    return event === 'payout.changed' || event === 'seller.changed' ? event : undefined;
  } catch {
    return undefined;
  }
};

@Controller('v1/webhooks')
export class PaymentWebhookController {
  constructor(
    @Inject(ReceivePaymentWebhook) private readonly webhooks: ReceivePaymentWebhook,
    @Optional() @Inject(SETTLEMENT_WEBHOOK_RECEIVER) private readonly settlement?: SettlementWebhookReceiver,
  ) {}

  @Post('toss')
  @HttpCode(200)
  @Roles(['public'])
  @BodyLimit(WEBHOOK_MAX_BODY_BYTES)
  async toss(@Req() request: HttpRequest): Promise<void> {
    const rawBody = rawBodyOf(request);
    if (this.settlement && settlementEventOf(rawBody)) {
      const answer = await this.settlement.receive(request.headers, rawBody);
      if (answer === 'ACCEPTED' || answer === 'IGNORED') return;
      if (answer === 'REJECTED') throw new BadRequestException();
      throw new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', retryAfterSeconds: STORE_RETRY_AFTER_SECONDS });
    }
    return this.#handle('toss', request);
  }

  @Post('portone')
  @HttpCode(200)
  @Roles(['public'])
  @BodyLimit(WEBHOOK_MAX_BODY_BYTES)
  portone(@Req() request: HttpRequest): Promise<void> {
    return this.#handle('portone', request);
  }

  async #handle(route: WebhookRoute, request: HttpRequest): Promise<void> {
    const answer = await this.webhooks.receive(route, request.headers, rawBodyOf(request));
    if (answer === 'ACCEPTED') return;
    if (answer === 'REJECTED') throw new BadRequestException();
    throw new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', retryAfterSeconds: STORE_RETRY_AFTER_SECONDS });
  }
}
