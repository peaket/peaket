// 받는 층: 관제 파트너사·계약(openapi /v1/ops/promoters*, BAT-615 LCH-070, ADR-0320).
// 목록·상세·계약 이력은 operator·commander·cs_agent·cs_lead가 읽고(viewer 403), 등록·변경 요청은 operator·commander만 한다.
// 응답은 no-store이고 정산 계좌·결제사 내부 ID 원문을 싣지 않는다.
import { Body, Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, IdempotencyRequest, Idempotent, type IdempotencyRequest as IdempotencyRequestValue, type Principal, Roles } from '@peaket/platform';
import { z } from 'zod';
import { Promoters } from '../application/promoters.js';
import { PAYOUT_SELLER_STORES } from '../domain/payout-registration-port.js';
import { SELLER_REJECTION_CATEGORIES } from '../domain/seller-profile.js';

const GuaranteeKind = z.enum(['DEPOSIT', 'PERFORMANCE_BOND']);
const PromoterParams = z.object({ promoterId: z.string().min(1).max(64) });
const SellerChangeDecisionParams = z.object({ promoterId: z.string().min(1).max(64), requestId: z.string().min(1).max(64) });
/** 사업자등록증의 판매자 정보(openapi OpsPromoterBusiness, ADR-0656). 공백만 있는 칸은 빈 칸으로 본다 */
const PromoterBusinessBody = z
  .object({
    // 숫자 10자리인지만 본다. 마지막 자리 검산은 하지 않는다(ADR-0656 결정 2)
    businessRegNo: z.string().regex(/^[0-9]{3}-?[0-9]{2}-?[0-9]{5}$/),
    representative: z.string().trim().min(1).max(60),
    address: z.string().trim().min(1).max(200),
    phone: z.string().trim().min(1).max(30),
    email: z.email().max(200),
    mailOrderReportNo: z.string().trim().min(1).max(60).optional(),
    isVerified: z.boolean(),
  })
  .strict();
export const PromoterCreateBodySchema = z
  .object({
    legalName: z.string().min(1).max(100),
    business: PromoterBusinessBody,
    commissionRateBp: z.number().int().min(0).max(10_000),
    guaranteeRateBp: z.number().int().min(0).max(10_000),
    guaranteeKind: GuaranteeKind,
  })
  .strict();
export const PromoterChangeBodySchema = z
  .object({
    commissionRateBp: z.number().int().min(0).max(10_000).optional(),
    guaranteeRateBp: z.number().int().min(0).max(10_000).optional(),
    guaranteeKind: GuaranteeKind.optional(),
    reason: z.string().min(1).max(2_000),
  })
  .strict();
export const SellerChangeDecisionBodySchema = z
  .object({
    decision: z.enum(['APPLIED', 'REJECTED']),
    reason: z.string().min(1).max(500),
    // 반려에 없거나 승인에 있으면 도메인이 422로 막는다. 목록 밖 값은 여기서 400이다(ADR-0460 결정 5)
    reasonCategory: z.enum(SELLER_REJECTION_CATEGORIES).optional(),
  })
  .strict();

/** 운영자가 화면에서 본 세 값(openapi OpsBusinessVerificationCreate, ADR-0665) */
export const BusinessVerificationBodySchema = z
  .object({
    businessRegNo: z.string().trim().min(1).max(20),
    legalName: z.string().trim().min(1).max(200),
    representative: z.string().trim().min(1).max(100),
  })
  .strict();

const ContractView = z
  .object({
    commissionRateBp: z.number(),
    guaranteeRateBp: z.number(),
    guaranteeKind: GuaranteeKind,
    validFrom: z.string(),
    validUntil: z.string().nullable(),
    approvalId: z.string().nullable(),
  })
  .passthrough();
const PromoterDetailView = z
  .object({
    promoterId: z.string(),
    legalName: z.string(),
    contract: ContractView,
    pendingContractApprovalId: z.string().nullable(),
    seller: z.record(z.string(), z.unknown()).nullable(),
    verifiedAt: z.string().nullable(),
    verifiedBy: z.string().nullable(),
    payoutAccount: z.object({ bankCode: z.string(), last4: z.string(), holdUntil: z.string().nullable(), holderVerified: z.boolean() }).strict().nullable(),
    pgRegistration: z
      .object({
        tossEnabled: z.boolean(),
        portoneEnabled: z.boolean(),
        tossSellers: z.array(z.object({ pgStore: z.enum(PAYOUT_SELLER_STORES), status: z.string().nullable() }).strict()),
        portonePartnerRegistered: z.boolean(),
        readFailed: z.boolean(),
      })
      .strict(),
  })
  .passthrough();
const PromoterPageView = z
  .object({
    items: z.array(z.object({ promoterId: z.string(), legalName: z.string(), commissionRateBp: z.number(), guaranteeRateBp: z.number(), contractChangePending: z.boolean() })),
    nextCursor: z.string().nullable(),
  })
  .passthrough();
const ContractPageView = z.object({ items: z.array(ContractView), nextCursor: z.string().nullable() }).passthrough();
const SellerChangeDecisionView = z
  .object({
    promoterId: z.string(),
    requestId: z.string(),
    status: z.enum(['APPLIED', 'REJECTED']),
    decidedAt: z.string(),
    reason: z.string(),
    // 저장된 값 그대로라 이 판이 모르는 범주도 지난다(ADR-0460 결정 5)
    reasonCategory: z.string().nullable(),
    fields: z.array(z.string()),
    seller: z.record(z.string(), z.unknown()).nullable(),
  })
  .passthrough();
const BusinessVerificationView = z.object({ promoterId: z.string(), verifiedAt: z.string(), verifiedBy: z.string().nullable() }).strict();
const ApprovalView = z.record(z.string(), z.unknown());

const actorOf = (me: Principal) => ({ accountId: me.accountId, role: me.role ?? 'operator' });

@Controller('v1/ops/promoters')
export class OpsPromoterController {
  constructor(private readonly promoters: Promoters) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ responses: { 200: PromoterPageView } })
  async list(@Query() q: Record<string, string | undefined>) {
    return this.promoters.list({
      ...(q.q !== undefined ? { q: q.q } : {}),
      ...(q.cursor !== undefined ? { cursor: q.cursor } : {}),
      ...(q.limit !== undefined ? { limit: Number(q.limit) } : {}),
    });
  }

  @Post()
  @HttpCode(201)
  @Roles(['operator', 'commander'])
  @Idempotent({ operation: 'CREATE_OPS_PROMOTER' })
  @ContractRouteSchema({ body: PromoterCreateBodySchema, responses: { 201: PromoterDetailView } })
  async create(@ContractBody(PromoterCreateBodySchema) body: z.output<typeof PromoterCreateBodySchema>, @CurrentPrincipal() me: Principal, @IdempotencyRequest() once: IdempotencyRequestValue) {
    return this.promoters.create(body, actorOf(me), once);
  }

  @Get(':promoterId')
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: PromoterParams, responses: { 200: PromoterDetailView } })
  async detail(@ContractParams(PromoterParams) params: z.output<typeof PromoterParams>, @CurrentPrincipal() me: Principal) {
    return this.promoters.detail(params.promoterId, me.role);
  }

  @Get(':promoterId/contract-terms')
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: PromoterParams, responses: { 200: ContractPageView } })
  async terms(@ContractParams(PromoterParams) params: z.output<typeof PromoterParams>, @Query() q: Record<string, string | undefined>) {
    return this.promoters.terms(params.promoterId, {
      ...(q.cursor !== undefined ? { cursor: q.cursor } : {}),
      ...(q.limit !== undefined ? { limit: Number(q.limit) } : {}),
    });
  }

  @Post(':promoterId/contract-term-changes')
  @HttpCode(202)
  @Roles(['operator', 'commander'])
  @Idempotent({ operation: 'CREATE_OPS_PROMOTER_CONTRACT_CHANGE' })
  @ContractRouteSchema({ params: PromoterParams, body: PromoterChangeBodySchema, responses: { 202: ApprovalView } })
  async change(
    @ContractParams(PromoterParams) params: z.output<typeof PromoterParams>,
    @ContractBody(PromoterChangeBodySchema) body: z.output<typeof PromoterChangeBodySchema>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() once: IdempotencyRequestValue,
  ) {
    return this.promoters.requestChange(params.promoterId, body, actorOf(me), once);
  }

  /** 사업자 확인(SCR-065, ADR-0665). 다시 눌러도 처음 기록을 답하므로 Idempotency-Key를 받지 않는다 */
  @Post(':promoterId/business-verification')
  @HttpCode(200)
  @Roles(['operator', 'commander'])
  @Header('Cache-Control', 'no-store')
  @ContractRouteSchema({ params: PromoterParams, body: BusinessVerificationBodySchema, responses: { 200: BusinessVerificationView } })
  async verifyBusiness(
    @ContractParams(PromoterParams) params: z.output<typeof PromoterParams>,
    @ContractBody(BusinessVerificationBodySchema) body: z.output<typeof BusinessVerificationBodySchema>,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.promoters.verifyBusiness(params.promoterId, body, actorOf(me));
  }

  /**
   * 판매자 정보 변경 요청 검토(F-07-9, SCR-065 판매자 정보 탭). operator·commander만 결정하고 CS·viewer는 403이다.
   * 같은 결정 재요청은 처음 결정 시각으로 같은 200이라 Idempotency-Key를 받지 않는다(guidelines §4).
   */
  @Post(':promoterId/seller-profile-change-decisions/:requestId')
  @HttpCode(200)
  @Roles(['operator', 'commander'])
  @Header('Cache-Control', 'no-store')
  @ContractRouteSchema({ params: SellerChangeDecisionParams, body: SellerChangeDecisionBodySchema, responses: { 200: SellerChangeDecisionView } })
  async decideSellerChange(
    @ContractParams(SellerChangeDecisionParams) params: z.output<typeof SellerChangeDecisionParams>,
    @ContractBody(SellerChangeDecisionBodySchema) body: z.output<typeof SellerChangeDecisionBodySchema>,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.promoters.decideSellerChange(params.promoterId, params.requestId, body, actorOf(me));
  }
}
