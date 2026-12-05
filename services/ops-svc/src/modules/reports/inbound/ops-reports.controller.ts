// 받는 층: 관제 공연 리포트 목록·한 판(GET /v1/ops/events/{eventId}/reports[/{stage}], A-T20 ②).
// view·operator·commander만 읽고(openapi x-peaket-roles), 응답은 Cache-Control: no-store다.
// 한 판은 Accept: text/markdown이면 서버가 정한 이름의 첨부로, 아니면 계약 EventReport JSON으로 준다.
// 개인 단위 값은 원천에서 옮기지 않는다(ASVS v5.0.0-1.3.5, docs/features/analytics.md §8.2).
import { Controller, Get, Header, Headers, Res } from '@nestjs/common';
import { GetOpsEventReportParams, GetOpsEventReportResponse, GetOpsEventReportsParams, GetOpsEventReportsResponse } from '@peaket/contracts/openapi/ops';
import { ContractParams, ContractRouteSchema, ProblemError, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { GetEventReport } from '../application/get-event-report.js';
import { ListEventReports } from '../application/list-event-reports.js';
import { ReportProblem } from '../domain/ports.js';
import type { ReportStage } from '../domain/report.js';

function one(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

/** Accept 머리에 text/markdown이 있으면 Markdown 첨부로 준다(계약: 서버가 정한 파일 이름) */
function acceptsMarkdown(accept: string | string[] | undefined): boolean {
  return one(accept)
    .toLowerCase()
    .split(',')
    .some((part) => part.trim().startsWith('text/markdown'));
}

/** 서버가 정한 파일 이름에 쓰는 회차 ID. 경로에서 온 값이 머리 이름을 깨지 않게 안전한 글자만 남긴다 */
function fileSafe(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '_');
}

function rejectReport(e: unknown): never {
  if (e instanceof ReportProblem) {
    throw new ProblemError({
      type: e.type,
      status: e.status,
      title: e.message,
      ...(e.retryAfterSeconds !== undefined ? { retryAfterSeconds: e.retryAfterSeconds } : {}),
    });
  }
  throw e;
}

@Controller('v1/ops/events')
export class OpsReportsController {
  constructor(
    private readonly list: ListEventReports,
    private readonly report: GetEventReport,
  ) {}

  @Get(':eventId/reports')
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander'])
  @ContractRouteSchema({ params: GetOpsEventReportsParams, responses: { 200: GetOpsEventReportsResponse } })
  async reports(@ContractParams(GetOpsEventReportsParams) params: { eventId: string }) {
    try {
      return await this.list.run(params.eventId);
    } catch (e) {
      rejectReport(e);
    }
  }

  @Get(':eventId/reports/:stage')
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander'])
  @ContractRouteSchema({ params: GetOpsEventReportParams, responses: { 200: GetOpsEventReportResponse } })
  async reportOne(
    @ContractParams(GetOpsEventReportParams) params: { eventId: string; stage: ReportStage },
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    try {
      const out = await this.report.run(params.eventId, params.stage);
      if (acceptsMarkdown(headers.accept)) {
        void reply
          .type('text/markdown; charset=utf-8')
          .header('content-disposition', `attachment; filename="event-report-${fileSafe(params.eventId)}-${params.stage}.md"`);
        return out.markdown;
      }
      return out.report;
    } catch (e) {
      rejectReport(e);
    }
  }
}
