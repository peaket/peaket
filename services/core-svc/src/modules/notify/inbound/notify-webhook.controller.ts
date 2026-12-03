// F-06-9 제공자 결과 웹훅의 공개 입구(gw-partner의 /v1/notify-webhooks/*, notify §4.9.3, ADR-0388).
// 쿠키·Origin 없이 서명으로만 확인한다. 받으면 200, 서명 불일치 401, 그 밖의 거절 403이다.
// 본문 상한(SNS 256KiB·Solapi 32KiB, 소유자 결정 2026-12-03)은 @BodyLimit이 플랫폼 본문 해석기가 읽기 전에 413으로 막는다(gw-partner 규칙별 상한과 같다).
// 실제 처리는 같은 요청에서 하고(표 적기·원장 반영), 같은 사건은 멱등하다.
import { Controller, HttpCode, Post, Req } from '@nestjs/common';
import { BodyLimit, ContractRouteSchema, ProblemError, Roles, rawBodyOf } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ProviderEvents } from '../application/provider-events.js';
import { NotifyCsCaseUnavailable } from '../domain/fan-notify-ports.js';
import { ProviderWebhookError, SNS_WEBHOOK_MAX_BYTES, SOLAPI_WEBHOOK_MAX_BYTES } from '../domain/provider-webhook.js';

const Response = z.object({ accepted: z.literal(true), kind: z.string().nullable() });

@Controller('v1/notify-webhooks')
@Roles(['public'])
export class NotifyWebhookController {
  constructor(private readonly events: ProviderEvents) {}

  @Post('ses')
  @HttpCode(200)
  @BodyLimit(SNS_WEBHOOK_MAX_BYTES)
  @ContractRouteSchema({ responses: { 200: Response } })
  async ses(@Req() req: FastifyRequest): Promise<{ accepted: true; kind: string | null }> {
    try {
      return await this.events.ses(rawBodyOf(req).toString('utf8'), req.headers as Record<string, string | string[] | undefined>);
    } catch (e) {
      throw problemOf(e);
    }
  }

  @Post('solapi')
  @HttpCode(200)
  @BodyLimit(SOLAPI_WEBHOOK_MAX_BYTES)
  @ContractRouteSchema({ responses: { 200: Response } })
  async solapi(@Req() req: FastifyRequest): Promise<{ accepted: true; kind: string | null }> {
    try {
      return await this.events.sms(rawBodyOf(req), req.headers as Record<string, string | string[] | undefined>);
    } catch (e) {
      throw problemOf(e);
    }
  }
}

function problemOf(e: unknown): unknown {
  // 원장 반영은 끝났지만 CS 건 sink가 닿지 않았다. 제공자가 같은 사건을 다시 보내도록 5xx(503)로 돌려준다.
  // ops 내부 POST /internal/v1/cs-cases로 건을 만들지 못한 것이라 support 소명과 같은 이름이다(PRF-192)
  if (e instanceof NotifyCsCaseUnavailable) {
    return new ProblemError({ type: 'case-link-unavailable', status: 503, title: 'CS 처리함 건을 만들 수 없습니다', detail: e.status !== undefined ? String(e.status) : undefined });
  }
  if (!(e instanceof ProviderWebhookError)) return e;
  const status = e.code === 'SIGNATURE' ? 401 : 403;
  return new ProblemError({
    type: 'provider-webhook-rejected',
    status,
    title: status === 401 ? '대행사 웹훅 서명이 맞지 않습니다' : '대행사 웹훅을 받을 수 없습니다',
    detail: e.code,
  });
}
