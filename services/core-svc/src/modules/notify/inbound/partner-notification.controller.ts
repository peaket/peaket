// 받는 층: 파트너 콘솔 알림함 넷(openapi 태그 partner, SCR-062, ADR-0509).
// 두 역할이 같은 알림을 보고 읽음은 사람마다 따로다. 판매자는 세션에서만 받는다. 응답은 private, no-store다.
import { Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { GetPartnerNotificationUnreadCountResponse, ListPartnerNotificationsQueryParams, ListPartnerNotificationsResponse } from '@peaket/contracts/openapi/partner';
import { ContractQuery, ContractRouteSchema, CurrentPrincipal, type Principal, Roles } from '@peaket/platform';
import { z } from 'zod';
import { tenantOf } from '../../catalog/index.js';
import { PartnerInbox } from '../application/partner-inbox.js';
import type { PartnerInboxReaderId } from '../domain/partner-inbox.js';

/** 204는 본문이 없다. 계약의 z.void()는 JSON Schema로 옮길 수 없어 z.null()로 검사한다(다른 204 경로와 같다) */
const NoBody = z.null();
const NO_STORE = 'private, no-store';
const readerOf = (me: Principal): PartnerInboxReaderId => ({ promoterId: tenantOf(me), accountId: me.accountId });

@Controller('v1/partner')
@Roles(['partner_admin', 'partner_member'])
export class PartnerNotificationController {
  constructor(private readonly inbox: PartnerInbox) {}

  @Get('notifications')
  @Header('Cache-Control', NO_STORE)
  @ContractRouteSchema({ responses: { 200: ListPartnerNotificationsResponse } })
  async list(@ContractQuery(ListPartnerNotificationsQueryParams) q: z.output<typeof ListPartnerNotificationsQueryParams>, @CurrentPrincipal() me: Principal) {
    return this.inbox.list(readerOf(me), q);
  }

  @Get('notification-unread-count')
  @Header('Cache-Control', NO_STORE)
  @ContractRouteSchema({ responses: { 200: GetPartnerNotificationUnreadCountResponse } })
  async unreadCount(@CurrentPrincipal() me: Principal): Promise<{ count: number; capped: boolean }> {
    return this.inbox.unreadCount(readerOf(me));
  }

  /** ID의 꼴은 유스케이스가 본다. 계약 검사로 거르면 꼴이 틀린 ID만 400이 되어 없는 ID와 갈린다 */
  @Post('notifications/:notificationId/read')
  @HttpCode(204)
  @Header('Cache-Control', NO_STORE)
  @ContractRouteSchema({ responses: { 204: NoBody } })
  async read(@Param('notificationId') notificationId: string, @CurrentPrincipal() me: Principal): Promise<void> {
    await this.inbox.markRead(readerOf(me), notificationId);
  }

  @Post('notification-read-all')
  @HttpCode(204)
  @Header('Cache-Control', NO_STORE)
  @ContractRouteSchema({ responses: { 204: NoBody } })
  async readAll(@CurrentPrincipal() me: Principal): Promise<void> {
    await this.inbox.markAllRead(readerOf(me));
  }
}
