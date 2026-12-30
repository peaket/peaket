// 받는 층: 파트너 굿즈 주문 현황·배송·반품·현장 수령·송장 묶음·배송지·배송 명단(openapi partner merch-*, SCR-023, FR-024·064).
// 테넌트는 인증 가드가 identity에서 받은 promoterId만 쓴다(본문에 판매자 칸 없음). 다른 테넌트의 주문·항목은 404로 같은 답을 준다.
// 멱등 쓰기 넷은 계약의 Idempotency-Key를 여기서 직접 읽는다: 표의 작업 CHECK 목록이 마이그레이션에 고정돼 있어
// 새 작업 이름을 더하려면 그 파일(마이그레이션)을 고쳐야 한다. 이 변경은 shop 모듈 안만 고치므로 굿즈 기존 작업 이름을 쓰되
// accountRef에 경로별 꼬리를 붙여 다른 경로·팬 주문과 키가 섞이지 않게 한다(남은 위험은 보고에 적었다).
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { Controller, Get, HttpCode, Post, Put, Req, Res } from '@nestjs/common';
import {
  CreatePartnerMerchDeliveryExportBody,
  CreatePartnerMerchOrderItemArrivalConfirmationBody,
  CreatePartnerMerchOrderItemArrivalConfirmationParams,
  CreatePartnerMerchOrderItemArrivalConfirmationResponse,
  CreatePartnerMerchOrderItemArrivalRejectionBody,
  CreatePartnerMerchOrderItemArrivalRejectionParams,
  CreatePartnerMerchOrderItemArrivalRejectionResponse,
  CreatePartnerMerchOrderCancellationBody,
  CreatePartnerMerchOrderCancellationParams,
  CreatePartnerMerchOrderCancellationResponse,
  CreatePartnerMerchPickupBody,
  CreatePartnerMerchPickupResponse,
  CreatePartnerMerchShipmentImportPreviewResponse,
  CreatePartnerMerchShipmentImportResponse,
  GetPartnerMerchOrderDeliveryParams,
  GetPartnerMerchOrderDeliveryResponse,
  ListPartnerMerchOrderItemsQueryParams,
  ListPartnerMerchOrderItemsResponse,
  ListPartnerMerchOrderStatsQueryParams,
  ListPartnerMerchOrderStatsResponse,
  PutPartnerMerchOrderItemReturnShipmentBody,
  PutPartnerMerchOrderItemReturnShipmentParams,
  PutPartnerMerchOrderItemReturnShipmentResponse,
  PutPartnerMerchOrderItemShipmentBody,
  PutPartnerMerchOrderItemShipmentParams,
  PutPartnerMerchOrderItemShipmentResponse,
  PutPartnerMerchOrderShipmentBody,
  PutPartnerMerchOrderShipmentParams,
  PutPartnerMerchOrderShipmentResponse,
} from '@peaket/contracts/openapi/partner';
import {
  AcceptMultipart,
  ContractBody,
  ContractParams,
  ContractQuery,
  ContractRouteSchema,
  CurrentPrincipal,
  idempotencyKeyInvalid,
  parseIdempotencyKey,
  ProblemError,
  rawBodyOf,
  requestFingerprint,
  RequestValidationError,
  Roles,
  type IdempotencyRequest,
  type Principal,
} from '@peaket/platform';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { MerchPartner, type MerchPartnerActor } from '../application/merch-partner.js';
import { MerchSellerCancel } from '../application/merch-seller-cancel.js';
import { shopGuard } from '../application/shop-problems.js';
import { SHIPMENT_IMPORT_MAX_BYTES } from '../domain/merch-partner.js';
import { sendExportFile } from './send-export-file.js';
import { tenantOf } from '../../catalog/index.js';

/** 파일 스트림 응답(본문은 처리기가 직접 보낸다). */
const DeliveryExportFileResponse = z.object({});

const importTooLarge = () => new ProblemError({ type: 'payload-too-large', status: 413, title: '송장 파일이 너무 큽니다' });

/** multipart 본문의 file 칸. 없거나 읽지 못하면 400, 크면 413 */
async function shipmentFileOf(request: FastifyRequest): Promise<Uint8Array> {
  const raw = request.body;
  if (!Buffer.isBuffer(raw)) throw new RequestValidationError('invalid-body');
  const contentType = request.headers['content-type'];
  if (typeof contentType !== 'string') throw new RequestValidationError('invalid-body');
  let file: Blob;
  try {
    const form = await new Response(new Uint8Array(raw), { headers: { 'content-type': contentType } }).formData();
    const value = form.get('file');
    if (!(value instanceof Blob)) throw new Error('file 칸이 없다');
    file = value;
  } catch {
    throw new RequestValidationError('invalid-body');
  }
  if (file.size > SHIPMENT_IMPORT_MAX_BYTES) throw importTooLarge();
  return new Uint8Array(await file.arrayBuffer());
}

/** 요청의 클라이언트 IP(접속기록). export 모듈 clientIpOf와 같은 규칙이다 */
function clientIpOf(req: Pick<FastifyRequest, 'headers' | 'socket'>): string {
  const h = req.headers['x-forwarded-for'];
  const v = (Array.isArray(h) ? h[0] : h)?.trim();
  if (v && isIP(v)) return v;
  return req.socket?.remoteAddress ?? '';
}

/** 접속기록에 남길 행위자. 역할이나 접속지가 비면 도메인이 거절해 개인정보를 주지 않는다 */
const actorOf = (me: Principal, request: FastifyRequest): MerchPartnerActor => ({ accountId: me.accountId, sessionId: me.sessionId, role: me.role ?? '', clientIp: clientIpOf(request) });

/**
 * 계약의 Idempotency-Key를 읽어 멱등 요청 값으로 만든다. 키가 없거나 UUID v4가 아니면 400.
 * 작업 이름은 표 CHECK에 있는 굿즈 작업을 쓰고, 계정 참조에 경로 꼬리를 붙여 키 범위를 나눈다(위 주석).
 */
function onceOf(request: FastifyRequest, me: Principal, operation: 'RETURN_MERCH_ORDER' | 'CANCEL_MERCH_ORDER' | 'CREATE_MERCH_ORDER', scope: string, body?: Uint8Array): IdempotencyRequest {
  const key = parseIdempotencyKey(request.headers['idempotency-key']);
  if (!key) throw idempotencyKeyInvalid();
  const target = request.raw.url ?? request.url;
  return { accountRef: `${me.accountId}#${scope}`, operation, key, requestHash: requestFingerprint(request.method, target, body ?? rawBodyOf(request)) };
}

@Controller('v1/partner')
export class PartnerMerchController {
  constructor(
    private readonly merch: MerchPartner,
    private readonly sellerCancel: MerchSellerCancel,
  ) {}

  @Get('merch-order-stats')
  @ContractRouteSchema({ query: ListPartnerMerchOrderStatsQueryParams, responses: { 200: ListPartnerMerchOrderStatsResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async stats(
    @ContractQuery(ListPartnerMerchOrderStatsQueryParams) q: z.output<typeof ListPartnerMerchOrderStatsQueryParams>,
    @CurrentPrincipal() me: Principal,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    void reply.header('cache-control', 'no-store');
    return shopGuard(() =>
      this.merch.stats(tenantOf(me), {
        ...(q.from === undefined ? {} : { from: q.from }),
        ...(q.to === undefined ? {} : { to: q.to }),
        ...(q.linkedProductionId === undefined ? {} : { linkedProductionId: q.linkedProductionId }),
        ...(q.cursor === undefined ? {} : { cursor: q.cursor }),
        limit: q.limit ?? 50,
      }),
    );
  }

  @Get('merch-order-items')
  // status는 쉼표로 여러 값을 받는 배열이라 Fastify 경로 스키마에 맡기지 않는다(경로 스키마가 배열로 바꾼 값을
  // @ContractQuery의 Zod 파이프가 '겹친 매개변수'로 거절한다). 검사는 @ContractQuery가 한다
  @ContractRouteSchema({ responses: { 200: ListPartnerMerchOrderItemsResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async items(
    @ContractQuery(ListPartnerMerchOrderItemsQueryParams) q: z.output<typeof ListPartnerMerchOrderItemsQueryParams>,
    @CurrentPrincipal() me: Principal,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    void reply.header('cache-control', 'no-store');
    return shopGuard(() =>
      this.merch.items(tenantOf(me), {
        ...(q.status === undefined ? {} : { status: q.status }),
        ...(q.fulfillment === undefined ? {} : { fulfillment: q.fulfillment }),
        ...(q.productId === undefined ? {} : { productId: q.productId }),
        ...(q.orderNumber === undefined ? {} : { orderNumber: q.orderNumber }),
        ...(q.from === undefined ? {} : { from: q.from }),
        ...(q.to === undefined ? {} : { to: q.to }),
        ...(q.cursor === undefined ? {} : { cursor: q.cursor }),
        limit: q.limit ?? 50,
      }),
    );
  }

  @Get('merch-orders/:orderId/delivery')
  @ContractRouteSchema({ params: GetPartnerMerchOrderDeliveryParams, responses: { 200: GetPartnerMerchOrderDeliveryResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async delivery(
    @ContractParams(GetPartnerMerchOrderDeliveryParams) p: z.output<typeof GetPartnerMerchOrderDeliveryParams>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    void reply.header('cache-control', 'no-store');
    return shopGuard(() => this.merch.delivery(tenantOf(me), actorOf(me, request), p.orderId));
  }

  @Put('merch-orders/:orderId/shipment')
  @HttpCode(200)
  @ContractRouteSchema({ params: PutPartnerMerchOrderShipmentParams, body: PutPartnerMerchOrderShipmentBody, responses: { 200: PutPartnerMerchOrderShipmentResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async orderShipment(
    @ContractParams(PutPartnerMerchOrderShipmentParams) p: z.output<typeof PutPartnerMerchOrderShipmentParams>,
    @ContractBody(PutPartnerMerchOrderShipmentBody) body: z.output<typeof PutPartnerMerchOrderShipmentBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return shopGuard(() => this.merch.orderShipment(tenantOf(me), p.orderId, { ...body, sharedBox: body.sharedBox ?? false }));
  }

  /** 보낼 수 없는 주문 취소(전자상거래법 제15조 제2항, ADR-0674 결정 7). 돈이 나가므로 파트너 관리자만 한다 */
  @Post('merch-orders/:orderId/cancellations')
  @HttpCode(200)
  @ContractRouteSchema({ params: CreatePartnerMerchOrderCancellationParams, body: CreatePartnerMerchOrderCancellationBody, responses: { 200: CreatePartnerMerchOrderCancellationResponse } })
  @Roles(['partner_admin'])
  async cancelOrder(
    @ContractParams(CreatePartnerMerchOrderCancellationParams) p: z.output<typeof CreatePartnerMerchOrderCancellationParams>,
    @ContractBody(CreatePartnerMerchOrderCancellationBody) body: z.output<typeof CreatePartnerMerchOrderCancellationBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return shopGuard(() => this.sellerCancel.run(tenantOf(me), p.orderId, body.itemIds));
  }

  @Put('merch-order-items/:itemId/shipment')
  @HttpCode(200)
  @ContractRouteSchema({ params: PutPartnerMerchOrderItemShipmentParams, body: PutPartnerMerchOrderItemShipmentBody, responses: { 200: PutPartnerMerchOrderItemShipmentResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async shipment(
    @ContractParams(PutPartnerMerchOrderItemShipmentParams) p: z.output<typeof PutPartnerMerchOrderItemShipmentParams>,
    @ContractBody(PutPartnerMerchOrderItemShipmentBody) body: z.output<typeof PutPartnerMerchOrderItemShipmentBody>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ifMatch = request.headers['if-match'];
    const state = await shopGuard(() => this.merch.shipment(tenantOf(me), p.itemId, body, typeof ifMatch === 'string' ? ifMatch : undefined));
    void reply.header('etag', `"${state.version}"`);
    return state;
  }

  @Put('merch-order-items/:itemId/inbound-shipment')
  @HttpCode(200)
  @ContractRouteSchema({ params: PutPartnerMerchOrderItemReturnShipmentParams, body: PutPartnerMerchOrderItemReturnShipmentBody, responses: { 200: PutPartnerMerchOrderItemReturnShipmentResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async returnShipment(
    @ContractParams(PutPartnerMerchOrderItemReturnShipmentParams) p: z.output<typeof PutPartnerMerchOrderItemReturnShipmentParams>,
    @ContractBody(PutPartnerMerchOrderItemReturnShipmentBody) body: z.output<typeof PutPartnerMerchOrderItemReturnShipmentBody>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ifMatch = request.headers['if-match'];
    const state = await shopGuard(() => this.merch.returnShipment(tenantOf(me), p.itemId, body, typeof ifMatch === 'string' ? ifMatch : undefined));
    void reply.header('etag', `"${state.version}"`);
    return state;
  }

  @Post('merch-order-items/:itemId/arrival-confirmation')
  @HttpCode(200)
  @ContractRouteSchema({ params: CreatePartnerMerchOrderItemArrivalConfirmationParams, responses: { 200: CreatePartnerMerchOrderItemArrivalConfirmationResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async confirmArrival(
    @ContractParams(CreatePartnerMerchOrderItemArrivalConfirmationParams) p: z.output<typeof CreatePartnerMerchOrderItemArrivalConfirmationParams>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
  ) {
    const once = onceOf(request, me, 'RETURN_MERCH_ORDER', 'merch-arrival-confirmation');
    // 본문은 선택이다. 없으면 구매자가 택배비를 내지 않은 것으로 본다
    const body = CreatePartnerMerchOrderItemArrivalConfirmationBody.safeParse(request.body ?? {});
    if (!body.success) throw new RequestValidationError('invalid-body');
    return shopGuard(() => this.merch.confirmArrival(tenantOf(me), p.itemId, { buyerPaidShipping: body.data.buyerPaidShipping ?? false }, once));
  }

  @Post('merch-order-items/:itemId/arrival-rejection')
  @HttpCode(200)
  @ContractRouteSchema({
    params: CreatePartnerMerchOrderItemArrivalRejectionParams,
    body: CreatePartnerMerchOrderItemArrivalRejectionBody,
    responses: { 200: CreatePartnerMerchOrderItemArrivalRejectionResponse },
  })
  @Roles(['partner_admin', 'partner_member'])
  async rejectArrival(
    @ContractParams(CreatePartnerMerchOrderItemArrivalRejectionParams) p: z.output<typeof CreatePartnerMerchOrderItemArrivalRejectionParams>,
    @ContractBody(CreatePartnerMerchOrderItemArrivalRejectionBody) body: z.output<typeof CreatePartnerMerchOrderItemArrivalRejectionBody>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
  ) {
    const once = onceOf(request, me, 'RETURN_MERCH_ORDER', 'merch-arrival-rejection');
    return shopGuard(() => this.merch.rejectArrival(tenantOf(me), p.itemId, body, once));
  }

  @Post('merch-pickups')
  @HttpCode(200)
  @ContractRouteSchema({ body: CreatePartnerMerchPickupBody, responses: { 200: CreatePartnerMerchPickupResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async pickup(
    @ContractBody(CreatePartnerMerchPickupBody) body: z.output<typeof CreatePartnerMerchPickupBody>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
  ) {
    const once = onceOf(request, me, 'CANCEL_MERCH_ORDER', 'merch-pickup');
    return shopGuard(() => this.merch.pickup(tenantOf(me), body.voucherToken, once));
  }

  @Post('merch-shipment-imports')
  @HttpCode(200)
  @AcceptMultipart({ maxBytes: SHIPMENT_IMPORT_MAX_BYTES + 64 * 1024, tooLarge: importTooLarge })
  @ContractRouteSchema({ responses: { 200: CreatePartnerMerchShipmentImportResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async importShipments(@CurrentPrincipal() me: Principal, @Req() request: FastifyRequest) {
    const bytes = await shipmentFileOf(request);
    const digest = createHash('sha256').update(bytes).digest();
    const once = onceOf(request, me, 'CREATE_MERCH_ORDER', 'merch-shipment-import', new Uint8Array(digest));
    return shopGuard(() => this.merch.importShipments(tenantOf(me), bytes, once));
  }

  @Post('merch-shipment-import-previews')
  @HttpCode(200)
  @AcceptMultipart({ maxBytes: SHIPMENT_IMPORT_MAX_BYTES + 64 * 1024, tooLarge: importTooLarge })
  @ContractRouteSchema({ responses: { 200: CreatePartnerMerchShipmentImportPreviewResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async previewShipments(@CurrentPrincipal() me: Principal, @Req() request: FastifyRequest) {
    const bytes = await shipmentFileOf(request);
    return shopGuard(() => this.merch.previewShipments(tenantOf(me), bytes));
  }

  @Post('merch-delivery-exports')
  @HttpCode(200)
  @ContractRouteSchema({ body: CreatePartnerMerchDeliveryExportBody, responses: { 200: DeliveryExportFileResponse } })
  @Roles(['partner_admin'])
  async deliveryExport(
    @ContractBody(CreatePartnerMerchDeliveryExportBody) body: z.output<typeof CreatePartnerMerchDeliveryExportBody>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const token = request.headers['x-reauth-token'];
    const file = await shopGuard(() =>
      this.merch.deliveryExport(
        tenantOf(me),
        actorOf(me, request),
        typeof token === 'string' ? token : undefined,
        body,
      ),
    );
    void reply.header('cache-control', 'no-store');
    sendExportFile(reply, file);
  }
}
