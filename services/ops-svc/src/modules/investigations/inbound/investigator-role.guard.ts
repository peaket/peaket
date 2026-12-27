// 조사 경로의 역할 거절(control-tower §9.2, authz-matrix §3.7, C-T63 ②).
// 조사 경로는 commander·cs_lead만이다. 본문·쿼리 검사보다 먼저 돌아야 틀린 본문을 보낸 다른 역할도 400이 아니라 403을 받고, 그 시도가 접속기록에 남는다.
// 공용 RolesGuard는 거절을 접속기록에 남기지 못하므로 처리기에는 관제 역할 전부를 적고 여기서 거른다. 지정(FRAUD_INVESTIGATOR) 확인은 처리기가 대상 ID와 함께 한다.
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { currentPrincipal, ProblemError } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import { clientIpOf } from '../../fan-lookup/index.js';
import { bareProblem } from '../application/bare-problem.js';
import { Investigations } from '../application/investigations.js';
import { rememberRequestSource } from '../application/request-source.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class InvestigatorRoleGuard implements CanActivate {
  constructor(private readonly investigations: Investigations) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const me = currentPrincipal();
    if (!me) return false;
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    // 거절도 법정 접속기록에 남으므로 역할을 보기 전에 접속지를 묶는다
    rememberRequestSource(clientIpOf(request));
    if (me.role === 'commander' || me.role === 'cs_lead') return true;
    const params = (request.params ?? {}) as Record<string, unknown>;
    // 감사 기록의 대상 ID는 UUID만 받는다. 모양이 틀린 값은 싣지 않는다
    const idOf = (name: string): Record<string, string> => (typeof params[name] === 'string' && UUID.test(params[name]) ? { [name]: params[name] } : {});
    try {
      await this.investigations.authorize({ accountId: me.accountId, role: me.role ?? 'viewer' }, `${request.method} ${request.routeOptions.url ?? ''}`, { ...idOf('eventId'), ...idOf('caseId'), ...idOf('clusterId') });
    } catch (e) {
      // 이미 이름 붙은 오류(접속기록 저장 실패 503 등)는 그대로 넘긴다. type이 URI라 bareProblem에 다시 넣으면 500이 된다
      if (e instanceof ProblemError) throw e;
      const p = e as { type?: string; status?: number; message?: string };
      if (typeof p.type === 'string' && typeof p.status === 'number') throw bareProblem(p.type, p.status, p.message ?? p.type);
      throw e;
    }
    return true;
  }
}
