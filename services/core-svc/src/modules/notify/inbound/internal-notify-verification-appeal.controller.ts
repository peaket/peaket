// 추가 확인 이의의 재검토 결과를 받는 내부 입구(POST /internal/v1/notify/verification-appeal-results, ADR-0681, docs/features/bot-defense.md §12).
// ops-svc가 결과를 대기열에 반영한 뒤 부른다. 담당자의 메모와 자동 판단의 까닭은 받지 않는다.
import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import { NotificationIntake } from '../application/notification-intake.js';

export const VerificationAppealResultBody = z.strictObject({
  appealId: z.uuid(),
  accountId: z.uuid(),
  eventId: z.uuid(),
  result: z.enum(['PASSED', 'PASSED_LATE', 'BLOCKED']),
});
const Response = z.object({ created: z.number().int(), duplicate: z.number().int() });

@Controller('internal/v1/notify/verification-appeal-results')
@Roles(['public'])
@UseGuards(InternalTokenGuard)
export class InternalNotifyVerificationAppealController {
  constructor(private readonly intake: NotificationIntake) {}

  @Post()
  @HttpCode(202)
  @ContractRouteSchema({ responses: { 202: Response } })
  async receive(@Body() body: unknown): Promise<z.output<typeof Response>> {
    const parsed = VerificationAppealResultBody.safeParse(body);
    if (!parsed.success) throw new ProblemError({ type: 'invalid-notify-event', status: 422, title: '알림 사건이 올바르지 않습니다' });
    return this.intake.verificationAppealDecided(parsed.data);
  }
}
