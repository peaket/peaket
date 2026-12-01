// F-04-15 예매 제한 상태 HTTP(팬). openapi `GET /v1/booking-restrictions/me`, Cache-Control: private, no-store.
// 팬 세션 계정의 사본만 답하고, 없거나 LIFTED·EXPIRED면 200과 {status:'NONE'}이다.
import { Controller, Get, Header } from '@nestjs/common';
import { ContractRouteSchema, CurrentPrincipal, Roles, type Principal } from '@peaket/platform';
import { z } from 'zod';
import { SupportBookingRestrictions } from '../application/booking-restrictions.js';

const RestrictionView = z.object({
  status: z.enum(['NONE', 'ACTIVE']),
  restrictionId: z.string().nullable().optional(),
  reasonCode: z.string().nullable().optional(),
  startsAt: z.string().nullable().optional(),
  endsAt: z.string().nullable().optional(),
  appealDueAt: z.string().nullable().optional(),
});

@Controller('v1')
export class BookingRestrictionsController {
  constructor(private readonly restrictions: SupportBookingRestrictions) {}

  @Get('booking-restrictions/me')
  @Header('Cache-Control', 'private, no-store')
  @Roles(['fan'])
  @ContractRouteSchema({ responses: { 200: RestrictionView } })
  async me(@CurrentPrincipal() me: Principal): Promise<Record<string, unknown>> {
    return this.restrictions.me(me);
  }
}
