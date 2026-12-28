// 관제 입장 탭의 현장 입장 현황(openapi getOpsEventGateStatus, SCR-029). 관제는 지켜보기만 하므로 읽기뿐이고 모든 관제 역할이 읽는다.
// 계산은 ticket-svc가 하고(파트너 현장 운영 현황과 같다) 여기서는 옮기기만 한다. 원천이 없거나 답하지 않으면 503이다(빈 현황으로 보이지 않는다).
import { Controller, Get, Header, Inject, Optional, Param } from '@nestjs/common';
import { GetOpsEventGateStatusResponse } from '@peaket/contracts/openapi/ops';
import { ContractRouteSchema, PLATFORM_LOGGER, ProblemError, Roles, type PlatformLogger } from '@peaket/platform';
import { z } from 'zod';
import type { GateStatus, GateStatusReader } from '../domain/ports.js';
import { GATE_STATUS_READER } from '../tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EventParams = z.object({ eventId: z.string().max(64) });

const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다', detail: '없는 회차입니다' });
const unavailable = () => new ProblemError({ type: 'gate-status-unavailable', status: 503, title: '입장 현황을 읽지 못했습니다', retryAfterSeconds: 5 });

@Controller('v1/ops/events/:eventId/gate-status')
export class OpsGateStatusController {
  constructor(
    @Optional() @Inject(GATE_STATUS_READER) private readonly gate?: GateStatusReader,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: PlatformLogger,
  ) {}

  @Get()
  @Roles(['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'])
  @Header('cache-control', 'no-store')
  @ContractRouteSchema({ params: EventParams, responses: { 200: GetOpsEventGateStatusResponse } })
  async get(@Param('eventId') eventId: string): Promise<GateStatus> {
    if (!UUID.test(eventId)) throw notFound();
    if (!this.gate) throw unavailable();
    try {
      return await this.gate.read(eventId.toLowerCase());
    } catch (err) {
      this.logger?.warn({ err: err instanceof Error ? err.message : String(err) }, '회차 입장 현황을 읽지 못했다');
      throw unavailable();
    }
  }
}
