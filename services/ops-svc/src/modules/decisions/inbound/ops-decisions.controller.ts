// 받는 층: 결정 기록 목록·작성·단건·수정(F-04-21, OPS-250, openapi /v1/ops/decisions*).
// viewer 이상은 목록·단건을 읽고 commander만 작성·수정한다. 응답은 강한 ETag("판")와 Cache-Control: no-store를 싣고,
// PATCH는 If-Match를 직접 읽어 428(없음·모양 틀림)·412(판 다름)를 가른다(guidelines §12).
// [ASVS v5.0.0-2.1.1] 요청 스키마, [ASVS v5.0.0-2.1.3] 길이·범위, [ASVS v5.0.0-8.2.1] commander,
// [ASVS v5.0.0-14.3.2] no-store, [ASVS v5.0.0-15.3.3]·[ASVS v5.0.0-15.3.6] 정의 밖 칸·대량 할당.
import { Body, Controller, Get, Header, Headers, HttpCode, Patch, Post, Res } from '@nestjs/common';
import {
  CreateOpsDecisionBody,
  CreateOpsDecisionResponse,
  GetOpsDecisionParams,
  GetOpsDecisionResponse,
  ListOpsDecisionsQueryParams,
  ListOpsDecisionsResponse,
  UpdateOpsDecisionBody,
  UpdateOpsDecisionParams,
  UpdateOpsDecisionResponse,
} from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, IdempotencyRequest, Idempotent, ProblemError, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { CreateDecision } from '../application/create-decision.js';
import { GetDecision } from '../application/get-decision.js';
import { ListDecisions } from '../application/list-decisions.js';
import { UpdateDecision } from '../application/update-decision.js';
import { decisionEtag, decisionProblem, decisionViewOf, type DecisionPatch } from '../domain/decision.js';
import { DecisionProblem, type DecisionIdempotency } from '../domain/ports.js';

const idemOf = (idem: IdempotencyRequest): DecisionIdempotency => ({
  accountRef: idem.accountRef,
  operation: 'CREATE_OPS_DECISION',
  key: idem.key,
  requestHash: idem.requestHash,
});

const asProblem = (e: unknown): never => {
  if (e instanceof DecisionProblem) {
    throw new ProblemError({
      type: e.type,
      status: e.status,
      title: e.message,
      ...(e.retryAfterSeconds !== undefined ? { retryAfterSeconds: e.retryAfterSeconds } : {}),
    });
  }
  throw e;
};

const limitOf = (raw: unknown): number => (typeof raw === 'number' ? raw : 20);

/** 같은 머리가 둘 들어오면 배열이 온다. 문자열 하나만 If-Match로 본다(없으면 428) */
const ifMatchOf = (raw: string | string[] | undefined): string | undefined => (typeof raw === 'string' ? raw : undefined);

@Controller('v1/ops/decisions')
export class OpsDecisionsController {
  constructor(
    private readonly createDecision: CreateDecision,
    private readonly listDecisions: ListDecisions,
    private readonly getDecision: GetDecision,
    private readonly updateDecision: UpdateDecision,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander'])
  @ContractRouteSchema({ query: ListOpsDecisionsQueryParams, responses: { 200: ListOpsDecisionsResponse } })
  async list(@ContractQuery(ListOpsDecisionsQueryParams) query: z.output<typeof ListOpsDecisionsQueryParams>) {
    try {
      return await this.listDecisions.execute({
        ...(query.eventId !== undefined ? { eventId: query.eventId } : {}),
        ...(query.status !== undefined ? { status: query.status } : {}),
        ...(query.checkResult !== undefined ? { checkResult: query.checkResult } : {}),
        ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
        limit: limitOf(query.limit),
      });
    } catch (e) {
      return asProblem(e);
    }
  }

  @Post()
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @Roles(['commander'])
  @Idempotent({ operation: 'CREATE_OPS_DECISION' })
  @ContractRouteSchema({ body: CreateOpsDecisionBody, responses: { 201: CreateOpsDecisionResponse } })
  async create(
    @ContractBody(CreateOpsDecisionBody) body: z.output<typeof CreateOpsDecisionBody>,
    @IdempotencyRequest() idem: IdempotencyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    try {
      const view = decisionViewOf(await this.createDecision.execute(body, idemOf(idem)));
      void reply.header('location', `/v1/ops/decisions/${view.decisionId}`).header('etag', decisionEtag(view.version));
      return view;
    } catch (e) {
      return asProblem(e);
    }
  }

  @Get(':decisionId')
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander'])
  @ContractRouteSchema({ params: GetOpsDecisionParams, responses: { 200: GetOpsDecisionResponse } })
  async get(
    @ContractParams(GetOpsDecisionParams) params: z.output<typeof GetOpsDecisionParams>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    try {
      const view = await this.getDecision.execute(params.decisionId);
      void reply.header('etag', decisionEtag(view.version));
      return view;
    } catch (e) {
      return asProblem(e);
    }
  }

  @Patch(':decisionId')
  @Header('Cache-Control', 'no-store')
  @Roles(['commander'])
  @ContractRouteSchema({ params: UpdateOpsDecisionParams, responses: { 200: UpdateOpsDecisionResponse } })
  async update(
    @ContractParams(UpdateOpsDecisionParams) params: z.output<typeof UpdateOpsDecisionParams>,
    @Headers('if-match') rawIfMatch: string | string[] | undefined,
    @Body() raw: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    try {
      const parsed = UpdateOpsDecisionBody.safeParse(raw ?? {});
      if (!parsed.success) throw decisionProblem('invalid-body');
      const view = decisionViewOf(await this.updateDecision.execute(params.decisionId, ifMatchOf(rawIfMatch), parsed.data as DecisionPatch));
      void reply.header('etag', decisionEtag(view.version));
      return view;
    } catch (e) {
      return asProblem(e);
    }
  }
}
