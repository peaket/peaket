// 받는 층: 마감 실행기의 통계작성 가명정보 처리 기록(OPS-210, POST /internal/v1/ops/pseudonymization-log).
// 서비스 사이 토큰을 지나야 하고, 모르는 단계·UUID 아님·본문 밖 칸은 400이다. 같은 eventKey는 한 줄이다.
import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import { RecordStatisticsLog } from '../application/record-statistics-log.js';
import { STATISTICS_STAGES } from '../domain/statistics-log.js';

const StatisticsBody = z
  .object({
    eventKey: z.string().min(1).max(200),
    eventId: z.uuid(),
    stage: z.enum(STATISTICS_STAGES),
    runId: z.uuid(),
    processedAt: z.iso.datetime({ offset: true }),
    sourceLoadedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  })
  .strict();
const StatisticsResponse = z.object({ accepted: z.boolean(), duplicate: z.boolean() });

const invalidBody = (): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });

@Controller('internal/v1/ops/pseudonymization-log')
@UseGuards(InternalTokenGuard)
export class InternalStatisticsLogController {
  constructor(private readonly record: RecordStatisticsLog) {}

  @Post()
  @HttpCode(202)
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 202: StatisticsResponse } })
  async create(@Body() body: unknown): Promise<z.output<typeof StatisticsResponse>> {
    const parsed = StatisticsBody.safeParse(body);
    if (!parsed.success) throw invalidBody();
    const processedAtMs = Date.parse(parsed.data.processedAt);
    const sourceLoadedAtMs = parsed.data.sourceLoadedAt === undefined || parsed.data.sourceLoadedAt === null ? null : Date.parse(parsed.data.sourceLoadedAt);
    if (!Number.isFinite(processedAtMs) || (sourceLoadedAtMs !== null && !Number.isFinite(sourceLoadedAtMs))) throw invalidBody();
    const r = await this.record.handle({
      eventKey: parsed.data.eventKey,
      eventId: parsed.data.eventId,
      stage: parsed.data.stage,
      runId: parsed.data.runId,
      processedAtMs,
      sourceLoadedAtMs,
    });
    return { accepted: true, duplicate: r.duplicate };
  }
}
