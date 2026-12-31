// 받는 층: 분석 도우미의 설정(commander)과 사람의 확인(지정한 확인 담당자)(ADR-0669 '시범 운영 기준', ADR-0714). 담당자인지는 응용 층이 본다.
import { Controller, Get, Header, Headers, Patch, Put, Res } from '@nestjs/common';
import {
  GetOpsAnalysisReviewParams, GetOpsAnalysisReviewResponse, GetOpsAnalysisSettingsResponse, ListOpsAnalysisReviewsResponse, PutOpsAnalysisExpectedAnswerBody, PutOpsAnalysisExpectedAnswerParams,
  PutOpsAnalysisExpectedAnswerResponse, PutOpsAnalysisVerdictBody, PutOpsAnalysisVerdictParams, PutOpsAnalysisVerdictResponse, UpdateOpsAnalysisSettingsBody, UpdateOpsAnalysisSettingsResponse,
} from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, Roles, type Principal } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import type { z } from 'zod';
import { parseIfMatch } from '../../admin-accounts/index.js';
import { emptySettings, versionMissing } from '../application/problems.js';
import { Reviews } from '../application/reviews.js';
import { Settings, type SettingsChange } from '../application/settings.js';
import { actorOf } from './assistant.controller.js';
import { reviewView, settingsView } from './views.js';

const REPORT_ROLES = ['viewer', 'operator', 'commander'] as const;

function withVersion<T extends { version: number }>(reply: FastifyReply, view: T): T {
  void reply.header('etag', `"${view.version}"`);
  return view;
}

@Controller('v1/ops')
export class AssistantManagementController {
  constructor(
    private readonly settings: Settings,
    private readonly reviews: Reviews,
  ) {}

  @Get('analysis-settings')
  @Header('Cache-Control', 'no-store')
  @Roles(['commander'])
  @ContractRouteSchema({ responses: { 200: GetOpsAnalysisSettingsResponse } })
  async readSettings(@Res({ passthrough: true }) reply: FastifyReply) {
    return withVersion(reply, settingsView(await this.settings.view()));
  }

  @Patch('analysis-settings')
  @Header('Cache-Control', 'no-store')
  @Roles(['commander'])
  @ContractRouteSchema({ body: UpdateOpsAnalysisSettingsBody, responses: { 200: UpdateOpsAnalysisSettingsResponse } })
  async changeSettings(
    @ContractBody(UpdateOpsAnalysisSettingsBody) body: z.output<typeof UpdateOpsAnalysisSettingsBody>,
    @CurrentPrincipal() me: Principal,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const version = parseIfMatch(ifMatch);
    if (version === null) throw versionMissing();
    // 생성 스키마는 계약의 minProperties를 거르지 못한다
    if (Object.keys(body).length === 0) throw emptySettings();
    return withVersion(reply, settingsView(await this.settings.change(actorOf(me), { ...body, version } as SettingsChange)));
  }

  @Get('analysis-reviews')
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ responses: { 200: ListOpsAnalysisReviewsResponse } })
  async listReviews(@CurrentPrincipal() me: Principal) {
    // 목록에는 답을 싣지 않는다. 연 일이 하나씩 감사 기록에 남아야 한다
    return { items: (await this.reviews.list(actorOf(me))).map((item) => reviewView({ ...item, showsAnswer: false })) };
  }

  @Get('analysis-reviews/:questionId')
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ params: GetOpsAnalysisReviewParams, responses: { 200: GetOpsAnalysisReviewResponse } })
  async review(@ContractParams(GetOpsAnalysisReviewParams) params: { questionId: string }, @CurrentPrincipal() me: Principal) {
    return reviewView(await this.reviews.open(actorOf(me), params.questionId));
  }

  @Put('analysis-reviews/:questionId/expected-answer')
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ params: PutOpsAnalysisExpectedAnswerParams, body: PutOpsAnalysisExpectedAnswerBody, responses: { 200: PutOpsAnalysisExpectedAnswerResponse } })
  async expectedAnswer(@ContractParams(PutOpsAnalysisExpectedAnswerParams) params: { questionId: string }, @ContractBody(PutOpsAnalysisExpectedAnswerBody) body: z.output<typeof PutOpsAnalysisExpectedAnswerBody>, @CurrentPrincipal() me: Principal) {
    return reviewView(await this.reviews.setExpected(actorOf(me), params.questionId, body.expectedAnswer));
  }

  @Put('analysis-reviews/:questionId/verdict')
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ params: PutOpsAnalysisVerdictParams, body: PutOpsAnalysisVerdictBody, responses: { 200: PutOpsAnalysisVerdictResponse } })
  async verdict(@ContractParams(PutOpsAnalysisVerdictParams) params: { questionId: string }, @ContractBody(PutOpsAnalysisVerdictBody) body: z.output<typeof PutOpsAnalysisVerdictBody>, @CurrentPrincipal() me: Principal) {
    return reviewView(await this.reviews.setVerdict(actorOf(me), params.questionId, body.verdict));
  }
}
