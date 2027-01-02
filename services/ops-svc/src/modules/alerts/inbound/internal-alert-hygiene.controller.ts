// 월간 경보 위생 읽기 전용 내부 경로(F-01-11-close 계획 §3.2, docs/observability.md §5, docs/features/control-tower.md §8).
// GET /internal/v1/ops-alerts/hygiene?month=YYYY-MM (없으면 지난달, KST 달).
// 같은 내부 접두사(internal/v1/ops-alerts)의 다른 경로는 공유 토큰(InternalTokenGuard)을 그대로 쓰고, 이 경로만
// 전용 Bearer 토큰(PEAKET_ALERT_HYGIENE_TOKEN)을 본다. 토큰이 없으면 503, 틀리면 401이고 아무것도 기록하지 않는다.
// 호출자는 플랫폼 네임스페이스 CronJob alert-hygiene-report의 서비스 계정 하나다(deploy/jobs/alert-hygiene-report.yaml).
import { Controller, Get, Headers, Inject, Query, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { CLOCK, type Clock, ContractRouteSchema, Roles, constantTimeEqual, RequestValidationError } from '@peaket/platform';
import { z } from 'zod';
import { buildAlertHygieneReport } from '../application/alert-hygiene.js';
import { kstMonthRange, previousKstMonth, type AlertHygieneReport, type AlertHygieneSource } from '../domain/alert-hygiene.js';

/** 위생 조회의 원천(DB). 메모리 조립은 원천이 없어 이 경로가 503이다 */
export const ALERT_HYGIENE_SOURCE = Symbol.for('peaket.ops.alert-hygiene-source');
/** 전용 Bearer 토큰(ops-svc-secrets의 PEAKET_ALERT_HYGIENE_TOKEN). 없으면 503 */
export const ALERT_HYGIENE_TOKEN = Symbol.for('peaket.ops.alert-hygiene-token');

const unavailable = (): ServiceUnavailableException => new ServiceUnavailableException('경보 위생 보고 경로를 열 수 없습니다');
const unauthorized = (): UnauthorizedException => new UnauthorizedException();
const invalidMonth = (): RequestValidationError => new RequestValidationError('월은 YYYY-MM(KST)이어야 합니다', [{ parameter: 'month', code: 'format' }]);

const bearerOf = (authorization: string | undefined): string | undefined => {
  if (typeof authorization !== 'string') return undefined;
  const m = /^Bearer[ \t]+(\S+)$/.exec(authorization);
  return m?.[1];
};

/** 응답 스키마(직렬화 스키마. 여기 없는 칸은 내보내지 않으므로 보고의 모든 칸을 싣는다) */
const AlertHygieneResponse = z.object({
  month: z.string(),
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  severity: z.object({ SEV1: z.number(), SEV2: z.number(), SEV3: z.number() }),
  kind: z.record(z.string(), z.number()),
  total: z.number(),
  onsales: z.number(),
  alertsPerOnsale: z.number().nullable(),
  sev1PerWeek: z.number(),
  unactioned: z.array(
    z.object({
      alertId: z.string(),
      severity: z.string(),
      kind: z.string(),
      title: z.string(),
      eventId: z.uuid().optional(),
      startsAt: z.iso.datetime(),
    }),
  ),
});

@Controller('internal/v1/ops-alerts')
export class InternalAlertHygieneController {
  constructor(
    @Inject(ALERT_HYGIENE_SOURCE) private readonly source: AlertHygieneSource | undefined,
    @Inject(ALERT_HYGIENE_TOKEN) private readonly token: string | undefined,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get('hygiene')
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 200: AlertHygieneResponse } })
  async hygiene(@Query('month') month?: string, @Headers('authorization') authorization?: string): Promise<AlertHygieneReport> {
    if (typeof this.token !== 'string' || this.token === '') throw unavailable();
    const given = bearerOf(authorization);
    if (given === undefined || !constantTimeEqual(given, this.token)) throw unauthorized();
    if (!this.source) throw unavailable();
    const chosen = month === undefined || month === '' ? previousKstMonth(this.clock.now()) : month;
    const range = kstMonthRange(chosen);
    if (!range) throw invalidMonth();
    const { rows, commands, incidents } = await this.source.read({ fromMs: range.fromMs, toMs: range.toMs });
    return buildAlertHygieneReport({ month: range.month, rows, commands, incidents });
  }
}
