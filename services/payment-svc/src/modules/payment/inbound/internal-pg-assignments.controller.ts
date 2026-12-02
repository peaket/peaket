// 받는 층: core-svc가 판매 승인·정비 일에서 회차 결제사 지정을 payment에 쓰는 내부 HTTP 경로(F-07-4 남은 T2/T3, payment §2.2 '회차별 지정').
// 서비스 사이 공유 토큰(x-peaket-internal-token)이 없거나 틀리면 401이다(공용 가드의 403이 아니다, guidelines §8.1, architecture §3.2 REST 행).
// 본문은 단건({eventId, primary, fallback?, updatedAtMs}) 또는 묶음({assignments: [...]})이다. 쓰임새 AssignEventPg가 모양·5분 시각 상한·
// 하위 결제사 규칙을 다시 보고, 표에는 지정 시각이 더 늦을 때만 UPSERT한다(늦게 온 옛 지정이 새 지정을 덮지 않는다). 답은 no-store다.
import { Body, Controller, type ExecutionContext, HttpCode, Inject, Injectable, Optional, Post, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, INTERNAL_TOKEN, INTERNAL_TOKEN_REQUIRED, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import type { AssignEventPg } from '../application/assign-event-pg.js';
import { PaymentInputError } from '../domain/confirm-command.js';
import { PgFallbackSameProviderError } from '../domain/pg-sub-provider.js';

/** 쓰임새 주입 토큰. 모듈 조립(start.ts)이 실제 AssignEventPg를 넘긴다 */
export const ASSIGN_EVENT_PG = Symbol.for('peaket.payment.assign-event-pg');

/** 포트원 채널 표를 모르는 시험 조립처럼 쓰임새가 없으면 503이다(0건으로 속이지 않는다) */
const unavailable = () => new ProblemError({ type: 'pg-assignment-unavailable', status: 503, title: '결제사 지정을 쓸 수 없습니다' });

@Injectable()
export class InternalPgAssignmentsTokenGuard extends InternalTokenGuard {
  constructor(@Optional() @Inject(INTERNAL_TOKEN) expected?: string, @Optional() @Inject(INTERNAL_TOKEN_REQUIRED) required = false) {
    super(expected, required);
  }

  override canActivate(context: ExecutionContext): boolean {
    if (!super.canActivate(context)) throw new UnauthorizedException('내부 토큰이 올바르지 않습니다');
    return true;
  }
}

const Assignment = z
  .object({
    eventId: z.string(),
    primary: z.string(),
    fallback: z.string().optional(),
    updatedAtMs: z.number().int().nonnegative(),
  })
  .strict();

/** 단건 또는 한 번에 200건까지의 묶음 */
const AssignmentsBody = z.union([Assignment, z.object({ assignments: z.array(Assignment).min(1).max(200) }).strict()]);

const Result = z
  .object({
    results: z.array(z.object({ eventId: z.string(), written: z.boolean() }).strict()),
  })
  .strict();

type Reply = { header(name: string, value: string): unknown };

/** 입력 오류·하위 결제사 규칙은 422 이름 붙은 문제로, 그 밖은 그대로 올린다 */
function problemOf(err: unknown): never {
  if (err instanceof PaymentInputError) {
    throw new ProblemError({ type: 'pg-assignment-invalid', status: 422, title: '결제사 지정 입력이 올바르지 않습니다', extensions: { field: err.field } });
  }
  if (err instanceof PgFallbackSameProviderError) {
    throw new ProblemError({
      type: 'pg-fallback-same-provider',
      status: 422,
      title: '대체 결제사가 기본 결제사와 같은 하위 결제사를 거칩니다',
      extensions: { provider: err.conflict.provider, reason: err.conflict.reason },
    });
  }
  throw err;
}

@Controller('internal/v1/events/pg-assignments')
@Roles(['public'])
@UseGuards(InternalPgAssignmentsTokenGuard)
export class InternalPgAssignmentsController {
  constructor(@Optional() @Inject(ASSIGN_EVENT_PG) private readonly assign?: Pick<AssignEventPg, 'execute'>) {}

  @Post()
  @HttpCode(200)
  @ContractRouteSchema({ body: AssignmentsBody, responses: { 200: Result } })
  async assignMany(@Body() body: z.output<typeof AssignmentsBody>, @Res({ passthrough: true }) reply: Reply): Promise<z.output<typeof Result>> {
    void reply.header('cache-control', 'no-store');
    if (!this.assign) throw unavailable();
    const items = 'assignments' in body ? body.assignments : [body];
    const results: { eventId: string; written: boolean }[] = [];
    for (const item of items) {
      try {
        const { written } = await this.assign.execute({
          eventId: item.eventId,
          primary: item.primary,
          ...(item.fallback !== undefined ? { fallback: item.fallback } : {}),
          updatedAtMs: item.updatedAtMs,
        });
        results.push({ eventId: item.eventId, written });
      } catch (err) {
        problemOf(err);
      }
    }
    return { results };
  }
}
