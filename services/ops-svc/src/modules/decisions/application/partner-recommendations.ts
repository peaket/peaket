// 파트너가 보는 PEAKET의 권고와 그 답(docs/features/analytics.md §8.4 '권고', ADR-0667 결정 4, ADR-0705, A-T29).
// 회차가 그 파트너의 것인지는 부르는 쪽(partner-reports)이 먼저 확인한다. 여기서는 그 회차의, 파트너에게 보이는 권고만 다룬다.
// 결정 본문·분석 요약·규칙과 기대 효과의 수치는 내보내지 않는다.
import { ProblemError } from '@peaket/platform';
import { applyPatch, isUuid, type DecisionRecord } from '../domain/decision.js';
import type { DecisionClock, DecisionStore } from '../domain/ports.js';
import { DECISION_UPDATED, type DecisionActor } from './decision-records.js';

export type PartnerAnswer = 'ACCEPTED' | 'DECLINED';

/** openapi PartnerRecommendation과 같은 모양 */
export interface PartnerRecommendationView {
  recommendationId: string;
  note: string;
  recommendedAt: string;
  response?: PartnerAnswer;
  respondedAt?: string;
}

const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const stateConflict = (): ProblemError => new ProblemError({ type: 'decision-state-conflict', status: 409, title: '이미 확인했거나 철회한 결정입니다' });

function viewOf(r: DecisionRecord): PartnerRecommendationView {
  const answer = r.partnerResponse === 'ACCEPTED' || r.partnerResponse === 'DECLINED' ? r.partnerResponse : undefined;
  return {
    recommendationId: r.decisionId,
    note: r.partnerNote ?? '',
    recommendedAt: new Date(r.decidedAtMs).toISOString(),
    ...(answer ? { response: answer } : {}),
    ...(answer && r.partnerRespondedAtMs !== undefined ? { respondedAt: new Date(r.partnerRespondedAtMs).toISOString() } : {}),
  };
}

export class PartnerRecommendations {
  constructor(
    private readonly store: DecisionStore,
    private readonly clock: Pick<DecisionClock, 'now'>,
  ) {}

  async list(eventId: string): Promise<PartnerRecommendationView[]> {
    return (await this.store.partnerVisible(eventId.toLowerCase())).map(viewOf);
  }

  /** 같은 답을 다시 보내면 고치지 않고 그대로 준다 */
  async answer(i: { readonly eventId: string; readonly recommendationId: string; readonly response: PartnerAnswer }, actor: DecisionActor): Promise<PartnerRecommendationView> {
    if (!isUuid(i.recommendationId)) throw notFound();
    const visible = await this.store.partnerVisible(i.eventId.toLowerCase());
    const current = visible.find((r) => r.decisionId === i.recommendationId.toLowerCase());
    if (!current) throw notFound();
    if (current.partnerResponse === i.response) return viewOf(current);

    const now = this.clock.now();
    const next = applyPatch(current, { partnerResponse: i.response }, now);
    if (!next) throw stateConflict();
    const saved = await this.store.update(next, current.version, {
      recordType: DECISION_UPDATED,
      payload: { eventId: next.eventId, changed: ['partnerResponse'], status: next.status, version: next.version, actorId: actor.accountId, role: actor.role },
      nowMs: now,
    });
    // 그사이 운영자가 확인을 끝냈거나 철회했다
    if (!saved) throw stateConflict();
    return viewOf(saved);
  }
}
