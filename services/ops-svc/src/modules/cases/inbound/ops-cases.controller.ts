// 받는 층: CS 처리함 목록·상세·갱신(openapi listOpsCases·getOpsCase·updateOpsCase, gw-ops /v1/ops/cases*, F-06-2 GAT-280, ADR-0364 결정 5).
// 역할은 platform RolesGuard가 identity GetAdminAuthz로 판정한다(operator·commander·cs_agent·cs_lead, viewer는 403). 건 종류와 역할의 재판정은 CsCases가 한다.
// 단건 GET·PATCH 200은 ETag(판 번호)를 싣고, PATCH는 If-Match를 읽는다(없으면 428, 다르면 412, docs/api/guidelines.md '동시 수정').
// 응답은 Cache-Control: no-store다(가린 값과 처리 메모가 공용 캐시에 남지 않게).
// 추가 검증 이의 인정·기각(F-06-7, openapi createOpsCaseVerificationAppealDecision): 경로 역할은 넷이고(operator·commander가 403 case-update-not-allowed를 받게)
// 결정은 CS 담당자만 한다. Idempotency-Key(@Idempotent)·If-Match를 읽고 202에 해결한 새 판의 ETag를 싣는다.
// 문의 답변·진행 경과(F-06-5, openapi createOpsCaseReply): cs_agent만, Idempotency-Key 필수, core SupportCaseService.AddInquiryReply.
import { Body, Controller, Get, Header, Headers, HttpCode, Inject, Optional, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import { CreateOpsCaseAbuseFlagHandoverResponse, CreateOpsCaseMerchReturnDecisionBody, CreateOpsCaseMerchReturnDecisionResponse, CreateOpsCaseReplyResponse, CreateOpsCaseVerificationAppealDecisionResponse, GetOpsCaseResponse, ListOpsCasesResponse, PutOpsCaseInquiryHoldResponse, UpdateOpsCaseResponse } from '@peaket/contracts/openapi/ops';
import { ContractRouteSchema, CurrentPrincipal, Idempotent, IdempotencyRequest, idempotencyKeyInvalid, parseIdempotencyKey, ProblemError, Roles, type Principal } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { AbuseHandover } from '../application/abuse-handover.js';
import { CsCases } from '../application/cs-cases.js';
import { CaseReplies } from '../application/case-replies.js';
import { MerchReturnDecision } from '../application/merch-return-decision.js';
import { InquiryHold } from '../application/inquiry-hold.js';
import { INQUIRY_RETENTION_HOLDS } from '../domain/support-case.js';
import { ApprovalLifecycle } from '../../approvals/index.js';
import { DECIDE_VERIFICATION_APPEAL, VerificationAppealDecision } from '../application/verification-appeal-decision.js';
import { caseActionApprovalId } from '../domain/case-action-approval.js';
import { CS_CASE_STATUSES } from '../domain/cs-case.js';
import { OVERRIDE_REVIEW_RESULTS } from '../domain/override-review.js';
import { TICKET_ISSUE_REQUEUE, type TicketIssueRequeue, type TicketIssueRequeueResult } from '../domain/ticket-reissue.js';

const CASE_ROLES = ['operator', 'commander', 'cs_agent', 'cs_lead'] as const;
/**
 * 갱신 본문(openapi updateOpsCase). 배정 풀기는 null이고 빈 글은 400 invalid-body다(리뷰 RV-02).
 * 메모 글자 수(코드 포인트 2,000)는 CsCases가 서버 셈으로 다시 보고 넘으면 400 invalid-body다
 */
const UpdateBody = z
  .object({
    assignee: z.string().min(1).max(64).nullable().optional(),
    status: z.enum(CS_CASE_STATUSES).optional(),
    resultNote: z.string().max(4_000).optional(),
    inquiryGeneral: z.boolean().optional(),
    overrideReview: z.enum(OVERRIDE_REVIEW_RESULTS).optional(),
  })
  .strict();

/**
 * 이의 결정 본문(openapi createOpsCaseVerificationAppealDecision). 받는 층은 모양과 4,000자 상한만 보고,
 * 메모 2,000자(코드 포인트)·빈 메모는 받는 차례 끝에서 VerificationAppealDecision이 본다(bot-defense §12 '메모 길이')
 */
const DecisionBody = z
  .object({
    outcome: z.enum(['ACCEPTED', 'REJECTED']),
    resultNote: z.string().max(4_000).optional(),
  })
  .strict();

const CancellationDecisionBody = z.object({ decision: z.enum(['VOID', 'REFUND']), reason: z.string().min(1).max(2_000) }).strict();
/** 넘기는 까닭(openapi createOpsCaseAbuseFlagHandover). 받는 층은 모양만 보고 1~1,000자(코드 포인트)는 AbuseHandover가 센다 */
const AbuseHandoverBody = z.object({ reason: z.string().max(4_000) }).strict();
const SystemRefundBody = z.object({ reason: z.string().min(1).max(2_000) }).strict();
/**
 * 문의 답변 본문(openapi CaseReply). 모양(종류·8,000자 상한)만 여기서 보고,
 * NFC 정규화 뒤 grapheme 1~2,000자는 CaseReplies가 400으로 막는다(openapi createOpsCaseReply 400).
 */
const CaseReplyBody = z.object({ kind: z.enum(['ANSWER', 'PROGRESS']), body: z.string().max(8_000) }).strict();

/** 문의 보전 표시(openapi putOpsCaseInquiryHold). null이면 표시를 푼다 */
const InquiryHoldBody = z.object({ hold: z.enum(INQUIRY_RETENTION_HOLDS).nullable() }).strict();

const etagOf = (version: number): string => `"${version}"`;
const alreadyResolved = (): ProblemError => new ProblemError({ type: 'case-already-resolved', status: 409, title: '이미 해결한 건입니다' });
const entryRecordMissing = (): ProblemError => new ProblemError({ type: 'case-entry-record-missing', status: 409, title: '입장 기록이 없어 취소를 무효로 할 수 없습니다' });
type RefundBasis = NonNullable<Awaited<ReturnType<ApprovalLifecycle['refundBasis']>>>;
/** 건에서 고정한 승인 ID의 저장이 이미 있는 같은 ID와 부딪혔다(승인 수명주기의 409 approval-conflict, ADR-0423 결정 1) */
const isApprovalConflict = (e: unknown): boolean => e instanceof ProblemError && e.slug === 'approval-conflict';
const actorOf = (me: Principal) => ({ accountId: me.accountId, role: me.role ?? 'viewer' });
const one = (v: string | string[] | undefined): string | undefined => (typeof v === 'string' ? v : undefined);

@Controller('v1/ops/cases')
export class OpsCasesController {
  constructor(
    private readonly cases: CsCases,
    private readonly decision: VerificationAppealDecision,
    @Optional() private readonly approvalLifecycle?: ApprovalLifecycle,
    @Optional() private readonly caseReplies?: CaseReplies,
    @Optional() @Inject(TICKET_ISSUE_REQUEUE) private readonly ticketReissuePort?: TicketIssueRequeue,
    @Optional() private readonly abuseHandover?: AbuseHandover,
    @Optional() private readonly inquiryHold?: InquiryHold,
    @Optional() private readonly merchReturnDecision?: MerchReturnDecision,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles([...CASE_ROLES])
  @ContractRouteSchema({ responses: { 200: ListOpsCasesResponse } })
  async list(@Query() q: Record<string, string | string[] | undefined>, @CurrentPrincipal() me: Principal) {
    // 하나만 받는 조건이 두 번 오면 거절한다(ASVS v5.0.0-15.3.7). 앞서는 조건이 사라져 거르지 않은 목록이 나갔다
    if (Object.values(q).some(Array.isArray)) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
    return this.cases.list(actorOf(me), { kind: one(q.kind), status: one(q.status), dueWithinDays: one(q.dueWithinDays), cursor: one(q.cursor), limit: one(q.limit) });
  }

  @Get(':caseId')
  @Header('Cache-Control', 'no-store')
  @Roles([...CASE_ROLES])
  @ContractRouteSchema({ responses: { 200: GetOpsCaseResponse } })
  async get(@Param('caseId') caseId: string, @CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: FastifyReply) {
    const out = await this.cases.get(actorOf(me), caseId);
    void reply.header('etag', etagOf(out.version));
    return out.view;
  }

  @Patch(':caseId')
  @Header('Cache-Control', 'no-store')
  @Roles([...CASE_ROLES])
  @ContractRouteSchema({ responses: { 200: UpdateOpsCaseResponse } })
  async update(
    @Param('caseId') caseId: string,
    @Body() body: unknown,
    @CurrentPrincipal() me: Principal,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const parsed = UpdateBody.safeParse(body ?? {});
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    const out = await this.cases.update(actorOf(me), caseId, one(headers['if-match']), parsed.data);
    void reply.header('etag', etagOf(out.version));
    return out.view;
  }

  /**
   * 문의 답변·진행 경과(openapi createOpsCaseReply, F-06-5). 답변은 상담원(cs_agent)만 한다(D25-8 바1, docs/planning/03 §3 '고객 문의'). 문의가 이어진 건만 받는다.
   * Idempotency-Key는 필수이고 core SupportCaseService.AddInquiryReply의 request_id로 쓴다(같은 키는 같은 기록).
   */
  @Post(':caseId/replies')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @Roles(['cs_agent'])
  @ContractRouteSchema({ responses: { 201: CreateOpsCaseReplyResponse } })
  async reply(
    @Param('caseId') caseId: string,
    @Body() body: unknown,
    @CurrentPrincipal() me: Principal,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
  ): Promise<Record<string, unknown>> {
    const key = parseIdempotencyKey(idempotencyKey);
    if (!key) throw idempotencyKeyInvalid();
    const parsed = CaseReplyBody.safeParse(body ?? {});
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    if (!this.caseReplies) throw new ProblemError({ type: 'support-unavailable', status: 503, title: '문의 연결을 사용할 수 없습니다' });
    return this.caseReplies.reply(actorOf(me), caseId, key, parsed.data.kind, parsed.data.body);
  }

  /** 문의 보전 표시(ADR-0551). 같은 값을 다시 보내도 결과가 같다. 해결한 건도 받는다 */
  @Put(':caseId/inquiry-hold')
  @Header('Cache-Control', 'no-store')
  @Roles(['cs_agent', 'cs_lead'])
  @ContractRouteSchema({ responses: { 200: PutOpsCaseInquiryHoldResponse } })
  async setInquiryHold(
    @Param('caseId') caseId: string,
    @Body() body: unknown,
    @CurrentPrincipal() me: Principal,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ hold: string | null; purgeAt: string | null }> {
    const parsed = InquiryHoldBody.safeParse(body ?? {});
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    if (!this.inquiryHold) throw new ProblemError({ type: 'support-unavailable', status: 503, title: '문의 연결을 사용할 수 없습니다' });
    const out = await this.inquiryHold.set(actorOf(me), caseId, ifMatch, parsed.data.hold);
    void reply.header('etag', etagOf(out.version));
    return out.view;
  }

  @Post(':caseId/verification-appeal-decision')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @Roles([...CASE_ROLES])
  @Idempotent({ operation: DECIDE_VERIFICATION_APPEAL })
  @ContractRouteSchema({ responses: { 202: CreateOpsCaseVerificationAppealDecisionResponse } })
  async decide(
    @Param('caseId') caseId: string,
    @Body() body: unknown,
    @CurrentPrincipal() me: Principal,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @IdempotencyRequest() idem: IdempotencyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const parsed = DecisionBody.safeParse(body ?? {});
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    const out = await this.decision.handle(actorOf(me), caseId, one(headers['if-match']), idem, parsed.data);
    void reply.header('etag', etagOf(out.version));
    return out.view;
  }
  /**
   * GAT-300 FLAGGED 취소 무효(VOID)/환급(REFUND) 결정(F-06-3 IR-11). cs_lead만.
   * 확인 차례(ADR-0423 결정 1): 본문 400 → 없는 건 404 → 종류 409 case-not-flagged → 이미 해결한 건 409 case-already-resolved → 승인 연결 503
   * → 이 건의 환불 승인 업무(고정 ID)가 이미 있으면 purchase를 부르지 않고 건을 마저 해결한 뒤 409 → 근거 404 → 결정별 처리 → 건 해결.
   * REFUND는 건에서 고정한 승인 ID로 한 번만 저장되고(겨룬 저장은 409), VOID는 purchase 취소 행 무효의 조건부 갱신이 한 번만 가른다
   */
  @Post(':caseId/cancellation-decision')
  @HttpCode(200)
  @Roles(['cs_lead'])
  @ContractRouteSchema({ responses: { 200: z.record(z.string(), z.unknown()) } })
  async cancellationDecision(@Param('caseId') caseId: string, @Body() body: unknown, @CurrentPrincipal() me: Principal) {
    const parsed = CancellationDecisionBody.safeParse(body ?? {});
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    const before = await this.cases.get(actorOf(me), caseId);
    if (before.view.kind !== 'FLAGGED') throw new ProblemError({ type: 'case-not-flagged', status: 409, title: '이상 표시 건이 아닙니다' });
    // 해결된 건은 다시 고치지 못한다(transfer-refund §7.1): ticket-svc·purchase를 부르기 전에 막는다
    if (before.view.status === 'RESOLVED') throw alreadyResolved();
    if (!this.approvalLifecycle) throw new ProblemError({ type: 'approval-link-unavailable', status: 503, title: '승인 업무 연결을 사용할 수 없습니다' });
    const lifecycle = this.approvalLifecycle;
    const id = before.view.caseId;
    const decision = parsed.data.decision;
    const resolve = (note: string) => this.#resolveCase(id, note, me);
    // 앞 REFUND가 승인 업무를 저장하고 건 해결만 실패했다(다시 누름): 그 승인 업무의 사유로 건을 마저 해결한다
    const approvalId = caseActionApprovalId('case-cancellation-refund', id);
    const existing = await this.#caseApproval(lifecycle, approvalId);
    if (existing) {
      await resolve(`cancellation-decision:REFUND:${existing.reasonText}`);
      throw alreadyResolved();
    }
    // FLAGGED 건의 대상은 취소 ID다. purchase basis가 주문 ID와 남은 환급액을 돌려준다(IR-11)
    const basis = await lifecycle.refundBasis(before.view.targetRef);
    if (!basis) throw new ProblemError({ type: 'approval-target-not-found', status: 404, title: '승인 대상을 찾지 못했습니다' });
    if (decision === 'VOID') {
      const voided = await this.#voidFlaggedCancellation(lifecycle, before.view.targetRef, basis);
      if (voided === 'ALREADY_VOIDED') {
        await resolve(`cancellation-decision:VOID:${parsed.data.reason}`);
        throw alreadyResolved();
      }
    } else {
      await this.#requestFlaggedRefund(lifecycle, before.view.targetRef, basis.refundableAmount, approvalId, parsed.data.reason, me);
    }
    await resolve(`cancellation-decision:${decision}:${parsed.data.reason}`);
    const after = await this.cases.get(actorOf(me), caseId);
    return after.view;
  }

  /**
   * FLAGGED 취소를 무효로 돌린다: 입장 기록 확인 → ticket-svc 무효 → 취소 행 무효.
   * 앞 요청이나 겨룬 요청이 이미 무효로 끝냈으면 'ALREADY_VOIDED'다(부르는 쪽이 건만 마저 해결하고 409)
   */
  async #voidFlaggedCancellation(lifecycle: ApprovalLifecycle, cancellationId: string, basis: RefundBasis): Promise<'VOIDED' | 'ALREADY_VOIDED'> {
    // 환급으로 끝난 취소는 무효로 돌리지 못한다(IR-30)
    if (basis.cancellationState === 'REFUNDED') throw new ProblemError({ type: 'case-cancellation-not-voidable', status: 409, title: '이미 환급·무효로 끝난 취소입니다' });
    // 앞 VOID가 무효까지 끝내고 건 해결만 실패했다(다시 누름): ticket-svc를 다시 부르지 않고 이번 사유로 마저 해결한다
    if (basis.cancellationState === 'VOIDED') return 'ALREADY_VOIDED';
    // 취소 무효는 입장 기록이 있어야 한다(계획 §4.1). 없으면 ticket-svc를 부르지 않는다(IR-30)
    if (!basis.entryRecorded) throw entryRecordMissing();
    // ticket-svc VoidTickets는 (주문, 발권 세대)로 멱등이라 겹친 두 요청이 함께 불러도 결과가 같다(ADR-0423 결정 1 '동시 VOID 둘')
    const out = await lifecycle.voidOrder(basis.orderId, 'FLAGGED_VOID', { ...(basis.issueGeneration !== undefined ? { issueGeneration: basis.issueGeneration } : {}), ...(basis.eventId !== undefined ? { eventId: basis.eventId } : {}), ...(basis.ticketIds !== undefined ? { ticketIds: basis.ticketIds } : {}) });
    if (out.alreadyEntered === 0) throw entryRecordMissing();
    // 근거의 주문 ID가 건의 대상 그대로면 따로 끝낼 취소 행이 없다
    if (basis.orderId === cancellationId) return 'VOIDED';
    // 취소 행 무효는 조건부 갱신이라 한 요청만 참이다. 진 요청은 근거를 다시 읽어 이미 VOIDED면 건을 마저 해결하고 409다
    if (await lifecycle.voidCancellation(cancellationId)) return 'VOIDED';
    const again = await lifecycle.refundBasis(cancellationId);
    if (again?.cancellationState === 'VOIDED') return 'ALREADY_VOIDED';
    throw new ProblemError({ type: 'case-cancellation-void-failed', status: 409, title: '취소 행을 무효로 끝내지 못했습니다' });
  }

  /** FLAGGED 취소의 남은 금액 환불 승인 업무를 건에서 고정한 ID로 만든다 */
  async #requestFlaggedRefund(lifecycle: ApprovalLifecycle, cancellationId: string, amount: number, approvalId: string, reasonText: string, me: Principal): Promise<void> {
    if (amount <= 0) throw new ProblemError({ type: 'case-nothing-to-refund', status: 409, title: '환급할 남은 금액이 없습니다' });
    try {
      await lifecycle.request(
        { kind: 'SYSTEM_FAULT_REFUND', targetRef: cancellationId, amount, reasonCode: 'FLAGGED_REFUND', reasonText },
        { ...actorOf(me), sessionId: 'case-action' },
        { approvalId, origin: 'CASE_ACTION' },
      );
    } catch (e) {
      // 같은 건의 다른 요청이 먼저 저장했다(겨룸). 건 해결은 이긴 요청이 한다
      if (isApprovalConflict(e)) throw alreadyResolved();
      throw e;
    }
  }

  /**
   * GAT-300 TICKET_NOT_ISSUED(F-06-3 IR-11)와 PRF-175 CHARGED_ON_CLOSED_ORDER의 시스템 잘못 환불 승인 업무. cs_lead만.
   * 승인 사유 코드는 건 종류이고, 금액은 그 주문의 남은 환급액이다(ADR-0106 결정 3, ADR-0400).
   * 건마다 승인 업무는 하나다(ADR-0423 결정 1): 확인 차례는 본문 400 → 없는 건 404 → 종류 409 case-not-refundable → 이미 해결한 건 409
   * → 승인 연결 503 → 이 건의 승인 업무가 이미 있으면 purchase를 부르지 않고 건을 마저 해결한 뒤 409 → 근거 404 → 남은 환급액 0원 409(건 그대로)
   * → 승인 저장(건에서 고정한 ID, 겨루면 409) → 건 해결 → 201. 요청 역할은 실제 역할(cs_lead)로 남는다(결정 4)
   */
  @Post(':caseId/system-refund')
  @HttpCode(201)
  @Roles(['cs_lead'])
  @ContractRouteSchema({ responses: { 201: z.record(z.string(), z.unknown()) } })
  async systemRefund(@Param('caseId') caseId: string, @Body() body: unknown, @CurrentPrincipal() me: Principal) {
    const parsed = SystemRefundBody.safeParse(body ?? {});
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    const before = await this.cases.get(actorOf(me), caseId);
    const kind = before.view.kind;
    if (kind !== 'TICKET_NOT_ISSUED' && kind !== 'CHARGED_ON_CLOSED_ORDER') throw new ProblemError({ type: 'case-not-refundable', status: 409, title: '시스템 잘못 환불 대상 건이 아닙니다' });
    if (before.view.status === 'RESOLVED') throw alreadyResolved();
    if (!this.approvalLifecycle) throw new ProblemError({ type: 'approval-link-unavailable', status: 503, title: '승인 업무 연결을 사용할 수 없습니다' });
    const lifecycle = this.approvalLifecycle;
    const id = before.view.caseId;
    const approvalId = caseActionApprovalId('case-system-refund', id);
    // 승인 업무를 저장하고 건 해결만 실패한 다시 누름: purchase를 부르지 않고 그 승인 업무의 사유로 건을 마저 해결한다
    const existing = await this.#caseApproval(lifecycle, approvalId);
    if (existing) {
      await this.#resolveCase(id, `system-refund:${existing.reasonText}`, me);
      throw alreadyResolved();
    }
    const basis = await lifecycle.refundBasis(before.view.targetRef);
    if (!basis) throw new ProblemError({ type: 'approval-target-not-found', status: 404, title: '승인 대상을 찾지 못했습니다' });
    if (basis.refundableAmount <= 0) throw new ProblemError({ type: 'case-nothing-to-refund', status: 409, title: '환급할 남은 금액이 없습니다' });
    let approval: Awaited<ReturnType<ApprovalLifecycle['request']>>;
    try {
      approval = await lifecycle.request(
        { kind: 'SYSTEM_FAULT_REFUND', targetRef: basis.orderId, amount: basis.refundableAmount, reasonCode: kind, reasonText: parsed.data.reason },
        { ...actorOf(me), sessionId: 'case-action' },
        { approvalId, origin: 'CASE_ACTION' },
      );
    } catch (e) {
      // 같은 건의 다른 요청이 먼저 저장했다(겨룸). 건 해결은 이긴 요청이 한다
      if (isApprovalConflict(e)) throw alreadyResolved();
      throw e;
    }
    await this.#resolveCase(id, `system-refund:${parsed.data.reason}`, me);
    return approval;
  }

  /** 현장 확인 건을 남용 표시로 넘기기(GAT-310, ADR-0532). 예매 제한은 걸지 않는다. 같은 건을 다시 넘기면 같은 답이다 */
  @Post(':caseId/abuse-flag-handover')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles(['cs_agent', 'cs_lead'])
  @ContractRouteSchema({ responses: { 200: CreateOpsCaseAbuseFlagHandoverResponse } })
  async handOverToAbuseFlag(
    @Param('caseId') caseId: string,
    @Body() body: unknown,
    @CurrentPrincipal() me: Principal,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const parsed = AbuseHandoverBody.safeParse(body ?? {});
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    if (!this.abuseHandover) throw new ProblemError({ type: 'approval-link-unavailable', status: 503, title: '승인 업무 연결을 사용할 수 없습니다' });
    const out = await this.abuseHandover.handle(actorOf(me), caseId, ifMatch, parsed.data.reason);
    void reply.header('etag', etagOf(out.version));
    return out.result;
  }

  /** 굿즈 반품의 인정·거절 확정(ADR-0628). 판단을 core-svc에 적고 건을 해결한다 */
  @Post(':caseId/merch-return-decision')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles(['cs_agent', 'cs_lead'])
  @ContractRouteSchema({ responses: { 200: CreateOpsCaseMerchReturnDecisionResponse } })
  async decideMerchReturn(
    @Param('caseId') caseId: string,
    @Body() body: unknown,
    @CurrentPrincipal() me: Principal,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const parsed = CreateOpsCaseMerchReturnDecisionBody.strict().safeParse(body ?? {});
    if (!parsed.success || parsed.data.reason.trim() === '') throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    if (!this.merchReturnDecision) throw new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다' });
    const out = await this.merchReturnDecision.decide(actorOf(me), caseId, ifMatch, parsed.data);
    void reply.header('etag', etagOf(out.version));
    return out.view;
  }

  /** GAT-300 TICKET_NOT_ISSUED의 '다시 발권'(F-06-3 T3). cs_agent·cs_lead가 발권 큐의 다음 시도를 당긴다. 건은 유지한다. */
  @Post(':caseId/ticket-reissue')
  @HttpCode(202)
  @Roles(['cs_agent', 'cs_lead'])
  @ContractRouteSchema({ responses: { 202: z.object({ status: z.literal('REQUEUED'), orderId: z.string() }) } })
  async ticketReissue(@Param('caseId') caseId: string, @CurrentPrincipal() me: Principal) {
    const before = await this.cases.get(actorOf(me), caseId);
    // 오류 이름은 목록(openapi x-peaket-problem-types)의 기존 이름을 쓰고 이 경로의 사정은 detail에 둔다(PRF-192)
    if (before.view.kind !== 'TICKET_NOT_ISSUED') {
      throw new ProblemError({ type: 'case-action-not-applicable', status: 409, title: '이 건 종류에는 이 처리가 없습니다', detail: '다시 발권은 미발권(TICKET_NOT_ISSUED) 건만 합니다' });
    }
    if (before.view.status === 'RESOLVED') throw new ProblemError({ type: 'case-already-resolved', status: 409, title: '이미 해결한 건입니다' });
    if (!this.ticketReissuePort) throw new ProblemError({ type: 'purchase-unavailable', status: 503, title: 'purchase-svc에 연결하지 못했습니다', detail: '다시 발권 연결이 조립되지 않았습니다' });
    let result: TicketIssueRequeueResult;
    try {
      result = await this.ticketReissuePort.requeue(before.view.targetRef);
    } catch {
      // purchase 5xx·시간 초과·연결 실패(openapi createOpsCaseTicketReissue 503)
      throw new ProblemError({ type: 'purchase-unavailable', status: 503, title: 'purchase-svc에 연결하지 못했습니다', detail: '다시 발권 요청이 purchase-svc에 닿지 못했습니다' });
    }
    if (result === 'not-found') throw new ProblemError({ type: 'order-not-found', status: 404, title: '주문을 찾지 못했습니다', detail: '발권 큐 행이 없는 주문입니다' });
    if (result === 'not-approved') throw new ProblemError({ type: 'ticket-issue-not-approved', status: 409, title: '발권할 수 있는 주문 상태가 아닙니다' });
    return { status: 'REQUEUED' as const, orderId: before.view.targetRef };
  }

  /** 건 처리 행동의 시스템 해결. 해결 시각은 CsCases에 주입한 시계의 지금이다(벽시계가 아니다, PRF-175-FIX 시험 이의 7) */
  #resolveCase(caseId: string, note: string, me: Principal) {
    return this.cases.resolveAsSystem(caseId, note, undefined, me.accountId);
  }

  /**
   * 그 건의 고정 승인 ID로 이미 저장된 승인 업무(없으면 undefined, ADR-0423 결정 1).
   * 승인 수명주기 연결에 조회 면이 없는 조립(F-06-3 받는 층 단위 시험의 대역)은 미리 보기 없이 저장 충돌 가드만 쓴다
   */
  async #caseApproval(lifecycle: ApprovalLifecycle, approvalId: string) {
    return lifecycle.find?.(approvalId);
  }
}
