// 받는 층: 승인 업무 목록·상세·요청·승인·반려·철회(openapi /v1/ops/approval-requests*, BAT-615 LCH-070, BAT-045 BOT-152, F-06-3).
// 지급 묶음·계약 조건 변경·commander 역할 변경·정산서 조정·일반 승인 수명주기를 ApprovalRouter가 kind로 나눈다.
import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, idempotencyKeyInvalid, parseIdempotencyKey, ProblemError, type Principal, Roles } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApprovalRouter } from '../application/approval-router.js';
import type { OpsActor } from '../../payouts/index.js';
import { clientIpOf } from '../../fan-lookup/index.js';
import { bareProblem, rememberRequestSource } from '../../investigations/index.js';

const ApprovalParams = z.object({ approvalId: z.string().min(1).max(64) });
const RejectBody = z.object({ reason: z.string().min(1).max(2_000) }).strict();
const WithdrawBody = z.object({ reason: z.string().min(1).max(2_000) }).strict();
// 빈 칸·공백은 받는 층에서 막지 않고 도메인 approvalDecisionCheck가 422 approval-reason-required로 가른다(RV-02).
// 1,000자 초과는 형식 오류라 받는 층 max(1_000)이 400 invalid-body로 막는다(api/guidelines.md §2, openapi ApprovalDecisionBody).
const DecisionBody = z
  .object({
    reason: z.string().max(1_000).optional(),
    excludeAccountIds: z.array(z.string()).max(100).optional(),
    excludeTicketIds: z.array(z.string()).max(500).optional(),
  })
  .strict();
const CreateBody = z
  .object({
    kind: z.string().min(1).max(64),
    targetRef: z.string().min(1).max(64),
    amount: z.number().int().min(0),
    reasonCode: z.string().min(1).max(64),
    reasonText: z.string().min(1).max(2_000),
    evidenceChecked: z.string().min(1).max(200).optional(),
    relatedOrderIds: z.array(z.string().min(1).max(64)).min(1).max(20).optional(),
  })
  .strict();
/** openapi listOpsApprovalRequests의 kind 값 */
const APPROVAL_KINDS: ReadonlySet<string> = new Set([
  'SYSTEM_FAULT_REFUND', 'DISCRETIONARY_WAIVER', 'TRANSFER_RECLAIM', 'BOOKING_RESTRICTION', 'PAYOUT_BATCH', 'SETTLEMENT_ADJUSTMENT', 'COMMANDER_ROLE_CHANGE',
  'CONTRACT_TERMS_CHANGE', 'MINOR_CONTRACT_CANCEL', 'SALE_SUSPENSION', 'SALE_RESUMPTION', 'FRAUD_ACTION', 'PAYMENT_REFUND_RESEND', 'PAYMENT_LEDGER_CORRECTION',
]);
const ApprovalView = z.record(z.string(), z.unknown());
const ApprovalPage = z.object({ items: z.array(ApprovalView), nextCursor: z.string().nullable() });

const actorOf = (me: Principal): OpsActor => ({ accountId: me.accountId, sessionId: me.sessionId, role: me.role ?? 'operator' });
const bad = (title: string): never => {
  throw new ProblemError({ type: 'invalid-query', status: 400, title });
};
const num = (v: string | undefined, fallback: number): number => {
  const n = Number(v ?? fallback);
  if (!Number.isSafeInteger(n) || n < 1 || n > 100) bad('limit이 맞지 않습니다');
  return n;
};
const ifMatchOf = (request: FastifyRequest): string | undefined => {
  const raw = request.headers['if-match'];
  return typeof raw === 'string' ? raw : undefined;
};

@Controller('v1/ops/approval-requests')
export class ApprovalsController {
  constructor(private readonly router: ApprovalRouter) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ responses: { 200: ApprovalPage } })
  async list(@Query() q: Record<string, string | undefined>, @CurrentPrincipal() me: Principal) {
    // 하나만 받는 조건이 두 번 오면 거절한다(ASVS v5.0.0-15.3.7)
    if (Object.values(q).some(Array.isArray)) bad('같은 조건을 두 번 보냈습니다');
    const status = q.status ? q.status.split(',') : undefined;
    const kind = q.kind ? q.kind.split(',') : undefined;
    if (kind?.some((k) => !APPROVAL_KINDS.has(k))) bad('모르는 승인 종류입니다');
    return this.router.list({ ...(status ? { status } : {}), ...(kind ? { kind } : {}), ...(q.awaitingMyApproval === 'true' ? { awaitingMyApproval: true } : {}), ...(q.requestedByMe === 'true' ? { requestedByMe: true } : {}), ...(q.cursor ? { cursor: q.cursor } : {}), limit: num(q.limit, 50) }, actorOf(me));
  }

  @Get(':approvalId')
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: ApprovalParams, responses: { 200: ApprovalView } })
  async get(@ContractParams(ApprovalParams) params: z.output<typeof ApprovalParams>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest) {
    // 부정 예매 승인 업무의 상세에는 사건 요약이 있어 접속기록을 남긴다
    rememberRequestSource(clientIpOf(request));
    return this.router.get(params.approvalId, actorOf(me));
  }

  /**
   * 일반 승인 업무 요청(F-06-3). 받는 종류는 예외 환불·재량 면제·양도 회수·미성년 계약 취소 넷이다.
   * 부정 예매 조치는 사건 조치 요청 경로로만 만들고, 그 밖의 종류는 이 경로에서 422로 거절한다(R-T33 ⑤).
   */
  @Post()
  @HttpCode(201)
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ responses: { 201: ApprovalView } })
  async create(@Body() raw: unknown, @Headers('idempotency-key') idempotencyKey: string | undefined, @CurrentPrincipal() me: Principal) {
    const body = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    if (body.kind === 'FRAUD_ACTION') throw bareProblem('fraud-action-requires-case-request', 422, 'FRAUD_ACTION은 사건 조치 요청 경로로만 만듭니다');
    const parsed = CreateBody.safeParse(body);
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    const key = parseIdempotencyKey(idempotencyKey);
    if (!key) throw idempotencyKeyInvalid();
    return this.router.create(parsed.data, actorOf(me), key);
  }

  @Post(':approvalId/approvals')
  @HttpCode(200)
  @Roles(['commander', 'cs_lead'])
  @ContractRouteSchema({ params: ApprovalParams, responses: { 200: ApprovalView } })
  async approve(@ContractParams(ApprovalParams) params: z.output<typeof ApprovalParams>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest, @Body() raw?: unknown) {
    // 자격 없는 승인·반려 시도도 접속기록에 남는다
    rememberRequestSource(clientIpOf(request));
    const token = request.headers['x-reauth-token'];
    const parsed = DecisionBody.safeParse(raw ?? {});
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    const data = parsed.data;
    return this.router.approve(params.approvalId, actorOf(me), typeof token === 'string' ? token : undefined, data.reason, ifMatchOf(request), {
      ...(data.excludeAccountIds ? { excludeAccountIds: data.excludeAccountIds } : {}),
      ...(data.excludeTicketIds ? { excludeTicketIds: data.excludeTicketIds } : {}),
    });
  }

  @Post(':approvalId/rejections')
  @HttpCode(200)
  @Roles(['commander', 'cs_lead'])
  @ContractRouteSchema({ params: ApprovalParams, body: RejectBody, responses: { 200: ApprovalView } })
  async reject(@ContractParams(ApprovalParams) params: z.output<typeof ApprovalParams>, @ContractBody(RejectBody) body: z.output<typeof RejectBody>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest) {
    rememberRequestSource(clientIpOf(request));
    return this.router.reject(params.approvalId, actorOf(me), body.reason, ifMatchOf(request));
  }

  @Post(':approvalId/withdrawals')
  @HttpCode(200)
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: ApprovalParams, body: WithdrawBody, responses: { 200: ApprovalView } })
  async withdraw(@ContractParams(ApprovalParams) params: z.output<typeof ApprovalParams>, @ContractBody(WithdrawBody) body: z.output<typeof WithdrawBody>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest) {
    return this.router.withdraw(params.approvalId, actorOf(me), body.reason, ifMatchOf(request));
  }
}
