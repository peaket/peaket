// 굿즈 반품의 인정·거절 확정(openapi createOpsCaseMerchReturnDecision, ADR-0628).
// 판단을 core-svc에 먼저 적고 건을 해결한다. 거꾸로 하면 core가 답하지 않았을 때 반품이 판단 없이 남는다.
// 건 해결만 실패했으면 다시 누른다. core는 같은 판단을 다시 받아도 그대로다.
import { ProblemError } from '@peaket/platform';
import type { CsActor } from '../domain/cs-case.js';
import { isMerchReturnCase, type MerchReturnDecisionValue, type MerchReturnsPort } from '../domain/merch-return.js';
import { assertUpdatable, type CsCases, type CsCaseView } from './cs-cases.js';

const problem = (type: string, status: number, title: string): ProblemError => new ProblemError({ type, status, title });
const NOTE: Readonly<Record<MerchReturnDecisionValue, string>> = { ACCEPT: '반품 인정', DENY: '반품 거절 확정' };

export interface MerchReturnDecisionDeps {
  readonly cases: Pick<CsCases, 'visible' | 'update'>;
  /** 없으면(core 주소가 없는 local·ci) 503이다 */
  readonly returns?: MerchReturnsPort;
  readonly log?: { warn(obj: object, msg: string): void };
}

export class MerchReturnDecision {
  constructor(private readonly d: MerchReturnDecisionDeps) {}

  async decide(actor: CsActor, caseId: string, ifMatch: string | undefined, body: { decision: MerchReturnDecisionValue; reason: string }): Promise<{ view: CsCaseView; version: number }> {
    const c = await this.d.cases.visible(actor, caseId);
    if (!isMerchReturnCase(c)) throw problem('case-action-not-applicable', 409, '이 건 종류에는 이 처리가 없습니다');
    // 이미 해결한 건은 판보다 먼저 알린다. 화면의 판이 낡았어도 다시 누를 일이 아니다
    if (c.status === 'RESOLVED') throw problem('case-already-resolved', 409, '이미 해결한 건입니다');
    assertUpdatable(c, ifMatch);
    const outcome = await this.#send(caseId, c.targetRef, body.decision);
    if (outcome === 'NOT_FOUND') throw problem('not-found', 404, '반품을 찾을 수 없습니다');
    if (outcome === 'CONFLICT') throw problem('merch-item-state-conflict', 409, '반품의 상태가 바뀌어 이 판단을 할 수 없습니다');
    return this.d.cases.update(actor, caseId, ifMatch, { status: 'RESOLVED', resultNote: `${NOTE[body.decision]}: ${body.reason}` });
  }

  async #send(caseId: string, itemId: string, decision: MerchReturnDecisionValue): Promise<'OK' | 'NOT_FOUND' | 'CONFLICT'> {
    try {
      if (!this.d.returns) throw new Error('core-svc 주소가 없다');
      return await this.d.returns.decide(itemId, decision);
    } catch (err) {
      this.d.log?.warn({ event: 'merch-return-decision-failed', caseId, err: err instanceof Error ? err.name : 'unknown' }, '반품 판단을 core-svc에 적지 못했다');
      throw problem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다');
    }
  }
}
