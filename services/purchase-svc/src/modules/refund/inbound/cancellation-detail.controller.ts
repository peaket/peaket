// 받는 층: 지연 환급 계좌 입력 화면(SCR-060)이 읽는 취소 상세(F-07-15 I-03, openapi getCancellation).
// 결제자 본인만 읽고, 남의 취소·없는 취소는 같은 404다. Cache-Control: private, no-store.
import { Controller, Get, Header } from '@nestjs/common';
import { ContractParams, ContractRouteSchema, CurrentPrincipal, type Principal, Roles } from '@peaket/platform';
import { z } from 'zod';
import { GetCancellationDetail } from '../application/get-cancellation-detail.js';

/** 경로 파라미터 모양(openapi getCancellation). 모르는 칸은 400으로 거절한다 */
const Params = z.object({ cancellationId: z.uuid() }).strict();
/** 200 응답 모양. .strict()라 계약에 없는 칸이 실수로 붙으면 검사에서 걸린다 */
const Response = z
  .object({
    cancellationId: z.string(),
    orderId: z.string(),
    eventId: z.string(),
    refundAmount: z.int().min(0),
    deductionAmount: z.int().min(0),
    deductionBp: z.int().min(0).max(10_000),
    reason: z.string(),
    status: z.enum(['REQUESTED', 'REFUND_PENDING', 'REFUNDED', 'VOIDED']),
    refundAccountRequired: z.boolean(),
    createdAt: z.string(),
  })
  .strict();

@Controller('v1/cancellations')
export class CancellationDetailController {
  constructor(private readonly detail: GetCancellationDetail) {}

  /**
   * 취소 하나의 상세. 결제자 본인 확인은 유스케이스(GetCancellationDetail)가 하고,
   * 남의 취소와 없는 취소는 같은 404로 답해 남의 취소가 있는지조차 알리지 않는다.
   * 환급 금액·계좌 대기 여부가 캐시에 남지 않게 Cache-Control은 private, no-store다.
   */
  @Get(':cancellationId')
  @Header('Cache-Control', 'private, no-store')
  @Roles(['fan'])
  @ContractRouteSchema({ params: Params, responses: { 200: Response } })
  async get(@ContractParams(Params) params: z.output<typeof Params>, @CurrentPrincipal() me: Principal): Promise<z.output<typeof Response>> {
    return (await this.detail.run({ cancellationId: params.cancellationId, accountId: me.accountId })) as z.output<typeof Response>;
  }
}
