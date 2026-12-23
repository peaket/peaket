// 받는 층: 차례 임박 웹 푸시 신청(openapi POST /v1/queues/{eventId}/turn-alerts, ADR-0533). 본문이 없고 호출자 pid의 참여에만 신청한다.
import { Controller, HttpCode, Inject, Optional, Param, Post, Res } from '@nestjs/common';
import { ContractRouteSchema, CurrentPrincipal, type Principal, ProblemError, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { QueueStoreUnavailable } from '../../entry/index.js';
import { RequestTurnAlert, type RequestTurnAlertResult } from '../application/request-turn-alert.js';

/** Redis 키의 해시 태그 안에 들어가는 값의 모양(entry 컨트롤러와 같다) */
const KEY_PART = /^[A-Za-z0-9_-]{1,64}$/;

const PROBLEM: Record<Exclude<RequestTurnAlertResult, 'OK'>, { status: number; type: string; title: string }> = {
  QUEUE_NOT_FOUND: { status: 404, type: 'queue-not-found', title: '이 회차의 대기열이 열리지 않았습니다' },
  ENTRY_NOT_FOUND: { status: 404, type: 'queue-entry-not-found', title: '이 회차에 대기 참여가 없습니다' },
  ALREADY_ADMITTED: { status: 409, type: 'already-admitted', title: '이 회차에 이미 입장했습니다' },
};
const unavailable = (cause?: unknown) => new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', retryAfterSeconds: 1, ...(cause ? { cause } : {}) });

@Controller('v1/queues/:eventId')
export class TurnAlertController {
  /** 알림 서비스 주소가 없는 환경에는 쓰임새가 없다. 신청을 받은 척하지 않고 503으로 답해 화면이 탭 안 알림만 쓰게 한다 */
  constructor(@Optional() @Inject(RequestTurnAlert) private readonly request?: RequestTurnAlert) {}

  @Post('turn-alerts')
  @Roles(['fan'], { scopes: ['ticket:buy'] })
  @HttpCode(204)
  @ContractRouteSchema({ responses: { 204: z.object({}).strict() } })
  async create(@Param('eventId') eventId: string, @CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    void reply.header('cache-control', 'no-store');
    if (!KEY_PART.test(eventId)) throw new ProblemError(PROBLEM.QUEUE_NOT_FOUND);
    if (!me.pid || !KEY_PART.test(me.pid) || (me.pidPrev !== undefined && !KEY_PART.test(me.pidPrev))) throw new ProblemError({ status: 403, type: 'identity-verification-required', title: '휴대폰 본인확인을 먼저 해 주세요' });
    if (!this.request) throw unavailable();
    let result: RequestTurnAlertResult;
    try {
      result = await this.request.run({ eventId, accountId: me.accountId, pid: me.pid, ...(me.pidPrev ? { pidPrev: me.pidPrev } : {}) });
    } catch (e) {
      if (e instanceof QueueStoreUnavailable) throw unavailable(e);
      throw e;
    }
    if (result !== 'OK') throw new ProblemError(PROBLEM[result]);
  }
}
