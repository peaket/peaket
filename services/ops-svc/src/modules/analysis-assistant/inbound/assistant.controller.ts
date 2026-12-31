// 받는 층: 분석 도우미의 질문·지난 대화·고정한 차트(SCR-029, docs/features/analytics.md §8.6.9). 공연 리포트를 볼 수 있는 역할만 쓴다.
// 남의 질문과 차트는 404다. 대상 확인은 응용 층이 한다. 응답은 Cache-Control: no-store다.
import { Controller, Delete, Get, Header, HttpCode, Post, Put, Res } from '@nestjs/common';
import {
  CreateOpsAnalysisCancellationParams, CreateOpsAnalysisCancellationResponse, CreateOpsAnalysisPinBody, CreateOpsAnalysisPinResponse, CreateOpsAnalysisQuestionBody, CreateOpsAnalysisQuestionParams,
  CreateOpsAnalysisQuestionResponse, DeleteOpsAnalysisPinParams, CreateOpsAnalysisExportParams, GetOpsAnalysisAssistantResponse, GetOpsAnalysisConversationParams, GetOpsAnalysisConversationResponse,
  GetOpsAnalysisQuestionParams, GetOpsAnalysisQuestionResponse, GetOpsEventAnalysisPinParams, GetOpsEventAnalysisPinResponse, ListOpsAnalysisConversationsResponse, ListOpsAnalysisPinsResponse,
  PutOpsAnalysisFeedbackBody, PutOpsAnalysisFeedbackParams, PutOpsAnalysisFeedbackResponse,
} from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, Roles, type Principal } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { AssistantAccess, type Actor } from '../application/access.js';
import { Pins } from '../application/pins.js';
import { Questions, SUGGESTIONS } from '../application/questions.js';
import { Settings } from '../application/settings.js';
import { pinSummary, pinView, questionView } from './views.js';

/** 계약은 text/csv 글 하나다. 계약 생성기는 JSON 응답의 스키마만 만든다 */
const CsvText = z.string();
const NoBody = z.object({}).strict();
const REPORT_ROLES = ['viewer', 'operator', 'commander'] as const;
export const actorOf = (me: Principal): Actor => ({ accountId: me.accountId, role: me.role ?? 'viewer' });

@Controller('v1/ops')
export class AssistantController {
  constructor(
    private readonly access: AssistantAccess,
    private readonly questions: Questions,
    private readonly pins: Pins,
    private readonly settings: Settings,
  ) {}

  @Get('analysis-assistant')
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ responses: { 200: GetOpsAnalysisAssistantResponse } })
  async status(@CurrentPrincipal() me: Principal) {
    const actor = actorOf(me);
    const [{ state, canUseSql, remainingToday }, isReviewer] = await Promise.all([this.access.allowance(actor), this.settings.isReviewer(actor)]);
    return { state, canUseSql, isReviewer, canManage: actor.role === 'commander', remainingToday, suggestions: [...SUGGESTIONS] };
  }

  @Post('events/:eventId/analysis-questions')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ params: CreateOpsAnalysisQuestionParams, body: CreateOpsAnalysisQuestionBody, responses: { 202: CreateOpsAnalysisQuestionResponse } })
  async ask(@ContractParams(CreateOpsAnalysisQuestionParams) params: { eventId: string }, @ContractBody(CreateOpsAnalysisQuestionBody) body: z.output<typeof CreateOpsAnalysisQuestionBody>, @CurrentPrincipal() me: Principal) {
    return questionView(
      await this.questions.ask(actorOf(me), {
        eventId: params.eventId,
        text: body.text,
        ...(body.conversationId ? { conversationId: body.conversationId } : {}),
        ...(body.expectedAnswer ? { expectedAnswer: body.expectedAnswer } : {}),
      }),
    );
  }

  @Get('analysis-questions/:questionId')
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ params: GetOpsAnalysisQuestionParams, responses: { 200: GetOpsAnalysisQuestionResponse } })
  async question(@ContractParams(GetOpsAnalysisQuestionParams) params: { questionId: string }, @CurrentPrincipal() me: Principal) {
    return questionView(await this.questions.get(actorOf(me), params.questionId));
  }

  @Post('analysis-questions/:questionId/cancellation')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ params: CreateOpsAnalysisCancellationParams, responses: { 200: CreateOpsAnalysisCancellationResponse } })
  async cancel(@ContractParams(CreateOpsAnalysisCancellationParams) params: { questionId: string }, @CurrentPrincipal() me: Principal) {
    return questionView(await this.questions.cancel(actorOf(me), params.questionId));
  }

  @Put('analysis-questions/:questionId/feedback')
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ params: PutOpsAnalysisFeedbackParams, body: PutOpsAnalysisFeedbackBody, responses: { 200: PutOpsAnalysisFeedbackResponse } })
  async feedback(@ContractParams(PutOpsAnalysisFeedbackParams) params: { questionId: string }, @ContractBody(PutOpsAnalysisFeedbackBody) body: z.output<typeof PutOpsAnalysisFeedbackBody>, @CurrentPrincipal() me: Principal) {
    return questionView(await this.questions.setFeedback(actorOf(me), params.questionId, body.feedback));
  }

  @Post('analysis-questions/:questionId/exports')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ params: CreateOpsAnalysisExportParams, responses: { 200: CsvText } })
  async exportCsv(@ContractParams(CreateOpsAnalysisExportParams) params: { questionId: string }, @CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: FastifyReply) {
    const file = await this.questions.exportCsv(actorOf(me), params.questionId);
    void reply.type('text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${file.name}"`);
    return file.body;
  }

  @Get('analysis-conversations')
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ responses: { 200: ListOpsAnalysisConversationsResponse } })
  async conversations(@CurrentPrincipal() me: Principal) {
    const found = await this.questions.conversations(actorOf(me));
    return { items: found.map((c) => ({ conversationId: c.conversationId, firstQuestion: c.firstQuestion, lastAskedAt: new Date(c.lastAskedAtMs).toISOString(), questionCount: c.questions })) };
  }

  @Get('analysis-conversations/:conversationId')
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ params: GetOpsAnalysisConversationParams, responses: { 200: GetOpsAnalysisConversationResponse } })
  async conversation(@ContractParams(GetOpsAnalysisConversationParams) params: { conversationId: string }, @CurrentPrincipal() me: Principal) {
    return { conversationId: params.conversationId, questions: (await this.questions.conversation(actorOf(me), params.conversationId)).map(questionView) };
  }

  @Get('analysis-pins')
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ responses: { 200: ListOpsAnalysisPinsResponse } })
  async listPins(@CurrentPrincipal() me: Principal) {
    return { items: (await this.pins.list(actorOf(me))).map(pinSummary) };
  }

  @Post('analysis-pins')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ body: CreateOpsAnalysisPinBody, responses: { 201: CreateOpsAnalysisPinResponse } })
  async pin(@ContractBody(CreateOpsAnalysisPinBody) body: z.output<typeof CreateOpsAnalysisPinBody>, @CurrentPrincipal() me: Principal) {
    return pinSummary(await this.pins.create(actorOf(me), body));
  }

  @Delete('analysis-pins/:pinId')
  @HttpCode(204)
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ params: DeleteOpsAnalysisPinParams, responses: { 204: NoBody } })
  async unpin(@ContractParams(DeleteOpsAnalysisPinParams) params: { pinId: string }, @CurrentPrincipal() me: Principal): Promise<void> {
    await this.pins.delete(actorOf(me), params.pinId);
  }

  @Get('events/:eventId/analysis-pins/:pinId')
  @Header('Cache-Control', 'no-store')
  @Roles([...REPORT_ROLES])
  @ContractRouteSchema({ params: GetOpsEventAnalysisPinParams, responses: { 200: GetOpsEventAnalysisPinResponse } })
  async drawPin(@ContractParams(GetOpsEventAnalysisPinParams) params: { eventId: string; pinId: string }, @CurrentPrincipal() me: Principal) {
    return pinView(await this.pins.view(actorOf(me), params.pinId, params.eventId.toLowerCase()));
  }
}
