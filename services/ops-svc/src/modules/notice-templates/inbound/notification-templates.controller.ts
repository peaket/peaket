// 받는 층: 알림 템플릿 목록·상세·등록·내부 검토·제공자 제출·상태 새로 고침·활성·폐기(SCR-073).
// 정본: openapi /v1/ops/notification-templates* (operationId 8개), ADR-0391, notify §4.12.
// 권한: 읽기는 viewer·operator·commander·cs_agent·cs_lead, 등록·제출은 operator·commander,
// 내부 검토는 cs_lead, 활성·폐기는 commander다. 멱등 쓰기는 Idempotency-Key를 요구한다.
import { Body, Controller, Get, Header, HttpCode, Post } from '@nestjs/common';
import {
  CreateOpsNotificationTemplateActivationBody,
  CreateOpsNotificationTemplateActivationHeader,
  CreateOpsNotificationTemplateActivationParams,
  CreateOpsNotificationTemplateActivationResponse,
  CreateOpsNotificationTemplateBody,
  CreateOpsNotificationTemplateHeader,
  CreateOpsNotificationTemplateProviderRefreshParams,
  CreateOpsNotificationTemplateProviderRefreshResponse,
  CreateOpsNotificationTemplateResponse,
  CreateOpsNotificationTemplateRetirementBody,
  CreateOpsNotificationTemplateRetirementHeader,
  CreateOpsNotificationTemplateRetirementParams,
  CreateOpsNotificationTemplateRetirementResponse,
  CreateOpsNotificationTemplateReviewBody,
  CreateOpsNotificationTemplateReviewHeader,
  CreateOpsNotificationTemplateReviewParams,
  CreateOpsNotificationTemplateReviewResponse,
  CreateOpsNotificationTemplateSubmissionHeader,
  CreateOpsNotificationTemplateSubmissionParams,
  CreateOpsNotificationTemplateSubmissionResponse,
  GetOpsNotificationTemplateParams,
  GetOpsNotificationTemplateResponse,
  ListOpsNotificationTemplatesQueryParams,
  ListOpsNotificationTemplatesResponse,
} from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, IdempotencyRequest as Idem, Idempotent, type Principal, Roles, ProblemError } from '@peaket/platform';
import { z } from 'zod';
import { NotificationTemplates, type NotificationTemplateIdempotencyInput } from '../application/notification-templates.js';

const actorOf = (me: Principal) => ({ accountId: me.accountId, sessionId: me.sessionId, role: me.role ?? 'operator' });
const idemOf = (idem: Idem): NotificationTemplateIdempotencyInput => ({ key: idem.key, requestHash: Buffer.from(idem.requestHash).toString('hex') });
const invalidBody = () => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });

@Controller('v1/ops/notification-templates')
export class NotificationTemplatesController {
  constructor(private readonly templates: NotificationTemplates) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @Roles(['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ query: ListOpsNotificationTemplatesQueryParams, responses: { 200: ListOpsNotificationTemplatesResponse } })
  async list(@ContractQuery(ListOpsNotificationTemplatesQueryParams) query: z.output<typeof ListOpsNotificationTemplatesQueryParams>) {
    return this.templates.list({
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.locale ? { locale: query.locale } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.cursor ? { cursor: query.cursor } : {}),
      limit: query.limit ?? 50,
    });
  }

  @Post()
  @HttpCode(201)
  @Roles(['operator', 'commander'])
  @Idempotent({ operation: 'CREATE_OPS_NOTIFICATION_TEMPLATE' })
  @ContractRouteSchema({ headers: CreateOpsNotificationTemplateHeader, body: CreateOpsNotificationTemplateBody, responses: { 201: CreateOpsNotificationTemplateResponse } })
  async create(
    @ContractBody(CreateOpsNotificationTemplateBody) body: z.output<typeof CreateOpsNotificationTemplateBody>,
    @CurrentPrincipal() me: Principal,
    @Idem() idem: Idem,
  ) {
    return this.templates.create({ kind: body.kind, locale: body.locale, version: body.version }, actorOf(me), idemOf(idem));
  }

  @Get(':templateId')
  @Header('Cache-Control', 'private, no-store')
  @Roles(['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: GetOpsNotificationTemplateParams, responses: { 200: GetOpsNotificationTemplateResponse } })
  async detail(@ContractParams(GetOpsNotificationTemplateParams) params: z.output<typeof GetOpsNotificationTemplateParams>) {
    return this.templates.detail(params.templateId);
  }

  @Post(':templateId/internal-review')
  @HttpCode(200)
  @Roles(['cs_lead'])
  @Idempotent({ operation: 'REVIEW_OPS_NOTIFICATION_TEMPLATE' })
  @ContractRouteSchema({ params: CreateOpsNotificationTemplateReviewParams, headers: CreateOpsNotificationTemplateReviewHeader, responses: { 200: CreateOpsNotificationTemplateReviewResponse } })
  async review(
    @ContractParams(CreateOpsNotificationTemplateReviewParams) params: z.output<typeof CreateOpsNotificationTemplateReviewParams>,
    @Body() raw: unknown,
    @CurrentPrincipal() me: Principal,
    @Idem() idem: Idem,
  ) {
    // 계약의 422(검토 항목 형식 오류)를 지키려고 본문 스키마를 처리기에서 직접 본다
    const parsed = CreateOpsNotificationTemplateReviewBody.safeParse(raw ?? {});
    if (!parsed.success) throw new ProblemError({ type: 'notification-template-checklist-invalid', status: 422, title: '검토 항목 형식이 올바르지 않습니다' });
    return this.templates.review(params.templateId, parsed.data, actorOf(me), idemOf(idem));
  }

  @Post(':templateId/submissions')
  @HttpCode(202)
  @Roles(['operator', 'commander'])
  @Idempotent({ operation: 'SUBMIT_OPS_NOTIFICATION_TEMPLATE' })
  @ContractRouteSchema({ params: CreateOpsNotificationTemplateSubmissionParams, headers: CreateOpsNotificationTemplateSubmissionHeader, responses: { 202: CreateOpsNotificationTemplateSubmissionResponse } })
  async submit(
    @ContractParams(CreateOpsNotificationTemplateSubmissionParams) params: z.output<typeof CreateOpsNotificationTemplateSubmissionParams>,
    @CurrentPrincipal() me: Principal,
    @Idem() idem: Idem,
  ) {
    return this.templates.submit(params.templateId, actorOf(me), idemOf(idem));
  }

  @Post(':templateId/provider-refresh')
  @HttpCode(200)
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ params: CreateOpsNotificationTemplateProviderRefreshParams, responses: { 200: CreateOpsNotificationTemplateProviderRefreshResponse } })
  async refresh(
    @ContractParams(CreateOpsNotificationTemplateProviderRefreshParams) params: z.output<typeof CreateOpsNotificationTemplateProviderRefreshParams>,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.templates.refresh(params.templateId, actorOf(me));
  }

  @Post(':templateId/activation')
  @HttpCode(200)
  @Roles(['commander'])
  @Idempotent({ operation: 'ACTIVATE_OPS_NOTIFICATION_TEMPLATE' })
  @ContractRouteSchema({ params: CreateOpsNotificationTemplateActivationParams, headers: CreateOpsNotificationTemplateActivationHeader, responses: { 200: CreateOpsNotificationTemplateActivationResponse } })
  async activate(
    @ContractParams(CreateOpsNotificationTemplateActivationParams) params: z.output<typeof CreateOpsNotificationTemplateActivationParams>,
    @Body() raw: unknown,
    @CurrentPrincipal() me: Principal,
    @Idem() idem: Idem,
  ) {
    const parsed = CreateOpsNotificationTemplateActivationBody.safeParse(raw ?? {});
    if (!parsed.success) throw invalidBody();
    return this.templates.activate(params.templateId, parsed.data.note, actorOf(me), idemOf(idem));
  }

  @Post(':templateId/retirement')
  @HttpCode(200)
  @Roles(['commander'])
  @Idempotent({ operation: 'RETIRE_OPS_NOTIFICATION_TEMPLATE' })
  @ContractRouteSchema({ params: CreateOpsNotificationTemplateRetirementParams, headers: CreateOpsNotificationTemplateRetirementHeader, responses: { 200: CreateOpsNotificationTemplateRetirementResponse } })
  async retire(
    @ContractParams(CreateOpsNotificationTemplateRetirementParams) params: z.output<typeof CreateOpsNotificationTemplateRetirementParams>,
    @Body() raw: unknown,
    @CurrentPrincipal() me: Principal,
    @Idem() idem: Idem,
  ) {
    const body = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    // 계약의 422(사유 없음)를 지킨다. 사유가 없거나 공백뿐이면 본문 스키마보다 먼저 422다
    if (typeof body.reason !== 'string' || body.reason.trim() === '') {
      throw new ProblemError({ type: 'notification-template-reason-required', status: 422, title: '사유를 적어 주세요' });
    }
    const parsed = CreateOpsNotificationTemplateRetirementBody.safeParse(body);
    if (!parsed.success) throw invalidBody();
    return this.templates.retire(params.templateId, parsed.data, actorOf(me), idemOf(idem));
  }
}
