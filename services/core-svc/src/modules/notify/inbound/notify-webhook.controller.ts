// F-06-9 제공자 결과 웹훅의 공개 입구(gw-partner의 /v1/notify-webhooks/*, notify §4.9.3, ADR-0388).
// 쿠키·Origin 없이 서명으로만 확인한다. 받으면 200, 서명 불일치 401, 그 밖의 거절 403이다.
// 실제 처리는 같은 요청에서 하고(표 적기·원장 반영), 같은 사건은 멱등하다.
import { Controller, HttpCode, Post, Req } from '@nestjs/common';
import { ContractRouteSchema, ProblemError, Roles, rawBodyOf } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ProviderEvents } from '../application/provider-events.js';
import { ProviderWebhookError } from '../domain/provider-webhook.js';

const Response = z.object({ accepted: z.literal(true), kind: z.string().nullable() });

@Controller('v1/notify-webhooks')
@Roles(['public'])
export class NotifyWebhookController {
  constructor(private readonly events: ProviderEvents) {}

  @Post('ses')
  @HttpCode(200)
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
  if (!(e instanceof ProviderWebhookError)) return e;
  const status = e.code === 'SIGNATURE' ? 401 : 403;
  return new ProblemError({
    type: 'provider-webhook-rejected',
    status,
    title: status === 401 ? '대행사 웹훅 서명이 맞지 않습니다' : '대행사 웹훅을 받을 수 없습니다',
    detail: e.code,
  });
}
