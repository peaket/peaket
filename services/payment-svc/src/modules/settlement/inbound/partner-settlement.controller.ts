// 받는 층: 파트너 정산서·이의·정산 계좌(openapi getPartnerEventSettlements·listPartnerProductSettlements·
// createPartnerSettlementDispute·putPartnerPayoutAccount·createPartnerEventSettlementExport·createPartnerSettlementExport, FR-062, POL-039, ADR-0047·0062).
import { Controller, Get, Headers, HttpCode, Post, Put, Res } from '@nestjs/common';
import {
  CreatePartnerEventSettlementExportBody,
  CreatePartnerEventSettlementExportParams,
  CreatePartnerSettlementDisputeBody,
  CreatePartnerSettlementDisputeParams,
  CreatePartnerSettlementExportBody,
  CreatePartnerSettlementExportParams,
  GetPartnerEventCompensationSummaryParams,
  GetPartnerEventCompensationSummaryResponse,
  GetPartnerEventSettlementsParams,
  GetPartnerEventSettlementsResponse,
  GetPartnerPayoutAccountResponse,
  ListPartnerProductSettlementsQueryParams,
  ListPartnerProductSettlementsResponse,
  PutPartnerPayoutAccountBody,
  PutPartnerPayoutAccountResponse,
} from '@peaket/contracts/openapi/partner';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, idempotencyKeyInvalid, parseIdempotencyKey, type Principal, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import { Settlements } from '../application/settlements.js';
import { type StatementFile, StatementExports } from '../application/statement-export.js';
import type { StatementFileFormat } from '../domain/statement-file.js';

const NoBody = z.null();
/** 파일 응답(본문은 처리기가 직접 보낸다) */
const FileBody = z.object({});

type Reply = { header(name: string, value: string): unknown; send(body: Buffer): unknown };
type ExportBody = { format: StatementFileFormat };
type EventParams = { eventId: string };
type ProductQuery = { from?: string | undefined; to?: string | undefined; pgStore?: 'STANDARD' | 'ESCROW' | undefined; cursor?: string | undefined; limit?: number | undefined };
type DisputeParams = { statementId: string };
type DisputeBody = { reasonCode: 'GROSS_AMOUNT' | 'REFUND_AMOUNT' | 'COMMISSION' | 'OFFSET' | 'OTHER'; detail?: string | undefined };
type PayoutAccountBody = { bankCode: string; accountNumber: string; holderName: string };

export function tenantOf(me: Principal): string {
  if (!me.tenantId) throw new ProblemError({ type: 'authz-unavailable', status: 503, title: '권한을 확인하지 못했습니다' });
  return me.tenantId;
}

function sendFile(reply: Reply, file: StatementFile): void {
  void reply.header('cache-control', 'no-store');
  void reply.header('content-type', file.contentType);
  void reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  void reply.send(file.body);
}

@Controller('v1/partner')
export class PartnerSettlementController {
  constructor(
    private readonly settlements: Settlements,
    private readonly exports: StatementExports,
  ) {}

  @Get('events/:eventId/settlements')
  @ContractRouteSchema({ responses: { 200: GetPartnerEventSettlementsResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async eventSettlements(@ContractParams(GetPartnerEventSettlementsParams) params: EventParams, @CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: Reply) {
    void reply.header('cache-control', 'no-store');
    return this.settlements.listEvent(tenantOf(me), params.eventId.toLowerCase(), me.accountId);
  }

  @Get('events/:eventId/settlement-compensation')
  @ContractRouteSchema({ responses: { 200: GetPartnerEventCompensationSummaryResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async eventCompensation(@ContractParams(GetPartnerEventCompensationSummaryParams) params: EventParams, @CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: Reply) {
    void reply.header('cache-control', 'no-store');
    return this.settlements.compensationSummary(tenantOf(me), params.eventId.toLowerCase());
  }

  @Get('product-settlements')
  @ContractRouteSchema({ responses: { 200: ListPartnerProductSettlementsResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async productSettlements(@ContractQuery(ListPartnerProductSettlementsQueryParams) q: ProductQuery, @CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: Reply) {
    void reply.header('cache-control', 'no-store');
    return this.settlements.listProduct(tenantOf(me), {
      ...(q.from !== undefined ? { from: q.from } : {}),
      ...(q.to !== undefined ? { to: q.to } : {}),
      ...(q.pgStore !== undefined ? { pgStore: q.pgStore } : {}),
      ...(q.cursor !== undefined ? { cursor: q.cursor } : {}),
      limit: q.limit ?? 20,
    });
  }

  @Post('settlements/:statementId/disputes')
  @HttpCode(202)
  @ContractRouteSchema({ responses: { 202: NoBody } })
  @Roles(['partner_admin'])
  async dispute(
    @ContractParams(CreatePartnerSettlementDisputeParams) params: DisputeParams,
    @ContractBody(CreatePartnerSettlementDisputeBody) body: DisputeBody,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @CurrentPrincipal() me: Principal,
    @Res({ passthrough: true }) reply: Reply,
  ) {
    const key = parseIdempotencyKey(idempotencyKey);
    if (!key) throw idempotencyKeyInvalid();
    void reply.header('cache-control', 'no-store');
    await this.settlements.dispute(tenantOf(me), me.accountId, params.statementId.toLowerCase(), body, key);
  }

  @Post('events/:eventId/settlement-exports')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: FileBody } })
  @Roles(['partner_admin', 'partner_member'])
  async exportEvent(
    @ContractParams(CreatePartnerEventSettlementExportParams) params: EventParams,
    @ContractBody(CreatePartnerEventSettlementExportBody) body: ExportBody,
    @CurrentPrincipal() me: Principal,
    @Res() reply: Reply,
  ) {
    sendFile(reply, await this.exports.ofEvent({ promoterId: tenantOf(me), accountId: me.accountId }, params.eventId.toLowerCase(), body.format));
  }

  @Post('settlements/:statementId/exports')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: FileBody } })
  @Roles(['partner_admin', 'partner_member'])
  async exportStatement(
    @ContractParams(CreatePartnerSettlementExportParams) params: DisputeParams,
    @ContractBody(CreatePartnerSettlementExportBody) body: ExportBody,
    @CurrentPrincipal() me: Principal,
    @Res() reply: Reply,
  ) {
    sendFile(reply, await this.exports.ofStatement({ promoterId: tenantOf(me), accountId: me.accountId }, params.statementId.toLowerCase(), body.format));
  }

  /** 지금 정산 계좌(SCR-020, F-07-7 ADR-0370 결정 5). ETag = 판, PUT의 If-Match로 보낸다 */
  @Get('payout-account')
  @ContractRouteSchema({ responses: { 200: GetPartnerPayoutAccountResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async getPayoutAccount(@CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: Reply) {
    const out = await this.settlements.getPayoutAccount(tenantOf(me));
    void reply.header('cache-control', 'no-store');
    void reply.header('etag', `"${out.version}"`);
    return out;
  }

  @Put('payout-account')
  @HttpCode(200)
  @ContractRouteSchema({ responses: { 200: PutPartnerPayoutAccountResponse } })
  @Roles(['partner_admin'])
  async payoutAccount(
    @ContractBody(PutPartnerPayoutAccountBody) body: PayoutAccountBody,
    @Headers('if-match') ifMatch: string | undefined,
    @Headers('x-reauth-token') reauthToken: string | undefined,
    @CurrentPrincipal() me: Principal,
    @Res({ passthrough: true }) reply: Reply,
  ) {
    void reply.header('cache-control', 'no-store');
    const out = await this.settlements.putPayoutAccount(tenantOf(me), me.sessionId, body, ifMatch, reauthToken);
    void reply.header('etag', `"${out.version}"`);
    return out;
  }
}
