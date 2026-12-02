// 내부 읽기: 회차들 가운데 판매 중지·재개(SALE_STOP·SALE_RESUME)가 2인 승인 대기(PENDING_APPROVAL)인 회차(F-07-4, ADR-0123).
// core-svc 관제 판매 승인 목록·상세가 suspensionApprovalPending을 채울 때 eventId 목록을 한 번에 묻는다. 공개 API가 아니고 내부 토큰이 필요하다.
// 응답은 pendingEventIds뿐이다(명령 상세·요청자·사유를 내보내지 않는다).
import { Body, Controller, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import type { CommandStore } from '../domain/ports.js';
import { COMMAND_STORE } from '../tokens.js';

/** 묶음 조회 한 번의 회차 ID 목록. 모양이 틀리면 400이고, 모르는 회차 ID는 빈 결과로 답한다 */
const PendingBody = z.object({ eventIds: z.array(z.uuid()).max(500) }).strict();
const PendingResponse = z.object({ pendingEventIds: z.array(z.string()) });

const invalidBody = (): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });

@Controller('internal/v1/sale-suspensions')
@UseGuards(InternalTokenGuard)
export class InternalSaleSuspensionsController {
  constructor(@Inject(COMMAND_STORE) private readonly store: CommandStore) {}

  @Post('pending')
  @HttpCode(200)
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 200: PendingResponse } })
  async pending(@Body() body: unknown): Promise<z.output<typeof PendingResponse>> {
    const parsed = PendingBody.safeParse(body);
    if (!parsed.success) throw invalidBody();
    const eventIds = [...new Set(parsed.data.eventIds.map((id) => id.toLowerCase()))];
    return { pendingEventIds: [...(await this.store.pendingSaleSuspensions(eventIds))] };
  }
}
