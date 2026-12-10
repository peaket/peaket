// 알림함 HTTP(팬): 목록·안 읽은 수·하나 읽음·모두 읽음(SCR-072, FR-053, ADR-0390).
// openapi 태그 identity(listNotifications·getNotificationUnreadCount·createNotificationRead·createNotificationReadAll).
// 본인 것만 보이고, 남의·없는 항목은 같은 404다. 응답은 개인정보가 섞이지 않게 private, no-store다.
import { Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import {
  CreateNotificationReadParams,
  GetNotificationUnreadCountResponse,
  ListNotificationsQueryParams,
  ListNotificationsResponse,
} from '@peaket/contracts/openapi/identity';
import { ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, Roles, type Principal } from '@peaket/platform';
import { z } from 'zod';
import { NotificationInbox } from '../application/notification-inbox.js';
import type { NotificationInboxPageView } from '../domain/notification-inbox.js';

/** 204는 본문이 없다. 계약의 z.void()는 JSON Schema로 옮길 수 없어 z.null()로 검사한다(다른 204 경로와 같다) */
const NoBody = z.null();

@Controller('v1')
export class FanNotificationInboxController {
  constructor(private readonly inbox: NotificationInbox) {}

  @Get('notifications')
  @Header('Cache-Control', 'private, no-store')
  @Roles(['fan'])
  @ContractRouteSchema({ responses: { 200: ListNotificationsResponse } })
  async list(
    @ContractQuery(ListNotificationsQueryParams) q: z.output<typeof ListNotificationsQueryParams>,
    @CurrentPrincipal() me: Principal,
  ): Promise<NotificationInboxPageView> {
    return this.inbox.list(me.accountId, {
      ...(q.category === undefined ? {} : { category: q.category }),
      ...(q.unreadOnly === undefined ? {} : { unreadOnly: q.unreadOnly }),
      ...(q.cursor === undefined ? {} : { cursor: q.cursor }),
      ...(q.limit === undefined ? {} : { limit: q.limit }),
    });
  }

  @Get('notification-unread-count')
  @Header('Cache-Control', 'private, no-store')
  @Roles(['fan'])
  @ContractRouteSchema({ responses: { 200: GetNotificationUnreadCountResponse } })
  async unreadCount(@CurrentPrincipal() me: Principal): Promise<{ count: number }> {
    return this.inbox.unreadCount(me.accountId);
  }

  @Post('notification-read-all')
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  @Roles(['fan'])
  @ContractRouteSchema({ responses: { 204: NoBody } })
  async readAll(@CurrentPrincipal() me: Principal): Promise<void> {
    await this.inbox.markAllRead(me.accountId);
  }

  @Post('notifications/:notificationId/read')
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  @Roles(['fan'])
  @ContractRouteSchema({ params: CreateNotificationReadParams, responses: { 204: NoBody } })
  async read(@ContractParams(CreateNotificationReadParams) p: z.output<typeof CreateNotificationReadParams>, @CurrentPrincipal() me: Principal): Promise<void> {
    await this.inbox.markRead(me.accountId, p.notificationId);
  }
}
