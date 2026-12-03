// 내부 쓰기: 재승인 뒤 아직 오픈 전인 회차의 purchase·queue 판매 중지 표시를 푼다(F-07-4, ADR-0123 결정 5).
// core-svc가 승인 커밋 뒤 회차 ID를 보내면 ops-svc가 purchase → queue 내부 RESUME을 부른다. 같은 회차를 다시 풀어도 멱등이다.
// 보낸 회차에 판매 중지가 승인 대기·실행 중이면 409 sale-suspension-conflict로 거절하고 아무것도 부르지 않는다(ADR-0412).
// 내부 읽기: 회차들 가운데 판매 중지·재개(SALE_STOP·SALE_RESUME)가 2인 승인 대기(PENDING_APPROVAL)인 회차(F-07-4, ADR-0123).
// core-svc 관제 판매 승인 목록·상세가 suspensionApprovalPending을 채울 때 eventId 목록을 한 번에 묻는다. 공개 API가 아니고 내부 토큰이 필요하다.
// 응답은 pendingEventIds뿐이다(명령 상세·요청자·사유를 내보내지 않는다).
import { Body, Controller, HttpCode, Inject, Optional, Post, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import { ReopenSuspendedSales } from '../application/reopen-sales.js';
import { SALE_REOPEN, type CommandStore, type SaleReopenPort } from '../domain/ports.js';
import { COMMAND_STORE } from '../tokens.js';

/** 묶음 조회 한 번의 회차 ID 목록. 모양이 틀리면 400이고, 모르는 회차 ID는 빈 결과로 답한다 */
const PendingBody = z.object({ eventIds: z.array(z.uuid()).max(500) }).strict();
const PendingResponse = z.object({ pendingEventIds: z.array(z.string()) });
/** 재개 표시 풀기 한 번의 회차 ID 목록(core가 오픈 전 비취소 회차만 보낸다) */
const ReopenBody = z.object({ productionId: z.uuid(), eventIds: z.array(z.uuid()).min(1).max(500) }).strict();
const ReopenResponse = z.object({ reopened: z.number().int().min(0) });

const invalidBody = (): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });

@Controller('internal/v1/sale-suspensions')
@UseGuards(InternalTokenGuard)
export class InternalSaleSuspensionsController {
  constructor(
    @Inject(COMMAND_STORE) private readonly store: CommandStore,
    @Optional() @Inject(SALE_REOPEN) private readonly reopen?: SaleReopenPort,
  ) {}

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

  @Post('reopen')
  @HttpCode(200)
  @Roles(['public'])
  @ContractRouteSchema({ body: ReopenBody, responses: { 200: ReopenResponse } })
  async reopenSales(@Body() body: unknown): Promise<z.output<typeof ReopenResponse>> {
    const parsed = ReopenBody.safeParse(body);
    if (!parsed.success) throw invalidBody();
    const eventIds = [...new Set(parsed.data.eventIds.map((id) => id.toLowerCase()))];
    const reopened = await new ReopenSuspendedSales(this.store, this.reopen).execute({ productionId: parsed.data.productionId.toLowerCase(), eventIds });
    return { reopened };
  }
}
