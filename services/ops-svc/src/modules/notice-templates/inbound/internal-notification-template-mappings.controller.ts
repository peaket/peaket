// 받는 층: core-svc 알림 발송기가 읽는 알림톡 템플릿 번호(GET /internal/v1/notification-template-mappings, ADR-0394 결정 2, ADR-0660).
// 읽기만 한다. 문안·행위자·수신자 정보는 싣지 않는다.
import { Controller, Get, Res, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { NotificationTemplates } from '../application/notification-templates.js';
import { NOTIFICATION_LOCALES } from '../domain/notification-template.js';

const Locale = z.enum(NOTIFICATION_LOCALES);
const Mappings = z
  .object({
    items: z.array(
      z
        .object({
          kind: z.string(),
          locale: Locale,
          version: z.number().int(),
          providerTemplateId: z.string(),
          status: z.enum(['ACTIVE', 'RETIRED']),
          retiredAt: z.iso.datetime().nullable(),
        })
        .strict(),
    ),
    managed: z.array(z.object({ kind: z.string(), locale: Locale }).strict()),
  })
  .strict();

@Controller('internal/v1/notification-template-mappings')
@UseGuards(InternalTokenGuard)
export class InternalNotificationTemplateMappingsController {
  constructor(private readonly templates: NotificationTemplates) {}

  @Get()
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 200: Mappings } })
  async list(@Res({ passthrough: true }) reply: FastifyReply): Promise<z.output<typeof Mappings>> {
    void reply.header('cache-control', 'no-store');
    return this.templates.mappings();
  }
}
